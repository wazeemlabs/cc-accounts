#!/usr/bin/env python3
"""SessionStart hook: reminds a session of the title others find it by.

Prints the reminder as the start's additional context: to set a title and a
line when the conversation has none, and to check them when it has. They are
kept by roles.ts in <CCA_ROOT>/roles/<session id>.json, which also offers the
tool that sets them. A session that cca does not manage is told nothing.
"""
import json
import os
import sys

# The module beside this script, also where Python is run isolated.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from hook_input import is_managed, root, session_of  # noqa: E402

TOOL = 'describe_session'


def role_of(state, session_id):
    """The conversation's title and line, or None when it has none on record."""
    try:
        with open(os.path.join(state, 'roles', f'{session_id}.json'), encoding='utf-8') as f:
            role = json.load(f)
    except FileNotFoundError:
        return None
    if not isinstance(role, dict) or not isinstance(role.get('title'), str) or not isinstance(role.get('line'), str):
        return None
    return role['title'], role['line']


def reminder(role):
    if role is None:
        return (f'cc-accounts: other sessions find this one by a short title. Once you know your job here, call {TOOL} with a '
                'title of two to five words for your role and one line on what you are doing; call it again when that changes.')
    title, line = role
    return (f'cc-accounts: this session\'s title is "{title}", and its line: {line or "(none)"}. '
            f'If your job has changed, call {TOOL} to say so; other sessions read it in ListAgents and send by the title.')


def main():
    state = root()
    if not is_managed(state):
        return 0
    try:
        text = reminder(role_of(state, session_of(json.load(sys.stdin))))
    except (ValueError, OSError) as error:
        # Exit 1: Claude Code shows the hook's error and goes on.
        print(f'cc-accounts: could not remind this session of its title: {error}', file=sys.stderr)
        return 1
    print(json.dumps({'hookSpecificOutput': {'hookEventName': 'SessionStart', 'additionalContext': text}}))
    return 0


if __name__ == '__main__':
    sys.exit(main())
