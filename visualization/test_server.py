"""Telemetry integration tests. Fake board providers only; no live agents or mail."""
import copy
import http.client
import json
import os
import socket
import tempfile
import threading
import time
import unittest
import urllib.parse
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from unittest.mock import patch

import server

# The tests run a two-machine room with fake addresses; the shipped default is this machine only.
server.PEER_URL = "http://100.64.0.1:8790"
server.UPSTREAMS = server.build_upstreams()
import sessions


def state(updated=1000, name="studio-architect"):
    return {"updated": updated, "agents": [{"name": name, "role": "architect", "model": "opus", "status": "working"}],
            "router": {"backend": "jev", "decisions": 2}, "hops": [], "feed": [], "deliveries": []}


class FakeBoards:
    def __init__(self):
        self.calls = []
        self.responses = {spec["upstream"] + "/api/state": state() for spec in server.UPSTREAMS}

    def __call__(self, url):
        self.calls.append(url)
        result = self.responses[url]
        if isinstance(result, Exception):
            raise result
        return copy.deepcopy(result)


class TelemetryTests(unittest.TestCase):
    def setUp(self):
        self.now = 1000
        self.provider = FakeBoards()
        self.telemetry = server.Telemetry(self.provider, lambda: self.now)

    def tearDown(self):
        self.telemetry.close()

    def test_both_sources_are_aggregated_without_changing_agent_data(self):
        self.telemetry.refresh()
        snapshot = self.telemetry.snapshot()
        self.assertEqual(snapshot["generatedAt"], 1000)
        self.assertEqual([m["id"] for m in snapshot["machines"]], ["alpha", "beta"])
        self.assertEqual(len(self.provider.calls), 2)
        for machine in snapshot["machines"]:
            self.assertTrue(machine["online"])
            self.assertFalse(machine["stale"])
            self.assertIsNone(machine["error"])
            self.assertEqual(machine["lastSeen"], 1000)
            self.assertEqual(machine["state"], state())
        snapshot["machines"][0]["state"]["agents"].clear()
        self.assertEqual(len(self.telemetry.snapshot()["machines"][0]["state"]["agents"]), 1)

    def test_old_upstream_and_clock_skew_are_not_live(self):
        self.provider.responses[server.UPSTREAMS[0]["upstream"] + "/api/state"] = state(987)
        self.provider.responses[server.UPSTREAMS[1]["upstream"] + "/api/state"] = state(1006)
        self.telemetry.refresh()
        for machine in self.telemetry.snapshot()["machines"]:
            self.assertFalse(machine["online"])
            self.assertTrue(machine["stale"])
            self.assertEqual(machine["lastSeen"], 1000)
            self.assertIsNotNone(machine["state"])

    def test_failed_machine_retains_last_state_and_recovery_clears_error(self):
        self.telemetry.refresh()
        url = server.UPSTREAMS[1]["upstream"] + "/api/state"
        self.provider.responses[url] = server.UpstreamError("Board is unreachable")
        self.now = 1003
        self.telemetry.refresh()
        first, second = self.telemetry.snapshot()["machines"]
        self.assertTrue(first["online"])
        self.assertFalse(second["online"])
        self.assertTrue(second["stale"])
        self.assertEqual(second["state"], state())
        self.assertEqual(second["lastSeen"], 1000)
        self.provider.responses[url] = state(1003)
        self.telemetry.refresh()
        second = self.telemetry.snapshot()["machines"][1]
        self.assertTrue(second["online"])
        self.assertFalse(second["stale"])
        self.assertIsNone(second["error"])

    def test_initial_failure_has_no_invented_state(self):
        for url in self.provider.responses:
            self.provider.responses[url] = OSError("sensitive exception detail")
        self.telemetry.refresh()
        for machine in self.telemetry.snapshot()["machines"]:
            self.assertIsNone(machine["state"])
            self.assertIsNone(machine["lastSeen"])
            self.assertFalse(machine["online"])
        self.assertNotIn("sensitive", json.dumps(self.telemetry.snapshot()))

    def test_stale_age_is_rechecked_even_without_refresh(self):
        self.telemetry.refresh()
        self.now = 1013
        self.assertTrue(all(m["stale"] and not m["online"] for m in self.telemetry.snapshot()["machines"]))

    def test_nested_bad_rows_do_not_hide_healthy_agents(self):
        mixed = state()
        mixed.update(hops=[None, 7, {"to": ["unexpected"], "p": None}], deliveries={"unexpected": "object"})
        for url in self.provider.responses:
            self.provider.responses[url] = mixed
        self.telemetry.refresh()
        for machine in self.telemetry.snapshot()["machines"]:
            self.assertTrue(machine["online"])
            self.assertEqual(machine["state"]["hops"], mixed["hops"])
            self.assertEqual(machine["state"]["deliveries"], mixed["deliveries"])
            self.assertEqual(machine["state"]["agents"], state()["agents"])

    def test_clock_rollback_marks_existing_snapshot_stale(self):
        self.telemetry.refresh()
        self.now = 990
        self.assertTrue(all(m["stale"] and not m["online"] for m in self.telemetry.snapshot()["machines"]))

    def test_invalid_shape_and_duplicate_agents_are_not_accepted(self):
        bad = state()
        bad["agents"].append(dict(bad["agents"][0]))
        for invalid in [{}, {"agents": [], "updated": float("nan")}, {"agents": [], "updated": True}, bad]:
            self.assertFalse(server.valid_state(invalid))
        url = server.UPSTREAMS[0]["upstream"] + "/api/state"
        self.provider.responses[url] = bad
        self.telemetry.refresh()
        self.assertIsNone(self.telemetry.snapshot()["machines"][0]["state"])

    def test_agent_details_require_fixed_machine_and_known_current_agent(self):
        self.telemetry.refresh()
        url = server.UPSTREAMS[0]["upstream"] + "/api/agent?name=studio-architect"
        self.provider.responses[url] = {"name": "studio-architect", "tail": ["fixture detail"]}
        code, detail = self.telemetry.agent_detail("alpha", "studio-architect")
        self.assertEqual(code, 200)
        self.assertEqual(detail["tail"], ["fixture detail"])
        count = len(self.provider.calls)
        for machine, name, status in [("http://evil.test", "studio-architect", 400),
                                      ("alpha", "other-agent", 404), ("alpha", "../private", 400)]:
            self.assertEqual(self.telemetry.agent_detail(machine, name)[0], status)
        self.assertEqual(len(self.provider.calls), count)
        self.now = 1013
        self.assertEqual(self.telemetry.agent_detail("alpha", "studio-architect")[0], 503)
        self.assertEqual(len(self.provider.calls), count)


