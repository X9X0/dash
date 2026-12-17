#!/bin/bash
set -e

# =============================================================================
# Dash - Update Script
# Pull latest changes from git and rebuild
#
# Usage: ./update.sh [OPTIONS]
#   --reset           Discard all local changes and reset to origin (production mode)
#   --stash           Automatically stash changes without prompting
#   --branch <name>   Check out and update to the given branch (default: current)
#   --backup          Run scripts/backup.sh before touching the database
#   --unattended      Non-interactive mode used by the web UI ("Update now"):
#                     implies --reset and --backup, never prompts, skips steps
#                     that need an interactive sudo, and records progress in
#                     $DASH_DATA_DIR/update-state.json
#   --help            Show this help message
#
# Progress is always recorded in <data dir>/update-state.json so the System tab
# in the web UI can show the outcome of the last update, however it was started.
# =============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
DATA_DIR="${DASH_DATA_DIR:-$PROJECT_DIR/data}"
STATE_FILE="$DATA_DIR/update-state.json"

# Colors only on a terminal. The web updater captures this output to a log
# file; NO_COLOR is the conventional opt-out.
if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then
    RED='\033[0;31m'
    GREEN='\033[0;32m'
    YELLOW='\033[1;33m'
    BLUE='\033[0;34m'
    NC='\033[0m'
else
    RED=''; GREEN=''; YELLOW=''; BLUE=''; NC=''
fi

log_info() { echo -e "${BLUE}[INFO]${NC} $1"; }
log_success() { echo -e "${GREEN}[OK]${NC} $1"; }
log_warn() { echo -e "${YELLOW}[WARN]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; }

# Parse arguments
AUTO_RESET=0
AUTO_STASH=0
DO_BACKUP=0
UNATTENDED=0
TARGET_BRANCH=""
while [ $# -gt 0 ]; do
    case $1 in
        --reset)
            AUTO_RESET=1
            ;;
        --stash)
            AUTO_STASH=1
            ;;
        --backup)
            DO_BACKUP=1
            ;;
        --unattended)
            UNATTENDED=1
            AUTO_RESET=1
            DO_BACKUP=1
            ;;
        --branch)
            TARGET_BRANCH="$2"
            if [ -z "$TARGET_BRANCH" ]; then
                echo "Error: --branch requires a branch name" >&2
                exit 1
            fi
            shift
            ;;
        --help)
            echo "Usage: ./update.sh [OPTIONS]"
            echo ""
            echo "Options:"
            echo "  --reset           Discard all local changes and reset to origin (production mode)"
            echo "  --stash           Automatically stash changes without prompting"
            echo "  --branch <name>   Check out and update to the given branch (default: current)"
            echo "  --backup          Run scripts/backup.sh before updating the database schema"
            echo "  --unattended      Non-interactive mode used by the web UI (implies --reset --backup)"
            echo "  --help            Show this help message"
            exit 0
            ;;
    esac
    shift
done

# Check if running as root
if [ "$EUID" -eq 0 ]; then
    SUDO=""
else
    SUDO="sudo"
fi

cd "$PROJECT_DIR"

# =============================================================================
# Progress state (read by GET /api/system/update/status)
# =============================================================================
UPDATE_STATUS="running"
UPDATE_STEP="Starting"
UPDATE_ERROR=""
FROM_COMMIT="$(git rev-parse HEAD 2>/dev/null || true)"
TO_COMMIT=""
BACKUP_FILE=""
RESTARTED="false"
STARTED_AT="$(date -Iseconds)"
TRIGGERED_BY="${DASH_UPDATE_TRIGGERED_BY:-shell}"

json_escape() {
    local s="$1"
    s="${s//\\/\\\\}"
    s="${s//\"/\\\"}"
    s="${s//$'\n'/\\n}"
    s="${s//$'\r'/}"
    s="${s//$'\t'/\\t}"
    printf '%s' "$s"
}

json_string_or_null() {
    if [ -n "$1" ]; then printf '"%s"' "$(json_escape "$1")"; else printf 'null'; fi
}

