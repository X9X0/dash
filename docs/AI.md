# Working with Dash from an AI assistant

Dash is built to be understood and operated by AI assistants as well as
people, both the codebase and a running instance.

## The codebase

[`CLAUDE.md`](../CLAUDE.md) at the repository root describes the layout,
conventions, commands and testing approach for coding agents (Claude Code and
others read it automatically). The server integration tests in `server/test`
are the executable specification of the API.

## A running instance

Three things make a deployed Dash usable by an assistant:

1. **Personal access tokens.** Settings → API tokens. A token acts as its
   owner with the owner's role; make it read-only unless the assistant must
   change things. Send it as `Authorization: Bearer dpat_…`.
2. **The API description.** `GET /api/docs` returns [`docs/API.md`](API.md)
   as Markdown, written to be read by people and language models, and
   `GET /api/openapi.json` returns an OpenAPI 3.1 document generated from the
   same source of truth as the routes (a test fails if they drift).
3. **The MCP server.** [`mcp/`](../mcp/README.md) is a Model Context Protocol
   server that wraps the API as tools (list machines, read a machine's state
   and events, open a maintenance request, log an event, list sites, check
   for updates, submit or triage feedback). Point Claude Desktop or Claude
   Code at it with the instance URL and a token.

### Claude Code

```bash
claude mcp add dash -e DASH_URL=https://dash.example.com -e DASH_TOKEN=dpat_… -- node /path/to/dash/mcp/dist/index.js
```

### Claude Desktop (`claude_desktop_config.json`)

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

### Plain HTTP

```bash
curl -s -H "Authorization: Bearer dpat_…" https://dash.example.com/api/machines | jq '.[] | {name, status, isOnline}'
```

## What an assistant can safely do

With a read-only token: answer questions about fleet state, uptime, open
maintenance, recent failures, who has what claimed, and when the last
telemetry arrived; draft maintenance updates or feedback for a person to
submit.

With a read-write token: everything the owning user may do, including
opening maintenance requests, logging events, moving machines between sites
and triaging feedback. Token management, instance settings and fleet
sharing always require a logged-in session, never a token, so an assistant
cannot escalate its own access or change what leaves the instance.