class MachineLabelTests(unittest.TestCase):
    """Each machine is labelled with the name its own board reports (--name)."""

    def setUp(self):
        self.provider = FakeBoards()
        self.telemetry = server.Telemetry(self.provider, lambda: 1000)

    def tearDown(self):
        self.telemetry.close()

    def labels(self):
        self.telemetry.refresh()
        return {m["id"]: m["label"] for m in self.telemetry.snapshot()["machines"]}

    def test_label_comes_from_each_boards_name(self):
        for spec, name in zip(server.UPSTREAMS, ("Desk Mac", "Shelf Mac")):
            self.provider.responses[spec["upstream"] + "/api/state"]["name"] = name
        self.assertEqual(self.labels(), {"alpha": "Desk Mac", "beta": "Shelf Mac"})

    def test_missing_name_uses_defaults(self):
        self.assertEqual(self.labels()["alpha"], "This Mac")
        # the peer is reached by a made-up address; its host is the next fallback
        self.assertEqual(self.labels()["beta"], "100.64.0.1")

    def test_configured_fallback_and_default_when_unreachable(self):
        with patch.object(server, "LOCAL_LABEL", "Local one"), patch.object(server, "PEER_LABEL", ""), \
                patch.object(server, "PEER_URL", ""):
            specs = server.build_upstreams()
        self.assertEqual([s["label"] for s in specs], ["Local one"])
        self.assertEqual(server.fallback_label("", "", "Other Mac"), "Other Mac")
        self.assertEqual(server.fallback_label("", "http://localhost:8790", "Other Mac"), "Other Mac")

    def test_name_survives_a_failed_read_and_unreachable_board_keeps_fallback(self):
        url = server.UPSTREAMS[0]["upstream"] + "/api/state"
        self.provider.responses[url]["name"] = "Desk Mac"
        self.labels()
        self.provider.responses[url] = OSError("down")
        self.assertEqual(self.labels()["alpha"], "Desk Mac")
        fresh = server.Telemetry(FakeBoards(), lambda: 1000)
        fresh.fetcher.responses = {}
        try:
            fresh.fetcher = lambda u: (_ for _ in ()).throw(OSError("down"))
            fresh.refresh()
            self.assertEqual(fresh.snapshot()["machines"][0]["label"], "This Mac")
        finally:
            fresh.close()

    def test_hostile_names_are_cleaned_and_capped(self):
        url = server.UPSTREAMS[0]["upstream"] + "/api/state"
        self.provider.responses[url]["name"] = "<b>x</b>\n" + "y" * 100
        label = self.labels()["alpha"]
        self.assertLessEqual(len(label), server.LABEL_MAX)
        self.assertNotIn("\n", label)
        self.provider.responses[url]["name"] = 12345
        self.assertEqual(self.labels()["alpha"], "This Mac")

    def test_real_upstream_on_a_throwaway_port(self):
        from http.server import HTTPServer

        body = json.dumps(dict(state(time.time()), name="Port Mac")).encode()

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *a):
                pass

        httpd = HTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        try:
            spec = {"id": "alpha", "label": "This Mac", "upstream": "http://127.0.0.1:%d" % httpd.server_port,
                    "url": "x"}
            with patch.object(server, "UPSTREAMS", (spec,)):
                tele = server.Telemetry()
                try:
                    tele.refresh()
                    self.assertEqual(tele.snapshot()["machines"][0]["label"], "Port Mac")
                finally:
                    tele.close()
        finally:
            httpd.shutdown()
            httpd.server_close()