write_state() {
    mkdir -p "$DATA_DIR" 2>/dev/null || return 0
    local finished=""
    case "$UPDATE_STATUS" in
        success|failed) finished="$(date -Iseconds)" ;;
    esac
    cat > "$STATE_FILE.tmp" << EOF_STATE
{
  "status": "$UPDATE_STATUS",
  "step": "$(json_escape "$UPDATE_STEP")",
  "pid": $$,
  "triggeredBy": "$(json_escape "$TRIGGERED_BY")",
  "startedAt": "$STARTED_AT",
  "finishedAt": $(json_string_or_null "$finished"),
  "fromCommit": $(json_string_or_null "$FROM_COMMIT"),
  "toCommit": $(json_string_or_null "$TO_COMMIT"),
  "backupFile": $(json_string_or_null "$BACKUP_FILE"),
  "restarted": $RESTARTED,
  "error": $(json_string_or_null "$UPDATE_ERROR")
}
EOF_STATE
    mv -f "$STATE_FILE.tmp" "$STATE_FILE" 2>/dev/null || true
}

step() {
    UPDATE_STEP="$1"
    write_state
    log_info "$1..."
}

fail() {
    UPDATE_ERROR="$1"
    log_error "$1"
    exit 1
}

on_exit() {
    local code=$?
    case "$UPDATE_STATUS" in
        running)
            if [ $code -eq 0 ]; then
                UPDATE_STATUS="success"
                UPDATE_STEP="Done"
            else
                UPDATE_STATUS="failed"
                [ -z "$UPDATE_ERROR" ] && UPDATE_ERROR="Failed during: $UPDATE_STEP (exit code $code)"
            fi
            write_state
            ;;
        restarting)
            # Killed by the service restart we asked for (unit without
            # KillMode=process). The new build is already in place; the server
            # infers success when it comes back up, so leave the state alone.
            ;;
    esac
}
trap on_exit EXIT

echo ""
echo -e "${BLUE}=========================================${NC}"
echo -e "${BLUE}  Dash - Update Script${NC}"
echo -e "${BLUE}=========================================${NC}"
echo ""
[ "$UNATTENDED" -eq 1 ] && log_info "Unattended mode (started by: $TRIGGERED_BY)"
write_state

# Clean up TypeScript incremental build info (untracked, safe to delete).
# Restricted to client/ and server/ and skips node_modules so the walk is cheap.
find "$PROJECT_DIR/client" "$PROJECT_DIR/server" \
    -path '*/node_modules' -prune -o -name '*.tsbuildinfo' -type f -print0 2>/dev/null \
    | xargs -0 -r rm -f
# Leftovers from an interrupted build (see build_all)
rm -rf "$PROJECT_DIR/server/dist.next" "$PROJECT_DIR/client/dist.next"

# Discard local changes and move to the exact state of origin/<branch>.
# Fetch FIRST so a network failure leaves the working tree untouched, then hard
# reset (which also handles a diverged local branch that `pull --ff-only`
# would refuse). The later `git pull` is skipped when this ran.
reset_to_origin() {
    step "Fetching from origin"
    git fetch origin || fail "git fetch failed. Nothing was changed."

    local CURRENT_BRANCH
    CURRENT_BRANCH=$(git rev-parse --abbrev-ref HEAD)
    local BRANCH="${TARGET_BRANCH:-$CURRENT_BRANCH}"

    if ! git rev-parse --verify -q "origin/$BRANCH" > /dev/null; then
        fail "Branch '$BRANCH' does not exist on origin. Nothing was changed."
    fi

    if [ "$CURRENT_BRANCH" != "$BRANCH" ]; then
        log_info "Switching to branch '$BRANCH'..."
        git checkout -f -B "$BRANCH" "origin/$BRANCH"
    fi

    log_info "Resetting to origin/$BRANCH..."
    git reset --hard "origin/$BRANCH"
    git clean -fd -e uploads -e scripts/backup-cron.sh -e server/dist.prev -e client/dist.prev
    RESET_DONE=1
    log_success "Local changes discarded; now at origin/$BRANCH"
}

