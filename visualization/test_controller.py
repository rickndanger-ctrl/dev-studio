"""Controller adapter checks use fabricated metadata, never prompt real agents."""
import copy
import io
import json
from pathlib import Path
import tempfile
import unittest
import unittest.mock
import urllib.error

import controller

controller.CONTROLLER_NAME = "Controller"   # the fixtures name their node "Controller"; fake values only
controller.CONTROLLER_URL = "http://100.64.0.9:5182"


def fixture(at=1000, state="working"):
    return {"machine": "Controller", "online": True, "sessions": [
        {"agent": "claude", "name": "Claude", "page": "re-studio", "state": state,
         "at": at, "session": "controller-fixture", "window": "0xabc123", "workspace": "5"}],
        "desktop": {"active": 5, "workspaces": [{"id": 5, "windows": [
            "com.mitchellh.ghostty: Dev studio across three machines", "chrome-example: private browser title"]}]},
        "pending": [{"tool": "private approval request"}],
        "studio": {"machines": [{"name": "Laptop", "busy": True, "line": "unrelated aggregate"}],
                   "feed": [{"text": "private message body"}]}}


class ControllerTests(unittest.TestCase):
    def test_observed_window_is_live_without_claiming_an_observed_model(self):
        data = fixture()
        data["sessions"][0]["model"] = "untrusted model text"
        value = controller.normalize_controller(data, 1001)
        self.assertTrue(value["online"])
        self.assertTrue(value["healthObserved"])
        self.assertTrue(value["sessionObserved"])
        self.assertTrue(value["statusObserved"])
        self.assertEqual(value["status"], "working")
        self.assertEqual(value["task"], "Dev studio across three machines")
        self.assertEqual(value["sessionId"], "controller-fixture")
        self.assertIsNone(value["model"])
        self.assertFalse(value["modelVerified"])
        self.assertEqual(value["events"], [])
        serialized = json.dumps(value)
        for excluded in ("private approval", "private message", "private browser", "untrusted model", "aggregate"):
            self.assertNotIn(excluded, serialized)

    def test_unrelated_claude_and_codex_sessions_are_not_the_controller(self):
        data = fixture()
        data["sessions"][0]["page"] = "unrelated-project"
        data["sessions"].append({**fixture()["sessions"][0], "agent": "codex", "session": "other"})
        value = controller.normalize_controller(data, 1001)
        self.assertTrue(value["healthObserved"])
        self.assertFalse(value["sessionObserved"])
        self.assertEqual(value["status"], "unknown")
        self.assertEqual(value["candidates"], [])

    def test_old_hook_is_not_revived_by_a_current_host_or_busy_aggregate(self):
        value = controller.normalize_controller(fixture(at=500), 1001)
        self.assertTrue(value["healthObserved"])
        self.assertTrue(value["sessionObserved"])
        self.assertFalse(value["statusObserved"])
        self.assertEqual(value["status"], "unknown")
        self.assertEqual(value["lastStatus"], "working")
        self.assertEqual(value["lastEventAt"], 500)
        self.assertEqual(value["eventAgeSeconds"], 501)

    def test_event_in_the_future_does_not_verify_status(self):
        value = controller.normalize_controller(fixture(at=2000), 1001)
        self.assertFalse(value["statusObserved"])
        self.assertEqual(value["status"], "unknown")
        self.assertIsNone(value["eventAgeSeconds"])

    def test_old_unbound_hooks_cannot_claim_a_running_window(self):
        data = fixture()
        del data["sessions"][0]["window"]
        value = controller.normalize_controller(data, 1001)
        self.assertFalse(value["sessionObserved"])
        self.assertEqual(value["candidates"], [])

    def test_multiple_studio_candidates_remain_unselected(self):
        data = fixture()
        data["sessions"].append({**data["sessions"][0], "session": "second", "window": "0xdef", "workspace": "6"})
        data["desktop"]["workspaces"].append({"id": 6, "windows": ["com.mitchellh.ghostty: Dev Studio controller"]})
        value = controller.normalize_controller(data, 1001)
        self.assertFalse(value["sessionObserved"])
        self.assertEqual(value["status"], "unselected")
        self.assertEqual(len(value["candidates"]), 2)
        self.assertIsNone(value["sessionId"])

    def test_shared_workspace_title_is_not_guessed_when_two_terminals_exist(self):
        data = fixture()
        data["desktop"]["workspaces"][0]["windows"].append("com.mitchellh.ghostty: unrelated terminal")
        value = controller.normalize_controller(data, 1001)
        self.assertFalse(value["sessionObserved"])
        self.assertEqual(value["status"], "unselected")

    def test_cache_failure_preserves_history_but_clears_live_claims_and_private_errors(self):
        now = [1001]
        response = [fixture()]

        def fetch():
            if isinstance(response[0], Exception):
                raise response[0]
            return copy.deepcopy(response[0])

        cache = controller.ControllerTelemetry(fetch, lambda: now[0])
        try:
            cache.refresh()
            self.assertTrue(cache.snapshot()["sessionObserved"])
            response[0] = RuntimeError("Bearer SECRET_CREDENTIAL")
            cache.refresh()
            value = cache.snapshot()
            self.assertTrue(value["stale"])
            self.assertFalse(value["online"])
            self.assertFalse(value["healthObserved"])
            self.assertFalse(value["sessionObserved"])
            self.assertEqual(value["status"], "unknown")
            self.assertNotIn("SECRET", json.dumps(value))
            self.assertEqual(value["lastEventAt"], 1000)
        finally:
            cache.close()

    def test_snapshot_ages_out_even_when_refresh_stops_and_recovers_on_new_read(self):
        now = [1001]
        cache = controller.ControllerTelemetry(fixture, lambda: now[0])
        try:
            cache.refresh()
            now[0] = 1022
            value = cache.snapshot()
            self.assertFalse(value["online"])
            self.assertTrue(value["stale"])
            self.assertFalse(value["sessionObserved"])
            cache.refresh()
            self.assertTrue(cache.snapshot()["sessionObserved"])
        finally:
            cache.close()

    def test_status_history_only_contains_fresh_observed_status_changes(self):
        now = [1001]
        response = [fixture()]
        cache = controller.ControllerTelemetry(lambda: copy.deepcopy(response[0]), lambda: now[0])
        try:
            cache.refresh()
            cache.refresh()
            now[0] = 1009
            response[0] = fixture(at=1008, state="done")
            cache.refresh()
            self.assertEqual(cache.snapshot()["statusTransitions"], [
                {"at": 1000, "status": "working"}, {"at": 1008, "status": "done"}])
            self.assertEqual(cache.snapshot()["events"], [])
        finally:
            cache.close()


