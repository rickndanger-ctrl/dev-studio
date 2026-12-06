"""Exercise the real launcher with fixture-only external processes."""
import json
import os
from pathlib import Path
import signal
import subprocess
import tempfile
import time
import unittest

ROOT = Path(__file__).resolve().parents[1]


class LaunchTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="studio-launch-")
        self.addCleanup(self.tmp.cleanup)
        self.base = Path(self.tmp.name)
        self.project = self.base / "fixture"
        self.project.mkdir()
        subprocess.run(["git", "init", "-q", str(self.project)], check=True)
        subprocess.run(["git", "-C", str(self.project), "-c", "user.name=test",
                        "-c", "user.email=test@local", "commit", "-q", "--allow-empty", "-m", "fixture"], check=True)
        stub = self.base / "bin"
        stub.mkdir()
        for name in ("codex", "claude"):
            p = stub / name
            p.write_text("#!/bin/sh\nif [ \"${FIXTURE_NO_DAEMON:-0}\" = 1 ] && [ \"${1:-}\" = --help ]; then printf '%s\\n' --no-daemon; fi\nexit 0\n")
            p.chmod(0o755)
        self.conf = self.base / "studio.conf"
        self.conf.write_text("SOUNDS=0\nWORKERS=0\n")
        self.env = {k: v for k, v in os.environ.items()
                    if not k.startswith(("STUDIO_", "CODEX_", "HERDR_"))}
        fixture_home = self.base / "home"
        fixture_home.mkdir()
        self.env.update(HOME=str(fixture_home), STUDIO_SUPERVISOR="nohup",
                        STUDIO_DATA=str(self.base / "data"), STUDIO_CONF=str(self.conf),
                        HERDR=str(ROOT / "test/mock-herdr"), MOCK_STATE=str(self.base / "state"),
                        MOCK_LOG=str(self.base / "log"), STUDIO_FAKE_MEM_MB="8000",
                        PATH=str(stub) + os.pathsep + os.environ["PATH"])

    def run_studio(self, *args):
        return subprocess.run(["/bin/bash", str(ROOT / "bin/studio"), *args],
                              cwd=self.project, env=self.env, capture_output=True, text=True, timeout=20)

    def test_codex_launch_suppresses_updates_and_records_exact_role_binding(self):
        result = self.run_studio("up", str(self.project), "--codex", "--no-attach")
        self.assertEqual(result.returncode, 0, result.stderr)
        peers = json.loads((self.project / ".studio/teams/codex/peers.json").read_text())
        for name, peer in peers.items():
            self.assertTrue(peer.get("pane_id"), name)
            self.assertEqual(peer["workspace_id"], "w1")
            command = peer["launch_command"]
            self.assertIn("-c check_for_update_on_startup=false", command)
            self.assertIn(name + ".md", command)
        team = json.loads((self.project / ".studio/teams/codex/team.json").read_text())
        self.assertEqual(set(team["services"]), {"board", "router"})

    def test_readonly_codex_reviewer_also_suppresses_updates(self):
        result = self.run_studio("up", str(self.project), "--codex", "--reviewer", "codex", "--no-attach")
        self.assertEqual(result.returncode, 0, result.stderr)
        lines = (self.base / "log").read_text().splitlines()
        launch = next(line for line in lines if "pane run" in line and "fixture-codex-reviewer.md" in line)
        self.assertIn("-c check_for_update_on_startup=false", launch)
        self.assertIn("--sandbox read-only", launch)

    def test_second_up_preserves_workspace_when_agents_are_unverified(self):
        self.assertEqual(self.run_studio("up", str(self.project), "--codex", "--no-attach").returncode, 0)
        self.env["MOCK_NO_AGENTS"] = "1"
        result = self.run_studio("up", str(self.project), "--codex", "--no-attach")
        self.assertEqual(result.returncode, 0, result.stderr)
        calls = (self.base / "log").read_text()
        self.assertNotIn("workspace close", calls)
        self.assertEqual(calls.count("workspace create"), 1)
        self.assertIn("preserving", result.stderr)

    def test_status_invokes_healing_without_closing_workspace(self):
        self.assertEqual(self.run_studio("up", str(self.project), "--codex", "--no-attach").returncode, 0)
        (self.base / "log").write_text("")
        result = self.run_studio("status", str(self.project))
        self.assertEqual(result.returncode, 0, result.stderr)
        calls = (self.base / "log").read_text()
        self.assertIn("agent list", calls)
        self.assertNotIn("workspace close", calls)

    def test_no_daemon_flag_is_only_added_when_supported(self):
        self.env["FIXTURE_NO_DAEMON"] = "1"
        result = self.run_studio("up", str(self.project), "--codex", "--reviewer", "codex", "--no-attach")
        self.assertEqual(result.returncode, 0, result.stderr)
        peers = json.loads((self.project / ".studio/teams/codex/peers.json").read_text())
        self.assertTrue(all("--no-daemon" in peer["launch_command"] for peer in peers.values()))

    def test_ambiguous_workspace_label_is_not_chosen(self):
        (self.base / "state").write_text(
            'workspace-json {"workspace_id":"w1","label":"fixture-codex"}\n'
            'workspace-json {"workspace_id":"w2","label":"fixture-codex"}\n')
        result = self.run_studio("up", str(self.project), "--codex", "--no-attach")
        self.assertNotEqual(result.returncode, 0)
        calls = (self.base / "log").read_text()
        self.assertNotIn("workspace focus", calls)
        self.assertNotIn("workspace close", calls)
        self.assertNotIn("workspace create", calls)

    def test_selected_workspace_must_match_saved_peer_and_service_bindings(self):
        result = self.run_studio("up", str(self.project), "--codex", "--no-attach")
        self.assertEqual(result.returncode, 0, result.stderr)
        studio = self.project / ".studio" / "teams" / "codex"
        original_peers = (studio / "peers.json").read_text()
        original_team = (studio / "team.json").read_text()
        state = self.base / "state"
        rows = [line for line in state.read_text().splitlines() if not line.startswith("workspace-json ")]
        rows.extend(['workspace-json {"workspace_id":"w1","label":"renamed-live-team"}',
                     'workspace-json {"workspace_id":"w2","label":"fixture-codex"}'])
        state.write_text("\n".join(rows) + "\n")
        for mismatch in ("peers", "services"):
            with self.subTest(mismatch=mismatch):
                peers = json.loads(original_peers)
                team = json.loads(original_team)
                # Only one metadata set disagrees, so checking either set alone
                # cannot satisfy this regression.
                matching = team["services"] if mismatch == "peers" else peers
                for binding in matching.values():
                    binding["workspace_id"] = "w2"
                    binding["pane_id"] = binding["pane_id"].replace("w1:", "w2:")
                (studio / "peers.json").write_text(json.dumps(peers))
                (studio / "team.json").write_text(json.dumps(team))
                (self.base / "log").write_text("")
                result = self.run_studio("up", str(self.project), "--codex", "--no-attach")
                self.assertNotEqual(result.returncode, 0)
                self.assertNotIn("is ready", result.stdout)
                calls = (self.base / "log").read_text()
                for forbidden in ("agent list", "agent rename", "pane run", "workspace focus",
                                  "workspace create", "workspace close"):
                    self.assertNotIn(forbidden, calls)

    def test_rejected_pane_command_aborts_partial_assembly(self):
        wrapper = self.base / "reject-herdr"
        wrapper.write_text('#!/bin/sh\nif [ "${1:-}" = --session ]; then shift 2; fi\n'
                           'if [ "${1:-} ${2:-}" = "pane run" ]; then exit 1; fi\n'
                           'exec "$FIXTURE_HERDR" "$@"\n')
        wrapper.chmod(0o755)
        self.env.update(HERDR=str(wrapper), FIXTURE_HERDR=str(ROOT / "test/mock-herdr"))
        result = self.run_studio("up", str(self.project), "--codex", "--no-attach")
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn("Team assembled", result.stdout)
        self.assertNotIn("workspace close", (self.base / "log").read_text())

    def assert_restarts(self, command):
        count = self.base / "attempts"
        child = self.base / "fake-python"
        child.write_text("#!/bin/sh\nprintf 'attempt\\n' >> \"$ATTEMPTS\"\nexit 17\n")
        child.chmod(0o755)
        self.env.update(PYTHON=str(child), ATTEMPTS=str(count))
        proc = subprocess.Popen(["/bin/bash", str(ROOT / "bin/studio"), command, str(self.project)],
                                cwd=self.project, env=self.env, stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL, start_new_session=True)
        try:
            deadline = time.monotonic() + 5
            while time.monotonic() < deadline:
                if count.exists() and len(count.read_text().splitlines()) >= 2:
                    break
                if proc.poll() is not None:
                    break
                time.sleep(.05)
            self.assertIsNone(proc.poll(), "supervisor exited with its failed child")
            self.assertGreaterEqual(len(count.read_text().splitlines()), 2)
        finally:
            if proc.poll() is None:
                os.killpg(proc.pid, signal.SIGTERM)
            proc.wait(timeout=3)

    def test_board_restarts_after_nonzero_child_exit(self):
        self.assert_restarts("board")

    def test_router_restarts_after_nonzero_child_exit(self):
        self.assert_restarts("router")

    def test_board_once_preserves_child_failure_status(self):
        child = self.base / "fake-python"
        child.write_text("#!/bin/sh\nexit 17\n")
        child.chmod(0o755)
        self.env.update(PYTHON=str(child), STUDIO_BOARD_ONCE="1")
        self.assertEqual(self.run_studio("board", str(self.project)).returncode, 17)


if __name__ == "__main__":
    unittest.main()
