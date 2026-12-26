"""What the plugin's command hooks share: where cca keeps its state, and the
session a hook's input names.

They are command hooks, declared in hooks.json, and not hooks of the plugin's
module, because Claude Code's built-in cc-plugin-sec-default plugin (seated
for Team and Enterprise organizations and managed settings) sends the classic
events on past every installed plugin's module.
"""
import os
import re

UUID_RE = re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')


def root():
    return os.environ.get('CCA_ROOT') or os.path.join(os.path.expanduser('~'), '.claude-shared', 'accounts')


def is_managed(state):
    """Whether cca holds accounts here: a session without them is left alone."""
    return os.path.isfile(os.path.join(state, 'accounts.tsv'))


def session_of(hook_input):
    """The conversation the input names; ValueError when it names none."""
    if not isinstance(hook_input, dict):
        raise ValueError('the hook input is not a JSON object')
    session_id = hook_input.get('session_id')
    if not isinstance(session_id, str) or not UUID_RE.match(session_id):
        raise ValueError(f'session_id {session_id!r} is not a conversation id')
    return session_id
