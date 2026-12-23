#!/usr/bin/env python3
"""
Scenario-tagged telemetry recorder for Stremio Enhanced.
Samples NVIDIA GPU metrics + per-process CPU/wakeups/RSS + optional SE_PERF_LOG
internal frame counters (swaps/s, mpv_draws/s, ui_paints/s, render_ms).

Run in a small terminal next to Stremio Enhanced and press a single key to switch
the active scenario tag:
  1 = idle / paused
  2 = playing (HUD hidden)
  3 = playing + hovering seekbar
  4 = seeking fwd/back
  5 = browsing app
  q = stop & print summary + write CSV
"""
import csv
import os
import select
import statistics
import subprocess
import sys
import termios
import time
import tty
from collections import defaultdict
from pathlib import Path

SCENARIOS = {
    "1": "idle_paused",
    "2": "playing",
    "3": "playing_hover",
    "4": "seeking",
    "5": "browsing",
}

SETTLE_SECS = 3.0  # Separate initial NVIDIA P-state step-down window from steady-state
SAMPLE_INTERVAL = 0.5
OUT_CSV = Path(__file__).resolve().parent.parent / ".dev" / "perf-report.csv"
PERF_LOG = Path(os.environ.get("SE_PERF_LOG", "/tmp/stremio-perf.log"))
CLK_TCK = os.sysconf(os.sysconf_names["SC_CLK_TCK"])


def find_stremio_pids():
    browser_pid = None
    renderer_pids = []
    node_pids = []
    for entry in os.listdir("/proc"):
        if not entry.isdigit():
            continue
        pid = int(entry)
        try:
            cmd = Path(f"/proc/{pid}/cmdline").read_bytes().replace(b"\x00", b" ").decode("utf-8", "ignore")
        except OSError:
            continue
        if "stremio-enhanced-cef" in cmd or "target/release/stremio-enhanced " in cmd:
            if "--type=" not in cmd:
                browser_pid = pid
            else:
                renderer_pids.append(pid)
        elif "serve-build.mjs" in cmd or "stremio-enhanced-server.cjs" in cmd:
            node_pids.append(pid)
    return browser_pid, renderer_pids, node_pids


def read_proc(pid):
    try:
        parts = Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()
        ticks = int(parts[11]) + int(parts[12])
        vol = 0
        rss_kb = 0
        for line in Path(f"/proc/{pid}/status").read_text().splitlines():
            if line.startswith("voluntary_ctxt_switches:"):
                vol = int(line.split()[1])
            elif line.startswith("VmRSS:"):
                rss_kb = int(line.split()[1])
        return ticks, vol, rss_kb
    except OSError:
        return None


def sample_nvidia():
    try:
        out = subprocess.check_output(
            [
                "nvidia-smi",
                "--query-gpu=power.draw,pstate,utilization.gpu,utilization.decoder,clocks.gr,clocks.mem,temperature.gpu,memory.used",
                "--format=csv,noheader,nounits",
            ],
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=1.5,
        ).strip().splitlines()[0]
        vals = [v.strip() for v in out.split(",")]
        return {
            "watts": float(vals[0]),
            "pstate": vals[1],
            "gpu_sm": float(vals[2]),
            "gpu_dec": float(vals[3]) if vals[3] not in ("[N/A]", "N/A") else -1.0,
            "clk_gr": int(float(vals[4])),
            "clk_mem": int(float(vals[5])),
            "temp": float(vals[6]),
            "vram_mb": float(vals[7]),
        }
    except Exception:
        return None


def read_latest_internal():
    if not PERF_LOG.is_file():
        return None
    try:
        lines = PERF_LOG.read_text().strip().splitlines()
        if len(lines) < 2:
            return None
        cols = lines[-1].split(",")
        ts = float(cols[0])
        if time.time() - ts > 2.5:
            return None
        return {
            "swaps": int(cols[1]),
            "mpv_draws": int(cols[2]),
            "ui_paints": int(cols[3]),
            "mouse_raw": int(cols[4]),
            "mouse_sent": int(cols[5]),
            "avg_render_ms": float(cols[6]),
            "max_render_ms": float(cols[7]),
        }
    except Exception:
        return None


def p95(values):
    if not values:
        return 0.0
    s = sorted(values)
    idx = min(len(s) - 1, int(len(s) * 0.95))
    return s[idx]