class FakeInventory:
    """Fresh identity inventory only; fixture provider has no process or network access."""
    def __init__(self, clock):
        self.clock = clock

    def snapshot(self):
        raw = {"agents": [
            {"name": "studio-architect", "agent": "claude", "agent_status": "working", "workspace_id": "wA", "pane_id": "wA:p1"},
            {"name": "codex-architect", "agent": "codex", "agent_status": "idle", "workspace_id": "wC", "pane_id": "wC:p1"}]}
        return {spec["id"]: {"online": True, "stale": False, "updated": self.clock(), "error": None,
                             "teams": sessions.normalize_inventory(raw, spec["id"])} for spec in server.UPSTREAMS}

    def close(self):
        pass


class FakeController:
    def __init__(self):
        self.reads = 0
        self.value = {"label": "Controller", "online": True, "stale": False, "updated": 1000,
                      "healthObserved": True, "sessionObserved": True, "statusObserved": True, "status": "working",
                      "task": "private-controller-fixture", "model": None, "modelVerified": False, "events": []}

    def snapshot(self):
        self.reads += 1
        return copy.deepcopy(self.value)

    def close(self):
        pass


def runtime_catalog(updated=1000):
    claude, codex = state(updated), state(updated, "codex-architect")
    claude["agents"][0].update(pane="wA:p1", provider="claude", now="Claude fixture task")
    codex["agents"][0].update(pane="wC:p1", provider="codex", model="gpt-6.1-sol", now="Codex fixture task")
    claude["team"], codex["team"] = {"kind": "claude"}, {"kind": "codex"}
    claude["hops"], codex["hops"] = [{"id": "claude-only"}], [{"id": "codex-only"}]
    return {"generatedAt": updated, "teams": [
        {"runtimeId": "legacy", "profile": "claude", "workspaceId": "wA", "state": claude},
        {"runtimeId": "codex", "profile": "codex", "workspaceId": "wC", "state": codex}]}


