"""Tests for libexec/cca-keep-args against a saved `claude --help`.
Run: python3 -m unittest discover -s tests"""
import importlib.machinery
import importlib.util
import pathlib
import unittest

HERE = pathlib.Path(__file__).resolve().parent
loader = importlib.machinery.SourceFileLoader('keep_args', str(HERE.parent / 'libexec' / 'cca-keep-args'))
spec = importlib.util.spec_from_loader('keep_args', loader)
keep_args = importlib.util.module_from_spec(spec)
loader.exec_module(keep_args)
TABLE = keep_args.arities((HERE / 'fixtures' / 'claude-help.txt').read_text())


def keep(*args):
    return keep_args.keep(list(args), TABLE)


class Arities(unittest.TestCase):
    def test_reads_each_kind_of_option(self):
        self.assertEqual(TABLE['--model'], ('--model', 'one'))
        self.assertEqual(TABLE['--add-dir'], ('--add-dir', 'many'))
        self.assertEqual(TABLE['-r'], ('--resume', 'optional'))
        self.assertEqual(TABLE['--dangerously-skip-permissions'], ('--dangerously-skip-permissions', 'flag'))
        self.assertEqual(TABLE['--bg'], ('--background', 'flag'))
        self.assertEqual(TABLE['--allowed-tools'], ('--allowed-tools', 'many'))


class InstalledClaude(unittest.TestCase):
    def test_the_installed_claude_help_still_parses(self):
        import shutil, subprocess
        claude = shutil.which('claude')
        if claude is None:
            self.skipTest('Claude Code is not installed')
        help_text = subprocess.run([claude, '--help'], capture_output=True, text=True, check=True).stdout
        table = keep_args.arities(help_text)
        self.assertEqual(table.get('--model'), ('--model', 'one'))
        self.assertEqual(table.get('-r'), ('--resume', 'optional'))
        self.assertEqual(table.get('--add-dir'), ('--add-dir', 'many'))


class Keep(unittest.TestCase):
    def test_keeps_options_with_their_values(self):
        self.assertEqual(
            keep('--model', 'opus', '--permission-mode', 'auto', '--dangerously-skip-permissions'),
            (['--model', 'opus', '--permission-mode', 'auto', '--dangerously-skip-permissions'], []))

    def test_drops_the_prompt_wherever_it_stands(self):
        self.assertEqual(keep('fix it', '--model', 'opus'), (['--model', 'opus'], ['fix it']))
        self.assertEqual(keep('--verbose', 'fix it'), (['--verbose'], ['fix it']))

    def test_drops_session_choices_and_one_shot_options(self):
        kept, dropped = keep('-r', 'abc', '-c', '--session-id', 'u', '-w', 'feat', '--fork-session', '-p', '--model', 'x')
        self.assertEqual(kept, ['--model', 'x'])
        self.assertEqual(dropped, ['-r', 'abc', '-c', '--session-id', 'u', '-w', 'feat', '--fork-session', '-p'])

    def test_an_optional_value_is_not_taken_from_the_next_option(self):
        self.assertEqual(keep('--resume', '--model', 'x'), (['--model', 'x'], ['--resume']))

    def test_variadic_values_run_to_the_next_option(self):
        self.assertEqual(keep('--add-dir', '/a', '/b', '--verbose'), (['--add-dir', '/a', '/b', '--verbose'], []))

    def test_inline_values(self):
        self.assertEqual(keep('--model=opus', '--resume=abc'), (['--model=opus'], ['--resume=abc']))

    def test_everything_after_a_double_dash_is_prompt(self):
        self.assertEqual(keep('--verbose', '--', '--model', 'x'), (['--verbose'], ['--', '--model', 'x']))

    def test_an_unknown_option_and_a_possible_value_are_dropped_not_guessed(self):
        self.assertEqual(keep('--mystery', 'thing', '--verbose'), (['--verbose'], ['--mystery', 'thing']))

    def test_empty(self):
        self.assertEqual(keep(), ([], []))



