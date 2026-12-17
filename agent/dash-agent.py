#!/usr/bin/env python3
"""
dash-agent: tiny telemetry reporter for machines managed by Dash.

Runs on the robot (or any Linux box next to it) and posts a heartbeat with
system stats to POST /api/telemetry using the machine's key. Standard library
only, so it works on a stock Raspberry Pi OS, Ubuntu, Jetson or similar
without pip. One file; copy it anywhere.

Usage:
  dash-agent.py run    [--url URL] [--key KEY] [--interval S] [--track-hours]
  dash-agent.py once   [--url URL] [--key KEY]
  dash-agent.py test   [--url URL] [--key KEY]
  dash-agent.py event  --level LEVEL [--code CODE] --message TEXT [--url URL] [--key KEY]

Configuration (lowest to highest precedence): /etc/dash-agent.conf, environment
(DASH_URL, DASH_KEY, DASH_INTERVAL, DASH_TRACK_HOURS, DASH_NAME), command line.
The conf file is KEY=VALUE lines with the same names.

Wire format: docs/TELEMETRY.md in the Dash repository.
"""
import argparse
import json
import os
import platform
import socket
import sys
import time
import urllib.error
import urllib.request

AGENT_NAME = "dash-agent"
AGENT_VERSION = "1.1.0"
CONF_PATH = "/etc/dash-agent.conf"
DEFAULT_INTERVAL = 60
TOP_PROCESSES = 5


# ----------------------------------------------------------------------------
# Configuration
# ----------------------------------------------------------------------------
def read_conf(path):
    values = {}
    try:
        with open(path) as fh:
            for line in fh:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                values[k.strip()] = v.strip().strip('"').strip("'")
    except OSError:
        pass
    return values


def load_config(args):
    conf = read_conf(getattr(args, "conf", None) or CONF_PATH)
    env = os.environ

    def pick(cli, env_name):
        if cli is not None:
            return cli
        if env.get(env_name):
            return env[env_name]
        return conf.get(env_name)

    url = pick(args.url, "DASH_URL")
    key = pick(args.key, "DASH_KEY")
    interval = pick(getattr(args, "interval", None), "DASH_INTERVAL")
    track_hours = pick(getattr(args, "track_hours", None), "DASH_TRACK_HOURS")
    name = pick(None, "DASH_NAME")

    if not url or not key:
        sys.exit("dash-agent: DASH_URL and DASH_KEY are required (see --help)")
    try:
        interval = max(5, int(interval)) if interval else DEFAULT_INTERVAL
    except ValueError:
        sys.exit("dash-agent: DASH_INTERVAL must be a number of seconds")
    track_hours = str(track_hours).lower() in ("1", "true", "yes", "on") if track_hours is not None else False
    return {"url": url.rstrip("/"), "key": key, "interval": interval, "track_hours": track_hours, "name": name}


# ----------------------------------------------------------------------------
# Metrics (Linux /proc and /sys; degrade gracefully elsewhere)
# ----------------------------------------------------------------------------
def read_text(path):
    try:
        with open(path) as fh:
            return fh.read()
    except OSError:
        return None


def cpu_times():
    text = read_text("/proc/stat")
    if not text:
        return None
    fields = text.splitlines()[0].split()[1:]
    nums = [int(x) for x in fields[:8]]
    idle = nums[3] + (nums[4] if len(nums) > 4 else 0)
    return sum(nums), idle


_last_cpu = cpu_times()
_last_proc = {}


def cpu_percent():
    global _last_cpu
    now = cpu_times()
    if not now or not _last_cpu:
        return None
    total = now[0] - _last_cpu[0]
    idle = now[1] - _last_cpu[1]
    _last_cpu = now
    if total <= 0:
        return None
    return round(100.0 * (total - idle) / total, 1)


def memory():
    text = read_text("/proc/meminfo")
    if not text:
        return None
    info = {}
    for line in text.splitlines():
        parts = line.split()
        if len(parts) >= 2 and parts[0].endswith(":"):
            info[parts[0][:-1]] = int(parts[1]) * 1024
    total = info.get("MemTotal")
    avail = info.get("MemAvailable", info.get("MemFree"))
    if not total or avail is None:
        return None
    used = total - avail
    return {"totalBytes": total, "usedBytes": used, "percent": round(100.0 * used / total, 1)}


def disk(path="/"):
    try:
        st = os.statvfs(path)
    except OSError:
        return None
    total = st.f_blocks * st.f_frsize
    free = st.f_bavail * st.f_frsize
    used = total - free
    return {"path": path, "totalBytes": total, "usedBytes": used, "percent": round(100.0 * used / total, 1) if total else None}