RESET_DONE=0

# Check for uncommitted changes (excluding untracked files we don't care about)
step "Checking working tree"
MODIFIED_FILES=$(git status --porcelain | grep -v "^??" | head -20 || true)
UNTRACKED_FILES=$(git status --porcelain | grep "^??" | head -20 || true)

if [ "$AUTO_RESET" -eq 1 ]; then
    log_info "Resetting to origin (--reset flag)..."
    reset_to_origin
elif [ -n "$MODIFIED_FILES" ] || [ -n "$UNTRACKED_FILES" ]; then
    if [ -n "$MODIFIED_FILES" ]; then
        log_warn "You have modified files:"
        echo "$MODIFIED_FILES"
        echo ""
    fi
    if [ -n "$UNTRACKED_FILES" ]; then
        log_warn "You have untracked files:"
        echo "$UNTRACKED_FILES"
        echo ""
    fi

    if [ "$AUTO_STASH" -eq 1 ]; then
        log_info "Stashing changes (--stash flag)..."
        git stash --include-untracked
        STASHED=1
        log_success "Changes stashed"
    else
        echo "Options:"
        echo "  [s] Stash changes (can restore later with 'git stash pop')"
        echo "  [r] Reset to origin (DISCARD all local changes)"
        echo "  [c] Cancel update"
        echo ""
        read -p "Choose an option [s/r/c]: " -n 1 -r
        echo
        case $REPLY in
            [Ss])
                git stash --include-untracked
                STASHED=1
                log_success "Changes stashed"
                ;;
            [Rr])
                reset_to_origin
                ;;
            *)
                fail "Update cancelled."
                ;;
        esac
    fi
fi

if [ "$RESET_DONE" -ne 1 ]; then
    # Switch to the requested branch (if any) before pulling
    if [ -n "$TARGET_BRANCH" ]; then
        step "Fetching from origin"
        git fetch origin || fail "git fetch failed."
        CURRENT_BRANCH=$(git rev-parse --abbrev-ref HEAD)
        if [ "$CURRENT_BRANCH" != "$TARGET_BRANCH" ]; then
            log_info "Switching to branch '$TARGET_BRANCH'..."
            git checkout "$TARGET_BRANCH" || fail "Could not check out branch '$TARGET_BRANCH'. Does it exist on origin?"
            log_success "On branch '$TARGET_BRANCH'"
        fi
    fi

    # Pull latest changes
    step "Pulling latest changes"
    git pull --ff-only || {
        log_info "On a production server, use: ./scripts/update.sh --reset"
        fail "Git pull failed. You may need to resolve conflicts manually."
    }
    log_success "Git pull complete"
fi

TO_COMMIT="$(git rev-parse HEAD 2>/dev/null || true)"
if [ -n "$FROM_COMMIT" ] && [ "$FROM_COMMIT" = "$TO_COMMIT" ]; then
    log_info "Already up to date (${TO_COMMIT:0:7}); rebuilding anyway"
else
    log_success "Updated ${FROM_COMMIT:0:7} -> ${TO_COMMIT:0:7}"
fi
write_state

# Make sure uploads live in the data directory (the one backup.sh archives).
# Installs that predate DASH_DATA_DIR stored them in server/uploads, which was
# never backed up. Copy them over; originals are left in place.
if [ -f "$PROJECT_DIR/server/.env" ]; then
    if ! grep -q "^DASH_DATA_DIR=" "$PROJECT_DIR/server/.env"; then
        mkdir -p "$DATA_DIR/uploads"
        printf '\n# Data directory: uploads are stored in DASH_DATA_DIR/uploads (included in backups)\nDASH_DATA_DIR=%s\n' "$DATA_DIR" >> "$PROJECT_DIR/server/.env"
        log_success "Set DASH_DATA_DIR=$DATA_DIR in server/.env"
    fi
    LEGACY_UPLOADS="$PROJECT_DIR/server/uploads"
    if [ -d "$LEGACY_UPLOADS" ] && [ -n "$(ls -A "$LEGACY_UPLOADS" 2>/dev/null)" ]; then
        mkdir -p "$DATA_DIR/uploads"
        log_info "Copying existing uploads from server/uploads to $DATA_DIR/uploads..."
        cp -rn "$LEGACY_UPLOADS"/. "$DATA_DIR/uploads/"
        log_success "Uploads copied. Remove server/uploads once you have verified $DATA_DIR/uploads"
    fi