class Kept(unittest.TestCase):
    """The model and effort a move keeps replace the first run's options."""

    def setUp(self):
        import tempfile
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.file = pathlib.Path(self.tmp.name) / 'switch.keep'

    def test_kept_values_replace_either_spelling_of_the_option_and_come_last(self):
        self.assertEqual(
            keep_args.with_kept(['--model', 'opus', '--add-dir', '/a', '--effort=low'], {'model': 'claude-fable-5-2[1m]', 'effort': 'max'}),
            ['--add-dir', '/a', '--model', 'claude-fable-5-2[1m]', '--effort', 'max'])

    def test_only_what_is_kept_is_replaced(self):
        self.assertEqual(keep_args.with_kept(['--model', 'opus', '--effort', 'low'], {'effort': 'high'}),
                         ['--model', 'opus', '--effort', 'high'])
        self.assertEqual(keep_args.with_kept(['--model', 'opus'], {}), ['--model', 'opus'])

    def test_remembered_values_come_first_and_only_where_the_args_name_none(self):
        remembered = {'model': 'claude-opus-5-5', 'effort': 'xhigh'}
        self.assertEqual(keep_args.with_remembered(['--resume', 'x'], remembered),
                         ['--model', 'claude-opus-5-5', '--effort', 'xhigh', '--resume', 'x'])
        self.assertEqual(keep_args.with_remembered(['--effort=low', '--resume', 'x'], remembered),
                         ['--model', 'claude-opus-5-5', '--effort=low', '--resume', 'x'])
        self.assertEqual(keep_args.with_remembered(['--model', 'opus', '--effort', 'low'], remembered),
                         ['--model', 'opus', '--effort', 'low'])
        self.assertEqual(keep_args.with_remembered(['--resume', 'x'], {}), ['--resume', 'x'])

    def test_reads_the_plugins_lines_and_none_when_there_is_no_file(self):
        self.assertEqual(keep_args.read_kept(str(self.file)), {})
        self.file.write_text('model claude-opus-5-5\neffort xhigh\n')
        self.assertEqual(keep_args.read_kept(str(self.file)), {'model': 'claude-opus-5-5', 'effort': 'xhigh'})

    def test_a_line_that_is_no_model_or_effort_value_is_passed_over(self):
        self.file.write_text('model opus --dangerously-skip-permissions\nspeed fast\n\neffort high\nmodel\n')
        self.assertEqual(keep_args.read_kept(str(self.file)), {'effort': 'high'})

