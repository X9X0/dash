# Telemetry

Machines can report into Dash on their own: a heartbeat with system stats,
status and running hours, and events such as faults. Dash turns heartbeats
into online/offline state and uptime history, and turns error or critical
events into notifications and failure tickets.

Two ways to report:

- **The agent.** [`agent/dash-agent.py`](../agent/README.md) is a single
  standard-library Python 3 file for Linux boxes (Raspberry Pi OS, Ubuntu,
  Jetson). It collects CPU, memory, disk, load, temperatures, battery,
  addresses and the top processes, and can track running hours.
- **Direct integration.** The wire format below is small on purpose so a
  robot's own software, or a vendor's platform, can post reports without the
  agent. Anything that can make an HTTPS request with a bearer token can do it.

## Keys

Each machine has its own key (`dtk_…`). An admin issues it on the machine's
page (**Telemetry → Issue telemetry key**); it is shown once and only a hash
is stored. Rotating issues a new key and invalidates the old one; revoking
stops reports. Keys are not user tokens: they cannot call any other endpoint.

## Endpoints

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/api/telemetry/me` | Verify a key; returns the machine it belongs to |
| `POST` | `/api/telemetry` | Send a report |

Both take `Authorization: Bearer dtk_…`. Reports are rate limited per source
address (600/minute, enough for a NATed fleet) and capped at 16 KB of metrics
and 50 events per report.

## Report format

Every field is optional. An empty object `{}` is a valid heartbeat.

```json
{
  "status": "in_use",
  "hoursDelta": 0.0167,
  "hourMeter": 1234.5,
  "metrics": {
    "cpuPercent": 23.5,
    "memory": { "totalBytes": 8000000000, "usedBytes": 3100000000, "percent": 38.8 },
    "battery": { "percent": 81, "status": "Discharging" },
    "temperaturesC": { "cpu-thermal": 51.2 },
    "anything": "you like, up to 16 KB"
  },
  "events": [
    { "level": "critical", "code": "MOTOR_OVERTEMP", "message": "Left hip motor at 95C", "data": { "tempC": 95 } }
  ],
  "agent": { "name": "snowjay-bridge", "version": "0.3.1" },
  "timestamp": "2026-12-16T20:14:00Z"
}
```

| Field | Effect |
|-------|--------|
| (any report) | Heartbeat: `lastTelemetryAt` is set and the machine is **online**. Coming back online records an uptime event. |
| `status` | `available`, `in_use`, `maintenance` or `offline`. Applied only if it differs; logged in the status history with source `telemetry`. |
| `hoursDelta` | Hours of operation since the previous report (0–24). Added to the hour meter with an hour entry "Reported by telemetry". |
| `hourMeter` | Absolute meter reading. Only ever moves the meter **forward**; a lower reading is ignored. Ignored when `hoursDelta` is given. |
| `metrics` | Free-form JSON stored as the machine's latest snapshot and shown on its page. The keys the agent uses get friendly formatting; unknown keys are listed as-is. |
| `events` | See below. |
| `agent` | Displayed as `name/version`. |
| `timestamp` | Informational; the server uses its own clock. |

Response:

```json
{
  "ok": true,
  "machine": { "id": "…", "name": "Hugo", "status": "in_use", "hourMeter": 1234.52, "isOnline": true },
  "received": { "metrics": true, "events": 1, "hoursAdded": 0.02, "ticketsOpened": ["cm…"] },
  "serverTime": "2026-12-16T20:14:01.123Z"
}
```

Errors: `400` with `{ "error", "path" }` for invalid fields, `401` for a bad
or revoked key, `429` when rate limited.

## Events and failure tickets

An event is `{ level, code?, message, data? }` with level `info`, `warning`,
`error` or `critical`. Events are listed on the machine page and under
**Jobs & Logs → Events**, and operators can log them by hand too.

For `error` and `critical`:

- Every admin gets an in-app notification.
- Unless **Open ticket on failure** is off for the machine (edit form), a
  maintenance request of type **failure** is opened: priority `critical` for
  critical events, `high` for errors. A second fault with the same `code`
  within 24 hours attaches to the existing open ticket instead of opening
  another; once that ticket is resolved, the next occurrence opens a new one.

Use stable `code` values (`E42`, `MOTOR_OVERTEMP`, `CAMERA_LOST`) so repeated
faults group and so the Events feed can be searched.

## Online and offline

- Any report marks the machine online.
- No report for longer than the machine's **Offline after silence** setting
  (edit form, default 10 minutes) marks it offline, records an uptime event,
  notifies admins and, if configured, emails the offline alert recipients.
- For machines that are also ping-monitored and have an address, a fresh
  telemetry report counts as reachable, so a robot behind NAT or a firewall
  stays "online" even if ICMP is blocked.

## Shell examples

```bash
KEY=dtk_…; URL=https://dash.example.com

# Heartbeat with a couple of metrics
curl -s -X POST "$URL/api/telemetry" -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d '{"metrics":{"cpuPercent":12,"battery":{"percent":77}}}'

# Report a fault
curl -s -X POST "$URL/api/telemetry" -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d '{"events":[{"level":"error","code":"E42","message":"Gripper did not close"}]}'
```

## Machine-side API for events

Operators (and admins) can also record events from the UI or the user API:

```
GET  /api/machines/:id/events?level=error&limit=100
POST /api/machines/:id/events        { "level": "warning", "code": "FELL", "message": "Fell over at the entrance" }
GET  /api/events?level=critical&siteId=…
```