fi

# =============================================================================
# Idempotently add NSS modules to the "hosts:" line of /etc/nsswitch.conf
# =============================================================================
# Usage: nsswitch_hosts_add "<tokens>" before|after
#   nsswitch_hosts_add "mdns4_minimal [NOTFOUND=return]" before   # before "dns"
#   nsswitch_hosts_add "wins" after                                # after "dns"
# Never rewrites the whole line: distro defaults such as "myhostname" or
# "mymachines" are preserved, and nothing changes if the module is already
# listed. The first word of <tokens> is the module name that is checked for.
# NOTE: deploy.sh and update.sh carry identical copies of this function.
nsswitch_hosts_add() {
    local TOKENS="$1"
    local WHERE="${2:-before}"
    local MODULE="${TOKENS%% *}"
    local NSSWITCH="/etc/nsswitch.conf"

    [ -f "$NSSWITCH" ] || return 0

    if ! grep -q "^hosts:" "$NSSWITCH"; then
        log_info "Adding missing hosts: line to $NSSWITCH..."
        echo "hosts:          files dns" | $SUDO tee -a "$NSSWITCH" > /dev/null
    fi

    if grep "^hosts:" "$NSSWITCH" | grep -qw "$MODULE"; then
        return 0
    fi

    log_info "Adding '$TOKENS' to the hosts: line of $NSSWITCH..."
    if grep "^hosts:" "$NSSWITCH" | grep -qw "dns"; then
        if [ "$WHERE" = "after" ]; then
            $SUDO sed -i -e "/^hosts:/ s/\<dns\>/dns $TOKENS/" "$NSSWITCH"
        else
            $SUDO sed -i -e "/^hosts:/ s/\<dns\>/$TOKENS dns/" "$NSSWITCH"
        fi
    else
        # No dns module on the line: append at the end
        $SUDO sed -i -e "/^hosts:/ s/[[:space:]]*$/ $TOKENS/" "$NSSWITCH"
    fi
    log_success "nsswitch.conf hosts line is now: $(grep -m1 '^hosts:' "$NSSWITCH" | sed 's/^hosts:[[:space:]]*//')"
}

# Ensure network discovery packages are installed (mDNS/NetBIOS for hostname resolution)
ensure_network_discovery() {
    if ! dpkg -s avahi-daemon libnss-mdns winbind libnss-winbind &>/dev/null 2>&1 && \
       ! rpm -q avahi nss-mdns samba-winbind &>/dev/null 2>&1; then
        log_info "Installing network discovery packages (mDNS/NetBIOS)..."
        if command -v apt-get &>/dev/null; then
            $SUDO apt-get install -y avahi-daemon libnss-mdns winbind libnss-winbind
        elif command -v dnf &>/dev/null; then
            $SUDO dnf install -y avahi nss-mdns samba-winbind samba-winbind-clients
        fi
        $SUDO systemctl enable avahi-daemon 2>/dev/null || true
        $SUDO systemctl start avahi-daemon 2>/dev/null || true
        log_success "Network discovery packages installed"
    fi

    # Make sure the mDNS and NetBIOS (wins) modules are on the hosts: line.
    # Only missing tokens are inserted; whatever else is there (resolve,
    # myhostname, ...) is preserved.
    nsswitch_hosts_add "mdns4_minimal [NOTFOUND=return]" before
    nsswitch_hosts_add "wins" after
}

