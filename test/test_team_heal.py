import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(__file__)), 'lib'))
import team_heal


class RecoveryTests(unittest.TestCase):
    def setUp(self):
        self.peers = {'team-worker-1': {'pane_id': 'w1:p4', 'kind': 'codex'}}
        self.agent = {'pane_id': 'w1:p4', 'workspace_id': 'w1', 'agent': 'codex', 'agent_status': 'working'}
        self.panes = {'panes': [{'pane_id': 'w1:p4', 'workspace_id': 'w1', 'label': 'worker-1 · model · codex'}]}

    def test_exact_roster_worker_number(self):
        self.assertEqual(team_heal.scoped([self.agent], self.peers)[1], [('w1:p4', 'team-worker-1')])

    def test_foreign_workspace_and_wrong_provider_are_not_candidates(self):
        for row in (dict(self.agent, pane_id='w2:p4'), dict(self.agent, agent='claude')):
            self.assertEqual(team_heal.scoped([row], self.peers), ({}, []))

    def test_conflicting_and_duplicate_names_and_panes_fail_closed(self):
        for rows in ([dict(self.agent, name='other')], [self.agent, self.agent],
                     [self.agent, dict(self.agent, pane_id='w2:p1', name='team-worker-1')],
                     [dict(self.agent, name='team-worker-1'), dict(self.agent, pane_id='w2:p1', name='team-worker-1')]):
            self.assertEqual(team_heal.scoped(rows, self.peers), ({}, []))

    def test_rename_requires_fresh_confirmation(self):
        with mock.patch.object(team_heal, 'inventory', side_effect=[[self.agent], [dict(self.agent, name='team-worker-1')]]), mock.patch.object(team_heal, '_query', return_value=self.panes), mock.patch.object(team_heal.subprocess, 'run') as run:
            self.assertEqual(team_heal.recover('herdr', self.peers), {'team-worker-1': {'status': 'working', 'pane': 'w1:p4'}})
            self.assertEqual(run.call_args.args[0][-3:], ['rename', 'w1:p4', 'team-worker-1'])

    def test_legacy_binding_is_limited_to_unique_workspace(self):
        import json
        import tempfile
        with tempfile.TemporaryDirectory() as directory:
            with open(os.path.join(directory, 'team.json'), 'w') as f:
                json.dump({'kind': 'codex'}, f)
            workspaces = {'workspaces': [{'workspace_id': 'w1', 'label': 'team-codex'}]}
            panes = {'panes': [{'workspace_id': 'w1', 'pane_id': 'w1:p4', 'label': 'worker-1 · model · codex'},
                               {'workspace_id': 'w2', 'pane_id': 'w2:p4', 'label': 'worker-1 · model · codex'}]}
            legacy = {'team-worker-1': {'kind': 'codex'}}
            with mock.patch.object(team_heal, '_query', side_effect=[workspaces, panes]):
                bound = team_heal.legacy_bindings('herdr', legacy, directory)
                self.assertEqual(bound['team-worker-1']['pane_id'], 'w1:p4')
                self.assertEqual(bound['team-worker-1']['workspace_id'], 'w1')
            workspaces['workspaces'].append({'workspace_id': 'w2', 'label': 'team-codex'})
            with mock.patch.object(team_heal, '_query', return_value=workspaces):
                self.assertEqual(team_heal.legacy_bindings('herdr', legacy, directory), legacy)

    def test_saved_codex_pane_allows_generic_title(self):
        row = dict(self.agent, terminal_title_stripped='Codex')
        self.assertEqual(team_heal.scoped([row], self.peers)[1], [('w1:p4', 'team-worker-1')])

    def test_legacy_mixed_team_uses_role_kinds(self):
        import json
        import tempfile
        with tempfile.TemporaryDirectory() as directory:
            with open(os.path.join(directory, 'team.json'), 'w') as f:
                json.dump({'kind': 'claude', 'kinds': {'architect': 'claude', 'worker-1': 'codex'}}, f)
            peers = {'team-architect': {'kind': 'claude'}, 'team-worker-1': {'kind': 'codex'}}
            ws = {'workspaces': [{'workspace_id': 'w1', 'label': 'team-mixed'}]}
            panes = {'panes': [{'workspace_id': 'w1', 'pane_id': 'w1:p1', 'label': 'architect · model · claude'},
                               {'workspace_id': 'w1', 'pane_id': 'w1:p4', 'label': 'worker-1 · model · codex'}]}
            with mock.patch.object(team_heal, '_query', side_effect=[ws, panes]):
                bound = team_heal.legacy_bindings('herdr', peers, directory)
                self.assertEqual(bound['team-worker-1']['pane_id'], 'w1:p4')

    def test_bound_workspace_must_match_inventory(self):
        peers = {'team-worker-1': {'pane_id': 'w1:p4', 'kind': 'codex', 'workspace_id': 'w1'}}
        self.assertEqual(team_heal.scoped([dict(self.agent, workspace_id='w2')], peers), ({}, []))

    def test_malformed_roster_is_unknown(self):
        for roster in (None, [], 'bad', 3, {'team-worker-1': []}):
            self.assertIsNone(team_heal.recover('herdr', roster))

    def test_reused_pane_label_or_workspace_never_renamed(self):
        for pane in (dict(self.panes['panes'][0], label='main · model · codex'),
                     dict(self.panes['panes'][0], workspace_id='w2')):
            with mock.patch.object(team_heal, 'inventory', return_value=[self.agent]), mock.patch.object(team_heal, '_query', return_value={'panes': [pane]}), mock.patch.object(team_heal.subprocess, 'run') as run:
                self.assertEqual(team_heal.recover('herdr', self.peers), {})
                run.assert_not_called()

    def test_recorded_pane_label_must_match(self):
        peer = {'team-worker-1': dict(self.peers['team-worker-1'], pane_label='worker-1 · old · codex')}
        with mock.patch.object(team_heal, 'inventory', return_value=[self.agent]), mock.patch.object(team_heal, '_query', return_value=self.panes), mock.patch.object(team_heal.subprocess, 'run') as run:
            self.assertEqual(team_heal.recover('herdr', peer), {})
            run.assert_not_called()

    def test_inventory_failure_is_unknown_and_no_rename_mode(self):
        with mock.patch.object(team_heal, 'inventory', return_value=None):
            self.assertIsNone(team_heal.recover('herdr', self.peers))
        with mock.patch.object(team_heal, 'inventory', return_value=[self.agent]), mock.patch.object(team_heal.subprocess, 'run') as run:
            self.assertEqual(team_heal.recover('herdr', self.peers, rename=False), {})
            run.assert_not_called()


if __name__ == '__main__':
    unittest.main()
