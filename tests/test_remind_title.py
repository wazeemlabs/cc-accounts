"""Tests for plugin/hooks/remind-title.py, the plugin's SessionStart hook.
Run: python3 -m unittest discover -s tests"""
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest

HOOKS = pathlib.Path(__file__).resolve().parent.parent / 'plugin' / 'hooks'
SCRIPT = HOOKS / 'remind-title.py'
SESSION = '0f4a6c1e-1111-4222-8333-944455556666'


class RemindTitle(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = pathlib.Path(self.tmp.name) / 'accounts'
        (self.root / 'roles').mkdir(parents=True)
        (self.root / 'accounts.tsv').write_text('1\t/home/me/.claude\n')

    def hook(self, text):
        return subprocess.run([sys.executable, '-I', str(SCRIPT)], input=text, capture_output=True, text=True,
                              env={**os.environ, 'CCA_ROOT': str(self.root)})

    def said(self, role=None):
        if role is not None:
            (self.root / 'roles' / f'{SESSION}.json').write_text(role)
        done = self.hook(json.dumps({'session_id': SESSION, 'hook_event_name': 'SessionStart', 'source': 'startup'}))
        self.assertEqual((done.returncode, done.stderr), (0, ''))
        output = json.loads(done.stdout)['hookSpecificOutput']
        self.assertEqual(output['hookEventName'], 'SessionStart')
        return output['additionalContext']

    def test_a_session_with_no_title_is_asked_to_set_one(self):
        self.assertIn('call describe_session with a title', self.said())

    def test_a_session_with_a_title_is_asked_to_check_it(self):
        self.assertIn('title is "QC", and its line: reviews é', self.said(json.dumps({'title': 'QC', 'line': 'reviews é'}, ensure_ascii=False)))

    def test_a_title_a_person_set_with_no_line_says_so(self):
        self.assertIn('title is "QC", and its line: (none)', self.said(json.dumps({'title': 'QC', 'line': ''})))

    def test_a_record_with_no_title_counts_as_none(self):
        self.assertIn('call describe_session with a title', self.said('{"line": "x"}'))

    def test_a_session_cca_does_not_manage_is_told_nothing(self):
        (self.root / 'accounts.tsv').unlink()
        done = self.hook(json.dumps({'session_id': SESSION}))
        self.assertEqual((done.returncode, done.stdout, done.stderr), (0, '', ''))

    def test_input_that_names_no_conversation_or_a_broken_record_is_reported(self):
        for text in ('{"session_id": "../x"}', '[]', 'not json'):
            done = self.hook(text)
            self.assertEqual((done.returncode, done.stdout), (1, ''), text)
            self.assertIn('could not remind', done.stderr)
        (self.root / 'roles' / f'{SESSION}.json').write_text('{')
        self.assertEqual(self.hook(json.dumps({'session_id': SESSION})).returncode, 1)

    def test_the_plugin_declares_it_as_a_command_hook_on_session_start(self):
        declared = json.loads((HOOKS / 'hooks.json').read_text())['hooks']['SessionStart'][0]['hooks'][0]
        self.assertEqual(declared, {'type': 'command', 'command': 'python3 "${CLAUDE_PLUGIN_ROOT}/hooks/remind-title.py"'})


if __name__ == '__main__':
    unittest.main()