# =============================================================================
# Prerequisites for updates started from the web UI
# =============================================================================
# The server launches this script as the service user. For the restart at the
# end to work from there, two one-time things are needed, both of which need
# an interactive sudo and are therefore only done when a person runs this
# script (deploy.sh does the same for new installs):
#   1. KillMode=process in dash.service, so that `systemctl restart dash`
#      kills only the node process and not this script (its child).
#   2. A sudoers rule allowing the service user to run exactly
#      `systemctl restart dash` without a password.
# NOTE: deploy.sh carries an equivalent install_update_sudoers function.
ensure_web_update_prereqs() {
    [ "$UNATTENDED" -eq 1 ] && return 0
    command -v systemctl &>/dev/null || return 0
    systemctl list-unit-files --type=service 2>/dev/null | grep -q '^dash.service' || return 0

    local UNIT_FILE
    UNIT_FILE="$(systemctl show -p FragmentPath --value dash 2>/dev/null)"
    [ -z "$UNIT_FILE" ] && UNIT_FILE="/etc/systemd/system/dash.service"

    local SERVICE_USER
    SERVICE_USER="$(systemctl show -p User --value dash 2>/dev/null)"
    [ -z "$SERVICE_USER" ] && SERVICE_USER="$USER"

    if [ -f "$UNIT_FILE" ] && ! grep -q '^KillMode=' "$UNIT_FILE"; then
        log_info "Adding KillMode=process to $UNIT_FILE (lets web-started updates survive the restart)..."
        $SUDO sed -i '/^\[Service\]/a KillMode=process' "$UNIT_FILE"
        $SUDO systemctl daemon-reload
        log_success "Service unit updated"
    fi

    local SYSTEMCTL
    SYSTEMCTL="$(command -v systemctl)"
    local RULE_FILE="/etc/sudoers.d/dash-update"
    local RULE_LINE="$SERVICE_USER ALL=(root) NOPASSWD: $SYSTEMCTL restart dash, $SYSTEMCTL restart dash.service"

    if [ -f "$RULE_FILE" ] && grep -qxF "$RULE_LINE" "$RULE_FILE"; then
        return 0
    fi
    if ! command -v visudo &>/dev/null; then
        log_warn "visudo not found; skipping sudoers rule for web-started updates"
        return 0
    fi

    log_info "Installing sudoers rule so the service user can restart dash after a web-started update..."
    local TMP
    TMP="$(mktemp)"
    cat > "$TMP" << EOF_SUDO
# Installed by Dash (scripts/update.sh / scripts/deploy.sh).
# Lets the service user restart the dash service after an update started from
# the web UI (Settings -> System -> Update now). Nothing else is permitted.
Defaults:$SERVICE_USER !requiretty
$RULE_LINE
EOF_SUDO
    if visudo -cf "$TMP" > /dev/null; then
        $SUDO install -m 0440 -o root -g root "$TMP" "$RULE_FILE"
        log_success "Sudoers rule installed at $RULE_FILE"
    else
        log_warn "Generated sudoers rule failed validation; not installed"
    fi
    rm -f "$TMP"
}

if [ "$UNATTENDED" -eq 1 ]; then
    log_info "Unattended: skipping system package checks (run ./scripts/update.sh from a shell to apply them)"
else
    ensure_network_discovery
    ensure_web_update_prereqs
fi

# Install dependencies (in case package.json changed)
step "Installing dependencies"
npm install --no-audit --no-fund
log_success "Dependencies installed"

# Back up before the schema is touched (always in unattended mode: nobody is
# watching, so the safety net matters more than the extra minute).
if [ "$DO_BACKUP" -eq 1 ]; then
    if [ -x "$SCRIPT_DIR/backup.sh" ]; then
        step "Backing up database and uploads"
        if BACKUP_OUTPUT="$(DASH_DATA_DIR="$DATA_DIR" "$SCRIPT_DIR/backup.sh" 2>&1)"; then
            BACKUP_FILE="$(printf '%s\n' "$BACKUP_OUTPUT" | tail -n 1)"
            log_success "Backup saved: $BACKUP_FILE"
        else
            printf '%s\n' "$BACKUP_OUTPUT"
            fail "Backup failed; update aborted before any change to the database. Run ./scripts/backup.sh to see why."
        fi
    else
        log_warn "scripts/backup.sh not found; skipping backup"
    fi
