# dash-mcp

A [Model Context Protocol](https://modelcontextprotocol.io) server that gives
an AI assistant (Claude Desktop, Claude Code, or any MCP client) tools to
work with a running Dash instance through its API.

## Setup

1. In Dash, create a personal access token: **Settings → API tokens**.
   Read-only is enough for questions; read-write lets the assistant open
   maintenance requests, log events and move machines.
2. Build once from the repository root: `npm install && npm run build --workspace=mcp`.
3. Register the server.

**Claude Code**

```bash
claude mcp add dash -e DASH_URL=https://dash.example.com -e DASH_TOKEN=dpat_… -- node /path/to/dash/mcp/dist/index.js
```

**Claude Desktop** (`claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "dash": {
      "command": "node",
      "args": ["/path/to/dash/mcp/dist/index.js"],
      "env": { "DASH_URL": "https://dash.example.com", "DASH_TOKEN": "dpat_…" }
    }
  }
}
```

## Tools

| Tool | Needs | Does |
|------|-------|------|
| `list_machines` | viewer | Machines with status, condition, online state, site, hours, claim; filters for site/status/online |
| `get_machine` | viewer | One machine by id or name: telemetry metrics, recent events, uptime, open maintenance |
| `list_sites` | viewer | Sites with machine counts |
| `move_machine` | operator | Move a machine to a site (logged) |
| `list_maintenance` | viewer | Requests, most urgent first; filter by status/priority/machine |
| `create_maintenance_request` | operator | Open a request |
| `update_maintenance_status` | operator | Change status, optionally adding a work-log note |
| `log_machine_event` | operator | Record info/warning/error/critical; faults may open tickets |
| `list_events` | viewer | Cross-machine event feed |
| `get_system_status` | viewer (update check: admin) | Version, commit, update availability |
| `submit_feedback` | viewer | File a feature request or bug report with the instance's admins |
| `list_feedback` | viewer (all items: admin) | Feedback items |
| `get_fleet_overview` | admin | Hub view of reporting instances |

Resources: `dash://docs` (API guide) and `dash://openapi`. Prompt:
`fleet_status_summary`.

Machines can be referred to by id or by name (`"Hugo"`); ambiguous names
return the candidates. Errors come back as tool errors with the API's
message and a hint when the token is read-only or lacks the role.

## Security

The server does only what the token's owner may do, over HTTPS to the
instance you name. It cannot create tokens, change instance settings or
enable fleet sharing: those endpoints refuse personal access tokens.
