import importlib.util
import json
import subprocess
import tempfile
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

recovery_stub = types.SimpleNamespace(recover_failed_codex=Mock(), recover_services=Mock())

spec = importlib.util.spec_from_file_location('board', Path(__file__).resolve().parents[1] / 'ui' / 'board.py')
board = importlib.util.module_from_spec(spec)
with patch.dict(sys.modules, {"team_heal": types.SimpleNamespace(recover=Mock()), "agent_recovery": recovery_stub}):
    spec.loader.exec_module(board)

VM = 'Pages free: 100.\nPages inactive: 20.\nPages speculative: 10.\nPages purgeable: 5.\n'

def result(stdout, returncode=0):
    return subprocess.CompletedProcess([], returncode, stdout, '')

class MemoryTests(unittest.TestCase):
    def test_failures_are_unknown_and_next_sample_recovers(self):
        failures = [subprocess.TimeoutExpired('vm_stat', 5), result(VM, 1), result('garbage'), result('Pages free: nope.\n')]
        for failure in failures:
            with self.subTest(failure=failure), patch.object(board.subprocess, 'run', side_effect=[failure, result(VM), result('4096')]):
                self.assertIsNone(board.mem_free_mb())
                self.assertEqual(board.mem_free_mb(), 0)

    def test_sysctl_failure_and_timeout_are_unknown(self):
        for failure in [subprocess.TimeoutExpired('sysctl', 5), result('4096', 1), result('bad'), result('0')]:
            with self.subTest(failure=failure), patch.object(board.subprocess, 'run', side_effect=[result(VM), failure, result(VM), result('4096')]) as run:
                self.assertIsNone(board.mem_free_mb())
                self.assertEqual(board.mem_free_mb(), 0)
                self.assertTrue(all(call.kwargs.get('timeout') for call in run.call_args_list))

    def test_render_displays_unknown(self):
        with tempfile.TemporaryDirectory() as tmp:
            Path(tmp, 'peers.json').write_text('{}')
            args = types.SimpleNamespace(studio=tmp, herdr='fake', kind='codex', arch_model='opus', main_model='sonnet', worker_model='haiku', kinds='')
            with patch.object(board, 'roster_status', return_value={}), patch.object(board, 'mem_free_mb', return_value=None):
                self.assertIn('unknown', ''.join(board.render(args, 0, 120, 0)))

class RosterValidationTests(unittest.TestCase):
    def test_malformed_rosters_render_without_reads_and_next_frame_recovers(self):
        with tempfile.TemporaryDirectory() as tmp:
            roster = Path(tmp, 'peers.json')
            args = types.SimpleNamespace(studio=tmp, herdr='fake', kind='codex', arch_model='opus', main_model='sonnet', worker_model='haiku', kinds='')
            heal = Mock(return_value={'alice': {'status': 'idle', 'pane': 'p1'}})
            with patch.object(board, 'team_heal', types.SimpleNamespace(recover=heal)), patch.object(board, 'agent_now', return_value='') as read, patch.object(board, 'mem_free_mb', return_value=1), patch.object(board, 'agent_recovery', types.SimpleNamespace(recover_failed_codex=Mock(), recover_services=Mock())) as recovery:
                for bad in ([], None, {'alice': 'invalid'}, {'alice': {} , 'bob': []}):
                    with self.subTest(bad=bad):
                        roster.write_text(json.dumps(bad))
                        self.assertIn('0/0', ''.join(board.render(args, 0, 120, 0)))
                heal.assert_not_called()
                read.assert_not_called()
                recovery.recover_failed_codex.assert_not_called()
                recovery.recover_services.assert_not_called()
                roster.write_text(json.dumps({'alice': {'role': 'worker-1'}}))
                self.assertIn('ready', ''.join(board.render(args, 1, 120, 0)))

class HealingTests(unittest.TestCase):
    def test_roster_scoped_healing_throttled_but_status_refreshed(self):
        peers = {'alice': {'role': 'worker-1', 'pane': 'p1'}}
        with tempfile.TemporaryDirectory() as tmp:
            Path(tmp, 'peers.json').write_text(json.dumps(peers))
            args = types.SimpleNamespace(studio=tmp, herdr='fake', kind='codex', arch_model='opus', main_model='sonnet', worker_model='haiku', kinds='')
            board._last_heal = None
            recovery_stub.recover_failed_codex.reset_mock()
            recovery_stub.recover_services.reset_mock()
            heal = Mock(side_effect=[{'alice': {'status': 'working', 'pane': 'p1'}}, {'alice': {'status': 'idle', 'pane': 'p1'}}, None, {'alice': {'status': 'working', 'pane': 'p1'}}])
            with patch.object(board, 'team_heal', types.SimpleNamespace(recover=heal), create=True), patch.object(board.time, 'monotonic', side_effect=[100, 101, 102, 131]), patch.object(board, 'agent_now', return_value='') as read_agent, patch.object(board, 'mem_free_mb', return_value=1):
                first = ''.join(board.render(args, 0, 120, 0))
                second = ''.join(board.render(args, 1, 120, 0))
                failed = ''.join(board.render(args, 2, 120, 0))
                recovered = ''.join(board.render(args, 3, 120, 0))
            self.assertIn('on it', first)
            self.assertIn('ready', second)
            self.assertNotIn('ready', failed)
            self.assertIn('on it', recovered)
            self.assertEqual(read_agent.call_count, 3)
            self.assertEqual(recovery_stub.recover_failed_codex.call_count, 2)
            recovery_stub.recover_failed_codex.assert_called_with('fake', tmp)
            self.assertEqual(recovery_stub.recover_services.call_count, 2)
            recovery_stub.recover_services.assert_called_with('fake', tmp)
            self.assertEqual([c.kwargs['rename'] for c in heal.call_args_list], [True, False, False, True])
            self.assertTrue(all(c.args == ('fake', peers) and c.kwargs['studio_dir'] == tmp for c in heal.call_args_list))

