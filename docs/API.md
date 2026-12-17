# Dash API

Dash is a self-hosted dashboard for fleets of robots and 3D printers. This
guide is written for people and for AI assistants. The exhaustive, typed
description is at `GET /api/openapi.json` (OpenAPI 3.1); feature guides live
in the `docs/` folder of the repository.

Base URL: `https://<your-dash>/api`. All bodies and responses are JSON unless
noted (a few upload endpoints take `multipart/form-data`).

## Authentication

Send `Authorization: Bearer <token>`. Four kinds of token exist and they are
not interchangeable:

| Token | Looks like | Who uses it | Get it from |
|-------|------------|-------------|-------------|
| Session | JWT, 7 days | the web UI, scripts for a quick job | `POST /api/auth/login` |
| Personal access token | `dpat_…` | scripts, integrations, AI assistants | Settings → API tokens, or `POST /api/auth/tokens` from a session |
| Machine telemetry key | `dtk_…` | a robot or the agent on it | machine page → Telemetry (admins) |
| Hub token | `dhub_…` | a remote Dash instance reporting to a hub | Fleet page on the hub (admins) |

A personal access token acts as its owner with the owner's role. Read-only
tokens are refused (`403`) for anything but `GET`. Creating or revoking
tokens, changing instance settings and fleet sharing require a login
session: a token can never widen its own access.

Roles: **admin** (everything), **operator** (claim machines, change status,
log hours and events, maintenance, jobs, reservations, move machines between
sites), **viewer** (read everything, submit feedback). The first account ever
registered is admin; later self-registrations get `REGISTRATION_ROLE`
(default viewer).

Errors are `{ "error": "message" }` with the usual status codes: `400`
validation, `401` not authenticated, `403` not allowed, `404` not found,
`409` conflict, `429` rate limited.

## Conventions

- Ids are strings (cuid). Timestamps are ISO 8601 in UTC.
- Lists are returned whole (no pagination) unless an endpoint documents a
  `limit`; newest first where it matters.
- Date-only fields (`buildDate`, service `performedAt`) are `YYYY-MM-DD`.
- Stored JSON columns (`telemetry`, event `data`, `context`) come back parsed.
- Most mutations emit Socket.IO events (`machine:update`, `machine:status`,
  `machine:uptime`, `machine:telemetry`, `machine:event`, `notification`,
  `fleet:report`); connect to `/` with `auth: { token }` (session tokens only).

## Resources

### `/api/auth`, `/api/users`
Register and log in, personal access tokens (`/api/auth/tokens`), the current
user (`/api/users/me`), user management (admin). Users edit their own name,
email and password (with `currentPassword`); admins set roles and never
remove the last admin.

### `/api/sites`
Places where machines live. Read by everyone, managed by admins. Machines
carry `siteId`; `GET /api/machines?siteId=` filters; `PATCH /api/machines/:id/site`
moves one (operator) and logs the move. See `docs/SITES.md`.

### `/api/machine-types`
Categories with optional custom-field schemas (admin-managed).

### `/api/machines`
The core resource. `GET /api/machines` lists with type, site, IPs, custom
fields and claim; `GET /api/machines/:id` adds latest telemetry. Admins
create/update/delete; operators change `status`, `condition`, `status-note`,
log `hours`, `claim`/`release`, add `attachments` and `service-history`,
move between sites. `timeline` returns service records, maintenance requests
and status history; `uptime` returns online/offline history and percentage;
`ping` and `ping/all` give live reachability. `public` and `ping/all/public`
back the unauthenticated kiosk.

### `/api/telemetry`, `/api/machines/:id/telemetry-key`, `/api/machines/:id/events`, `/api/events`
Machines report in with their key: `POST /api/telemetry` with any of
`status`, `hoursDelta` or `hourMeter`, `metrics` (free JSON ≤16 KB),
`events` (≤50), `agent`. Each report is a heartbeat; silence beyond the
machine's timeout marks it offline. Error/critical events notify admins and
open a `failure` maintenance request (one per fault code per day) unless the
machine opts out. Operators log events by hand at `POST /api/machines/:id/events`;
`GET /api/events` is the cross-machine feed. Full format: `docs/TELEMETRY.md`.

### `/api/maintenance`, `/api/service-records`, `/api/jobs`, `/api/reservations`, `/api/activity-logs`
Maintenance requests (types `damage|repair|upgrade|checkout|failure`,
priorities `low|medium|high|critical`, statuses `submitted|in_progress|resolved`,
with a work log at `/updates`; `user` is `null` when opened by telemetry).
Service records, jobs and reservations are plain CRUD (operator writes).
Activity logs are read-only and include machine moves and key events.

### `/api/notifications`
The caller's own in-app notifications: list (`?unread=true`), unread count,
mark read, mark all read, delete.

### `/api/feedback`, `/api/settings/feedback`
Feature requests and bug reports from any user; admins triage and may
forward upstream. `GET /api/settings/feedback` tells where forwarding goes
(`upstream` = the Dash project, `custom` = a fork, `local` = disabled).
See `docs/FEEDBACK.md`.

### `/api/system`
`version` (everyone), `update-check`, `update/status` and `update`
(admins): see the running commit, compare with origin, install updates. See
`docs/UPDATES.md`.

### `/api/fleet`, `/api/hub`
Opt-in sharing of fleet state from a customer instance to a hub, and the hub
that receives it. `GET /api/fleet/preview` shows the exact payload. See
`docs/FLEET.md`.

### `/api/bambuddy`
Optional Bambu Lab printer integration (status, queue, print log, camera,
controls) when `BAMBUDDY_URL`/`BAMBUDDY_API_KEY` are configured.

### `/api/health`, `/api/openapi.json`, `/api/docs`
Liveness, the OpenAPI document, and this guide.

## Examples

```bash
TOKEN=dpat_…; URL=https://dash.example.com/api

# What is offline right now?
curl -s -H "Authorization: Bearer $TOKEN" "$URL/machines" | jq '[.[] | select(.isOnline == false) | {name, site: .site.name, lastOnlineAt}]'

# Open maintenance, most urgent first
curl -s -H "Authorization: Bearer $TOKEN" "$URL/maintenance?status=submitted" | jq '.[] | {machine: .machine.name, priority, description}'

# Recent critical events
curl -s -H "Authorization: Bearer $TOKEN" "$URL/events?level=critical&limit=20"

# Open a maintenance request (operator token or better)
curl -s -X POST -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"machineId":"cm…","type":"repair","priority":"high","description":"Left knee actuator grinding"}' "$URL/maintenance"

# Move a machine to another site
curl -s -X PATCH -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"siteId":"cm…","note":"Season opening"}' "$URL/machines/cm…/site"
```

For an AI assistant, the MCP server in `mcp/` wraps the common calls as
tools; see `docs/AI.md`.
