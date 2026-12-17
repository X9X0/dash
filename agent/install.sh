#!/bin/bash
set -e

# =============================================================================
# dash-agent installer (Linux with systemd)
#
#   sudo ./install.sh --url https://dash.example.com --key dtk_xxx [--interval 60] [--track-hours]
#
# Copies dash-agent.py to /usr/local/bin, writes /etc/dash-agent.conf (root
# only: it holds the machine key), installs and starts the systemd unit, and
# runs a connection test. Re-running updates the script and config in place.
# =============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
URL=""; KEY=""; INTERVAL="60"; TRACK_HOURS="false"; NAME=""

usage() {
    sed -n '4,12p' "$0" | sed 's/^# \{0,1\}//'
    exit "${1:-0}"
}

while [ $# -gt 0 ]; do
    case $1 in
        --url) URL="$2"; shift ;;
        --key) KEY="$2"; shift ;;
        --interval) INTERVAL="$2"; shift ;;
        --track-hours) TRACK_HOURS="true" ;;
        --name) NAME="$2"; shift ;;
        --help|-h) usage 0 ;;
        *) echo "Unknown option: $1" >&2; usage 1 ;;
    esac
    shift
done

if [ "$EUID" -ne 0 ]; then
    echo "Run as root: sudo $0 ..." >&2
    exit 1
fi
if ! command -v python3 >/dev/null; then
    echo "python3 is required (apt install python3)" >&2
    exit 1
fi
if ! command -v systemctl >/dev/null; then
    echo "systemd not found; run 'python3 dash-agent.py run' with your own supervisor instead" >&2
    exit 1
fi

# Keep existing config values when not given on the command line.
if [ -f /etc/dash-agent.conf ]; then
    # shellcheck disable=SC1091
    source <(grep -E '^(DASH_URL|DASH_KEY|DASH_INTERVAL|DASH_TRACK_HOURS|DASH_NAME)=' /etc/dash-agent.conf | sed 's/^/EXISTING_/')
    URL="${URL:-${EXISTING_DASH_URL:-}}"
    KEY="${KEY:-${EXISTING_DASH_KEY:-}}"
    [ "$INTERVAL" = "60" ] && INTERVAL="${EXISTING_DASH_INTERVAL:-60}"
    [ "$TRACK_HOURS" = "false" ] && TRACK_HOURS="${EXISTING_DASH_TRACK_HOURS:-false}"
    NAME="${NAME:-${EXISTING_DASH_NAME:-}}"
fi
if [ -z "$URL" ] || [ -z "$KEY" ]; then
    echo "--url and --key are required (the key comes from the machine's page in Dash: Telemetry → Issue key)" >&2
    exit 1
fi

install -m 0755 "$SCRIPT_DIR/dash-agent.py" /usr/local/bin/dash-agent.py
umask 077
cat > /etc/dash-agent.conf <<CONF
# dash-agent configuration. The key identifies this machine to Dash; keep it private.
DASH_URL=$URL
DASH_KEY=$KEY
DASH_INTERVAL=$INTERVAL
DASH_TRACK_HOURS=$TRACK_HOURS
DASH_NAME=$NAME
CONF
chmod 0600 /etc/dash-agent.conf
install -m 0644 "$SCRIPT_DIR/dash-agent.service" /etc/systemd/system/dash-agent.service
# DynamicUser cannot read a root-only file; hand the config over as environment.
mkdir -p /etc/systemd/system/dash-agent.service.d
cat > /etc/systemd/system/dash-agent.service.d/override.conf <<OVR
[Service]
EnvironmentFile=/etc/dash-agent.conf
OVR

echo "Testing connection..."
if DASH_URL="$URL" DASH_KEY="$KEY" python3 /usr/local/bin/dash-agent.py test; then
    systemctl daemon-reload
    systemctl enable --now dash-agent
    systemctl restart dash-agent
    echo "dash-agent installed and running. Logs: journalctl -u dash-agent -f"
else
    echo "Connection test failed; fix the URL/key and re-run. Nothing was started." >&2
    exit 1
fi
