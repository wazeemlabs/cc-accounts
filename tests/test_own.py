"""Tests for plugin/hooks/own.py, which gives a conversation to the account
it is about to run on.
Run: python3 -m unittest discover -s tests"""
import importlib.util
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest

HERE = pathlib.Path(__file__).resolve().parent
SCRIPT = HERE.parent / 'plugin' / 'hooks' / 'own.py'
spec = importlib.util.spec_from_file_location('own', SCRIPT)
own = importlib.util.module_from_spec(spec)
spec.loader.exec_module(own)

SESSION = '0f4a6c1e-1111-4222-8333-944455556666'
OLD = {'accountUuid': 'old-account', 'organizationUuid': 'org'}
NEW = {'accountUuid': 'new-account', 'organizationUuid': 'org'}


def owner(ids):
    return {'type': 'session-owner', **ids, 'via': 'login', 'sessionId': SESSION}


def line(row):
    # Claude Code's own spacing, so an untouched row can be told from a rewritten one.
    return json.dumps(row) + '\n'


class Own(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        root = pathlib.Path(self.dir.name)
        self.projects = root / 'projects'
        (self.projects / '-project').mkdir(parents=True)
        self.path = self.projects / '-project' / f'{SESSION}.jsonl'
        self.config = root / 'config.json'
        self.lock = root / 'prune.lock'
        self.write_config({'oauthAccount': {'emailAddress': 'new@example.com', **NEW}})

    def tearDown(self):
        self.dir.cleanup()

    def write_config(self, value):
        self.config.write_text(json.dumps(value))

    def run_own(self):
        return subprocess.run([sys.executable, '-I', str(SCRIPT), '--projects', str(self.projects),
                               '--lock', str(self.lock), '--config', str(self.config), '--session', SESSION],
                              capture_output=True, text=True, check=True)

    def test_every_owner_row_is_given_to_the_account_and_nothing_else_changes(self):
        rows = [line(owner(OLD)), line({'type': 'user', 'message': {'content': 'héllo'}}),
                line(owner(OLD)), 'not json\n', line({'type': 'assistant', 'accountUuid': 'old-account'})]
        self.path.write_text(''.join(rows))
        os.chmod(self.path, 0o600)
        self.run_own()
        after = self.path.read_text().splitlines(keepends=True)
        self.assertEqual(len(after), len(rows))
        for index in (0, 2):
            self.assertEqual(json.loads(after[index]), owner(NEW))
        for index in (1, 3, 4):
            self.assertEqual(after[index], rows[index])
        self.assertEqual(os.stat(self.path).st_mode & 0o777, 0o600)

    def test_a_transcript_the_account_already_owns_is_not_rewritten(self):
        self.path.write_text(line(owner(NEW)) + line({'type': 'user'}))
        before = os.stat(self.path)
        self.run_own()
        after = os.stat(self.path)
        self.assertEqual((before.st_ino, before.st_mtime_ns), (after.st_ino, after.st_mtime_ns))

    def test_a_conversation_of_another_organization_is_never_given_away(self):
        theirs = owner({'accountUuid': 'old-account', 'organizationUuid': 'other-org'})
        self.path.write_text(line(theirs))
        self.run_own()
        self.assertEqual(json.loads(self.path.read_text()), theirs)

    def test_an_account_with_no_login_leaves_the_transcript_alone(self):
        for config in ({}, {'oauthAccount': {'emailAddress': 'x@example.com'}}, None):
            if config is None:
                self.config.unlink()
            else:
                self.write_config(config)
            self.path.write_text(line(owner(OLD)))
            self.run_own()
            self.assertEqual(json.loads(self.path.read_text()), owner(OLD))

    def test_a_subagent_transcript_of_the_conversation_is_given_too(self):
        agents = self.projects / '-project' / SESSION / 'subagents'
        agents.mkdir(parents=True)
        agent = agents / 'agent-1.jsonl'
        agent.write_text(line(owner(OLD)))
        self.path.write_text(line(owner(OLD)))
        self.run_own()
        self.assertEqual(json.loads(agent.read_text()), owner(NEW))

    def test_other_conversations_are_left_alone(self):
        other = self.projects / '-project' / 'aaaaaaaa-1111-4222-8333-944455556666.jsonl'
        other.write_text(line(owner(OLD)))
        self.path.write_text(line(owner(OLD)))
        self.run_own()
        self.assertEqual(json.loads(other.read_text()), owner(OLD))

    def test_a_row_still_being_written_is_carried_over_as_it_is(self):
        self.path.write_text(line(owner(OLD)) + '{"type":"user","mess')
        self.run_own()
        self.assertTrue(self.path.read_text().endswith('{"type":"user","mess'))

    def test_only_an_owner_row_of_another_login_is_rewritten(self):
        ids = (NEW['accountUuid'], NEW['organizationUuid'])
        self.assertIsNone(own.owned(line({'type': 'user', **OLD}).encode(), ids))
        self.assertIsNone(own.owned(line(owner(NEW)).encode(), ids))
        self.assertIsNone(own.owned(b'[1]\n', ids))
        self.assertEqual(json.loads(own.owned(line(owner(OLD)).encode(), ids)), owner(NEW))

    def test_a_conversation_with_no_transcript_is_nothing_to_do(self):
        self.assertEqual(self.run_own().stdout, '')


if __name__ == '__main__':
    unittest.main()
