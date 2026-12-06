"""Native restore failure must never put input into a live or ambiguous pane."""
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


class RecoveryTests(unittest.TestCase):
    def setUp(self):
        spec = importlib.util.spec_from_file_location("agent_recovery", ROOT / "lib/agent_recovery.py")
        self.module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.module)
        self.tmp = tempfile.TemporaryDirectory(prefix="studio-recovery-")
        self.addCleanup(self.tmp.cleanup)
        self.base = Path(self.tmp.name)
        self.studio = self.base / ".studio"
        self.studio.mkdir()
        self.peer = {"kind": "codex", "pane_id": "w1:p1", "workspace_id": "w1",
                     "pane_label": "main · test · codex",
                     "launch_command": "codex -m test -c check_for_update_on_startup=false ROLE_BRIEF"}
        self.peers = {"fixture-main": self.peer}
        self.shell = {"pane_id": "w1:p1", "shell_pid": 101,
                      "foreground_process_group_id": 101,
                      "foreground_processes": [{"pid": 101, "name": "zsh", "argv": ["-zsh"]}]}
        # process-info shape from installed Herdr 0.9.5 bundled API schema (2026-12-05).
        self.scenario = {"agents": [], "process_info": self.shell,
                         "pane": {"pane_id": "w1:p1", "workspace_id": "w1", "label": self.peer["pane_label"],
                                  "agent_session": {"agent": "codex", "kind": "id", "source": "integration:codex", "value": "12345678-abcd-1234-abcd-123456789abc"}},
                         "text": "codex resume 12345678-abcd-1234-abcd-123456789abc\nERROR: No saved session found with ID 12345678-abcd-1234-abcd-123456789abc. Run `codex resume` without an ID to choose from existing sessions.\nfixture % "}
        self.fixture = self.base / "scenario.json"
        self.log = self.base / "log"
        self.herdr = self.base / "herdr"
        self.herdr.write_text("#!/usr/bin/env python3\n" +
            "import json,sys\nfrom pathlib import Path\n" +
            "base=Path(__file__).parent\ns=json.loads((base/'scenario.json').read_text())\na=sys.argv[1:]\n" +
            "with (base/'log').open('a') as f: f.write(json.dumps(a)+'\\n')\n" +
            "if a[:2]==['agent','list']: print(json.dumps({'result':{'agents':s['agents']}}))\n" +
            "elif a[:2]==['pane','get']: print(json.dumps({'result':{'pane':s['pane']}}))\n" +
            "elif a[:2]==['pane','process-info']: print(json.dumps({'result':{'process_info':s['process_info']}}))\n" +
            "elif a[:2]==['pane','read']: print(s['text'])\n" +
            "elif a[:2] in (['pane','run'],['agent','rename']): print('{\"result\":{}}')\n" +
            "else: sys.exit(2)\n")
        self.herdr.chmod(0o755)

    def recover(self):
        (self.studio / "peers.json").write_text(json.dumps(self.peers))
        self.fixture.write_text(json.dumps(self.scenario))
        return self.module.recover_failed_codex(str(self.herdr), str(self.studio))

    def runs(self):
        return [json.loads(line) for line in self.log.read_text().splitlines()
                if json.loads(line)[:2] == ["pane", "run"]] if self.log.exists() else []

    def test_native_missing_session_restarts_exact_role_once(self):
        self.assertEqual(self.recover(), ["fixture-main"])
        self.assertEqual(self.runs(), [["pane", "run", "w1:p1", self.peer["launch_command"]]])
        self.assertEqual(self.recover(), [])
        self.assertEqual(len(self.runs()), 1)

    def test_installed_codex_missing_session_message_without_command_echo(self):
        # Literal wording present in installed Codex 0.174.0 (2026-12-05).
        self.scenario["text"] = ("ERROR: No saved session found with ID "
                                 "12345678-abcd-1234-abcd-123456789abc. Run `codex resume` "
                                 "without an ID to choose from existing sessions.\nfixture % ")
        self.assertEqual(self.recover(), ["fixture-main"])

    def test_live_codex_is_never_restarted_even_with_old_error_text(self):
        self.scenario["agents"] = [{"pane_id": "w1:p1", "name": "fixture-main", "agent": "codex"}]
        self.assertEqual(self.recover(), [])
        self.assertEqual(self.runs(), [])

    def test_unknown_process_info_editor_and_wrong_pane_are_preserved(self):
        for info in ({}, {**self.shell, "foreground_process_group_id": 202,
                          "foreground_processes": [{"pid": 202, "name": "vim"}]},
                     {**self.shell, "pane_id": "w2:p1"}):
            with self.subTest(info=info):
                self.scenario["process_info"] = info
                self.assertEqual(self.recover(), [])
                self.assertEqual(self.runs(), [])

    def test_malformed_pane_process_info_and_process_rows_are_preserved(self):
        for key, value in (("pane", None), ("pane", []), ("process_info", None),
                           ("process_info", []),
                           ("process_info", {**self.shell, "foreground_processes": [None]})):
            with self.subTest(key=key, value=value):
                original = self.scenario[key]
                self.scenario[key] = value
                self.assertEqual(self.recover(), [])
                self.assertEqual(self.runs(), [])
                self.scenario[key] = original

    def test_wrong_provider_duplicate_binding_and_changed_label_are_preserved(self):
        self.peer["kind"] = "claude"
        self.assertEqual(self.recover(), [])
        self.peer["kind"] = "codex"
        self.peers["fixture-other"] = dict(self.peer)
        self.assertEqual(self.recover(), [])
        del self.peers["fixture-other"]
        self.scenario["pane"]["label"] = "other work"
        self.assertEqual(self.recover(), [])
        self.assertEqual(self.runs(), [])

    def test_native_reference_must_match_provider_and_failed_uuid(self):
        for session in (None, {"agent": "claude", "value": "12345678-abcd-1234-abcd-123456789abc"},
                        {"agent": "codex", "value": "different-session"}):
            with self.subTest(session=session):
                self.scenario["pane"]["agent_session"] = session
                self.assertEqual(self.recover(), [])
                self.assertEqual(self.runs(), [])

    def test_unrelated_or_incomplete_missing_session_error_is_preserved(self):
        for text in ("Error: rate limit", "No conversation found with id another-id.",
                     "codex resume another-id\nError: No conversation found with id 12345678-abcd-1234-abcd-123456789abc."):
            with self.subTest(text=text):
                self.scenario["text"] = text
                self.assertEqual(self.recover(), [])
                self.assertEqual(self.runs(), [])

    def test_concurrent_recovery_lock_prevents_second_owner(self):
        import fcntl
        with (self.studio / "recovery.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.assertEqual(self.recover(), [])
        self.assertEqual(self.runs(), [])

    def test_service_shells_restart_without_touching_agents(self):
        self.scenario["pane"]["agent_session"] = None
        (self.studio / "team.json").write_text(json.dumps({"services": {"board": {
            "pane_id": "w1:p1", "workspace_id": "w1", "pane_label": self.peer["pane_label"],
            "launch_command": "studio board /fixture"}}}))
        self.fixture.write_text(json.dumps(self.scenario))
        self.assertEqual(self.module.recover_services(str(self.herdr), str(self.studio)), ["board"])
        self.assertEqual(self.runs(), [["pane", "run", "w1:p1", "studio board /fixture"]])

    def test_service_shell_can_recover_again_after_cooldown(self):
        self.scenario["pane"]["agent_session"] = None
        (self.studio / "team.json").write_text(json.dumps({"services": {"board": {
            "pane_id": "w1:p1", "workspace_id": "w1", "pane_label": self.peer["pane_label"],
            "launch_command": "studio board /fixture"}}}))
        self.fixture.write_text(json.dumps(self.scenario))
        self.assertEqual(self.module.recover_services(str(self.herdr), str(self.studio)), ["board"])
        self.assertEqual(self.module.recover_services(str(self.herdr), str(self.studio)), [])
        attempts = self.studio / "recovery-attempts.json"
        state = json.loads(attempts.read_text())
        self.assertIsInstance(state["board"], dict)
        state["board"]["time"] -= 31
        attempts.write_text(json.dumps(state))
        self.assertEqual(self.module.recover_services(str(self.herdr), str(self.studio)), ["board"])
        self.assertEqual(len(self.runs()), 2)


if __name__ == "__main__":
    unittest.main()