class KeptMode(unittest.TestCase):
    """The permission mode a move keeps: the one in force when it moved."""

    def test_the_kept_mode_replaces_the_first_runs_in_either_spelling(self):
        self.assertEqual(keep_args.with_kept(['--permission-mode', 'plan', '--verbose'], {'mode': 'acceptEdits'}),
                         ['--verbose', '--permission-mode', 'acceptEdits'])
        self.assertEqual(keep_args.with_kept(['--permission-mode=plan'], {'mode': 'auto'}), ['--permission-mode', 'auto'])

    def test_bypass_kept_from_a_session_started_without_it_is_allowed(self):
        self.assertEqual(keep_args.with_kept(['--model', 'x'], {'mode': 'bypassPermissions'}),
                         ['--model', 'x', '--allow-dangerously-skip-permissions', '--permission-mode', 'bypassPermissions'])

    def test_a_session_started_in_bypass_and_moved_out_of_it_keeps_its_mode_and_bypass_in_reach(self):
        self.assertEqual(keep_args.with_kept(['--dangerously-skip-permissions', '--verbose'], {'mode': 'default'}),
                         ['--verbose', '--allow-dangerously-skip-permissions', '--permission-mode', 'default'])

    def test_bypass_allowed_at_launch_stays_allowed_once(self):
        self.assertEqual(keep_args.with_kept(['--allow-dangerously-skip-permissions'], {'mode': 'bypassPermissions'}),
                         ['--allow-dangerously-skip-permissions', '--permission-mode', 'bypassPermissions'])

    def test_a_flag_is_not_given_the_next_option_as_its_value(self):
        self.assertEqual(keep_args.with_kept(['--dangerously-skip-permissions', '--model', 'x'], {'mode': 'plan'}),
                         ['--model', 'x', '--allow-dangerously-skip-permissions', '--permission-mode', 'plan'])

    def test_without_a_kept_mode_the_bypass_options_stand(self):
        self.assertEqual(keep_args.with_kept(['--dangerously-skip-permissions'], {'model': 'x'}),
                         ['--dangerously-skip-permissions', '--model', 'x'])

    def test_only_a_mode_the_cli_takes_is_read(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            kept = pathlib.Path(tmp) / 'switch.keep'
            kept.write_text('mode bypassPermissions\n')
            self.assertEqual(keep_args.read_kept(str(kept)), {'mode': 'bypassPermissions'})
            kept.write_text('mode sudo\n')
            self.assertEqual(keep_args.read_kept(str(kept)), {})

    def test_a_remembered_mode_does_not_override_a_launch_in_bypass(self):
        self.assertEqual(keep_args.with_remembered(['--dangerously-skip-permissions'], {'mode': 'plan'}),
                         ['--dangerously-skip-permissions'])


class HandOver(unittest.TestCase):
    """A move's hand-over: cca runs `cca-keep-args --kept` after the session
    has exited, and it gives the conversation to the account it reopens on."""
    SESSION = '0f4a6c1e-1111-4222-8333-944455556666'

    def setUp(self):
        import json, os, stat, tempfile
        self.dir = tempfile.TemporaryDirectory()
        root = pathlib.Path(self.dir.name)
        (root / 'projects' / '-p').mkdir(parents=True)
        self.transcript = root / 'projects' / '-p' / f'{self.SESSION}.jsonl'
        self.owner = {'type': 'session-owner', 'accountUuid': 'old', 'organizationUuid': 'org', 'sessionId': self.SESSION}
        self.transcript.write_text(json.dumps(self.owner) + '\n')
        config = root / 'two.json'
        config.write_text(json.dumps({'oauthAccount': {'accountUuid': 'new', 'organizationUuid': 'org'}}))
        self.own = ['--projects', str(root / 'projects'), '--lock', str(root / 'prune.lock'),
                    '--config', str(config), '--session', self.SESSION]
        # A claude whose --help is the saved one.
        self.claude = root / 'claude'
        self.claude.write_text(f'#!/bin/sh\ncat {HERE / "fixtures" / "claude-help.txt"}\n')
        os.chmod(self.claude, stat.S_IRWXU)
        self.kept = root / 'switch.keep'

    def tearDown(self):
        self.dir.cleanup()

    def run_keep_args(self):
        import subprocess, sys
        return subprocess.run([sys.executable, '-I', str(HERE.parent / 'libexec' / 'cca-keep-args'), '--kept', str(self.kept),
                               str(self.claude), '--model', 'opus', '--resume', 'x'], capture_output=True, text=True, check=True)

    def owners(self):
        import json
        return [json.loads(line)['accountUuid'] for line in self.transcript.read_text().splitlines()]

    def test_the_conversation_is_given_away_and_the_args_still_come_out(self):
        import json
        self.kept.write_text(f'effort high\nown {json.dumps(self.own)}\n')
        done = self.run_keep_args()
        self.assertEqual(self.owners(), ['new'])
        self.assertEqual(done.stdout.split('\0')[:-1], ['--model', 'opus', '--effort', 'high'])
        self.assertEqual(done.stderr, 'cca: not carried over: --resume x\n')

    def test_an_own_line_that_is_not_owns_options_gives_nothing_away(self):
        import json
        for bad in (self.own[:-2], [*self.own[:-2], '--session', '--all'], ['--state', 'x', *self.own[2:]], 'nope'):
            with self.subTest(bad=bad):
                self.kept.write_text(f'own {json.dumps(bad)}\n')
                done = self.run_keep_args()
                self.assertEqual(self.owners(), ['old'])
                self.assertIn('not giving the conversation away', done.stderr)
                self.assertEqual(done.stdout.split('\0')[:-1], ['--model', 'opus'])

    def test_a_hand_over_that_fails_is_reported_and_the_move_goes_on(self):
        import json
        self.transcript.chmod(0o400)
        self.transcript.parent.chmod(0o500)
        try:
            self.kept.write_text(f'own {json.dumps(self.own)}\n')
            done = self.run_keep_args()
        finally:
            self.transcript.parent.chmod(0o700)
        self.assertIn(f'could not give conversation {self.SESSION} to its new account', done.stderr)
        self.assertEqual(done.stdout.split('\0')[:-1], ['--model', 'opus'])

    def test_model_and_effort_reading_passes_the_own_line_over_quietly(self):
        import io, json, contextlib
        self.kept.write_text(f'model opus\nown {json.dumps(self.own)}\n')
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            self.assertEqual(keep_args.read_kept(str(self.kept)), {'model': 'opus'})
        self.assertEqual(err.getvalue(), '')


if __name__ == '__main__':
    unittest.main()
