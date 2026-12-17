# Changelog

All notable changes to Dash. Versions follow [semver](https://semver.org):
new features bump the minor version, fixes the patch.

## 1.1.0 — 2026-12-16

A release about running fleets at scale: several sites, machines that report
in by themselves, failures that become tickets, updates from the browser, and
an API that people and AI assistants can both use. Everything is backward
compatible; `prisma db push` (run by the update script) adds the new tables
and columns.

### Added
- **Over-the-air updates.** Version and commit in the UI; admins are
  notified when the repository has new commits; **Settings → System → Update
  now** runs a backed-up, atomic update and restart. `scripts/update.sh`
  gained `--unattended`, `--backup`, a state file and a `dist.next`/`dist.prev`
  build swap; `deploy.sh` sets the two restart prerequisites.
- **Feedback.** Any user requests features or reports bugs; admins triage,
  keep internal notes and forward upstream with a privacy-safe issue body.
  A destination switch sends forwarded items to the Dash project, a fork, or
  keeps them local.
- **Sites.** Machines belong to a site and move between them with a logged
  history; a sidebar selector scopes every page; `/?site=` for per-site
  kiosks.
- **Telemetry.** Per-machine keys, `POST /api/telemetry` (heartbeat, status,
  hours, metrics, events), a one-file Python agent with systemd unit and
  installer, telemetry-aware online/offline detection.
- **Machine events and failure tickets.** Events from telemetry or operators;
  error/critical events notify admins and open `failure` maintenance requests
  (one per fault code per day, per-machine opt-out); Events tab on Jobs & Logs.
- **Personal access tokens.** Read-only or read-write tokens for scripts and
  assistants, managed under Settings → API tokens.
- **Fleet sharing and hub.** A customer instance can opt in to report a fleet
  summary to a vendor's Dash; the vendor's Fleet page shows every reporting
  instance. Off by default, previewable, revocable, never includes personal
  data.
- **API description.** OpenAPI 3.1 at `/api/openapi.json`, Markdown guide at
  `/api/docs`, enforced by a test.
- **MCP server** (`mcp/`) exposing the API as tools for Claude and other
  assistants; `CLAUDE.md` for coding agents.
- **Integration test suite** (`npm test`, 51 tests across 14 files) plus an
  end-to-end test of the update script.

### Changed
- `MaintenanceRequest.userId` is optional (tickets opened by telemetry have
  no user); deleting a user keeps their requests.
- Maintenance type `failure` added.
- `UPSTREAM_REPO` now only seeds the feedback destination switch.
- Key and token hashes are omitted from every Prisma result by default.

### Fixed
- Building in place used to blank the live front end for the whole build and
  could leave a broken `dist` behind after a failed build.
- The machines route's cache sweeper kept processes alive.

## 1.0.0

Initial release: machines, reservations, maintenance, service records, jobs,
kiosk, users and roles, uptime monitoring with alerts, BamBuddy integration,
deploy/backup/restore scripts.
