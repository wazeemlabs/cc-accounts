"""Tests for `cca reopen`: libexec/cca-reopen, and the records and tab places
it reads through plugin/hooks/open_sessions.py.
Run: python3 -m unittest discover -s tests"""
import contextlib
import importlib.machinery
import importlib.util
import io
import json
import os
import pathlib
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock

HERE = pathlib.Path(__file__).resolve().parent
LIBEXEC = HERE.parent / 'libexec' / 'cca-reopen'
loader = importlib.machinery.SourceFileLoader('cca_reopen', str(LIBEXEC))
spec = importlib.util.spec_from_loader('cca_reopen', loader)
reopen = importlib.util.module_from_spec(spec)
loader.exec_module(reopen)
import open_sessions  # noqa: E402  (cca-reopen puts its folder on the path)

NOW = 1_798_000_000
STARTED = 'Wed Dec 23 18:51:36 2026'
STARTED_AT = open_sessions.start_seconds(STARTED)


def uuid(number):
    return f'0f4a6c1e-1111-4222-8333-{number:012d}'


def place(window, index, tab=None, pane=1, shown=False, window_at=1, given='', terminal='T'):
    return {'window': window, 'windowAt': window_at, 'tab': tab or f'{window}-{index}', 'index': index, 'shown': shown, 'pane': pane, 'terminal': terminal, 'given': given}


