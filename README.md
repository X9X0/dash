# Dash

**Self-hosted fleet dashboard for robots and 3D printers.** Track every machine's
status, condition, hours and uptime across one or many sites; let the machines
report in themselves; turn faults into tickets; schedule, claim and maintain;
and update the whole thing from the browser. One SQLite file, one Node process,
runs on anything from a Raspberry Pi to a VM.

## Quickstart

**Production (Linux with systemd), about five minutes:**

```bash
git clone https://github.com/X9X0/dash.git && cd dash
chmod +x scripts/*.sh
./scripts/deploy.sh            # add --nginx --domain=dash.example.com for a reverse proxy
```

Run it as the unprivileged user that should own the install (it calls `sudo`
itself where needed). It installs Node 20 if missing, creates `server/.env`
with a random secret, sets up the database, builds, and starts the `dash`
service on port 3001. Then open `http://<server>:3001`, register the first
account (it becomes admin), add your machines.

**Development:**

```bash
git clone https://github.com/X9X0/dash.git && cd dash
npm install
cp server/.env.example server/.env
npm run db:push && npm run db:seed     # seed creates admin@example.com / admin123 and sample machines
npm run dev                             # client http://localhost:5173, API http://localhost:3001
```

**After that:**

- Updates: **Settings → System → Update now** (or `./scripts/update.sh --reset`). See [docs/UPDATES.md](docs/UPDATES.md).
- Robots reporting in: issue a telemetry key on a machine's page and run the one-file [agent](agent/README.md), or post to the [documented format](docs/TELEMETRY.md).
- Several locations: add **Sites** and scope the UI to one. See [docs/SITES.md](docs/SITES.md).
- Backups: `./scripts/setup-backup.sh --daily`. See [Backup](#backup).
- Windows: see [Production Deployment (Windows)](#production-deployment-windows).

## Features

- **Machines**: status, condition, hour meter, claims with countdown, IPs and ping, custom fields per type, attachments, service records, status history, uptime history with online/offline alerts (in-app and email)
- **Sites**: machines live at a site and move between them with a logged history; the whole UI can be scoped to one site; per-site kiosk displays
- **Telemetry**: machines report heartbeat, status, hours, metrics and faults with a per-machine key; a tiny stdlib-only Python agent collects system stats; silent machines go offline automatically
- **Failures**: error/critical events notify admins and open failure tickets (one per fault code per day); operators log events by hand; a cross-fleet Events feed
- **Maintenance & service**: requests with priorities, work logs and photos; service records with parts, cost and attachments
- **Scheduling**: calendar reservations, jobs, claims
- **Kiosk**: public wall display, per site if wanted
- **Feedback**: any user requests features or reports bugs; admins triage and choose to forward to the Dash project, a fork, or nowhere
- **Fleet sharing & hub**: a customer instance can opt in to send a fleet summary to the vendor's Dash, which shows every reporting instance on one Fleet page. Off by default, previewable, revocable
- **Updates**: version and commit in the UI, notification when the repo has new commits, one-click update with backup, atomic build swap and restart
- **API for people and AI**: personal access tokens (read-only or not), OpenAPI 3.1 at `/api/openapi.json`, a Markdown guide at `/api/docs`, and an MCP server for Claude
- **Real-time**: Socket.IO pushes status, telemetry, events and notifications
- **Optional**: Bambu Lab printer integration via BamBuddy, Slack/email notifications, nginx + HTTPS

## Documentation

| Guide | What it covers |
|-------|----------------|
| [docs/UPDATES.md](docs/UPDATES.md) | Updating from the UI or shell, prerequisites, rollback |
| [docs/TELEMETRY.md](docs/TELEMETRY.md) | Telemetry keys, the report format, events and failure tickets, online/offline rules |
| [agent/README.md](agent/README.md) | Installing and configuring the telemetry agent |
| [docs/SITES.md](docs/SITES.md) | Multi-site setups, moving machines, site-scoped UI and kiosk |
| [docs/FEEDBACK.md](docs/FEEDBACK.md) | Feature requests and bug reports, triage, where forwarded items go |
| [docs/FLEET.md](docs/FLEET.md) | Fleet sharing from an instance to a hub, and running a hub |
| [docs/AI.md](docs/AI.md) | Using Dash from Claude and other assistants: tokens, OpenAPI, MCP |
| [docs/API.md](docs/API.md) | API guide (also served at `/api/docs`) |
| [scripts/README.md](scripts/README.md) | Deploy, update, backup and restore scripts |
| [CLAUDE.md](CLAUDE.md) | Codebase guide for coding agents and contributors |
| [CHANGELOG.md](CHANGELOG.md) | What changed in each release |

## Project Structure

```
dash/
├── client/        React + TypeScript + Vite + Tailwind front end
├── server/        Express + Prisma (SQLite) + Socket.IO API, background jobs, tests
├── agent/         dash-agent.py telemetry agent, systemd unit, installer
├── mcp/           Model Context Protocol server exposing the API as tools
├── scripts/       deploy.sh, update.sh, backup.sh, restore.sh, setup-backup.sh
├── nginx/         reverse proxy configs (HTTP and HTTPS template)
└── docs/          feature guides
```

## Tech Stack

- **Frontend**: React 18, TypeScript, Vite, Tailwind CSS, Radix UI, Zustand
- **Backend**: Node.js 20+, Express 5, TypeScript, Prisma ORM on SQLite, Socket.IO, Zod
- **Tests**: Vitest integration suite against the real app (`npm test`)
- **Agent**: Python 3 standard library only
- **Auth**: JWT sessions, personal access tokens, bcrypt

## Available Scripts

- `npm run dev` - Start both frontend and backend in development mode
- `npm run build` - Build for production
- `npm test` - Run the server integration tests
- `npm run typecheck` / `npm run lint` - Type-check both workspaces / lint the client
- `npm run db:push` - Push schema changes to database
- `npm run db:seed` - Seed database with sample data
- `npm run db:studio` - Open Prisma Studio

## API

Every feature is available over HTTP. Start at `GET /api/docs` (Markdown
guide) and `GET /api/openapi.json` (OpenAPI 3.1) on your instance, or read
[docs/API.md](docs/API.md). Authenticate with a session token or a personal
access token from **Settings → API tokens**.

---

## Installation & Deployment

### Development Setup

#### Prerequisites
- Node.js 20 or higher
- npm (comes with Node.js)
- Git

#### Steps

1. **Clone the repository**
   ```bash
   git clone <your-repo-url> dash
   cd dash
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Configure environment files**
   ```bash
   # Copy the example server environment file (the client needs no .env;
   # it uses relative URLs and reads no VITE_* variables)
   cp server/.env.example server/.env
   ```

4. **Initialize the database**
   ```bash
   npm run db:push
   npm run db:seed
   ```

5. **Start development servers**
   ```bash
   npm run dev
   ```

6. **Access the application**
   - Frontend: http://localhost:5173
   - Backend API: http://localhost:3001
   - Default login: `admin@example.com` / `admin123`

### Production Deployment (Linux)

For production deployment on Linux servers, use the automated deployment script:

1. **Clone and deploy**
   ```bash
   git clone <your-repo-url> dash
   cd dash
   chmod +x scripts/*.sh
   ./scripts/deploy.sh
   ```

   Run the script as the (unprivileged) user that should own the checkout and run the service — **not** as `sudo ./scripts/deploy.sh`. It calls `sudo` itself for the few system-level steps (package installs, the systemd unit, nginx); running the whole script as root would make the service and files root-owned.

   The deployment script will:
   - Install Node.js 20 LTS (if needed)
   - Install `libnss-resolve` and enable LLMNR in systemd-resolved (adds the `resolve` module to the `hosts:` line of `/etc/nsswitch.conf`) for local hostname lookups
   - Create data directories
   - Generate a secure `server/.env`
   - Install dependencies
   - Build client and server
   - Create and start systemd service

2. **Access the application**
   ```
   http://your-server-ip:3001
   ```

3. **Manage the service**
   ```bash
   sudo systemctl start dash      # Start
   sudo systemctl stop dash       # Stop
   sudo systemctl restart dash    # Restart
   sudo systemctl status dash     # View status
   journalctl -u dash -f          # View logs
   ```

### Production Deployment (Windows)

1. **Clone the repository**
   ```cmd
   git clone <your-repo-url> dash
   cd dash
   ```

2. **Install dependencies**
   ```cmd
   npm install
   ```

3. **Configure environment**
   ```cmd
   copy server\.env.example server\.env
   ```
   Edit `server\.env` and set a secure `JWT_SECRET` (the client needs no `.env`).

4. **Initialize database**
   ```cmd
   npm run db:push
   npm run db:seed
   ```

5. **Build for production**
   ```cmd
   npm run build
   ```

6. **Run the server**
   ```cmd
   cd server
   node dist/index.js
   ```

   For running as a Windows service, consider using [PM2](https://pm2.keymetrics.io/) or [NSSM](https://nssm.cc/).

### Updating an Existing Installation

Admins can update from the browser: **Settings → System → Update now** runs
`scripts/update.sh --unattended` (backup, pull, build into `dist.next`, swap,
restart) and shows progress and the log. From a shell:

```bash
./scripts/update.sh --reset       # production: discard local changes, follow origin
./scripts/update.sh               # interactive: prompts if there are local changes
./scripts/update.sh --help        # --stash, --branch <name>, --backup, --unattended
```

Windows or no systemd: `git pull && npm install && npm run db:push && npm run build`, then restart the server.

Details, prerequisites for the web-triggered restart, and rollback:
[docs/UPDATES.md](docs/UPDATES.md).

---

## Backup

Regular backups protect your data. Backups include the SQLite database, uploaded files, and configuration.

### What Gets Backed Up
- `data/dash.db` or `server/prisma/dev.db` - SQLite database
- `data/uploads/` (and legacy `server/uploads/` on Windows) - Uploaded files
- `server/.env` - Configuration (contains secrets; the archives are created with mode `600` on Linux — store them securely)

The archive layout is `dash_backup_<timestamp>/` containing `dash.db`, `uploads/`, `config/server.env` and `backup_info.json` (a `.tar.gz` on Linux, a `.zip` on Windows). `restore.sh` accepts either format.

### Windows Backup

**Using the batch script:**
```cmd
scripts\backup.bat
```

**Using PowerShell:**
```powershell
.\scripts\backup.ps1
```

Backups are saved to the `backups/` folder with timestamp: `dash_backup_YYYYMMDD_HHMMSS.zip`

**Manual backup** (stop the server first so the database copy is consistent):
```cmd
mkdir backups
powershell Compress-Archive -Path server\prisma\dev.db,data\uploads,server\.env -DestinationPath backups\manual_backup.zip
```

### Linux Backup

**Create a backup:**
```bash
./scripts/backup.sh
# Output: data/backups/dash_backup_20240123_120000.tar.gz
```

**Manual backup** (stop the service first, or use `sqlite3 data/dash.db ".backup snapshot.db"` for a consistent copy of a live database):
```bash
mkdir -p data/backups
tar -czf data/backups/dash_backup_$(date +%Y%m%d_%H%M%S).tar.gz \
    data/dash.db \
    data/uploads \
    server/.env
```

### Automated Daily Backups (Linux)

```bash
# Enable daily backups at 2 AM
./scripts/setup-backup.sh --daily

# With SSH transfer to remote server
./scripts/setup-backup.sh --daily --ssh user@backup-server:/backups/dash

# Check status
./scripts/setup-backup.sh --status

# Disable automated backups
./scripts/setup-backup.sh --disable
```

### Transferring Backups

```bash
# Linux to Linux (SCP)
scp data/backups/dash_backup_*.tar.gz user@newmachine:/path/to/dash/

# Windows to Linux (using PowerShell with SSH)
scp backups\dash_backup_*.zip user@linux-server:/path/to/dash/backups/
```

---

## Restore

### Windows Restore

1. **Stop the server** if running

2. **Extract the backup**
   ```powershell
   Expand-Archive -Path backups\dash_backup_YYYYMMDD_HHMMSS.zip -DestinationPath restore_temp
   ```
   The zip contains a `dash_backup_YYYYMMDD_HHMMSS\` folder with `dash.db`, `uploads\` and `config\server.env`.

3. **Copy files to their locations** (delete any stale `dev.db-journal` / `dev.db-wal` / `dev.db-shm` next to the database first)
   ```cmd
   copy restore_temp\dash_backup_YYYYMMDD_HHMMSS\dash.db server\prisma\dev.db
   xcopy restore_temp\dash_backup_YYYYMMDD_HHMMSS\uploads data\uploads /E /I /Y
   copy restore_temp\dash_backup_YYYYMMDD_HHMMSS\config\server.env server\.env
   ```
   Use `data\dash.db` instead of `server\prisma\dev.db` if your `DATABASE_URL` points there.

4. **Restart the server**
   ```cmd
   cd server
   node dist/index.js
   ```

### Linux Restore

**Using the restore script:**
```bash
./scripts/restore.sh data/backups/dash_backup_20240123_120000.tar.gz
```

**Restore without overwriting config:**
```bash
./scripts/restore.sh data/backups/dash_backup_20240123_120000.tar.gz --no-config
```

**Manual restore** (prefer `restore.sh`, which does all of this for you):
```bash
# Stop the service
sudo systemctl stop dash

# Extract to a temp dir — the archive root is dash_backup_<timestamp>/, so
# never extract it to / directly
tmp=$(mktemp -d)
tar -xzf data/backups/dash_backup_20240123_120000.tar.gz -C "$tmp"
src="$tmp"/dash_backup_*

# Remove stale SQLite sidecars, then copy the database and the uploads CONTENTS
rm -f data/dash.db-journal data/dash.db-wal data/dash.db-shm
cp "$src"/dash.db data/dash.db
mkdir -p data/uploads
cp -r "$src"/uploads/. data/uploads/
# optional: cp "$src"/config/server.env server/.env
rm -rf "$tmp"

# Restart service
sudo systemctl start dash
```

### Migrating to a New Server

1. **On the source machine:** Create a fresh backup
   ```bash
   ./scripts/backup.sh
   ```

2. **Transfer the backup** to the new server
   ```bash
   scp data/backups/dash_backup_*.tar.gz user@newserver:/tmp/
   ```

3. **On the new server:** Deploy and restore
   ```bash
   # Clone and deploy
   git clone <your-repo-url> dash
   cd dash
   chmod +x scripts/*.sh
   ./scripts/deploy.sh

   # Stop service and restore data
   sudo systemctl stop dash
   ./scripts/restore.sh /tmp/dash_backup_*.tar.gz
   sudo systemctl start dash
   ```

---

## Configuration Reference

### Server Environment Variables (`server/.env`)

| Variable | Description | Default |
|----------|-------------|---------|
| `PORT` | Server port | `3001` |
| `DATABASE_URL` | SQLite database path. Relative paths resolve against `server/prisma/`, so the default is `server/prisma/dev.db`; production uses an absolute path such as `file:/home/scap/dash/data/dash.db` | `file:./dev.db` |
| `JWT_SECRET` | Secret key for JWT tokens. Required in production; the server refuses to start with the placeholder value | (generate with `openssl rand -base64 32`) |
| `NODE_ENV` | Environment mode (`deploy.sh` sets `production`) | `development` |
| `DASH_DATA_DIR` | Data directory. Uploads are stored in `DASH_DATA_DIR/uploads`, which is what the backup scripts archive | `./data` (set by deploy/update scripts) |
| `UPLOADS_DIR` | Override the uploads directory | `DASH_DATA_DIR/uploads` |
| `CLIENT_URL` | Origin allowed for Socket.io CORS. Only needed when the client is served from a different origin than the API (e.g. the Vite dev server); behind nginx or the built-in static serving it is same-origin | `http://localhost:5173` |
| `TRUST_PROXY` | Express `trust proxy` setting, used to read the real client IP from `X-Forwarded-For`. The default trusts the local nginx; set e.g. `1` or a CIDR when a remote load balancer sits in front | `loopback` |
| `REGISTRATION_ROLE` | Role given to self-registered users (`viewer` or `operator`). The first user is always `admin` | `viewer` |
| `ALLOW_REGISTRATION` | Set to `false` to disable self sign-up (admins create accounts instead) | `true` |
| `SMTP_HOST` | Email server (optional) | - |
| `SMTP_PORT` | Email port (optional) | - |
| `SMTP_USER` | Email username (optional) | - |
| `SMTP_PASS` | Email password (optional) | - |
| `SMTP_REQUIRE_TLS` | Set to `true` to refuse sending unless the SMTP server offers STARTTLS | `false` |
| `SLACK_WEBHOOK_URL` | Slack notifications (optional) | - |
| `UPDATE_CHECK_HOURS` | How often the server fetches from origin to see whether new commits are available (admins are notified once per new commit). `0` disables the check | `6` |
| `WEB_UPDATES` | Set to `false` to remove "Update now" from Settings → System; updates then happen only via `scripts/update.sh` | `true` |
| `UPSTREAM_REPO` | GitHub `owner/repo` that admin-forwarded feedback is filed against | `X9X0/dash` |
| `GITHUB_TOKEN` | Optional. With it, "Forward upstream" creates the issue from the server; without it, the admin's browser opens a pre-filled new-issue page instead | - |

### Client Environment Variables

None. The client uses relative URLs (`/api/...`, Socket.io on `/`) and reads no `VITE_*` variables, so it needs no `client/.env`. In development Vite proxies API and socket requests to the server on port 3001; in production the Express server serves the built client and the API from the same origin (optionally behind nginx).

---

## Troubleshooting

### Service won't start (Linux)
```bash
# Check logs
journalctl -u dash -n 100

# Check if port is in use
sudo lsof -i :3001

# Try running manually
cd /path/to/dash
node server/dist/index.js
```

### Database issues
```bash
# Reset database (WARNING: deletes all data). There are no Prisma migrations
# in this project; the schema is applied with `prisma db push`.
sudo systemctl stop dash                       # production only
rm -f data/dash.db data/dash.db-journal        # production: data/dash.db
                                               # development: server/prisma/dev.db
cd server
npx prisma db push
npx prisma db seed
```

### Permission issues (Linux)
```bash
sudo chown -R $USER:$USER /path/to/dash
```

### Port already in use
```bash
# Find process using port
# Linux:
lsof -i :3001
# Windows:
netstat -ano | findstr :3001

# Kill process (Linux)
kill -9 <PID>
# Kill process (Windows)
taskkill /PID <PID> /F
```

---

## Additional Resources

- **Feature guides:** [docs/](docs/) (updates, telemetry, sites, feedback, fleet sharing, AI, API)
- **Deployment scripts:** [scripts/README.md](scripts/README.md)
- **Telemetry agent:** [agent/README.md](agent/README.md)
- **MCP server for Claude:** [mcp/README.md](mcp/README.md)
- **Database schema:** [server/prisma/schema.prisma](server/prisma/schema.prisma)
- **Server configuration reference:** [server/.env.example](server/.env.example)
- **For contributors and coding agents:** [CLAUDE.md](CLAUDE.md)