def main():
    OUT_CSV.parent.mkdir(parents=True, exist_ok=True)
    scenario = SCENARIOS["1"]
    scenario_t0 = time.monotonic()
    rows = []
    prev_stats = {}
    prev_t = time.monotonic()

    print("Stremio Enhanced Scenario Telemetry Recorder")
    print("Keys: [1] idle/paused  [2] playing  [3] playing+hover  [4] seeking  [5] browsing  [q] quit\n")
    print(f"Active scenario: {scenario} (hold each scenario ~10-15s for steady-state data)\n")

    fd = sys.stdin.fileno()
    old_tty = termios.tcgetattr(fd) if sys.stdin.isatty() else None
    if old_tty:
        tty.setcbreak(fd)

    try:
        while True:
            t_loop = time.monotonic()
            if old_tty and select.select([sys.stdin], [], [], 0)[0]:
                ch = sys.stdin.read(1).lower()
                if ch == "q":
                    break
                if ch in SCENARIOS:
                    scenario = SCENARIOS[ch]
                    scenario_t0 = time.monotonic()
                    print(f"\n>>> Switched scenario -> {scenario}")

            now = time.monotonic()
            dt = max(0.05, now - prev_t)
            prev_t = now

            b_pid, r_pids, n_pids = find_stremio_pids()
            all_pids = ([b_pid] if b_pid else []) + r_pids + n_pids
            cur_stats = {}
            for p in all_pids:
                st = read_proc(p)
                if st:
                    cur_stats[p] = st

            def group_cpu_wake(pids):
                cpu = 0.0
                wake = 0.0
                rss = 0.0
                for p in pids:
                    if p in cur_stats:
                        rss += cur_stats[p][2] / 1024.0
                        if p in prev_stats:
                            cpu += max(0, cur_stats[p][0] - prev_stats[p][0]) / CLK_TCK / dt * 100.0
                            wake += max(0, cur_stats[p][1] - prev_stats[p][1]) / dt
                return cpu, wake, rss

            b_cpu, b_wake, b_rss = group_cpu_wake([b_pid] if b_pid else [])
            r_cpu, _, r_rss = group_cpu_wake(r_pids)
            n_cpu, _, _ = group_cpu_wake(n_pids)
            prev_stats = cur_stats

            nv = sample_nvidia()
            internal = read_latest_internal()
            elapsed_in_scen = now - scenario_t0
            phase = "settle" if elapsed_in_scen < SETTLE_SECS else "steady"

            if nv:
                row = {
                    "ts": round(time.time(), 2),
                    "scenario": scenario,
                    "phase": phase,
                    "watts": nv["watts"],
                    "pstate": nv["pstate"],
                    "gpu_sm": nv["gpu_sm"],
                    "gpu_dec": nv["gpu_dec"],
                    "clk_gr": nv["clk_gr"],
                    "vram_mb": nv["vram_mb"],
                    "temp": nv["temp"],
                    "browser_cpu": round(b_cpu, 2),
                    "browser_wake_s": round(b_wake, 1),
                    "renderer_cpu": round(r_cpu, 2),
                    "node_cpu": round(n_cpu, 2),
                    "rss_mb": round(b_rss + r_rss, 1),
                    "swaps": internal["swaps"] if internal else -1,
                    "mpv_draws": internal["mpv_draws"] if internal else -1,
                    "ui_paints": internal["ui_paints"] if internal else -1,
                    "avg_render_ms": internal["avg_render_ms"] if internal else -1.0,
                }
                rows.append(row)
                int_str = (
                    f" swaps={row['swaps']}/s mpv={row['mpv_draws']}/s ui={row['ui_paints']}/s"
                    if internal
                    else ""
                )
                print(
                    f"[{scenario:13s}|{phase:6s}] {nv['watts']:5.1f}W {nv['pstate']} "
                    f"{nv['clk_gr']:4d}MHz SM={nv['gpu_sm']:4.0f}% "
                    f"CPU(b/r/n)={b_cpu:4.1f}/{r_cpu:4.1f}/{n_cpu:3.1f}% wake={b_wake:5.1f}/s{int_str}",
                    end="\r\033[K",
                    flush=True,
                )

            sleep_for = SAMPLE_INTERVAL - (time.monotonic() - t_loop)
            if sleep_for > 0:
                if old_tty:
                    select.select([sys.stdin], [], [], sleep_for)
                else:
                    time.sleep(sleep_for)
    except KeyboardInterrupt:
        pass
    finally:
        if old_tty:
            termios.tcsetattr(fd, termios.TCSADRAIN, old_tty)

    if not rows:
        print("\nNo samples collected.")
        return

    with OUT_CSV.open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)

    print(f"\n\nSaved {len(rows)} samples to {OUT_CSV}\n")
    by_scen = defaultdict(list)
    for r in rows:
        if r["phase"] == "steady":
            by_scen[r["scenario"]].append(r)
    for r in rows:
        if r["scenario"] not in by_scen:
            by_scen[r["scenario"]].append(r)

    print(f"{'Scenario':14s} {'N':>3s} {'Watts(avg/p95/max)':>20s} {'SM%':>5s} {'BrCPU%':>7s} {'RnCPU%':>7s} {'Wake/s':>7s} {'Swaps':>6s} {'Mpv/s':>6s}")
    print("-" * 86)
    for scen, grp in by_scen.items():
        w_vals = [r["watts"] for r in grp]
        sm_avg = statistics.mean(r["gpu_sm"] for r in grp)
        b_avg = statistics.mean(r["browser_cpu"] for r in grp)
        r_avg = statistics.mean(r["renderer_cpu"] for r in grp)
        wk_avg = statistics.mean(r["browser_wake_s"] for r in grp)
        sw = [r["swaps"] for r in grp if r["swaps"] >= 0]
        mv = [r["mpv_draws"] for r in grp if r["mpv_draws"] >= 0]
        sw_s = f"{statistics.mean(sw):5.1f}" if sw else "  n/a"
        mv_s = f"{statistics.mean(mv):5.1f}" if mv else "  n/a"
        print(
            f"{scen:14s} {len(grp):3d} "
            f"{statistics.mean(w_vals):5.1f} / {p95(w_vals):4.1f} / {max(w_vals):4.1f} W "
            f"{sm_avg:5.1f} {b_avg:7.2f} {r_avg:7.2f} {wk_avg:7.1f} {sw_s:>6s} {mv_s:>6s}"
        )


if __name__ == "__main__":
    main()