class RealHelperIntegrationTests(unittest.TestCase):
    def test_real_helper_uses_fixture_inventory_and_recovers_after_failure(self):
        helper_spec = importlib.util.spec_from_file_location('actual_team_heal', Path(__file__).resolve().parents[1] / 'lib' / 'team_heal.py')
        helper = importlib.util.module_from_spec(helper_spec)
        helper_spec.loader.exec_module(helper)
        peers = {'alice': {'role': 'worker-1', 'pane_id': 'p1', 'kind': 'codex'}}
        with tempfile.TemporaryDirectory() as tmp:
            fixture = Path(tmp, 'fixture.py')
            fixture.write_text('import json\nprint(json.dumps({"result": {"agents": [{"name": "alice", "pane_id": "p1", "agent": "codex", "agent_status": "working"}]}}))\n')
            command = sys.executable + ' ' + str(fixture)
            board._last_heal = None
            recovery_stub.recover_failed_codex.reset_mock()
            with patch.object(board, 'team_heal', helper):
                self.assertEqual(board.roster_status(command, peers, tmp), {'alice': 'working'})
                fixture.write_text('raise SystemExit(1)\n')
                self.assertEqual(board.roster_status(command, peers, tmp), {'alice': 'unknown'})
                fixture.write_text('import json\nprint(json.dumps({"result": {"agents": [{"name": "alice", "pane_id": "p1", "agent": "codex", "agent_status": "idle"}]}}))\n')
                self.assertEqual(board.roster_status(command, peers, tmp), {'alice': 'idle'})
            self.assertEqual(recovery_stub.recover_failed_codex.call_count, 1)

    def test_real_recovery_callback_with_isolated_live_fixture(self):
        root = Path(__file__).resolve().parents[1] / 'lib'
        def load(name):
            spec = importlib.util.spec_from_file_location('actual_' + name, root / (name + '.py'))
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
            return module
        peers = {'alice': {'role': 'worker-1', 'pane_id': 'p1', 'kind': 'codex'}}
        with tempfile.TemporaryDirectory() as tmp:
            Path(tmp, 'peers.json').write_text(json.dumps(peers))
            fixture = Path(tmp, 'fixture.py')
            fixture.write_text('import json\nprint(json.dumps({"result": {"agents": [{"name": "alice", "pane_id": "p1", "agent": "codex", "agent_status": "idle"}]}}))\n')
            board._last_heal = None
            with patch.object(board, 'team_heal', load('team_heal')), patch.object(board, 'agent_recovery', load('agent_recovery')):
                self.assertEqual(board.roster_status(sys.executable + ' ' + str(fixture), peers, tmp), {'alice': 'idle'})
            self.assertTrue(Path(tmp, 'recovery.lock').exists())
            self.assertFalse(Path(tmp, 'recovery-attempts.json').exists())

    def test_no_recovery_for_failed_inventory_or_empty_roster(self):
        with tempfile.TemporaryDirectory() as tmp:
            for peers, table in [({'alice': {}}, None), ({}, {})]:
                board._last_heal = None
                recovery_stub.recover_failed_codex.reset_mock()
                recovery_stub.recover_services.reset_mock()
                with patch.object(board, 'team_heal', types.SimpleNamespace(recover=Mock(return_value=table))):
                    board.roster_status('fake', peers, tmp)
                recovery_stub.recover_failed_codex.assert_not_called()
                recovery_stub.recover_services.assert_not_called()

    def test_recovery_exception_does_not_stop_status(self):
        board._last_heal = None
        with tempfile.TemporaryDirectory() as tmp, patch.object(board, 'team_heal', types.SimpleNamespace(recover=Mock(return_value={'alice': {'status': 'idle'}}))), patch.object(recovery_stub, 'recover_failed_codex', side_effect=RuntimeError('fixture')), patch.object(recovery_stub, 'recover_services') as services:
            self.assertEqual(board.roster_status('fake', {'alice': {}}, tmp), {'alice': 'idle'})
            services.assert_called_once_with('fake', tmp)
        board._last_heal = None
        with tempfile.TemporaryDirectory() as tmp, patch.object(board, 'team_heal', types.SimpleNamespace(recover=Mock(return_value={'alice': {'status': 'idle'}}))), patch.object(recovery_stub, 'recover_services', side_effect=RuntimeError('fixture')):
            self.assertEqual(board.roster_status('fake', {'alice': {}}, tmp), {'alice': 'idle'})

if __name__ == '__main__':
    unittest.main()
