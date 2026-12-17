# Updates

Dash is installed from a git checkout, so updating means pulling the new
commit, installing dependencies, applying schema changes, rebuilding and
restarting. Three ways to do that, from most to least automatic.

## From the web UI (Linux installs)

The server compares its checkout with `origin/<branch>` every
`UPDATE_CHECK_HOURS` (default 6) and notifies admins once per new upstream
commit. **Settings → System** shows the installed version and commit, the
pending commits, and **Update now**, which runs `scripts/update.sh --unattended`
on the server:

1. Back up the database and uploads (`scripts/backup.sh`).
2. Fetch and hard-reset the checkout to `origin/<branch>`. Local edits to
   tracked files are discarded, exactly like `--reset`.
3. `npm install`, `prisma generate`, `prisma db push`. The push is
   non-interactive and refuses destructive schema changes, so an update that
   would lose data fails instead of dropping rows.
4. Build server and client into `dist.next` and swap them in only when both
   succeeded. The previous build stays in `dist.prev` for a manual rollback.
   The running server keeps serving the old `client/dist` during the build.
5. Restart the `dash` service.

Progress and the script's log are shown live; after the restart the page
reconnects and offers a reload. The outcome is also written to
`<data dir>/update-state.json`, so the last result is visible even for
updates run from a shell.

### Prerequisites for the restart

When the service user launches the script, two one-time things let the
final restart work without a terminal:

- `KillMode=process` in `dash.service`, so `systemctl restart dash` stops
  only the node process and not the update script it launched.
- `/etc/sudoers.d/dash-update`, allowing the service user to run exactly
  `systemctl restart dash` without a password.

`scripts/deploy.sh` sets both up on new installs. On an existing install,
run `./scripts/update.sh` once from a shell and it adds them. Until then,
**Update now** builds the new version and tells you to restart by hand.

Set `WEB_UPDATES=false` in `server/.env` to keep updates shell-only (the
check and notification still work). Installs that are not a git checkout,
or not on Linux, see manual instructions instead of the button.

## From a shell (Linux)

```bash
./scripts/update.sh            # prompts if there are local changes
./scripts/update.sh --reset    # production: discard local changes, follow origin
./scripts/update.sh --backup   # back up before touching the database
./scripts/update.sh --branch beta
```

## Manually (Windows or no systemd)

```bash
git pull
npm install
npm run db:push
npm run build
# restart the server
```

## Rollback

The previous build is in `server/dist.prev` and `client/dist.prev`. To go
back to it:

```bash
sudo systemctl stop dash
git checkout <previous-commit>
mv server/dist server/dist.failed && mv server/dist.prev server/dist
mv client/dist client/dist.failed && mv client/dist.prev client/dist
sudo systemctl start dash
```

Restore the database from the backup taken before the update if the schema
changed (`scripts/restore.sh <archive>`).

## API

| Method | Path | Who |
|--------|------|-----|
| `GET` | `/api/system/version` | any user |
| `GET` | `/api/system/update-check?refresh=true` | admin |
| `GET` | `/api/system/update/status` | admin |
| `POST` | `/api/system/update` | admin |