class World(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.shared = pathlib.Path(folder.name) / 'shared'
        self.root = self.shared / 'accounts'
        for path in ('open', 'roles', 'background'):
            (self.root / path).mkdir(parents=True)
        for path in ('sessions', 'projects/-work'):
            (self.shared / path).mkdir(parents=True)
        self.work = pathlib.Path(folder.name) / 'work'
        self.work.mkdir()

    def session(self, number, closed=None, transcript=True, **extra):
        value = {'sessionId': uuid(number), 'pid': 1000 + number, 'started': STARTED, 'tty': f'ttys{number:03d}', 'cwd': str(self.work),
                 'term': 'ghostty', 'name': f'session {number}', 'mode': 'auto', 'at': (NOW - 5000) * 1000, **extra}
        if closed is not None:
            value['closedAt'] = closed * 1000
        (self.root / 'open' / f'{uuid(number)}.json').write_text(json.dumps(value))
        if transcript:
            (self.shared / 'projects' / '-work' / f'{uuid(number)}.jsonl').write_text('{}\n')
        return value

    def place(self, places):
        (self.root / 'open-places.json').write_text(json.dumps({'at': 0, 'places': {uuid(n): p for n, p in places.items()}}))

    def sets(self, boot=NOW - 100_000, running=None):
        found = reopen.closed_sets(self.root, self.shared, NOW, boot, running or {})
        return [[int(record['sessionId'][-12:]) for record in closed] for closed in found]

    def run_main(self, *args, returncode=0, boot=NOW - 100_000, running=None, terminals=None, layout=None, tty=None, folder=None, stops_after=None):
        """What the command prints, its exit status and the AppleScripts it ran.
        Ghostty opens every tab it is asked for, or stops after some. `layout`
        is where its terminals are, by tty, and `tty` the one the command is
        typed in; what then starts there is left in `self.started`."""
        scripts, self.started = [], None

        def execv(path, words):
            self.started = (path, words, os.getcwd())

        def osascript(argv, **_):
            if argv[0] == 'ps' and '-axww' in argv:
                return subprocess.CompletedProcess(argv, 0, '/opt/cca run\n', '')
            if argv[0] == 'ps':
                return subprocess.CompletedProcess(argv, 0, ''.join(f'{pid:>5} {args}\n' for pid, (_, args) in terminals.items()), '')
            if argv[2] == open_sessions.LAYOUT:
                return subprocess.CompletedProcess(argv, 0, ''.join('\t'.join(map(str, (
                    p['window'], p['windowAt'], p['tab'], p['index'], str(p['shown']).lower(), p['pane'], f'/dev/{name}', p['terminal'], p['given'],
                ))) + '\n' for name, p in (layout or {}).items()), '')
            if argv[2] == reopen.TERMINALS:
                return subprocess.CompletedProcess(argv, 0, ''.join(f'{pid} {t}\n' for pid, (t, _) in (terminals or {}).items()), '')
            scripts.append(argv[2])
            if returncode:
                return subprocess.CompletedProcess(argv, returncode, '', 'not allowed')
            opened = re.findall(r'set out to out & "(.*?)" & linefeed', argv[2])[:stops_after]
            return subprocess.CompletedProcess(argv, 0, '\n'.join([*opened, *(['error no such window'] if stops_after is not None else [])]), '')

        out, err, status = io.StringIO(), io.StringIO(), 0
        before = os.getcwd()
        self.addCleanup(os.chdir, before)
        os.chdir(folder or self.work.parent)
        with mock.patch.object(sys, 'argv', ['cca-reopen', '--root', str(self.root), '--shared', str(self.shared), '--cca', '/opt/cca', *args]), \
                mock.patch.object(reopen, 'boot_seconds', lambda: boot), mock.patch.object(reopen, 'processes', lambda: running or {}), \
                mock.patch.object(reopen.time, 'time', lambda: NOW), mock.patch.object(reopen.sys, 'platform', 'darwin'), \
                mock.patch.object(reopen.subprocess, 'run', osascript), mock.patch.object(reopen, 'own_tty', lambda: tty), \
                mock.patch.object(reopen.os, 'execv', execv), contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            try:
                reopen.main()
            except SystemExit as stop:
                status = stop.code
        os.chdir(before)
        return out.getvalue(), err.getvalue(), status, scripts


class Sets(World):
    def test_windows_closed_one_after_another_are_one_set_and_an_older_closing_is_another(self):
        self.session(1, NOW - 60)
        self.session(2, NOW - 60 - reopen.SET_GAP)
        self.session(3, NOW - 61 - 2 * reopen.SET_GAP)
        self.assertEqual(self.sets(), [[1, 2], [3]])

    def test_a_session_still_running_is_in_none(self):
        self.session(1)
        self.session(2, NOW - 60)
        self.assertEqual(self.sets(running={1001: STARTED_AT}), [[2]])

    def test_a_process_given_the_pid_since_does_not_keep_a_session_out(self):
        self.session(1)
        self.assertEqual(self.sets(running={1001: STARTED_AT + 600}), [[1]])

    def test_a_conversation_open_anywhere_else_is_in_none(self):
        self.session(1, NOW - 60)
        (self.shared / 'sessions' / '77.json').write_text(json.dumps({'pid': 77, 'sessionId': uuid(1), 'procStart': STARTED}))
        self.assertEqual(self.sets(running={77: STARTED_AT}), [])
        self.assertEqual(self.sets(), [[1]], 'an entry a dead process left counts for nothing')

    def test_a_session_closed_before_its_first_message_is_in_none(self):
        self.session(1, NOW - 60, transcript=False)
        self.assertEqual(self.sets(), [])

    def test_a_restart_ends_every_session_at_once(self):
        # Seen hours apart; one had time to say it closed as the machine went down.
        boot = NOW - 600
        self.session(1, at=(NOW - 90_000) * 1000)
        self.session(2, at=(NOW - 700) * 1000)
        self.session(3, boot - 40)
        self.session(4, boot - reopen.RESTART_SECONDS - 1000)
        found = self.sets(boot=boot)
        self.assertEqual([sorted(closed) for closed in found], [[1, 2, 3], [4]])

    def test_a_crash_with_no_restart_counts_from_when_the_session_was_last_seen(self):
        record = {'at': (NOW - 5000) * 1000}
        for boot in (NOW - 100_000, None):
            self.assertEqual(reopen.closed_seconds(record, None, boot, []), NOW - 5000)
            self.assertEqual(reopen.closed_seconds(record, {'seen': NOW - 50}, boot, [NOW - 60]), NOW - 50)

    def test_a_session_that_could_not_say_it_closed_joins_the_closing_that_ended_it(self):
        self.session(1, NOW - 60)
        self.session(2, at=(NOW - 40_000) * 1000)
        self.session(3, NOW - 50_000)
        self.assertEqual([sorted(closed) for closed in self.sets()], [[1, 2], [3]])

    def test_a_tab_being_opened_is_left_out_until_it_has_had_its_time(self):
        self.session(1, NOW - 600, reopenedAt=(NOW - 5) * 1000)
        self.session(2, NOW - 600, reopenedAt=(NOW - reopen.OPENING_SECONDS - 1) * 1000)
        self.assertEqual(self.sets(), [[2]])

    def test_a_tab_still_starting_its_session_after_that_time_is_left_out_too(self):
        self.session(1, NOW - 600, reopenedAt=(NOW - 900) * 1000)
        self.session(2, NOW - 600)
        with mock.patch.object(reopen, 'resuming', lambda session: True):
            self.assertEqual(self.sets(), [[2]], 'only one that was reopened is asked about')

    def test_a_session_cca_starts_again_for_a_move_is_not_closed(self):
        self.session(1, NOW - 5, cca=50)
        # The same number given to a later process is not the cca it ran under.
        self.session(2, NOW - 5, cca=51)
        self.assertEqual(self.sets(running={50: STARTED_AT - 1, 51: STARTED_AT + 900}), [[2]])
        self.assertEqual(self.sets(), [[1, 2]])

    def test_what_the_night_ended_is_one_set_though_only_some_could_say_so(self):
        # Shut down at eleven, started at eight.
        boot, down = NOW - 60, NOW - 32_400
        self.session(1, down)
        self.session(2, down + 3)
        self.session(3, at=(down - 7000) * 1000)
        self.session(4, down - 6000)
        self.assertEqual([sorted(closed) for closed in self.sets(boot=boot)], [[1, 2, 3], [4]])

    def test_a_crash_found_out_does_not_wait_for_a_later_closing_or_restart(self):
        self.session(1, NOW - 60)
        self.session(2)
        self.place({2: {**place('w', 1), 'seen': NOW - 4000, 'gone': NOW - 3900}})
        self.assertEqual(self.sets(), [[1], [2]])
        self.assertEqual(self.sets(boot=NOW - 30), [[1], [2]])

    def test_a_file_that_is_not_a_record_is_passed_over(self):
        self.session(1, NOW - 60)
        (self.root / 'open' / f'{uuid(2)}.json').write_text('{"sessionId"')
        (self.root / 'open' / f'{uuid(3)}.json').write_text(json.dumps({'sessionId': uuid(3)}))
        (self.root / 'open' / 'notes.json').write_text('{}')
        with contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(self.sets(), [[1]])


class Windows(World):
    def layout(self, places):
        for number in places:
            self.session(number, NOW - 60)
        self.place(places)
        closed, = reopen.closed_sets(self.root, self.shared, NOW, NOW - 100_000, {})
        return [[[int(record['sessionId'][-12:]) for record in tab] for tab in window] for window in reopen.windows_of(closed)]

    def test_each_window_gets_its_tabs_in_order_and_the_front_window_opens_last(self):
        self.assertEqual(self.layout({
            1: place('front', 2), 2: place('front', 1), 3: place('back', 1, window_at=2), 4: place('front', 3),
        }), [[[3]], [[2], [1], [4]]])

    def test_splits_stay_in_one_tab(self):
        self.assertEqual(self.layout({1: place('w', 1, tab='t', pane=2), 2: place('w', 1, tab='t', pane=1), 3: place('w', 2)}), [[[2, 1], [3]]])

    def test_two_tabs_recorded_at_one_index_stay_two_tabs(self):
        self.assertEqual(self.layout({1: place('w', 3, tab='a'), 2: place('w', 3, tab='b')}), [[[1], [2]]])

    def test_sessions_with_no_place_share_a_window(self):
        self.session(1, NOW - 60, at=1)
        self.session(2, NOW - 60, at=2)
        closed, = reopen.closed_sets(self.root, self.shared, NOW, None, {})
        self.assertEqual([len(window) for window in reopen.windows_of(closed)], [2])


class Reopening(World):
    def test_the_last_set_opens_each_session_in_its_folder_and_mode(self):
        self.session(1, NOW - 60)
        self.session(2, NOW - 60, mode=None)
        self.session(3, NOW - 9000)
        self.place({1: place('w', 1), 2: place('w', 2, shown=True)})
        out, err, status, (script,) = self.run_main()
        self.assertEqual((err, status), ('', 0))
        self.assertIn('Reopening 2 sessions in 1 window, closed 1 minute ago:', out)
        self.assertEqual(script.count('new window'), 1)
        self.assertEqual(script.count('new tab'), 1)
        self.assertIn(f'initial working directory:"{self.work}"', script)
        self.assertIn(f'initial input:"/opt/cca run --resume {uuid(1)} --permission-mode auto\\n"', script)
        self.assertIn(f'initial input:"/opt/cca run --resume {uuid(2)}\\n"', script)
        # The tab that was in front is.
        self.assertLess(script.index('set t to new tab'), script.rindex('set f to t'))
        self.assertIn('select tab f', script)
        self.assertNotIn(uuid(3), script)

    def test_a_tab_ghostty_restored_with_a_shell_is_used_and_no_other_opened_for_it(self):
        for number in (1, 2, 3):
            self.session(number, NOW - 60)
        self.place({1: place('w', 1, terminal='A'), 2: place('w', 2, terminal='B'), 3: place('w', 3, terminal='C')})
        # B's tab runs another session now, under cca's own bash, and C's is gone.
        _, _, status, (script,) = self.run_main(terminals={11: ('A', '-/bin/zsh'), 12: ('B', '/bin/bash /opt/cca run --resume')})
        self.assertEqual(status, 0)
        self.assertIn('set s to first terminal whose id is "A"\n', script)
        self.assertIn(f'input text "cd {self.work} && ', script)
        self.assertEqual(script.count('input text'), 1)
        self.assertEqual((script.count('new window'), script.count('new tab')), (1, 1))
        for number in (1, 2, 3):
            self.assertEqual(script.count(f'--resume {uuid(number)}'), 1)

    def test_a_tab_two_sessions_ran_in_takes_the_last_one(self):
        self.session(1, NOW - 60, at=1)
        self.session(2, NOW - 60, at=2)
        self.place({1: place('w', 1, terminal='A'), 2: place('w', 1, terminal='A')})
        _, _, _, (script,) = self.run_main(terminals={11: ('A', '-zsh')})
        self.assertEqual((script.count('input text'), script.count('new window')), (1, 1))
        self.assertIn(uuid(2), script.split('new surface configuration')[0])

    def test_all_uses_a_tab_once_though_two_sets_name_it(self):
        self.session(1, NOW - 60)
        self.session(2, NOW - 9000)
        self.place({1: place('w', 1, terminal='A'), 2: place('w', 1, terminal='A')})
        _, _, _, scripts = self.run_main('all', terminals={11: ('A', '-zsh')})
        self.assertEqual([(uuid(2) in s, 'input text' in s) for s in scripts], [(True, False), (False, True)])

    def test_tabs_go_back_into_their_window_when_it_is_still_open(self):
        for number in (1, 2, 3):
            self.session(number, NOW - 60)
        self.place({1: place('open', 2, shown=True), 2: place('open', 3), 3: place('shut', 1, window_at=2)})
        _, _, _, (script,) = self.run_main(layout={'ttys001': place('open', 1, terminal='P'), 'ttys002': place('other', 1, terminal='Q')})
        self.assertEqual((script.count('new window'), script.count('new tab in w')), (1, 2))
        self.assertIn('set w to first window whose id is "open"', script)
        self.assertNotIn('whose id is "shut"', script)

    def test_what_opened_before_ghostty_stopped_is_not_opened_again(self):
        self.session(1, NOW - 60)
        self.session(2, NOW - 60)
        self.place({1: place('w', 1), 2: place('w', 2)})
        out, err, status, _ = self.run_main(stops_after=1)
        self.assertEqual(status, 1)
        self.assertIn('no such window', err)
        printed = out.split('Run each of these')[1]
        self.assertEqual((uuid(1) in printed, uuid(2) in printed), (False, True))
        self.assertEqual(self.sets(), [[2]])

    @unittest.skipUnless(shutil.which('osacompile') and pathlib.Path('/Applications/Ghostty.app').exists(), 'needs Ghostty')
    def test_the_script_is_one_ghostty_can_compile(self):
        for number in (1, 2, 3, 4):
            self.session(number, NOW - 60)
        self.place({1: place('open', 1, given='A "b"'), 2: place('new', 1, tab='t'), 3: place('new', 1, tab='t', pane=2), 4: place('w', 1, terminal='A')})
        _, _, _, (script,) = self.run_main(layout={'ttys001': place('open', 1), 'ttys002': place('typed', 1, terminal='Z')}, tty='ttys002',
                                           terminals={11: ('A', '-zsh')})
        for text in (script, reopen.TERMINALS, open_sessions.LAYOUT):
            done = subprocess.run(['osacompile', '-o', str(self.work / 'x.scpt'), '-e', text], capture_output=True, text=True)
            self.assertEqual(done.stderr, '')

    def test_only_a_shell_with_nothing_to_run_is_at_its_prompt(self):
        for line in ('-/bin/zsh', '-zsh', '/bin/bash --noprofile --norc', 'fish -l', 'zsh -il'):
            self.assertTrue(reopen.at_prompt(line.split()), line)
        for line in ('', '/bin/bash /opt/cca run', 'bash -c ls', 'zsh -lc ls', 'vim', 'sh build.sh', '/usr/bin/login -flp me zsh'):
            self.assertFalse(reopen.at_prompt(line.split()), line)

    def test_a_second_run_does_not_open_the_same_tabs_again(self):
        self.session(1, NOW - 60)
        self.run_main()
        out, _, status, scripts = self.run_main()
        self.assertEqual((status, scripts), (0, []))
        self.assertIn('Nothing to reopen', out)

    def test_a_session_cut_off_mid_turn_is_told_to_go_on_only_with_continue(self):
        def close():
            self.session(1, NOW - 60, working=True)
            for number in (2, 3, 4, 5):
                self.session(number, NOW - 60, working=False)
        close()
        # 2 waited for a build, 3 only watched, 4 had nothing, 5's turn was stopped with Esc.
        for number, held in ((2, {'tasks': [{'id': 'b', 'type': 'shell'}]}), (3, {'tasks': [{'id': 'm', 'type': 'monitor'}]}),
                             (4, {'tasks': []}), (5, {'turn': 't1'})):
            (self.root / 'background' / uuid(number)).write_text(json.dumps(held))
        listed, *_ = self.run_main('list')
        self.assertEqual((listed.count('cut off mid-turn'), listed.count('was waiting for background work')), (1, 1))
        out, _, _, (script,) = self.run_main('--continue')
        self.assertEqual(script.count('[cc-accounts]'), 2)
        self.assertNotIn('wait for you', out)
        close()
        out, _, _, (script,) = self.run_main()
        self.assertNotIn('[cc-accounts]', script)
        self.assertIn('wait for you', out)

    def test_all_opens_every_set_of_the_last_day_and_a_number_one(self):
        self.session(1, NOW - 60)
        self.session(2, NOW - 9000)
        self.session(3, NOW - reopen.ALL_SECONDS - 1)
        _, _, _, scripts = self.run_main('all')
        self.assertEqual([uuid(n) in ''.join(scripts) for n in (1, 2, 3)], [True, True, False])
        _, _, _, (script,) = self.run_main('1')
        self.assertIn(uuid(3), script)

    def test_a_set_that_is_not_there_or_a_word_it_does_not_know_is_refused(self):
        self.session(1, NOW - 60)
        for words in (['2'], ['0'], ['every'], ['1', '2']):
            _, _, status, scripts = self.run_main(*words)
            self.assertIsInstance(status, str, words)
            self.assertEqual(scripts, [], words)

    def test_a_folder_that_is_gone_is_said_and_the_others_open(self):
        self.session(1, NOW - 60)
        self.session(2, NOW - 60, cwd=str(self.work / 'gone'))
        _, err, status, (script,) = self.run_main()
        self.assertIn('session 2 is left out', err)
        self.assertEqual(status, 1)
        self.assertIn(uuid(1), script)
        self.assertNotIn(uuid(2), script)

    def test_when_ghostty_refuses_the_commands_are_printed_and_the_set_stays(self):
        self.session(1, NOW - 60)
        out, err, status, _ = self.run_main(returncode=1)
        self.assertIn('not allowed', err)
        self.assertEqual(status, 1)
        self.assertIn(f'cd {shlex.quote(str(self.work))} && /opt/cca run --resume {uuid(1)} --permission-mode auto', out)
        self.assertEqual(self.sets(), [[1]])

    def test_another_terminals_sessions_are_printed_as_commands(self):
        self.session(1, NOW - 60, term='iTerm.app')
        out, _, status, scripts = self.run_main()
        self.assertEqual((status, scripts), (0, []))
        self.assertIn(f'--resume {uuid(1)}', out)

    def test_the_title_a_session_gave_itself_is_shown_before_its_name(self):
        self.session(1, NOW - 60)
        self.session(2, NOW - 60)
        self.session(3, NOW - 60, name='')
        (self.root / 'roles' / f'{uuid(1)}.json').write_text('{"title": "Quality Control"}')
        out, *_ = self.run_main('list')
        for shown in ('Quality Control', 'session 2', uuid(3)[:8]):
            self.assertIn(shown, out)
        self.assertNotIn('session 1', out)

    def test_a_tab_the_person_named_is_listed_and_opened_under_that_name(self):
        self.session(1, NOW - 60)
        self.session(2, NOW - 60)
        self.place({1: place('w', 1), 2: place('w', 2, given='AI "QC" 1')})
        out, _, _, (script,) = self.run_main()
        self.assertIn('AI "QC" 1', out)
        self.assertIn('set name override of t to "AI \\"QC\\" 1"', script)
        self.assertEqual(script.count('name override'), 1)

    def test_a_folder_name_cannot_end_the_applescript_string(self):
        folder = self.work / 'a "b" \\c'
        folder.mkdir()
        record = self.session(1, NOW - 60, cwd=str(folder))
        text = reopen.quoted(record['cwd'])
        self.assertEqual(text, '"' + str(self.work) + '/a \\"b\\" \\\\c"')
        if shutil.which('osascript'):
            done = subprocess.run(['osascript', '-e', f'return {text}'], capture_output=True, text=True)
            self.assertEqual(done.stdout.rstrip('\n'), record['cwd'])


class Folders(World):
    def setUp(self):
        super().setUp()
        self.other = self.work.parent / 'work-other'
        (self.work / 'inner').mkdir()
        self.other.mkdir()

    def test_in_a_projects_folder_only_its_sessions_and_those_below_it_open(self):
        self.session(1, NOW - 60)
        self.session(2, NOW - 60, cwd=str(self.work / 'inner'))
        self.session(3, NOW - 60, cwd=str(self.other))
        out, _, status, (script,) = self.run_main(folder=self.work)
        self.assertEqual([uuid(n) in script for n in (1, 2, 3)], [True, True, False])
        self.assertEqual(status, 0)
        self.assertIn('Reopening 2 sessions', out)
        self.assertIn('1 closed session of another folder is left as it is', out)
        self.assertEqual(self.sets(), [[3]])

    def test_the_last_set_is_the_last_with_a_session_of_the_folder(self):
        self.session(1, NOW - 60, cwd=str(self.other))
        self.session(2, NOW - 9000)
        self.session(3, NOW - 20_000)
        _, _, _, (script,) = self.run_main(folder=self.work)
        self.assertIn(uuid(2), script)
        out, *_ = self.run_main('list', folder=self.work)
        self.assertNotIn('session 1', out)
        self.assertIn('1. 1 session, closed', out)
        self.assertIn('session 3', out)

    def test_above_the_projects_every_session_opens_and_none_is_said_to_be_left(self):
        self.session(1, NOW - 60)
        self.session(2, NOW - 60, cwd=str(self.other))
        out, _, _, (script,) = self.run_main()
        self.assertEqual([uuid(n) in script for n in (1, 2)], [True, True])
        self.assertNotIn('left as', out)

    def test_a_folder_with_none_closed_says_how_many_others_have(self):
        self.session(1, NOW - 60, cwd=str(self.other))
        self.session(2, NOW - 60, cwd=str(self.other))
        out, _, status, scripts = self.run_main(folder=self.work)
        self.assertEqual((status, scripts), (0, []))
        self.assertIn('Nothing to reopen in', out)
        self.assertIn('2 closed sessions of other folders are left', out)

    def test_a_folder_reached_through_a_link_is_the_folder(self):
        link = self.work.parent / 'link'
        link.symlink_to(self.work)
        self.session(1, NOW - 60)
        _, _, _, (script,) = self.run_main(folder=link)
        self.assertIn(uuid(1), script)


class TypedIn(World):
    """The window and the tab `cca reopen` is typed in."""
    HERE = {'ttys009': place('typed', 1, tab='own', terminal='Z')}

    def test_the_tabs_open_in_the_window_it_is_typed_in_and_the_first_in_its_tab(self):
        for number in (1, 2, 3):
            self.session(number, NOW - 60)
        self.place({1: place('gone', 2), 2: place('gone', 1, given='QC'), 3: place('gone', 3)})
        _, _, status, (script,) = self.run_main(layout=self.HERE, tty='ttys009')
        self.assertEqual(status, 0)
        self.assertEqual((script.count('new window'), script.count('new tab in w'), script.count('input text')), (0, 2, 0))
        self.assertIn('set w to first window whose id is "typed"', script)
        self.assertNotIn(f'--resume {uuid(2)}', script, 'the first tab starts here and not in the script')
        self.assertLess(script.index('set t to first tab of w whose id is "own"'), script.index('name override of t to "QC"'))
        self.assertLess(script.index('name override of t to "QC"'), script.index('new tab in w'))
        self.assertEqual(self.started, ('/opt/cca', ['/opt/cca', 'run', '--resume', uuid(2), '--permission-mode', 'auto'], os.path.realpath(self.work)))
        self.assertEqual(self.sets(), [], 'the one started here is on record as opening too')

    def test_the_other_windows_of_the_set_open_as_they_were(self):
        for number in (1, 2, 3):
            self.session(number, NOW - 60)
        self.place({1: place('front', 1), 2: place('back', 1, window_at=2), 3: place('back', 2, window_at=2)})
        _, _, _, (script,) = self.run_main(layout=self.HERE, tty='ttys009')
        self.assertEqual((script.count('new window'), script.count('new tab in w')), (1, 1))
        self.assertEqual(self.started[1][3], uuid(1))

    def test_splits_of_the_first_tab_open_beside_it(self):
        self.session(1, NOW - 60)
        self.session(2, NOW - 60)
        self.place({1: place('gone', 1, tab='t', pane=1), 2: place('gone', 1, tab='t', pane=2)})
        _, _, _, (script,) = self.run_main(layout=self.HERE, tty='ttys009')
        self.assertLess(script.index('set s to first terminal whose id is "Z"'), script.index('split s direction right'))
        self.assertEqual(self.started[1][3], uuid(1))

    def test_a_split_tab_is_not_taken_and_its_window_is(self):
        self.session(1, NOW - 60)
        layout = {**self.HERE, 'ttys010': place('typed', 1, tab='own', pane=2, terminal='Y')}
        _, _, _, (script,) = self.run_main(layout=layout, tty='ttys009')
        self.assertEqual((script.count('new window'), script.count('new tab in w')), (0, 1))
        self.assertIsNone(self.started)

    def test_tabs_whose_own_window_is_open_go_there_and_the_tab_typed_in_stays(self):
        self.session(1, NOW - 60)
        self.place({1: place('old', 2)})
        _, _, _, (script,) = self.run_main(layout={**self.HERE, 'ttys001': place('old', 1)}, tty='ttys009')
        self.assertIn('set w to first window whose id is "old"', script)
        self.assertIsNone(self.started)

    def test_typed_in_a_restored_tab_its_own_session_comes_back_there(self):
        # After a restart Ghostty's windows have new ids and its terminals their own.
        for number in (1, 2, 3):
            self.session(number, NOW - 60)
        self.place({1: place('before', 1, terminal='A'), 2: place('before', 2, terminal='Z'), 3: place('before', 3, terminal='C')})
        layout = {'ttys001': place('typed', 1, terminal='A'), **self.HERE}
        _, _, _, (script,) = self.run_main(layout=layout, tty='ttys009', terminals={11: ('A', '-zsh'), 12: ('Z', 'python3 -I cca-reopen')})
        self.assertEqual(self.started[1][3], uuid(2))
        self.assertEqual((script.count('input text'), script.count('new window'), script.count('new tab in w')), (1, 0, 1))
        self.assertIn('set w to first window whose id is "typed"', script)

    def test_with_all_only_the_newest_set_takes_the_window(self):
        self.session(1, NOW - 60)
        self.session(2, NOW - 9000)
        _, _, _, (older, newest) = self.run_main('all', layout=self.HERE, tty='ttys009')
        self.assertEqual((older.count('new window'), newest.count('new window')), (1, 0))
        self.assertEqual(self.started[1][3], uuid(1))

    def test_nothing_starts_in_the_tab_when_ghostty_stopped_before_it(self):
        self.session(1, NOW - 60)
        out, _, status, _ = self.run_main(layout=self.HERE, tty='ttys009', stops_after=0)
        self.assertEqual((status, self.started), (1, None))
        self.assertIn(uuid(1), out.split('Run each of these')[1])

    def test_run_in_no_terminal_it_opens_a_window_as_before(self):
        self.session(1, NOW - 60)
        _, _, _, (script,) = self.run_main(layout=self.HERE)
        self.assertEqual(script.count('new window'), 1)
        self.assertIsNone(self.started)


class Places(World):
    LINES = 'win-1\t1\ttab-a\t1\ttrue\t1\t/dev/ttys001\tT\t\nwin-1\t1\ttab-b\t2\tfalse\t1\t/dev/ttys002\tT\tQC\tnight\n\n'

    def test_ghosttys_lines_give_each_tty_its_place(self):
        found = open_sessions.parse_layout(self.LINES)
        self.assertEqual(found['ttys001'], place('win-1', 1, tab='tab-a', shown=True))
        self.assertEqual(found['ttys002'], place('win-1', 2, tab='tab-b', given='QC\tnight'))

    def test_a_closed_session_keeps_its_place_though_another_has_its_tty_now(self):
        self.session(1)
        self.session(2, NOW - 60, tty='ttys001')
        self.session(3, tty='ttys001', pid=5)
        held = {uuid(2): place('old', 4), uuid(3): place('older', 5), uuid(9): place('gone', 1)}
        found = open_sessions.placed(open_sessions.records(self.root), held, open_sessions.parse_layout(self.LINES), {1001: STARTED_AT}, NOW)
        self.assertEqual(found, {uuid(1): {**place('win-1', 1, tab='tab-a', shown=True), 'seen': NOW}, uuid(2): place('old', 4),
                                 uuid(3): {**place('older', 5), 'gone': NOW}})

    def test_a_session_found_gone_without_a_word_keeps_when_that_was(self):
        self.session(1)
        held = {uuid(1): {**place('w', 1), 'seen': NOW - 100}}
        for now in (NOW, NOW + 50):
            held = open_sessions.placed(open_sessions.records(self.root), held, {}, {}, now)
        self.assertEqual(held[uuid(1)]['gone'], NOW)
        back = open_sessions.placed(open_sessions.records(self.root), held, {'ttys001': place('w', 2)}, {1001: STARTED_AT}, NOW + 60)
        self.assertEqual(back[uuid(1)], {**place('w', 2), 'seen': NOW + 60})

    def test_the_script_parts_its_cells_by_number_since_tab_is_ghosttys_own_word(self):
        self.assertNotIn('& tab', open_sessions.LAYOUT)
        self.assertIn('character id 9', open_sessions.LAYOUT)

    @unittest.skipUnless(sys.platform == 'darwin', 'Ghostty is asked on macOS alone')
    def test_sessions_that_ask_at_once_share_one_answer(self):
        self.session(1)
        tools = self.work / 'bin'
        tools.mkdir()
        (tools / 'osascript').write_text(f'#!/bin/sh\necho asked >> {self.work}/asked\nsleep 1\nprintf "%s" "{self.LINES}"\n')
        (tools / 'osascript').chmod(0o755)
        env = {**os.environ, 'PATH': f'{tools}:{os.environ["PATH"]}'}
        argv = [sys.executable, '-I', open_sessions.__file__, '--root', str(self.root)]
        children = [subprocess.Popen(argv, env=env) for _ in range(6)]
        self.assertEqual([child.wait(timeout=30) for child in children], [0] * 6)
        self.assertLessEqual((self.work / 'asked').read_text().count('asked'), 2)
        self.assertLessEqual(json.loads((self.root / 'open-places.json').read_text())['at'], time.time())


class Machine(unittest.TestCase):
    def test_ps_and_the_boot_time_read_as_this_machine_gives_them(self):
        running = open_sessions.processes()
        self.assertLess(abs(time.time() - running[os.getpid()]), 3600)
        self.assertLessEqual(reopen.boot_seconds(), running[os.getpid()] + open_sessions.START_SLACK)


if __name__ == '__main__':
    unittest.main()
