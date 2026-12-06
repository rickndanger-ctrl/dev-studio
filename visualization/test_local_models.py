"""Hermes/Ollama observation fixtures; no actual agent or inference is started."""
import json
from pathlib import Path
import datetime
import os
import sqlite3
import sys
import tempfile
import threading
import time
import unittest

import local_models as local
import server

# Two-machine room with a fake address; the shipped default is this machine only.
server.PEER_URL = "http://100.64.0.1:8790"
server.UPSTREAMS = server.build_upstreams()


class LocalModelTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.home = Path(self.temp.name)
        self.root = self.home / ".hermes"
        self.profile = self.root / "profiles/ornith"
        self.profile.mkdir(parents=True)
        self.config("ornith", "local-ornith")
        self.gateway(active=0)
        self.registry([])
        self.marker()

    def config(self, profile, alias):
        path = self.root / "profiles" / profile / "config.yaml"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("model:\n  default: " + alias + "\n  provider: ollama\n  base_url: http://127.0.0.1:11434/v1\nprivate_token: never-export-this\n")

    def gateway(self, active=1, **extra):
        (self.root / "gateway_state.json").write_text(json.dumps({
            "pid": 123, "start_time": 10000, "kind": "hermes-gateway", "gateway_state": "running",
            "served_profiles": ["ornith", "other-agent"], "active_agents": active,
            "updated_at": "2001-01-01T00:00:00Z", "argv": "private command", **extra}))

    def registry(self, entries, profile="ornith"):
        path = self.root / "profiles" / profile / "runtime/active_sessions.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({"entries": entries}))

    def marker(self, active=True, home=None, at=991, scope=None, session="agent:ornith:telegram:dm:private-chat", override=None):
        home = home or self.root
        db = sqlite3.connect(home / "state.db")
        try:
            db.execute("CREATE TABLE IF NOT EXISTS gateway_routing (scope TEXT, session_key TEXT, entry_json TEXT)")
            db.execute("DELETE FROM gateway_routing")
            entry = {"active_turn_token": "private-turn-token" if active else None,
                     "active_turn_started_at": datetime.datetime.fromtimestamp(at, datetime.timezone.utc).isoformat() if active else None,
                     "model_override": override,
                     "title": "private session title"}
            db.execute("INSERT INTO gateway_routing VALUES (?, ?, ?)",
                       (scope or str((home / "sessions").resolve()), session, json.dumps(entry)))
            db.commit()
        finally:
            db.close()

    def lease(self, **extra):
        return {"session_id": "agent:ornith:telegram:dm:private-chat", "surface": "gateway:telegram",
                "pid": 123, "process_start_time": 100, "started_at": 990,
                "metadata": {"chat_id": "private-chat", "user_id": "private-user"}, **extra}

    def live(self, pid, started):
        return pid == 123 and started == 100

    def ollama(self, endpoint):
        return [{"name": "local-ornith:latest", "secret": "never-export-this"}]

    def observe(self):
        return local.probe_local(self.home, self.ollama, self.live, lambda: 1000)

    def test_exact_gateway_turn_is_work_and_release_returns_to_idle(self):
        self.gateway(active=1)
        self.registry([self.lease()])
        value = self.observe()
        self.assertEqual(value["activity"], "working")
        self.assertTrue(value["activityObserved"])
        self.registry([])
        self.gateway(active=0)
        self.assertEqual(self.observe()["activity"], "idle")

    def test_gateway_file_mtime_is_not_a_heartbeat(self):
        value = self.observe()
        self.assertEqual(value["activity"], "idle")
        self.assertEqual(value["lastSeen"], 1000)

    def test_global_zero_rejects_leftover_gateway_lease(self):
        self.registry([self.lease()])
        self.assertEqual(self.observe()["activity"], "idle")

    def test_cleared_marker_rejects_leaked_lease_while_unrelated_profile_is_busy(self):
        self.gateway(active=1)
        self.registry([self.lease()])
        self.marker(active=False)
        self.assertEqual(self.observe()["activity"], "unknown")
        # A stale JSON mirror must not revive the cleared authoritative marker.
        (self.root / "sessions").mkdir()
        (self.root / "sessions/sessions.json").write_text(json.dumps({"active_turn_token": "private"}))
        self.assertEqual(self.observe()["activity"], "unknown")

    def test_marker_requires_exact_scope_session_and_valid_current_start(self):
        self.gateway(active=1)
        self.registry([self.lease()])
        for arguments in ({"scope": "/unrelated/sessions"}, {"session": "agent:other:telegram:dm:1"},
                          {"at": 980}, {"at": 1100}):
            self.marker(**arguments)
            self.assertEqual(self.observe()["activity"], "unknown")
        (self.root / "state.db").unlink()
        self.assertEqual(self.observe()["activity"], "unknown")

    def test_profile_local_gateway_can_have_empty_served_profiles(self):
        self.gateway(active=1, served_profiles=[])
        (self.root / "gateway_state.json").rename(self.profile / "gateway_state.json")
        self.marker(home=self.profile)
        self.registry([self.lease()])
        self.assertEqual(self.observe()["activity"], "working")

    def test_persisted_model_override_cannot_borrow_local_model_activity(self):
        self.gateway(active=1)
        self.registry([self.lease()])
        for override in ({"model": "private-cloud-model", "provider": "cloud"}, {}, "other-model"):
            self.marker(override=override)
            value = self.observe()
            self.assertEqual(value["activity"], "unknown")
            self.assertNotIn("private-cloud-model", json.dumps(value))

    def test_loaded_model_and_other_profile_work_never_mean_ornith_work(self):
        self.gateway(active=1)
        self.registry([self.lease(session_id="agent:other-agent:telegram:dm:1")])
        value = self.observe()
        self.assertTrue(value["loaded"])
        self.assertEqual(value["activity"], "unknown")
        self.assertFalse(value["activityObserved"])

    def test_idle_cli_or_desktop_surface_remains_unknown(self):
        for surface in ("cli", "desktop", "tui", None):
            self.registry([self.lease(surface=surface, session_id="stored-session-id")])
            self.assertEqual(self.observe()["activity"], "unknown")

    def test_lease_requires_live_owner_start_identity_and_namespace(self):
        self.gateway(active=1)
        for extra in ({"pid": 456}, {"process_start_time": 99}, {"session_id": "agent:ornith-other:telegram:1"},
                      {"started_at": 1100}, {"started_at": None}):
            self.registry([self.lease(**extra)])
            self.assertEqual(self.observe()["activity"], "unknown")
        self.registry([self.lease()])
        self.gateway(active=1, start_time=9999)
        self.assertEqual(self.observe()["activity"], "unknown")

    def test_unrelated_gateway_cannot_own_profile_turn(self):
        self.gateway(active=1, served_profiles=["other-agent"])
        self.registry([self.lease()])
        self.assertEqual(self.observe()["activity"], "unknown")

    def test_offline_runtime_is_not_reported_as_model_uninstalled(self):
        def offline(endpoint):
            raise local.RuntimeOffline()
        value = local.probe_local(self.home, offline, self.live, lambda: 1000)
        self.assertFalse(value["runtimeOnline"])
        self.assertIsNone(value["available"])
        self.assertIsNone(value["loaded"])
        self.assertFalse(value["activityObserved"])
        self.assertTrue(value["configured"])

    def test_available_and_loaded_are_independent_of_activity(self):
        value = local.probe_local(self.home, lambda endpoint: self.ollama(endpoint) if endpoint == "tags" else [], self.live, lambda: 1000)
        self.assertTrue(value["available"])
        self.assertFalse(value["loaded"])
        self.assertEqual(value["activity"], "idle")
        value = local.probe_local(self.home, lambda endpoint: [], self.live, lambda: 1000)
        self.assertFalse(value["available"])
        self.assertTrue(value["runtimeOnline"])
        self.assertEqual(value["activity"], "unknown")

    def test_configured_aliases_are_exact_and_source_contents_never_leave_host(self):
        self.config("hermes-ornith", "ornith-hermes")
        value = self.observe()
        self.assertEqual(value["aliases"], ["local-ornith", "ornith-hermes"])
        self.assertEqual(set(value), local.FIELDS)
        self.assertNotIn("private", json.dumps(value))
        self.assertNotIn("never-export", json.dumps(value))
        self.assertFalse(local.same_alias("other:latest", "local-ornith"))

    def test_available_alias_never_verifies_a_different_profiles_missing_model(self):
        self.config("hermes-ornith", "ornith-hermes")
        self.gateway(active=1, served_profiles=["ornith", "hermes-ornith"])
        self.registry([self.lease(session_id="agent:hermes-ornith:telegram:dm:1")], "hermes-ornith")
        self.marker(session="agent:hermes-ornith:telegram:dm:1")
        self.assertEqual(self.observe()["activity"], "unknown")

    def test_changed_provider_endpoint_or_malformed_registry_stays_unknown(self):
        config = self.profile / "config.yaml"
        for value in ("model: {provider: ollama}", "model:\n  provider: cloud\n", "model:\n  provider: ollama\n  default: local-ornith\n  base_url: http://other:11434/v1\n"):
            config.write_text(value)
            self.assertEqual(self.observe(), local.unknown())
        self.config("ornith", "local-ornith")
        (self.profile / "runtime/active_sessions.json").write_text("not json")
        self.assertEqual(self.observe()["activity"], "unknown")

    def test_receiver_rejects_private_fields_types_and_stale_data(self):
        value = self.observe()
        self.assertEqual(local.validate_observation(value, 1005), value)
        for changed in ({**value, "prompt": "private"}, {**value, "loaded": 1},
                        {**value, "lastSeen": True}, {**value, "lastSeen": float("nan")},
                        {**value, "lastSeen": 500}, {**value, "lastSeen": 1100},
                        {**value, "activityObserved": False}, {**value, "runtimeOnline": False}):
            self.assertEqual(local.validate_observation(changed, 1005), local.unknown())

    def test_bounded_children_timeout_overflow_failure_stop_and_clean_exit(self):
        command = [sys.executable, "-c"]
        for arguments in ((["import time; time.sleep(30)"], {"timeout": .08}),
                          (["print('x'*4096)"], {"limit": 100}),
                          (["raise SystemExit(1)"], {})):
            with self.assertRaises(local.ProbeError):
                local.run_bounded(command + arguments[0], **arguments[1])
        stop = threading.Event(); stop.set()
        with self.assertRaises(local.ProbeError):
            local.run_bounded(command + ["import time; time.sleep(30)"], stop=stop)
        self.assertEqual(local.run_bounded(command + ["print('{}')"]), b"{}\n")

    def test_timeout_reaps_descendant_after_immediate_parent_already_exited(self):
        pidfile = self.home / "child.pid"
        child = "import os,time;from pathlib import Path;Path(" + repr(str(pidfile)) + ").write_text(str(os.getpid()));time.sleep(30)"
        parent = "import subprocess,sys;subprocess.Popen([sys.executable,'-c'," + repr(child) + "])"
        with self.assertRaises(local.ProbeError):
            local.run_bounded([sys.executable, "-c", parent], timeout=.2)
        pid = int(pidfile.read_text())
        # macOS init may briefly retain a reaped orphan as Z; either absent or
        # zombie proves it cannot keep running after its viewer-owned group dies.
        try:
            status = local.run_bounded(["ps", "-p", str(pid), "-o", "stat="], timeout=1) if self.pid_exists(pid) else b""
        except local.ProbeError:
            status = b""  # The orphan may disappear between the two observations.
        self.assertTrue(not status.strip() or status.strip().startswith(b"Z"), status)

    def pid_exists(self, pid):
        try:
            os.kill(pid, 0)
            return True
        except ProcessLookupError:
            return False

    def test_sampler_is_nonoverlapping_ages_cache_and_clears_on_close(self):
        active, peak = {"alpha": 0, "beta": 0}, {"alpha": 0, "beta": 0}
        clock = [1000]
        def probe(machine):
            active[machine] += 1; peak[machine] = max(peak[machine], active[machine])
            time.sleep(.02)
            active[machine] -= 1
            return self.observe()
        observer = local.LocalModelTelemetry(probe=probe, clock=lambda: clock[0], interval=.005)
        observer.start(); observer.start(); time.sleep(.08)
        self.assertEqual(observer.snapshot()["alpha"]["activity"], "idle")
        clock[0] = 1013
        self.assertEqual(observer.snapshot()["alpha"]["activity"], "unknown")
        observer.close()
        self.assertEqual(peak, {"alpha": 1, "beta": 1})
        self.assertTrue(all(not thread.is_alive() for thread in observer.threads))
        self.assertEqual(observer.snapshot()["alpha"], local.unknown())

    def test_server_attaches_local_status_without_changing_board_sources(self):
        observer = local.LocalModelTelemetry(probe=lambda machine: self.observe(), clock=lambda: 1000)
        observer.refresh("alpha"); observer.refresh("beta")
        telemetry = server.Telemetry(local_models=observer, clock=lambda: 1000)
        snapshot = telemetry.snapshot()
        self.assertEqual([m["localModel"]["activity"] for m in snapshot["machines"]], ["idle", "idle"])
        self.assertTrue(all(m["state"] is None for m in snapshot["machines"]))
        telemetry.close()


if __name__ == "__main__":
    unittest.main()
