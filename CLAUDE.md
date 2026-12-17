# Dash: guide for coding agents

Dash is a self-hosted dashboard for fleets of robots and 3D printers:
machines, sites, reservations, maintenance, telemetry, failures, feedback,
and over-the-air updates. This file is read by Claude Code and similar
agents; `docs/AI.md` covers talking to a *running* instance.

## Layout

```
client/   React 18 + TypeScript + Vite + Tailwind (shadcn-style components in src/components/common)
server/   Express 5 + TypeScript (ESM) + Prisma (SQLite) + Socket.IO
  src/app.ts        builds the app without listening (used by tests)
  src/index.ts      production entry: listens, starts background jobs, handles shutdown
  src/routes/       one router per resource; mounted in app.ts
  src/lib/          shared logic (auth tokens, telemetry keys, events policy, fleet report, updater, settings)
  src/jobs/         timers (uptime/telemetry staleness, claim expiry, auto hours, update check, fleet report)
  src/openapi.ts    the API description; a test fails if a route is missing from it
  prisma/schema.prisma   the schema (no migrations; `prisma db push`)
  test/             vitest integration tests against the real app and a per-file SQLite copy
agent/    stdlib-only Python telemetry agent + systemd unit + installer
mcp/      Model Context Protocol server exposing the API as tools
scripts/  deploy.sh, update.sh (--unattended is what the web UI runs), backup/restore
docs/     feature guides; docs/API.md is served at /api/docs
```

## Commands

```bash
npm install                 # workspaces: client, server, mcp
npm run dev                 # client :5173 (proxies /api), server :3001
npm run typecheck           # both workspaces
npm run lint                # client eslint (warnings are tolerated, errors are not)
npm test                    # server integration suite (vitest)
npm run build               # client then server
cd server && npx prisma generate && npx prisma db push   # after schema changes
```

Node 20+ is the target; the test suite also runs on 18.

## Conventions that matter

- **Routes**: `router.<method>('/path', authenticate, requireX, async (req: AuthRequest, res) => { try { zod.parse; prisma; res.json } catch { 400 on ZodError, 404 on isNotFoundError/isForeignKeyError, else log + 500 } })`. Keep that shape.
- **Auth middleware**: `authenticate` accepts session JWTs and personal access tokens (`dpat_`); `requireOperator`/`requireAdmin` for roles; `requireSession` for actions a token must never do (minting tokens, instance settings, fleet sharing). Machine telemetry keys (`dtk_`) and hub tokens (`dhub_`) have their own middlewares and never reach user routes.
- **Secrets never leave the database**: key/token hashes are omitted globally in `lib/prisma.ts`; plaintext keys are returned exactly once on creation.
- **Add a route → add it to `server/src/openapi.ts`** (and to `docs/API.md` if it is a new resource). `test/openapi.test.ts` enforces both.
- **Side effects go through helpers**: notifications via `lib/notify.ts` (`notifyAdmins`, `notifyUsers`); events and failure tickets via `lib/events.ts`; socket emits use the `io` on `req.app`.
- **Client**: pages in `src/pages`, API calls in `src/services`, zustand stores in `src/store`, types in `src/types/index.ts`. Scope lists to the selected site with `useSiteFilter()`. Dialogs use Radix `Dialog`/`AlertDialog` with the existing class strings. Lint rule `react-hooks/purity`: no `Date.now()` in render; capture it in state.
- **Scripts** must stay idempotent and safe to run unattended; `update.sh` writes `<data dir>/update-state.json` that the UI reads.

## Testing

Each `server/test/*.test.ts` boots the real app on an ephemeral port with its
own copy of a schema-complete SQLite template (see `test/setup.ts`). Use the
helpers (`useServer`, `registerAdmin`, `createUser`, `createMachine`) and
plain `fetch` through `s.get/post/patch/put/delete`. Tests are the executable
spec: when behaviour changes, change the test in the same commit. The Python
agent is exercised for real in `test/agent.test.ts`; the end-to-end update
flow is exercised by `scripts/tests/update-e2e.sh` (slow, needs npm).

## Things not to do

- Do not send anything from an instance to the network except: the hub
  report when fleet sharing is enabled, the GitHub issue when an admin
  forwards feedback, the update check against `origin`, and configured
  SMTP/Slack/BamBuddy. Nothing else phones home.
- Do not weaken per-company isolation: an instance never sees another's data.
- Do not store plaintext keys or tokens, and do not log them.
