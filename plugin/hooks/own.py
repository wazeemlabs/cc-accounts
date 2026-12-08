#!/usr/bin/env python3
"""Gives a conversation to the account it is about to run on.

  own.py --projects DIR --lock FILE --config FILE --session ID

Claude Code (from 2.1.337) records the account a conversation started on in
`session-owner` rows of its transcript, and an interactive session resumed on
any other login stops at "This session belongs to another account": exit,
change login, or copy the conversation to the new account. A move between
the accounts cc-accounts runs is exactly that resume, so before cca starts a
conversation on an account it rewrites those rows to the account's login,
read from its config (`oauthAccount`). The conversation keeps its id, which
the account, model and task records and the editor's tab are keyed by.

Only between accounts of one organization: a conversation of another is left
as it is, and Claude Code asks. Only the rows' account changes; every other row is copied
byte for byte, through the same rewrite as the prune and under its lock. A
transcript already owned by the account is not touched. An account with no
login in its config (signed out, or a long-lived token alone) leaves the
transcript as it is, and Claude Code asks as it would without cc-accounts.
"""
import argparse
import fcntl
import json
import os
import sys

# The prune beside this script; tests load this file by its path.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from prune import rewrite, samples, transcripts  # noqa: E402
from transcript_rows import scan  # noqa: E402

OWNER = 'session-owner'


def login(config):
    """The (account, organization) ids an account's config is signed in as,
    or None when it holds no login."""
    try:
        with open(config) as file:
            account = json.load(file).get('oauthAccount')
    except FileNotFoundError:
        return None
    if not isinstance(account, dict):
        return None
    ids = account.get('accountUuid'), account.get('organizationUuid')
    return ids if all(isinstance(value, str) and value for value in ids) else None


def owned(line, ids):
    """The row `line` given to the account in `ids`, or None when it is not an
    owner row of another account in the same organization. A conversation of
    another organization is never given away: an organization's policy can bar
    its conversations from leaving it, and Claude Code's prompt is that check."""
    try:
        data = json.loads(line)
    except ValueError:
        return None
    if not isinstance(data, dict) or data.get('type') != OWNER:
        return None
    if data.get('organizationUuid') != ids[1] or data.get('accountUuid') == ids[0]:
        return None
    data['accountUuid'] = ids[0]
    return (json.dumps(data, separators=(',', ':')) + '\n').encode()


def own(path, ids):
    """Gives the transcript at `path` to `ids`. True when it rewrote rows."""
    with open(path, 'rb') as source:
        # A plain pass first: most resumes find the rows already theirs, and
        # the scan parses every row of what can be tens of megabytes.
        if not any(OWNER.encode() in line and owned(line, ids) is not None for line in source):
            return False
        size = os.fstat(source.fileno()).st_size
        rows, whole = scan(source, size)
        lines = {}
        for index, row in enumerate(rows):
            if row.kind != OWNER:
                continue
            source.seek(row.offset)
            line = owned(source.read(row.length), ids)
            if line is not None:
                lines[index] = line
        if not lines:
            return False
        read = samples(source.fileno(), whole)
        return rewrite(path, source, rows, whole, read, frozenset(), lines, 'given its new owner')


def main(argv=None):
    parser = argparse.ArgumentParser(prog='own.py')
    parser.add_argument('--projects', required=True)
    parser.add_argument('--lock', required=True)
    parser.add_argument('--config', required=True)
    parser.add_argument('--session', required=True)
    args = parser.parse_args(argv)
    ids = login(args.config)
    if ids is None or not os.path.isdir(args.projects):
        return 0
    with open(args.lock, 'w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        for path in transcripts(args.projects, args.session):
            if own(path, ids):
                print(f'{path}: now owned by account {ids[0]}', flush=True)
    return 0


if __name__ == '__main__':
    sys.exit(main())
