"""How far into each conversation's transcript prune.py has looked for a
compaction, for `--since`: a session asks at every turn's end, and only a
compact boundary written since the last look is worth reading the transcript
whole for. Kept in a file of its own, `{path: [inode, offset, boundary]}`,
small enough to rewrite at every turn's end. `boundary` is the uuid of the
last main-loop compact boundary seen (None: none yet), so a compaction is
told from a file read whole again (another writer's, or a rewrite) that
holds only the boundary already seen; a tail a plugin before 0.39.0 wrote
has none."""
import json
import os
import sys

from transcript_rows import row_of

# In every compact boundary row, however its JSON is spaced: only a row
# holding it is parsed.
WORD = b'compact_boundary'


def read(path):
    try:
        with open(path) as handle:
            value = json.load(handle)
    except FileNotFoundError:
        return {}
    except ValueError as error:
        print(f'cc-accounts: {path} is not a tails file ({error}); every transcript is looked at again', file=sys.stderr)
        return {}
    return value if isinstance(value, dict) else {}


def write(path, tails):
    temp = f'{path}.{os.getpid()}.tmp'
    try:
        with open(temp, 'w') as handle:
            json.dump(tails, handle, sort_keys=True)
            handle.write('\n')
        os.replace(temp, path)
    except BaseException:
        if os.path.exists(temp):
            os.remove(temp)
        raise


def forget(tail):
    """A tail whose file is no longer known (prune.py rewrote it), keeping the
    boundary it saw."""
    return [None, 0, tail[2]] if isinstance(tail, list) and len(tail) == 3 else None


def compacted(path, tail):
    """Whether the transcript at `path` may have been compacted since `tail`
    saw it; whether it surely was, by a boundary the tail had not seen; and its
    tail now: the file, the end of its last whole row and its last boundary.

    It may have when a main-loop compact boundary was written after the tail,
    and when the tail does not tell: none was kept, or the file is another
    (a prune's rewrite and Claude Code's own compaction each put a new file at
    the path) or shorter than the tail (Claude Code removed a row in place).
    It surely was when the last boundary read is not the one the tail holds;
    with no tail, or one with no boundary record, that cannot be told."""
    with open(path, 'rb') as source:
        status = os.fstat(source.fileno())
        recorded = isinstance(tail, list) and len(tail) == 3
        seen = tail[2] if recorded else None
        known = (isinstance(tail, list) and len(tail) in (2, 3) and tail[0] == status.st_ino
                 and isinstance(tail[1], int) and 0 <= tail[1] <= status.st_size)
        offset = tail[1] if known else 0
        found = not known
        last = seen if known else None
        source.seek(offset)
        while offset < status.st_size:
            line = source.readline(status.st_size - offset)
            if not line.endswith(b'\n'):
                # A row still being written: the next look reads it whole.
                break
            if WORD in line:
                row = row_of(offset, line)
                if row.boundary is not None:
                    found = True
                    last = row.uuid if row.uuid is not None else last
            offset += len(line)
        surely = recorded and last is not None and last != seen
        return found, surely, [status.st_ino, offset, last]