def load_average():
    try:
        l1, l5, l15 = os.getloadavg()
        return {"load1": round(l1, 2), "load5": round(l5, 2), "load15": round(l15, 2)}
    except (OSError, AttributeError):
        return None


def uptime_seconds():
    text = read_text("/proc/uptime")
    if text:
        try:
            return int(float(text.split()[0]))
        except ValueError:
            pass
    return None


def temperatures():
    temps = {}
    base = "/sys/class/thermal"
    try:
        zones = sorted(z for z in os.listdir(base) if z.startswith("thermal_zone"))
    except OSError:
        return None
    for zone in zones:
        kind = (read_text(os.path.join(base, zone, "type")) or zone).strip()
        raw = read_text(os.path.join(base, zone, "temp"))
        if raw:
            try:
                temps[kind] = round(int(raw.strip()) / 1000.0, 1)
            except ValueError:
                pass
    return temps or None


def battery():
    base = "/sys/class/power_supply"
    try:
        supplies = os.listdir(base)
    except OSError:
        return None
    for name in supplies:
        kind = (read_text(os.path.join(base, name, "type")) or "").strip()
        if kind != "Battery":
            continue
        cap = read_text(os.path.join(base, name, "capacity"))
        status = (read_text(os.path.join(base, name, "status")) or "").strip() or None
        try:
            return {"percent": int(cap.strip()) if cap else None, "status": status, "name": name}
        except ValueError:
            return {"percent": None, "status": status, "name": name}
    return None


