#!/bin/bash
set -euo pipefail

# =============================================================================
# End-to-end test of scripts/update.sh --unattended, the path the web UI runs.
#
# Builds a throwaway "origin" from the current HEAD plus one extra commit,
# clones it one commit behind, installs, builds once (so a previous build
# exists), then runs update.sh --unattended and checks:
#   - the state file ends in status "success" with from/to commits
#   - HEAD moved to the new commit
#   - server/dist and client/dist were swapped in and dist.prev kept
#   - a backup archive was created before the schema push
#
# Needs: git, node/npm (network for npm install unless the cache is warm),
# python3 (to read JSON). No systemd required: the restart step is skipped
# with a warning when no dash.service exists, exactly as on a dev box.
#
# Usage: scripts/tests/update-e2e.sh [work dir]    (default: a temp dir)
# =============================================================================

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WORK="${1:-$(mktemp -d)}"
ORIGIN="$WORK/origin.git"
APP="$WORK/app"

log() { echo "== $*"; }
fail() { echo "FAIL: $*" >&2; exit 1; }

rm -rf "$ORIGIN" "$APP"
mkdir -p "$WORK"

log "bare origin from HEAD ($(git -C "$REPO" rev-parse --short HEAD))"
git clone -q --bare "$REPO" "$ORIGIN"

log "clone app at HEAD, then push one extra commit to origin"
git clone -q "$ORIGIN" "$APP"
OLD="$(git -C "$APP" rev-parse HEAD)"
(
  cd "$APP"
  echo "update-e2e marker $(date -Iseconds)" >> TODO.md
  git -c user.email=e2e@test -c user.name=e2e commit -qam "e2e: marker commit"
  git push -q origin HEAD
  git reset -q --hard "$OLD"
)
NEW="$(git -C "$ORIGIN" rev-parse HEAD)"
[ "$OLD" != "$NEW" ] || fail "origin did not advance"

log "configure app (server/.env, data dir)"
mkdir -p "$APP/data"
cat > "$APP/server/.env" <<ENV
DATABASE_URL=file:$APP/data/dash.db
DASH_DATA_DIR=$APP/data
JWT_SECRET=e2e-secret-0123456789abcdef
UPDATE_CHECK_HOURS=0
ENV

log "npm install + db push + initial build (so a previous build exists)"
(cd "$APP" && npm install --no-audit --no-fund >/dev/null 2>&1)
(cd "$APP/server" && npx prisma generate >/dev/null 2>&1 && npx prisma db push --skip-generate >/dev/null 2>&1)
(cd "$APP" && npm run build >/dev/null 2>&1)
[ -d "$APP/server/dist" ] && [ -d "$APP/client/dist" ] || fail "initial build missing"

log "run update.sh --unattended"
START=$(date +%s)
(cd "$APP" && NO_COLOR=1 DASH_UPDATE_TRIGGERED_BY="update-e2e" bash scripts/update.sh --unattended > "$WORK/update.log" 2>&1) || {
  tail -40 "$WORK/update.log"
  fail "update.sh exited non-zero"
}
echo "   took $(( $(date +%s) - START ))s"

log "assertions"
STATE="$APP/data/update-state.json"
[ -f "$STATE" ] || fail "no state file"
python3 - "$STATE" "$OLD" "$NEW" <<'PY'
import json, sys
state = json.load(open(sys.argv[1]))
old, new = sys.argv[2], sys.argv[3]
assert state["status"] == "success", state
assert state["fromCommit"] == old, (state["fromCommit"], old)
assert state["toCommit"] == new, (state["toCommit"], new)
assert state["step"] == "Done", state["step"]
assert state["triggeredBy"] == "update-e2e"
assert state["backupFile"] and state["backupFile"].endswith(".tar.gz"), state["backupFile"]
assert state["restarted"] is False  # no systemd unit in the test environment
assert state["error"] is None
print("   state file OK")
PY
[ "$(git -C "$APP" rev-parse HEAD)" = "$NEW" ] || fail "HEAD did not move to $NEW"
[ -d "$APP/server/dist" ] && [ -d "$APP/client/dist" ] || fail "new build missing"
[ -d "$APP/server/dist.prev" ] && [ -d "$APP/client/dist.prev" ] || fail "previous build not kept"
[ ! -d "$APP/server/dist.next" ] && [ ! -d "$APP/client/dist.next" ] || fail "dist.next left behind"
grep -q "update-e2e marker" "$APP/TODO.md" || fail "new commit content not in working tree"
ls "$APP"/data/backups/dash_backup_*.tar.gz >/dev/null 2>&1 || fail "no backup archive"
grep -q "Dash systemd service not found" "$WORK/update.log" || fail "expected the no-service warning in the log"
echo "   HEAD, builds, backup and log OK"

log "PASS (work dir: $WORK)"
