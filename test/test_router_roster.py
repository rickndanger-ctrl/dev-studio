"""The router retains queued notes until its peer roster is usable."""
import importlib.util
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('router_roster_test', ROOT / 'router/router.py')
router = importlib.util.module_from_spec(spec)
spec.loader.exec_module(router)


class StopLoop(Exception):
    pass


class RouterRosterTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='router-roster-fixture-')
        self.addCleanup(self.temp.cleanup)
        self.studio = Path(self.temp.name)
        self.outbox = self.studio / 'mail/outbox'
        self.outbox.mkdir(parents=True)
        self.message = self.outbox / 'note.json'
        self.payload = json.dumps({'id': 'm1', 't': 1, 'from': 'team-main', 'to': 'team-worker-1', 'text': 'hello'})
        self.message.write_text(self.payload)
        self.roster = self.studio / 'peers.json'
        self.args = SimpleNamespace(review_bin='', studio=str(self.studio), herdr='fake-herdr', once=True, interval='0')

    def test_invalid_roster_never_invokes_recovery_or_handles_message(self):
        for value in ('[]', '["x"]', '{}', '{"worker": []}', '{"worker": {"role": []}}', '{invalid', 'null'):
            with self.subTest(roster=value):
                self.roster.write_text(value)
                with mock.patch.object(router.team_heal, 'recover') as heal, mock.patch.object(router, 'recover_services') as services, mock.patch.object(router, 'recover_failed_codex') as native, mock.patch.object(router, 'judge') as judge, mock.patch.object(router, 'deliver') as deliver:
                    router.cmd_daemon(self.args)
                    for call in (heal, services, native, judge, deliver):
                        call.assert_not_called()
                self.assertEqual(self.message.read_text(), self.payload)
                self.assertEqual(list((self.studio / 'mail/held').iterdir()), [])
                self.assertEqual(list((self.studio / 'mail/delivered').iterdir()), [])

    def test_daemon_waits_then_delivers_when_roster_is_fixed(self):
        self.roster.write_text('["broken"]')
        self.args.once = False
        roster = {'team-main': {'role': 'main'}, 'team-worker-1': {'role': 'worker'}}
        table = {'team-main': {'status': 'idle', 'pane': 'w1:p1'}, 'team-worker-1': {'status': 'idle', 'pane': 'w1:p2'}}
        sleeps = []
        def advance(_):
            sleeps.append(1)
            if len(sleeps) == 1:
                self.assertEqual(self.message.read_text(), self.payload)
                heal.assert_not_called()
                services.assert_not_called()
                native.assert_not_called()
                deliver.assert_not_called()
                self.roster.write_text(json.dumps(roster))
            else:
                raise StopLoop()
        with mock.patch.object(router.team_heal, 'recover', return_value=table) as heal, mock.patch.object(router, 'recover_services') as services, mock.patch.object(router, 'recover_failed_codex') as native, mock.patch.object(router, 'deliver', return_value=('delivered', '')) as deliver, mock.patch.object(router.time, 'sleep', side_effect=advance), mock.patch.object(router, 'ROUTER', 'rules'):
            with self.assertRaises(StopLoop):
                router.cmd_daemon(self.args)
        self.assertFalse(self.message.exists())
        self.assertEqual(len(list((self.studio / 'mail/delivered').iterdir())), 1)
        deliver.assert_called_once()
        self.assertEqual(deliver.call_args.args[1], 'w1:p2')


if __name__ == '__main__':
    unittest.main()
