# Fleet sharing and the hub

Every company runs its **own** Dash. Nothing is shared between companies, and
nothing leaves an instance unless its admin turns sharing on. Fleet sharing
exists for one relationship: a customer instance choosing to show its fleet's
state to the organisation that supports those machines (the **hub**), for
example the robot vendor during a long-running pilot.

```
 Customer A's Dash ──report──▶
 Customer B's Dash ──report──▶   Vendor's Dash (hub)  →  Fleet page
 Customer C's Dash  (off)
```

Reports are pushed by the customer instance; the hub never connects to it.
A customer can pause or stop at any time, and the hub admin can disable or
remove an instance at any time.

## What a report contains

Built by the reporting instance from its own database and shown verbatim
under **Settings → Sharing → Show what would be sent**:

- Instance: the name you chose, Dash version and commit, the list of sites.
- Summary: machine count, counts by status and by condition, online/offline/
  unknown, open maintenance requests by priority, error/critical events in
  the last 7 days.
- Optionally, per machine: name, type, model, site, status, condition,
  online state, hour meter, last online / last telemetry time, open ticket
  count. Turn **Include the machine list** off to send totals only.

It never contains users, emails, notes, addresses, IP addresses, keys,
attachments, maintenance text or telemetry metrics.

## Setting it up

**On the hub (vendor side)**

1. Open **Fleet** in the sidebar (admins) and click **Register instance**.
2. Name the customer and copy the token (`dhub_…`). It is shown once.
3. Give the customer's admin the hub URL and the token.

**On the customer instance**

1. **Settings → Sharing**: paste the hub URL and token, name the instance,
   pick the interval (5–1440 minutes, default 60) and whether to include the
   machine list. Save.
2. Click **Show what would be sent** and read it.
3. Turn the switch on. **Send now** sends immediately; the job then reports on
   the interval. The card shows the last success, or the hub's error.

Turning the switch off stops reports immediately. Clearing the token or
removing the instance on the hub has the same effect.

## Hub API

| Method | Path | Who | Purpose |
|--------|------|-----|---------|
| `POST` | `/api/hub/report` | remote instance (`Bearer dhub_…`) | Deliver a report |
| `GET` | `/api/hub/instances` | hub admin | List instances with their latest summary |
| `GET` | `/api/hub/instances/:id` | hub admin | Full latest report |
| `POST` | `/api/hub/instances` | hub admin (session) | Register; returns the token once |
| `PATCH` | `/api/hub/instances/:id` | hub admin (session) | Rename, notes, enable/disable |
| `POST` | `/api/hub/instances/:id/rotate-token` | hub admin (session) | New token; old one stops working |
| `DELETE` | `/api/hub/instances/:id` | hub admin (session) | Remove instance and its report |

Reports are validated loosely (schema number, instance block, summary with a
machine count) so a newer remote can send fields an older hub does not know.
Disabled instances get `403`; unknown tokens `401`; reports over 2 MB `413`.

## Reporter API

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/api/fleet/settings` | Settings (token masked) and last-send status |
| `PUT` | `/api/fleet/settings` | Change settings; session required, not a personal access token |
| `GET` | `/api/fleet/preview` | The exact report that would be sent |
| `POST` | `/api/fleet/send` | Send now; `200` on success, `502` with the hub's answer otherwise |

## Running a hub

Any Dash instance is a hub as soon as an admin registers an instance on the
Fleet page; there is nothing to enable. The hub's own machines and its
remote instances are separate: the Fleet page shows only remote instances.
