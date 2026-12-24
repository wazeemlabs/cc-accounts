#!/usr/bin/env python3
"""The conversations open in terminals (open/<id>.json, which open.ts writes),
and where their tabs are.

open_sessions.py --root DIR

Asks Ghostty for its windows, tabs and splits, and saves where each running
conversation is in open-places.json. A conversation no longer on screen keeps
the place it had, for `cca reopen` (libexec/cca-reopen, which reads both files
through this module) to put it back. One run answers for every session, since
a tab opened or closed moves the others and an idle session records nothing:
runs take a lock, and one that waited while another asked Ghostty leaves its
answer.
"""
import argparse
import calendar
import fcntl
import json
import os
import pathlib
import re
import subprocess
import sys
import tempfile
import time

UUID = re.compile(r'^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$')
# Two readings of one process's start can differ by a second on Linux, where
# ps works it out from the boot time.
START_SLACK = 2
OSASCRIPT_SECONDS = 20

# One line per terminal: its window, the window's place from the front, its
# tab, the tab's index and whether it is the selected one, its place among
# the tab's splits, its tty, its own id, which Ghostty keeps when it restores
# its windows, and the name the person gave the tab ('' when it
# shows the program's own title). Inside the block `tab` is Ghostty's class, so
# the cells are parted by the character's number. Each `of` list is one question to Ghostty; a
# question per tab took 1.6 s for 19 tabs, this 0.3 s.
LAYOUT = '''
tell application "Ghostty"
  set out to ""
  set sep to character id 9
  set windowAt to 0
  repeat with w in windows
    set windowAt to windowAt + 1
    set windowId to id of w
    set selectedId to id of selected tab of w
    set tabIds to id of tabs of w
    set ttys to tty of terminals of tabs of w
    set terminalIds to id of terminals of tabs of w
    set givens to name override of tabs of w
    repeat with t from 1 to count of tabIds
      set shown to (item t of tabIds) is selectedId
      set tabTtys to item t of ttys
      set tabTerminals to item t of terminalIds
      repeat with p from 1 to count of tabTtys
        set out to out & windowId & sep & windowAt & sep & (item t of tabIds) & sep & t & sep & shown & sep & p & sep & (item p of tabTtys) & sep & (item p of tabTerminals) & sep & (item t of givens) & linefeed
      end repeat
    end repeat
  end repeat
  return out
end tell
'''


def read_json(path):
    """The file's value, or None when there is none or it does not parse."""
    try:
        return json.loads(path.read_text(encoding='utf-8'))
    except FileNotFoundError:
        return None
    except ValueError as error:
        print(f'cca: {path} is not JSON ({error}); passed over', file=sys.stderr)
        return None


def write_json(path, value):
    handle, temp = tempfile.mkstemp(dir=path.parent, prefix=f'{path.name}.')
    with os.fdopen(handle, 'w', encoding='utf-8') as out:
        json.dump(value, out)
        out.write('\n')
    os.replace(temp, path)


def is_record(value, session):
    return (isinstance(value, dict) and value.get('sessionId') == session and isinstance(value.get('pid'), int)
            and all(isinstance(value.get(key), str) for key in ('started', 'tty', 'cwd', 'term', 'name'))
            and isinstance(value.get('at'), (int, float)))


def records(root):
    """{conversation id: record}, those that are well formed."""
    found = {}
    for path in sorted((root / 'open').glob('*.json')):
        if not UUID.match(path.stem):
            continue
        value = read_json(path)
        if value is not None and is_record(value, path.stem):
            found[path.stem] = value
    return found


def places(root):
    value = read_json(root / 'open-places.json')
    held = value.get('places') if isinstance(value, dict) else None
    return held if isinstance(held, dict) else {}


def start_seconds(text):
    """`Wed Dec 23 18:51:36 2026`, in UTC, as seconds; None when it is not one."""
    try:
        return calendar.timegm(time.strptime(' '.join(text.split()), '%a %b %d %H:%M:%S %Y'))
    except ValueError:
        return None


def processes():
    """{pid: when it started}, every process on the machine."""
    env = {**os.environ, 'TZ': 'UTC0', 'LC_ALL': 'C'}
    text = subprocess.run(['ps', '-axo', 'pid=,lstart='], capture_output=True, text=True, check=True, env=env).stdout
    found = {}
    for line in text.splitlines():
        pid, _, started = line.strip().partition(' ')
        if pid.isdigit():
            found[int(pid)] = start_seconds(started)
    return found


def runs(running, pid, started):
    """Whether the process `pid` that started at `started` still runs, and
    not another that was given its number since."""
    now, then = running.get(pid), start_seconds(started)
    return now is not None and then is not None and abs(now - then) <= START_SLACK


def parse_layout(text):
    """{tty: place} from LAYOUT's lines."""
    found = {}
    for line in text.split('\n'):
        cells = line.split('\t', 8)
        if len(cells) != 9:
            continue
        window, window_at, tab, index, shown, pane, tty, terminal, given = cells
        found[os.path.basename(tty)] = {
            'window': window, 'windowAt': int(window_at), 'tab': tab, 'index': int(index),
            'shown': shown == 'true', 'pane': int(pane), 'terminal': terminal, 'given': given,
        }
    return found


def placed(open_records, held, layout, running, now):
    """The places to save: a running conversation's tab as Ghostty has it now,
    any other's as it was, and none for one off the list. `seen` is when the
    session was last known to be on screen and `gone` when it was first found
    not to be, with no word of its closing, in seconds."""
    result = {}
    for session, record in open_records.items():
        on_screen = 'closedAt' not in record and runs(running, record['pid'], record['started'])
        place = layout.get(os.path.basename(record['tty'])) if on_screen else None
        if place is not None:
            result[session] = {**place, 'seen': now}
        elif session in held:
            result[session] = held[session] if on_screen or 'closedAt' in record else {'gone': now, **held[session]}
    return result


def ask_ghostty():
    done = subprocess.run(['osascript', '-e', LAYOUT], capture_output=True, text=True, timeout=OSASCRIPT_SECONDS)
    if done.returncode != 0:
        sys.exit(f'Ghostty did not say where its tabs are: {done.stderr.strip()}')
    return parse_layout(done.stdout)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=pathlib.Path, required=True)
    root = parser.parse_args().root
    # AppleScript is how Ghostty tells; elsewhere the sessions have no places.
    if sys.platform != 'darwin':
        return
    asked = time.time()
    with open(root / 'open-places.lock', 'w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        saved = read_json(root / 'open-places.json')
        if isinstance(saved, dict) and asked <= saved.get('at', 0) <= time.time():
            return
        at = time.time()
        layout = ask_ghostty()
        write_json(root / 'open-places.json',
                   {'at': at, 'places': placed(records(root), places(root), layout, processes(), at)})


if __name__ == '__main__':
    main()