class MultiTeamTelemetryTests(unittest.TestCase):
    def setUp(self):
        self.now = 1000
        self.provider = FakeBoards()
        for spec in server.UPSTREAMS:
            catalog = runtime_catalog()
            self.provider.responses[spec["upstream"] + "/api/teams"] = catalog
            self.provider.responses[spec["upstream"] + "/api/state"] = catalog["teams"][0]["state"]
        self.controller = FakeController()
        self.telemetry = server.Telemetry(self.provider, lambda: self.now, inventory=FakeInventory(lambda: self.now),
                                          multiteam=True, controller=self.controller)

    def tearDown(self):
        self.telemetry.close()

    def test_catalogs_bind_two_independent_feeds_per_machine_and_copy_snapshots(self):
        self.telemetry.refresh()
        snapshot = self.telemetry.snapshot()
        self.assertEqual(set(self.provider.calls), {spec["upstream"] + "/api/teams" for spec in server.UPSTREAMS})
        for machine in snapshot["machines"]:
            claude, codex = machine["teams"]
            self.assertEqual(claude["id"], machine["id"] + ":wA")
            self.assertEqual(codex["id"], machine["id"] + ":wC")
            self.assertTrue(claude["telemetry"]["online"] and codex["telemetry"]["online"])
            self.assertEqual(claude["telemetry"]["state"]["hops"], [{"id": "claude-only"}])
            self.assertEqual(codex["telemetry"]["state"]["hops"], [{"id": "codex-only"}])
            self.assertEqual(codex["agents"][0]["model"], "gpt-6.1-sol")
        snapshot["machines"][0]["teams"][0]["telemetry"]["state"]["agents"].clear()
        self.assertEqual(len(self.telemetry.snapshot()["machines"][0]["teams"][0]["agents"]), 1)

    def test_old_primary_never_suppresses_fresh_codex_and_each_feed_ages_on_snapshot(self):
        first = server.UPSTREAMS[0]["upstream"] + "/api/teams"
        self.provider.responses[first]["teams"][0]["state"]["updated"] = 980
        self.telemetry.refresh()
        machine = self.telemetry.snapshot()["machines"][0]
        self.assertFalse(machine["online"])
        self.assertTrue(machine["teams"][0]["telemetry"]["stale"])
        self.assertTrue(machine["teams"][1]["telemetry"]["online"])
        self.assertEqual(self.scoped_detail()[0], 200, "A stale primary must not block the sibling's terminal")
        count = len(self.provider.calls)
        self.now = 1013
        self.assertTrue(all(team["telemetry"]["stale"] for team in self.telemetry.snapshot()["machines"][0]["teams"]))
        self.assertEqual(len(self.provider.calls), count)

    def test_failed_catalog_and_legacy_api_keep_last_known_feeds_explicitly_stale(self):
        self.telemetry.refresh()
        for path in ("/api/teams", "/api/state"):
            self.provider.responses[server.UPSTREAMS[0]["upstream"] + path] = OSError("private failure diagnostics")
        self.now = 1002
        self.telemetry.refresh()
        failed, healthy = self.telemetry.snapshot()["machines"]
        self.assertTrue(all(team["telemetry"]["stale"] and not team["telemetry"]["online"] for team in failed["teams"]))
        self.assertTrue(all(team["telemetry"]["online"] for team in healthy["teams"]))
        self.assertEqual(failed["teams"][1]["telemetry"]["state"]["hops"], [{"id": "codex-only"}])
        self.assertEqual(failed["teams"][1]["agents"][0]["now"], "")
        self.assertNotIn("private failure diagnostics", json.dumps(failed))

    def test_old_api_fallback_binds_legacy_without_inventing_an_extra_feed(self):
        for spec in server.UPSTREAMS:
            self.provider.responses[spec["upstream"] + "/api/teams"] = server.UpstreamError("Old board has no catalog")
        self.telemetry.refresh()
        for machine in self.telemetry.snapshot()["machines"]:
            self.assertNotIn("runtimeFeeds", machine)
            self.assertTrue(machine["teams"][0]["routingAvailable"])
            self.assertEqual(machine["teams"][0]["runtimeId"], "legacy")
            self.assertFalse(machine["teams"][1]["routingAvailable"])
        self.assertEqual(len(self.provider.calls), 4)

    def test_fallback_recovers_legacy_but_cannot_refresh_a_cached_codex_feed(self):
        self.telemetry.refresh()
        self.provider.responses[server.UPSTREAMS[0]["upstream"] + "/api/teams"] = server.UpstreamError("No catalog")
        self.now = 1002
        self.telemetry.refresh()
        machine = self.telemetry.snapshot()["machines"][0]
        self.assertTrue(machine["teams"][0]["telemetry"]["online"])
        self.assertTrue(machine["teams"][1]["telemetry"]["stale"])
        self.assertFalse(machine["teams"][1]["telemetry"]["online"])

    def test_duplicate_runtime_ids_reject_catalog_and_leave_prior_secondary_stale(self):
        self.telemetry.refresh()
        catalog = self.provider.responses[server.UPSTREAMS[0]["upstream"] + "/api/teams"]
        catalog["teams"][1]["runtimeId"] = "legacy"
        self.telemetry.refresh()
        machine = self.telemetry.snapshot()["machines"][0]
        self.assertEqual([feed["runtimeId"] for feed in machine["runtimeFeeds"]], ["legacy", "codex"])
        self.assertTrue(machine["teams"][0]["telemetry"]["online"])
        self.assertFalse(machine["teams"][1]["telemetry"]["online"])
        self.assertIn(server.UPSTREAMS[0]["upstream"] + "/api/state", self.provider.calls)

    def scoped_detail(self, pane="wC:p1"):
        query = urllib.parse.urlencode({"name": "codex-architect", "team": "codex", "pane": "wC:p1"})
        self.provider.responses[server.UPSTREAMS[0]["upstream"] + "/api/agent?" + query] = {
            "name": "codex-architect", "pane": pane, "tail": ["private-terminal-fixture"]}
        return self.telemetry.agent_detail("alpha", "codex-architect", "alpha:wC", "alpha:wC:wC:p1")

    def test_scoped_terminal_guards_identity_and_uses_runtime_selector_and_exact_pane(self):
        self.telemetry.refresh()
        before = len(self.provider.calls)
        for name, team, ident in [("codex-architect", "alpha:wA", "alpha:wC:wC:p1"),
                                  ("codex-architect", "beta:wC", "alpha:wC:wC:p1"),
                                  ("codex-architect", "alpha:wC", "alpha:wC:wC:p9"),
                                  ("studio-architect", "alpha:wC", "alpha:wC:wC:p1"),
                                  ("codex-architect", "alpha:wC", None)]:
            self.assertEqual(self.telemetry.agent_detail("alpha", name, team, ident)[0], 404 if ident else 400)
        self.assertEqual(len(self.provider.calls), before)
        code, detail = self.scoped_detail()
        self.assertEqual(code, 200)
        self.assertEqual(detail["pane"], "wC:p1")
        parsed = urllib.parse.urlsplit(self.provider.calls[-1])
        self.assertEqual(urllib.parse.parse_qs(parsed.query), {"name": ["codex-architect"], "team": ["codex"], "pane": ["wC:p1"]})

    def test_wrong_returned_pane_is_rejected_without_returning_terminal_body(self):
        self.telemetry.refresh()
        code, detail = self.scoped_detail("wOther:p1")
        self.assertEqual(code, 502)
        self.assertNotIn("private-terminal-fixture", json.dumps(detail))
        self.assertNotIn("tail", detail)

    def test_controller_is_attached_to_snapshot_and_wait_with_independent_current_status(self):
        self.telemetry.refresh()
        snapshot = self.telemetry.snapshot()
        self.assertEqual(snapshot["controller"], self.controller.value)
        snapshot["controller"]["task"] = "local mutation"
        self.controller.value.update(status="idle", updated=1001)
        _, waited = self.telemetry.wait(self.telemetry.revision, timeout=0)
        self.assertEqual(waited["controller"]["status"], "idle")
        self.assertEqual(waited["controller"]["task"], "private-controller-fixture")

    def test_controller_snapshot_and_sse_never_escape_forbidden_http_responses(self):
        self.telemetry.refresh()
        with tempfile.TemporaryDirectory() as root:
            httpd = server.StudioHTTPServer(("127.0.0.1", 0), server.make_handler(self.telemetry, root, heartbeat_seconds=.02))
            thread = threading.Thread(target=httpd.serve_forever, daemon=True)
            thread.start()
            port = httpd.server_address[1]
            try:
                for path in ("/api/state", "/api/events", "/health"):
                    before = self.controller.reads
                    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
                    try:
                        connection.request("GET", path, headers={"Origin": "http://evil.test"})
                        response = connection.getresponse()
                        self.assertEqual(response.status, 403)
                        self.assertEqual(json.loads(response.read()), {"error": "Forbidden"})
                        self.assertEqual(self.controller.reads, before)
                    finally:
                        connection.close()
                connection = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
                connection.request("GET", "/api/events")
                response = connection.getresponse()
                try:
                    self.assertEqual(response.status, 200)
                    self.assertTrue(response.fp.readline().startswith(b"id: "))
                    self.assertEqual(response.fp.readline(), b"event: state\n")
                    data = json.loads(response.fp.readline()[len(b"data: "):])
                    self.assertEqual(data["controller"]["task"], "private-controller-fixture")
                    self.assertEqual(len(data["machines"][0]["teams"]), 2)
                finally:
                    response.close()
                    connection.close()
            finally:
                self.telemetry.close()
                httpd.shutdown()
                httpd.server_close()
                thread.join(timeout=2)

    def test_empty_explicit_scope_does_not_fall_through_to_legacy_terminal(self):
        self.telemetry.refresh()
        before = len(self.provider.calls)
        for team, identity in (("", "anything"), (None, "anything"), ("", "")):
            code, _ = self.telemetry.agent_detail("alpha", "studio-architect", team, identity)
            self.assertIn(code, (400, 404))
        self.assertEqual(len(self.provider.calls), before)


