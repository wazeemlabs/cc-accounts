#!/usr/bin/env python3
"""Ends a Claude Code process that hangs while it quits for a move.

  end_guard.py PID [--grace SECONDS] [--term SECONDS]

A terminal's move or restart quits Claude Code with /exit, and cca reopens the
conversation once the process has ended. One that hangs on the way out holds
the tab for good (2026-12-29: macOS's fseventsd was stuck on a disk that had
gone, and Claude Code, which had already said goodbye and left the session
list, waited in FSEventStreamStop for its answer; SIGTERM did nothing). The plugin
starts this as such a session ends (guardEnd in switching.ts). It returns at
once and leaves a process of its own behind, in its own session, so nothing
that ends with Claude Code ends it. That one waits the grace for the process
to end by itself, then sends SIGTERM, then SIGKILL.

The process is known by its pid and its start time, so a pid that has passed
to another program is never signalled.
"""
import argparse
import os
import signal
import subprocess
import sys
import time

POLL_SECONDS = 0.5


def started(pid):
    """When the process started, as ps prints it; None once it has ended."""
    done = subprocess.run(['ps', '-o', 'stat=,lstart=', '-p', str(pid)], capture_output=True, text=True,
                          env={**os.environ, 'TZ': 'UTC0', 'LC_ALL': 'C'})
    stat, _, start = done.stdout.strip().partition(' ')
    # A zombie has ended: only its parent has not read its status yet.
    return None if not stat or stat.startswith('Z') else ' '.join(start.split())


def ended(pid, start, seconds):
    """Waits up to `seconds` for the process to end; whether it did."""
    until = time.monotonic() + seconds
    while started(pid) == start:
        if time.monotonic() >= until:
            return False
        time.sleep(POLL_SECONDS)
    return True


def guard(pid, start, grace, term):
    for seconds, signum in ((grace, signal.SIGTERM), (term, signal.SIGKILL)):
        if ended(pid, start, seconds):
            return
        try:
            os.kill(pid, signum)
        except ProcessLookupError:
            return  # It ended between the look and the signal.


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('pid', type=int)
    # A quitting Claude Code takes a second or two; its SessionEnd hooks more.
    parser.add_argument('--grace', type=float, default=30)
    parser.add_argument('--term', type=float, default=5)
    args = parser.parse_args()
    start = started(args.pid)
    if start is None:
        sys.exit(f'process {args.pid} is not running')
    if os.fork():
        return
    os.setsid()
    # The caller reads this script's output to its end: hold none of it open.
    null = os.open(os.devnull, os.O_RDWR)
    for fd in (0, 1, 2):
        os.dup2(null, fd)
    guard(args.pid, start, args.grace, args.term)


if __name__ == '__main__':
    main()