class UnconfiguredTests(unittest.TestCase):
    def test_no_url_means_nothing_is_fetched(self):
        with unittest.mock.patch.object(controller, "CONTROLLER_URL", ""):
            class Opener:
                def open(self, request, timeout):
                    raise AssertionError("no request may be made without a configured URL")
            with self.assertRaises(controller.ControllerError) as caught:
                controller.read_controller_node(Path("/nonexistent"), Opener())
        self.assertIn("not configured", str(caught.exception))


class RequestTests(unittest.TestCase):
    def setUp(self):
        patches = [unittest.mock.patch.object(controller, "CONTROLLER_URL", "http://100.64.0.9:5182"),
                   unittest.mock.patch.object(controller, "CONTROLLER_NAME", "Controller")]
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        (self.root / "controller.token").write_text("TEST_SECRET_SENTINEL\n")
        self.config = {"nodes": [{"name": "Controller", "url": controller.CONTROLLER_URL,
                                  "tokenFile": str(self.root / "controller.token")}]}
        self.write_config()

    def tearDown(self):
        self.temp.cleanup()

    def write_config(self):
        (self.root / "hub.json").write_text(json.dumps(self.config))

    def test_only_the_fixed_read_only_node_endpoint_receives_the_existing_credential(self):
        calls = []

        class Opener:
            def open(self, request, timeout):
                calls.append((request, timeout))
                return io.BytesIO(json.dumps(fixture()).encode())

        data = controller.read_controller_node(self.root, Opener())
        request, timeout = calls[0]
        self.assertEqual(request.full_url, "http://100.64.0.9:5182/api/node?seen=0")
        self.assertEqual(request.get_method(), "GET")
        self.assertIsNone(request.data)
        self.assertEqual(request.get_header("Authorization"), "Bearer TEST_SECRET_SENTINEL")
        self.assertEqual(timeout, 5)
        self.assertNotIn("TEST_SECRET", json.dumps(controller.normalize_controller(data, 1001)))

    def test_changed_endpoint_or_credential_source_is_rejected_before_a_request(self):
        for bad in ({"url": "https://unrelated.example"}, {"tokenFile": str(self.root / "unrelated.secret")}):
            self.config["nodes"][0].update(bad)
            self.write_config()
            with self.assertRaisesRegex(controller.ControllerError, "configuration or credential"):
                controller.read_controller_node(self.root)
            self.config["nodes"][0] = {"name": "Controller", "url": controller.CONTROLLER_URL, "tokenFile": str(self.root / "controller.token")}

    def test_authentication_error_never_exposes_response_body_or_credential(self):
        class Opener:
            def open(self, request, timeout):
                raise urllib.error.HTTPError(request.full_url, 403, "TEST_SECRET_SENTINEL", {}, io.BytesIO(b"private response"))

        with self.assertRaises(controller.ControllerError) as caught:
            controller.read_controller_node(self.root, Opener())
        self.assertEqual(str(caught.exception), "Controller telemetry authentication failed")

    def test_redirects_are_not_followed(self):
        request = urllib.request.Request(controller.CONTROLLER_URL)
        self.assertIsNone(controller.NoRedirects().redirect_request(request, None, 302, "redirect", {}, "https://unrelated.example"))

    def test_wrong_machine_response_cannot_impersonate_the_controller(self):
        class Opener:
            def open(self, request, timeout):
                data = fixture()
                data["machine"] = "Machine A"
                return io.BytesIO(json.dumps(data).encode())

        with self.assertRaises(controller.ControllerError):
            controller.read_controller_node(self.root, Opener())


if __name__ == "__main__":
    unittest.main()