class AccessTests(unittest.TestCase):
    def setUp(self):
        room = patch.multiple(server, ROOM_URL="http://100.64.0.2:8791")
        room.start()
        self.addCleanup(room.stop)
        pattern = patch.object(server, "AUTHORITY", server.authority_pattern())
        pattern.start()
        self.addCleanup(pattern.stop)

    def test_room_host_is_allowed_only_when_configured(self):
        self.assertTrue(server.allowed_request("127.0.0.1", "100.64.0.2:8791"))
        with patch.object(server, "ROOM_URL", ""), patch.object(server, "AUTHORITY", server.authority_pattern()):
            self.assertFalse(server.allowed_request("127.0.0.1", "100.64.0.2:8791"))
            self.assertTrue(server.allowed_request("127.0.0.1", "localhost:8791"))

    def test_single_machine_by_default_and_peer_when_configured(self):
        with patch.object(server, "PEER_URL", ""):
            self.assertEqual([s["id"] for s in server.build_upstreams()], ["alpha"])
        with patch.object(server, "PEER_URL", "http://100.64.0.1:8790"):
            specs = server.build_upstreams()
        self.assertEqual([s["id"] for s in specs], ["alpha", "beta"])
        self.assertEqual(specs[1]["upstream"], "http://100.64.0.1:8790")

    def test_client_and_host_allowlists(self):
        for client in ["127.0.0.1", "::1", "100.64.0.5"]:
            self.assertTrue(server.allowed_request(client, "100.64.0.2:8791"))
        for client in ["203.0.113.50", "203.0.113.61", "8.8.8.8", "not-an-ip"]:
            self.assertFalse(server.allowed_request(client, "localhost:8791"))
        for host in ["evil.test", "localhost.evil.test", "100.64.0.77:8791", "localhost.",
                     "evil.test@localhost", "localhost:99999", "localhost,evil.test", "localhost/path",
                     "localhost:0", "localhost:", "local\thost:8791", "localhost\n:8791", "localhost:08791", "localhoſt"]:
            self.assertFalse(server.allowed_request("127.0.0.1", host), host)

    def test_origin_must_match_exact_authority(self):
        self.assertTrue(server.allowed_request("127.0.0.1", "localhost:8791", "http://localhost:8791"))
        for origin in ["null", "http://evil.test", "http://localhost:8790", "http://127.0.0.1:8791",
                       "https://localhost:8791", "http://localhost:8791/", "http://evil.test@localhost:8791",
                       "http://local\thost:8791", "\x01http://localhost:8791", "http://localhost:8791?", "http://localhost:8791#"]:
            self.assertFalse(server.allowed_request("127.0.0.1", "localhost:8791", origin), origin)
        self.assertFalse(server.allowed_request("127.0.0.1", "localhost:8791", fetch_site="cross-site"))


class TransportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.redirect_followed = False

        class FakeBoardHandler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                if self.path == "/redirect":
                    self.send_response(302)
                    self.send_header("Location", "/trap")
                    self.end_headers()
                    return
                if self.path == "/trap":
                    cls.redirect_followed = True
                if self.path == "/slow":
                    self.send_response(200)
                    self.send_header("Content-Length", "1000")
                    self.end_headers()
                    try:
                        for _ in range(100):
                            self.wfile.write(b" ")
                            self.wfile.flush()
                            time.sleep(.01)
                    except OSError:
                        pass
                    return
                mixed = json.dumps(state())[:-1] + ', "hops": [{"p": NaN}, {"p": 1e999}], "deliveries": [null, 3]}'
                body = {"/good": json.dumps(state()).encode(), "/bad": b'{"updated":', "/mixed": mixed.encode(),
                        "/array": b"[]", "/large": b"x" * (server.MAX_JSON_BYTES + 1)}.get(self.path, b"{}")
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        cls.httpd = server.StudioHTTPServer(("127.0.0.1", 0), FakeBoardHandler)
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = "http://127.0.0.1:%d" % cls.httpd.server_address[1]

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.thread.join(timeout=2)

    def test_read_json_and_reject_invalid_or_oversized_data(self):
        self.assertEqual(server.fetch_json(self.base + "/good"), state())
        for path in ["/bad", "/array", "/large"]:
            with self.assertRaises(server.UpstreamError):
                server.fetch_json(self.base + path)

    def test_upstream_redirect_is_never_followed(self):
        with self.assertRaises(server.UpstreamError):
            server.fetch_json(self.base + "/redirect")
        self.assertFalse(self.redirect_followed)

    def test_environment_proxy_cannot_capture_board_requests(self):
        with patch.dict(os.environ, {"http_proxy": "http://127.0.0.1:1", "HTTP_PROXY": "http://127.0.0.1:1",
                                     "all_proxy": "http://127.0.0.1:1", "no_proxy": "", "NO_PROXY": ""}):
            self.assertEqual(server.fetch_json(self.base + "/good"), state())

    def test_nested_nonfinite_values_are_null_without_losing_agent_state(self):
        mixed = server.fetch_json(self.base + "/mixed")
        self.assertTrue(server.valid_state(mixed))
        self.assertEqual(mixed["hops"], [{"p": None}, {"p": None}])
        self.assertEqual(mixed["deliveries"], [None, 3])
        self.assertEqual(mixed["agents"], state()["agents"])
        json.dumps(mixed, allow_nan=False)

    def test_slow_body_has_total_read_deadline(self):
        start = time.monotonic()
        with patch.object(server, "UPSTREAM_READ_SECONDS", .06):
            with self.assertRaisesRegex(server.UpstreamError, "timed out"):
                server.fetch_json(self.base + "/slow")
        self.assertLess(time.monotonic() - start, .5)


class HTTPTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        root = Path(cls.temp.name)
        cls.dist = root / "dist"
        cls.dist.mkdir()
        (cls.dist / "index.html").write_text("<title>fixture studio</title>")
        (cls.dist / "model.glb").write_bytes(b"glTF-fixture")
        (root / "outside.txt").write_text("outside-secret")
        (cls.dist / "escape.txt").symlink_to(root / "outside.txt")
        cls.provider = FakeBoards()
        cls.telemetry = server.Telemetry(cls.provider, lambda: 1000)
        cls.telemetry.refresh()
        cls.httpd = server.StudioHTTPServer(("127.0.0.1", 0), server.make_handler(cls.telemetry, cls.dist, max_streams=1, heartbeat_seconds=.05))
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()
        cls.port = cls.httpd.server_address[1]

    @classmethod
    def tearDownClass(cls):
        cls.telemetry.close()
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.thread.join(timeout=2)
        cls.temp.cleanup()

    def request(self, path, method="GET", headers=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=2)
        try:
            connection.request(method, path, headers=headers or {})
            response = connection.getresponse()
            return response.status, dict(response.headers), response.read()
        finally:
            connection.close()

    def test_static_and_binary_assets_with_security_headers(self):
        status, headers, body = self.request("/")
        self.assertEqual(status, 200)
        self.assertIn(b"fixture studio", body)
        self.assertEqual(headers["X-Content-Type-Options"], "nosniff")
        self.assertIn("frame-ancestors 'none'", headers["Content-Security-Policy"])
        status, headers, body = self.request("/model.glb")
        self.assertEqual(status, 200)
        self.assertEqual(headers["Content-Type"], "model/gltf-binary")
        self.assertEqual(body, b"glTF-fixture")

    def test_encoded_traversal_and_symlink_escape_are_rejected(self):
        for path in ["/../outside.txt", "/%2e%2e/outside.txt", "/escape.txt"]:
            status, _, body = self.request(path)
            self.assertEqual(status, 403)
            self.assertNotIn(b"outside-secret", body)
        self.assertEqual(self.request("/%00bad")[0], 400)
        self.assertEqual(self.request("/missing.glb")[0], 404)

    def test_host_origin_and_read_only_routes(self):
        for headers in [{"Host": "evil.test"}, {"Origin": "http://evil.test"}, {"Sec-Fetch-Site": "cross-site"}]:
            self.assertEqual(self.request("/api/state", headers=headers)[0], 403)
        for method in ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]:
            self.assertEqual(self.request("/api/state", method=method)[0], 405)
        # http.client otherwise derives Host from the absolute request target.
        self.assertEqual(self.request("http://evil.test/api/state", headers={"Host": "localhost:%d" % self.port})[0], 400)

    def test_api_contract_health_is_sanitized_and_routes_are_validated(self):
        status, _, body = self.request("/api/state")
        self.assertEqual(status, 200)
        self.assertEqual(len(json.loads(body)["machines"]), 2)
        _, _, body = self.request("/health")
        health = json.loads(body)
        self.assertTrue(health["ok"])
        self.assertEqual(set(health["machines"][0]), {"id", "online", "stale", "lastSeen"})
        for path, expected in [("/api/unknown", 404), ("/api/agent", 400),
                               ("/api/agent?machine=alpha&name=x&name=y", 400),
                               ("/api/agent?machine=http://evil.test&name=studio-architect", 400),
                               ("/api/agent?machine=alpha&name=unknown", 404)]:
            self.assertEqual(self.request(path)[0], expected)

    def test_sse_emits_snapshot_heartbeat_and_limits_clients(self):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=2)
        connection.request("GET", "/api/events")
        response = connection.getresponse()
        try:
            self.assertEqual(response.status, 200)
            self.assertIn("text/event-stream", response.getheader("Content-Type"))
            self.assertTrue(response.fp.readline().startswith(b"id: "))
            self.assertEqual(response.fp.readline(), b"event: state\n")
            data = response.fp.readline()
            self.assertEqual(len(json.loads(data[len(b"data: "):])["machines"]), 2)
            self.assertEqual(response.fp.readline(), b"\n")
            self.assertEqual(response.fp.readline(), b": heartbeat\n")
            self.assertEqual(self.request("/api/events")[0], 503)
            self.telemetry.refresh()
        finally:
            response.close()
            connection.close()


class StreamLifecycleTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.now = 1000
        self.provider = FakeBoards()
        self.telemetry = server.Telemetry(self.provider, lambda: self.now)
        self.telemetry.refresh()
        self.httpd = server.StudioHTTPServer(("127.0.0.1", 0), server.make_handler(self.telemetry, self.temp.name, max_streams=1, heartbeat_seconds=.02))
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.port = self.httpd.server_address[1]

    def tearDown(self):
        self.telemetry.close()
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=2)
        self.temp.cleanup()

    def stream(self, last_id=None):
        deadline = time.monotonic() + 1
        while True:
            connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=2)
            connection.request("GET", "/api/events", headers={"Last-Event-ID": str(last_id)} if last_id is not None else {})
            response = connection.getresponse()
            if response.status == 200:
                return connection, response
            # A disconnected stream may take one heartbeat to release its slot.
            self.assertEqual(response.status, 503)
            response.read()
            response.close()
            connection.close()
            self.assertLess(time.monotonic(), deadline, "SSE slot leaked after disconnect")
            time.sleep(.01)

    def event(self, response):
        fields = {}
        while True:
            line = response.fp.readline().decode().rstrip("\r\n")
            if not line:
                if fields.get("event") == "state":
                    return fields["id"], json.loads(fields["data"])
                fields = {}
            elif not line.startswith(":"):
                key, _, value = line.partition(":")
                fields[key] = value.lstrip()

    def test_outage_reconnect_recovery_and_shutdown_are_current_and_bounded(self):
        connection, response = self.stream()
        old_id, initial = self.event(response)
        self.assertTrue(initial["machines"][1]["online"])
        url = server.UPSTREAMS[1]["upstream"] + "/api/state"
        self.provider.responses[url] = server.UpstreamError("Board is unreachable")
        self.now = 1003
        self.telemetry.refresh()
        _, failed = self.event(response)
        self.assertFalse(failed["machines"][1]["online"])
        self.assertIsNotNone(failed["machines"][1]["state"])
        response.close()
        connection.close()
        connection, response = self.stream(last_id=old_id)
        try:
            current_id, current = self.event(response)
            self.assertGreater(int(current_id), int(old_id))
            self.assertFalse(current["machines"][1]["online"])
            self.provider.responses[url] = state(1004)
            self.now = 1004
            self.telemetry.refresh()
            _, recovered = self.event(response)
            self.assertTrue(recovered["machines"][1]["online"])
            self.telemetry.close()
            self.assertEqual(response.read(), b"")
        finally:
            response.close()
            connection.close()

    def test_heartbeat_reports_aging_even_when_poller_has_stalled(self):
        connection, response = self.stream()
        try:
            _, initial = self.event(response)
            self.assertTrue(initial["machines"][0]["online"])
            self.now = 1013
            _, aged = self.event(response)
            self.assertTrue(all(m["stale"] and not m["online"] for m in aged["machines"]))
            self.assertEqual(len(self.provider.calls), 2, "SSE must consume the shared cache, not trigger upstream polls")
        finally:
            response.close()
            connection.close()


class RequestCapacityTests(unittest.TestCase):
    def test_total_request_capacity_is_bounded_and_recovers(self):
        admitted = threading.Condition()
        release = threading.Event()
        counts = {"active": 0, "peak": 0}

        class HoldHandler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                with admitted:
                    counts["active"] += 1
                    counts["peak"] = max(counts["active"], counts["peak"])
                    admitted.notify_all()
                release.wait(2)
                self.send_response(200)
                self.send_header("Content-Length", "0")
                self.end_headers()
                with admitted:
                    counts["active"] -= 1

        httpd = server.StudioHTTPServer(("127.0.0.1", 0), HoldHandler, max_requests=2)
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        port = httpd.server_address[1]
        held = []
        try:
            for _ in range(2):
                sock = socket.create_connection(("127.0.0.1", port), timeout=2)
                sock.sendall(b"GET / HTTP/1.0\r\nHost: localhost\r\n\r\n")
                held.append(sock)
            with admitted:
                self.assertTrue(admitted.wait_for(lambda: counts["active"] == 2, timeout=1))
            extra = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
            try:
                extra.request("GET", "/")
                result = extra.getresponse()
                self.assertEqual(result.status, 503)
                result.read()
            finally:
                extra.close()
            release.set()
            for sock in held:
                while sock.recv(4096):
                    pass
            deadline = time.monotonic() + 1
            while True:
                next_connection = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
                try:
                    next_connection.request("GET", "/")
                    result = next_connection.getresponse()
                    status = result.status
                    result.read()
                finally:
                    next_connection.close()
                if status == 200:
                    break
                self.assertLess(time.monotonic(), deadline, "Request slot leaked")
                time.sleep(.01)
            self.assertEqual(counts["peak"], 2)
        finally:
            release.set()
            for sock in held:
                sock.close()
            httpd.shutdown()
            httpd.server_close()
            thread.join(timeout=2)


if __name__ == "__main__":
    unittest.main()
