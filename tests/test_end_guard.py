"""Tests for plugin/hooks/end_guard.py, which ends a Claude Code process that
hangs while it quits for a move.
Run: python3 -m unittest discover -s tests"""
import importlib.util
import pathlib
import signal
import subprocess
import sys
import time
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parent.parent / 'plugin' / 'hooks' / 'end_guard.py'
spec = importlib.util.spec_from_file_location('end_guard', SCRIPT)
end_guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(end_guard)

DEAF = 'import signal, time; signal.signal(signal.SIGTERM, signal.SIG_IGN); print("up", flush=True); time.sleep(60)'
PLAIN = 'import time; print("up", flush=True); time.sleep(60)'
QUITS = 'import time; print("up", flush=True); time.sleep(1)'


class EndGuard(unittest.TestCase):
    def process(self, code):
        child = subprocess.Popen([sys.executable, '-c', code], stdout=subprocess.PIPE)
        self.addCleanup(child.stdout.close)
        self.addCleanup(child.wait)
        self.addCleanup(child.kill)
        child.stdout.readline()
        return child

    def start(self, pid, grace):
        return subprocess.run([sys.executable, '-I', str(SCRIPT), str(pid), '--grace', str(grace), '--term', '1'],
                              capture_output=True, text=True, timeout=10)

    def test_a_process_that_hangs_and_ignores_sigterm_is_killed(self):
        child = self.process(DEAF)
        self.assertEqual(self.start(child.pid, 1).returncode, 0)
        self.assertEqual(child.wait(15), -signal.SIGKILL)

    def test_a_process_that_hangs_gets_sigterm_first(self):
        child = self.process(PLAIN)
        self.start(child.pid, 1)
        self.assertEqual(child.wait(15), -signal.SIGTERM)

    def test_a_process_that_quits_by_itself_is_left_to(self):
        child = self.process(QUITS)
        self.start(child.pid, 10)
        self.assertEqual(child.wait(9), 0)

    def test_the_caller_is_not_held_while_it_waits(self):
        child = self.process(PLAIN)
        before = time.monotonic()
        self.start(child.pid, 6)
        self.assertLess(time.monotonic() - before, 4)
        self.assertIsNone(child.poll())

    def test_a_pid_that_passed_to_another_program_is_never_signalled(self):
        child = self.process(PLAIN)
        end_guard.guard(child.pid, 'Thu Jan 1 00:00:00 1970', 0, 0)
        self.assertIsNone(child.poll())

    def test_a_process_already_gone_is_reported(self):
        child = self.process(QUITS)
        child.wait(10)
        done = self.start(child.pid, 1)
        self.assertEqual((done.returncode, done.stderr), (1, f'process {child.pid} is not running\n'))


if __name__ == '__main__':
    unittest.main()