def ip_addresses():
    addrs = set()
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None):
            addr = info[4][0]
            if not addr.startswith("127.") and addr != "::1" and "%" not in addr:
                addrs.add(addr)
    except socket.gaierror:
        pass
    # Default-route address (works without DNS for the hostname)
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        addrs.add(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    return sorted(addrs) or None


def top_processes(limit=TOP_PROCESSES):
    """Top processes by CPU since the previous call (first call: by RSS)."""
    global _last_proc
    ticks = os.sysconf("SC_CLK_TCK") if hasattr(os, "sysconf") else 100
    page = os.sysconf("SC_PAGE_SIZE") if hasattr(os, "sysconf") else 4096
    now_total = cpu_times()
    procs = []
    current = {}
    try:
        pids = [p for p in os.listdir("/proc") if p.isdigit()]
    except OSError:
        return None
    for pid in pids:
        stat = read_text("/proc/%s/stat" % pid)
        if not stat:
            continue
        try:
            # comm can contain spaces/parens: split around the last ')'
            lpar = stat.index("(")
            rpar = stat.rindex(")")
            comm = stat[lpar + 1 : rpar]
            rest = stat[rpar + 2 :].split()
            utime, stime = int(rest[11]), int(rest[12])
            rss_pages = int(rest[21])
        except (ValueError, IndexError):
            continue
        cpu_ticks = utime + stime
        current[pid] = cpu_ticks
        delta = cpu_ticks - _last_proc.get(pid, cpu_ticks)
        procs.append({"pid": int(pid), "name": comm, "cpuTicks": delta, "rssBytes": rss_pages * page})
    _last_proc = current
    have_delta = any(p["cpuTicks"] > 0 for p in procs)
    procs.sort(key=lambda p: (p["cpuTicks"], p["rssBytes"]) if have_delta else (p["rssBytes"],), reverse=True)
    out = []
    for p in procs[:limit]:
        entry = {"pid": p["pid"], "name": p["name"], "rssBytes": p["rssBytes"]}
        if have_delta and now_total:
            entry["cpuPercent"] = round(100.0 * p["cpuTicks"] / max(1, ticks * 1), 1)
        out.append(entry)
    return out or None


def collect_metrics(name=None):
    metrics = {
        "hostname": name or socket.gethostname(),
        "os": platform.platform(),
        "arch": platform.machine(),
        "uptimeSeconds": uptime_seconds(),
        "cpuPercent": cpu_percent(),
        "memory": memory(),
        "disk": disk("/"),
        "temperaturesC": temperatures(),
        "battery": battery(),
        "ipAddresses": ip_addresses(),
        "processes": top_processes(),
    }
    load = load_average()
    if load:
        metrics.update(load)
    return {k: v for k, v in metrics.items() if v is not None}


# ----------------------------------------------------------------------------
# HTTP
# ----------------------------------------------------------------------------
def api(cfg, method, path, body=None, timeout=15):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(
        cfg["url"] + path,
        data=data,
        method=method,
        headers={
            "Authorization": "Bearer " + cfg["key"],
            "Content-Type": "application/json",
            "User-Agent": "%s/%s" % (AGENT_NAME, AGENT_VERSION),
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, json.loads(resp.read().decode() or "null")
    except urllib.error.HTTPError as e:
        try:
            detail = json.loads(e.read().decode())
        except Exception:
            detail = {"error": str(e)}
        return e.code, detail
    except (urllib.error.URLError, socket.timeout, OSError) as e:
        return 0, {"error": str(e)}


def send_report(cfg, metrics=None, events=None, hours_delta=None):
    body = {"agent": {"name": AGENT_NAME, "version": AGENT_VERSION}, "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S%z")}
    if metrics is not None:
        body["metrics"] = metrics
    if events:
        body["events"] = events
    if hours_delta:
        body["hoursDelta"] = round(hours_delta, 4)
    return api(cfg, "POST", "/api/telemetry", body)


# ----------------------------------------------------------------------------
# Commands
# ----------------------------------------------------------------------------
def cmd_test(cfg):
    status, data = api(cfg, "GET", "/api/telemetry/me")
    if status == 200:
        print("OK: key belongs to machine %r (%s) at %s" % (data.get("name"), data.get("id"), cfg["url"]))
        return 0
    print("FAILED (%s): %s" % (status or "no connection", data.get("error", data)), file=sys.stderr)
    return 1


def cmd_once(cfg):
    status, data = send_report(cfg, collect_metrics(cfg["name"]))
    if status == 200:
        print("Reported: %s" % json.dumps(data.get("received")))
        return 0
    print("FAILED (%s): %s" % (status or "no connection", data.get("error", data)), file=sys.stderr)
    return 1


def cmd_event(cfg, args):
    event = {"level": args.level, "message": args.message}
    if args.code:
        event["code"] = args.code
    if args.data:
        try:
            event["data"] = json.loads(args.data)
        except ValueError:
            sys.exit("dash-agent: --data must be JSON")
    status, data = send_report(cfg, None, [event])
    if status == 200:
        tickets = data.get("received", {}).get("ticketsOpened") or []
        print("Event recorded%s" % (" (maintenance request %s)" % tickets[0] if tickets else ""))
        return 0
    print("FAILED (%s): %s" % (status or "no connection", data.get("error", data)), file=sys.stderr)
    return 1


def cmd_run(cfg):
    print("%s %s reporting to %s every %ss%s" % (AGENT_NAME, AGENT_VERSION, cfg["url"], cfg["interval"], " (tracking hours)" if cfg["track_hours"] else ""))
    sys.stdout.flush()
    # Prime CPU/process deltas so the first report has real percentages.
    collect_metrics(cfg["name"])
    time.sleep(1)
    last = time.monotonic()
    failures = 0
    while True:
        metrics = collect_metrics(cfg["name"])
        now = time.monotonic()
        hours = (now - last) / 3600.0 if cfg["track_hours"] else None
        status, data = send_report(cfg, metrics, hours_delta=hours)
        if status == 200:
            last = now
            if failures:
                print("Reconnected after %d failed attempt(s)" % failures)
                failures = 0
        else:
            failures += 1
            if failures in (1, 5) or failures % 30 == 0:
                print("Report failed (%s): %s" % (status or "no connection", data.get("error", data)), file=sys.stderr)
            if status == 401:
                # A revoked key will not fix itself; back off hard but keep trying.
                time.sleep(min(600, cfg["interval"] * 5))
                continue
        sys.stdout.flush()
        time.sleep(cfg["interval"])


def main(argv=None):
    parser = argparse.ArgumentParser(prog="dash-agent", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", help="Dash base URL, e.g. https://dash.example.com")
    parser.add_argument("--key", help="machine telemetry key (dtk_...)")
    parser.add_argument("--conf", help="config file (default %s)" % CONF_PATH)
    sub = parser.add_subparsers(dest="command", required=True)

    run = sub.add_parser("run", help="report forever (what the systemd unit runs)")
    run.add_argument("--interval", type=int, help="seconds between reports (default %d)" % DEFAULT_INTERVAL)
    run.add_argument("--track-hours", action="store_true", default=None, help="add running time to the machine's hour meter")

    sub.add_parser("once", help="send a single report and exit")
    sub.add_parser("test", help="check the key and connection")

    ev = sub.add_parser("event", help="report an event (fault, notice)")
    ev.add_argument("--level", required=True, choices=["info", "warning", "error", "critical"])
    ev.add_argument("--code", help="short identifier, e.g. E42 or MOTOR_OVERTEMP")
    ev.add_argument("--message", required=True)
    ev.add_argument("--data", help="extra JSON payload")

    args = parser.parse_args(argv)
    cfg = load_config(args)
    if args.command == "test":
        return cmd_test(cfg)
    if args.command == "once":
        return cmd_once(cfg)
    if args.command == "event":
        return cmd_event(cfg, args)
    try:
        return cmd_run(cfg)
    except KeyboardInterrupt:
        return 0


if __name__ == "__main__":
    sys.exit(main())
