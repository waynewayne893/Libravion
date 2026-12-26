#!/usr/bin/env python3
"""Independent hard-timeout external watchdog for AUTH-B4-T1A (not auto-executed).

Runs a target command in its own POSIX session/process group, enforces a hard
wall-clock deadline, sends SIGTERM then SIGKILL strictly to the spawned child's
verified PGID on timeout, and emits a sanitized JSON summary.
"""

import argparse
import json
import os
import signal
import subprocess
import sys
import time
from pathlib import Path


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Run a single approved command under a hard wall-clock PGID watchdog."
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=180.0,
        help="Hard wall-clock deadline in seconds (default: 180).",
    )
    parser.add_argument(
        "--grace",
        type=float,
        default=3.0,
        help="Seconds between SIGTERM and SIGKILL on timeout (default: 3).",
    )
    parser.add_argument(
        "--summary-out",
        type=Path,
        default=None,
        help="Optional path to write the sanitized JSON watchdog summary.",
    )
    parser.add_argument(
        "cmd",
        nargs=argparse.REMAINDER,
        help="Command to execute after `--`.",
    )
    args = parser.parse_args()
    if args.cmd and args.cmd[0] == "--":
        args.cmd = args.cmd[1:]
    if not args.cmd:
        parser.error("missing command after `--`")
    if args.timeout <= 0 or args.grace < 0:
        parser.error("timeout must be > 0 and grace must be >= 0")
    return args


def kill_owned_group(pgid: int, sig: int) -> None:
    try:
        os.killpg(pgid, sig)
    except ProcessLookupError:
        pass


def main() -> int:
    args = parse_args()
    started = time.monotonic()
    timed_out = False
    signal_sent = None
    exit_code = None

    proc = subprocess.Popen(
        args.cmd,
        start_new_session=True,
    )
    pgid = proc.pid

    try:
        exit_code = proc.wait(timeout=args.timeout)
    except subprocess.TimeoutExpired:
        timed_out = True
        signal_sent = "SIGTERM"
        if proc.poll() is None:
            kill_owned_group(pgid, signal.SIGTERM)
        try:
            proc.wait(timeout=args.grace)
        except subprocess.TimeoutExpired:
            signal_sent = "SIGTERM+SIGKILL"
            if proc.poll() is None:
                kill_owned_group(pgid, signal.SIGKILL)
            try:
                proc.wait(timeout=5.0)
            except subprocess.TimeoutExpired:
                signal_sent = "SIGTERM+SIGKILL_UNCONFIRMED"
        exit_code = 124
    except KeyboardInterrupt:
        signal_sent = "SIGINT_FORWARDED_SIGTERM"
        if proc.poll() is None:
            kill_owned_group(pgid, signal.SIGTERM)
        try:
            proc.wait(timeout=args.grace)
        except subprocess.TimeoutExpired:
            signal_sent = "SIGINT_FORWARDED_SIGKILL"
            if proc.poll() is None:
                kill_owned_group(pgid, signal.SIGKILL)
            proc.wait(timeout=5.0)
        exit_code = 130

    elapsed = round(time.monotonic() - started, 3)
    summary = {
        "timed_out": timed_out,
        "exit_code": exit_code,
        "elapsed_sec": elapsed,
        "timeout_sec": args.timeout,
        "signal_sent": signal_sent,
        "pgid_isolated": True,
        "note": "PGID termination does not guarantee detached setsid descendants are gone.",
    }
    encoded = json.dumps(summary, ensure_ascii=False, indent=2) + "\n"
    if args.summary_out is not None:
        args.summary_out.write_text(encoded, encoding="utf-8")
    else:
        sys.stderr.write(encoded)
    return int(exit_code)


if __name__ == "__main__":
    raise SystemExit(main())
