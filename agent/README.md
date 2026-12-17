# dash-agent

A single-file, standard-library-only Python 3 reporter that lets a machine
check in with its Dash instance: heartbeat, system stats (CPU, memory, disk,
load, temperatures, battery, addresses, top processes), optional running hours,
and events such as faults. No pip, no build step; it runs on a stock Raspberry
Pi OS, Ubuntu or Jetson image.

The wire format it speaks is small and documented in
[`docs/TELEMETRY.md`](../docs/TELEMETRY.md), so a robot's own software can
report directly instead of running this agent.

## Install (Linux with systemd)

1. In Dash, open the machine's page and click **Issue telemetry key** (admins).
2. On the machine, from this folder:

   ```bash
   sudo ./install.sh --url https://dash.example.com --key dtk_xxxxxxxx [--interval 60] [--track-hours]
   ```

   This copies `dash-agent.py` to `/usr/local/bin`, writes `/etc/dash-agent.conf`
   (root-only, holds the key), installs and starts the `dash-agent` service,
   and runs a connection test first. Re-run it to change settings.

3. Watch it: `journalctl -u dash-agent -f`

`--track-hours` adds the agent's running time to the machine's hour meter, so
a robot that is powered on accumulates hours without anyone logging them.

## Without systemd / one-off use

```bash
export DASH_URL=https://dash.example.com DASH_KEY=dtk_xxxxxxxx
python3 dash-agent.py test              # check the key
python3 dash-agent.py once              # send one report
python3 dash-agent.py run --interval 30 # report forever (use your own supervisor)
python3 dash-agent.py event --level critical --code MOTOR_OVERTEMP --message "Left hip motor at 95C" --data '{"tempC":95}'
```

Error and critical events notify Dash admins and, unless the machine opts out,
open a failure maintenance request (one per fault code per day). Hook the
`event` command into your robot's fault handler or a log watcher.

## Configuration

Lowest to highest precedence: `/etc/dash-agent.conf`, environment, command line.

| Key | Meaning | Default |
|-----|---------|---------|
| `DASH_URL` | Base URL of the Dash instance | required |
| `DASH_KEY` | Machine telemetry key (`dtk_…`) | required |
| `DASH_INTERVAL` | Seconds between reports | `60` |
| `DASH_TRACK_HOURS` | `true` to add running time to the hour meter | `false` |
| `DASH_NAME` | Override the reported hostname | system hostname |
