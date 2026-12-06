import importlib.util
import json
import os
import tempfile
import unittest
from types import SimpleNamespace
from unittest import mock

spec = importlib.util.spec_from_file_location('herdr_target', os.path.join(os.path.dirname(__file__), '..', 'lib', 'herdr_target.py'))
ht = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ht)

class ResolveTests(unittest.TestCase):
    def test_uses_shared_recovery_for_roster_target(self):
        with tempfile.TemporaryDirectory() as project:
            os.mkdir(os.path.join(project, '.studio'))
            with open(os.path.join(project, '.studio', 'peers.json'), 'w') as f:
                json.dump({'team-worker-1': {'pane_id': 'w1:p1', 'kind': 'codex'}}, f)
            helper = "def recover(command, peers, studio_dir=None):\n return {'team-worker-1': {'pane': 'w1:p1'}}\n"
            self.assertEqual(ht.resolve('team-worker-1', 'herdr', project, helper), 'w1:p1')
            self.assertIsNone(ht.resolve('team-worker-2', 'herdr', project, helper))

    def test_shared_helper_recovers_unnamed_agent_from_real_roster(self):
        with tempfile.TemporaryDirectory() as project:
            directory = os.path.join(project, '.studio')
            os.mkdir(directory)
            with open(os.path.join(directory, 'peers.json'), 'w') as f:
                json.dump({'team-architect': {'pane_id': 'w1:p1', 'workspace_id': 'w1', 'kind': 'codex'}}, f)
            helper_path = os.path.join(os.path.dirname(__file__), '..', 'lib', 'team_heal.py')
            with open(helper_path) as f:
                helper = f.read()
            unnamed = {'pane_id': 'w1:p1', 'workspace_id': 'w1', 'agent': 'codex', 'agent_status': 'idle'}
            named = dict(unnamed, name='team-architect')
            def result(rows):
                return SimpleNamespace(returncode=0, stdout=json.dumps({'result': {'agents': rows}}))
            pane_result = SimpleNamespace(returncode=0, stdout=json.dumps({'result': {'panes': [{'pane_id': 'w1:p1', 'workspace_id': 'w1', 'label': 'architect · model · codex'}]}}))
            with mock.patch('subprocess.run', side_effect=[result([unnamed]), pane_result, SimpleNamespace(returncode=0), result([named])]) as run:
                self.assertEqual(ht.resolve('team-architect', 'herdr --session test', project, helper), 'w1:p1')
                self.assertEqual(run.call_args_list[2].args[0][-3:], ['rename', 'w1:p1', 'team-architect'])

    def test_architect_discovery_requires_one_project_roster(self):
        with tempfile.TemporaryDirectory(prefix='project with spaces ') as project:
            studio = os.path.join(project, '.studio')
            os.mkdir(studio)
            with open(os.path.join(studio, 'peers.json'), 'w') as f:
                json.dump({'studio-architect': {'kind': 'codex'}}, f)
            self.assertEqual(ht.architect(project), 'studio-architect')
            other = os.path.join(studio, 'teams', 'other')
            os.makedirs(other)
            with open(os.path.join(other, 'peers.json'), 'w') as f:
                json.dump({'other-architect': {'kind': 'claude'}}, f)
            self.assertIsNone(ht.architect(project))

    def test_duplicate_rosters_refuse_target(self):
        with tempfile.TemporaryDirectory() as project:
            for relative in ('.studio', '.studio/teams/codex'):
                folder = os.path.join(project, relative)
                os.makedirs(folder, exist_ok=True)
                with open(os.path.join(folder, 'peers.json'), 'w') as f:
                    json.dump({'team-worker-1': {}}, f)
            self.assertIsNone(ht.resolve('team-worker-1', 'herdr', project, ''))