fi

# Update database schema. `prisma db push` is non-interactive here and refuses
# to apply a change that would lose data, so a destructive schema change fails
# the update instead of silently dropping rows.
step "Updating database schema"
cd "$PROJECT_DIR/server"
npx prisma generate
npx prisma db push
log_success "Database schema updated"

# =============================================================================
# Build into dist.next and swap in only once BOTH builds have succeeded.
# =============================================================================
# The running server serves client/dist straight from disk, so building in
# place would hand users a half-written (or, on failure, empty) front end for
# the whole build. tsc also emits files even when it reports type errors. With
# the swap, a failed build leaves the previous dist directories untouched and
# the previous build is kept as dist.prev for a manual rollback.
build_all() {
    step "Building server"
    cd "$PROJECT_DIR/server"
    npx tsc --outDir dist.next
    log_success "Server built"

    step "Building client"
    cd "$PROJECT_DIR/client"
    npx tsc -b
    npx vite build --outDir dist.next
    log_success "Client built"

    cd "$PROJECT_DIR"
    local part
    for part in server client; do
        rm -rf "$PROJECT_DIR/$part/dist.prev"
        if [ -d "$PROJECT_DIR/$part/dist" ]; then
            mv "$PROJECT_DIR/$part/dist" "$PROJECT_DIR/$part/dist.prev"
        fi
        mv "$PROJECT_DIR/$part/dist.next" "$PROJECT_DIR/$part/dist"
    done
    log_success "New build in place (previous build kept in server/dist.prev and client/dist.prev)"
}
build_all

# =============================================================================
# Restart the service
# =============================================================================
restart_service() {
    if ! command -v systemctl &>/dev/null || \
       ! systemctl list-unit-files --type=service 2>/dev/null | grep -q '^dash.service'; then
        log_warn "Dash systemd service not found. You may need to restart manually."
        log_info "For development, run: npm run dev"
        return 0
    fi

    local RESTART_CMD
    if [ "$EUID" -eq 0 ]; then
        RESTART_CMD="systemctl restart dash"
    elif [ "$UNATTENDED" -eq 1 ]; then
        # No terminal to type a password into: only proceed if the rule from
        # ensure_web_update_prereqs / deploy.sh is in place.
        if sudo -n -l systemctl restart dash &>/dev/null; then
            RESTART_CMD="sudo -n systemctl restart dash"
        else
            log_warn "Not allowed to restart the dash service without a password; restart it manually:"
            log_warn "  sudo systemctl restart dash"
            log_warn "(Run ./scripts/update.sh once from a shell to install the sudo rule for next time.)"
            return 0
        fi
    else
        RESTART_CMD="$SUDO systemctl restart dash"
    fi

    # From here on, being killed means the restart is happening (see on_exit).
    UPDATE_STATUS="restarting"
    step "Restarting service"
    $RESTART_CMD

    sleep 2

    if systemctl is-active --quiet dash; then
        RESTARTED="true"
        UPDATE_STATUS="running"
        log_success "Dash service restarted"
    else
        UPDATE_STATUS="running"
        log_info "Check logs with: journalctl -u dash -n 50"
        fail "Dash service failed to start after the update"
    fi
}
restart_service

# Restore stashed changes if we stashed them
if [ "${STASHED:-0}" -eq 1 ]; then
    log_info "Restoring stashed changes..."
    git stash pop || log_warn "Could not restore stashed changes"
fi

echo ""
echo -e "${GREEN}=========================================${NC}"
echo -e "${GREEN}  Update Complete!${NC}"
echo -e "${GREEN}=========================================${NC}"
echo ""

# Show what changed
log_info "Recent changes:"
git log --oneline -5
echo ""
