"""Read-only inventory tests: stubbed commands, no running agents or messages."""
import copy
import json
import os
import subprocess
import unittest
from pathlib import Path
from unittest.mock import patch

import server
import sessions


def agent(name="studio-architect", provider="claude", workspace="wB", pane="wB:p2", status="working"):
    return {"name": name, "agent": provider, "workspace_id": workspace, "pane_id": pane,
            "agent_status": status, "cwd": "/private/project", "environment": {"secret": "private"},
            "terminal_title": "private terminal", "command": "private command"}


def raw_inventory(agents=None):
    return {"agents": agents if agents is not None else [agent()],
            "workspaces": [{"workspace_id": "wB", "label": "Dev Studio · Claude"},
                           {"workspace_id": "wC", "label": "Codex team"}]}


def board(pane="wB:p2", kind="claude"):
    return {"updated": 1000, "agents": [{"name": "studio-architect", "short": "@architect", "pane": pane,
             "role": "architect", "model": "opus", "now": "fixture activity", "status": "idle"}],
            "team": {"kind": kind}, "hops": [{"id": "fixture-hop"}], "deliveries": [], "feed": []}


def machine_snapshot(fresh=True):
    return {"generatedAt": 1000, "machines": [{"id": "alpha", "online": fresh, "stale": not fresh, "state": board()}]}


class InventoryTests(unittest.TestCase):
    def setUp(self):
        self.now = 1000
        self.responses = {"alpha": raw_inventory(), "beta": raw_inventory()}

        def fetch(machine):
            value = self.responses[machine]
            if isinstance(value, Exception):
                raise value
            return copy.deepcopy(value)

        self.inventory = sessions.SessionInventory(fetch, lambda: self.now)

    def tearDown(self):
        self.inventory.close()

    def test_mixed_team_and_additional_team_have_actual_providers_and_unique_ids(self):
        self.responses["alpha"] = raw_inventory([agent(), agent("studio-main", "codex", pane="wB:p3"),
                                                agent("other-architect", "codex", "wC", "wC:p2")])
        self.inventory.refresh()
        record = self.inventory.snapshot()["alpha"]
        self.assertTrue(record["online"])
        self.assertEqual(len(record["teams"]), 2)
        self.assertEqual(record["teams"][0]["providers"], ["claude", "codex"])
        self.assertEqual(record["teams"][1]["providers"], ["codex"])
        agents = [a for team in record["teams"] for a in team["agents"]]
        self.assertEqual(len({a["id"] for a in agents}), 3)
        for item in agents:
            self.assertTrue(item["providerVerified"])
            self.assertEqual(item["model"], "")
        serialized = json.dumps(record)
        for private in ["/private/project", "private terminal", "private command", "environment", "secret"]:
            self.assertNotIn(private, serialized)

    def test_bad_row_types_do_not_create_fake_providers(self):
        raw = raw_inventory([None, 3, {"workspace_id": []}, agent(provider={"kind": "codex"}),
                             agent("odd-main", ["codex"], pane="wB:p3")])
        teams = sessions.normalize_inventory(raw, "alpha")
        self.assertEqual(len(teams[0]["agents"]), 2)
        self.assertTrue(all(a["provider"] == "unknown" and not a["providerVerified"] for a in teams[0]["agents"]))

    def test_failure_retains_history_without_claiming_fresh_identity(self):
        self.inventory.refresh()
        self.responses["beta"] = RuntimeError("private connection diagnostics")
        self.now = 1008
        self.inventory.refresh()
        record = self.inventory.snapshot()["beta"]
        self.assertFalse(record["online"])
        self.assertTrue(record["stale"])
        self.assertEqual(record["updated"], 1000)
        self.assertEqual(record["teams"][0]["agents"][0]["provider"], "claude")
        self.assertFalse(record["teams"][0]["agents"][0]["providerVerified"])
        self.assertNotIn("private", record["error"])
        self.responses["beta"] = raw_inventory()
        self.inventory.refresh()
        self.assertTrue(self.inventory.snapshot()["beta"]["online"])
        self.now = 1029
        self.assertTrue(all(r["stale"] for r in self.inventory.snapshot().values()))

    def test_fresh_empty_inventory_is_empty_without_codex_placeholders(self):
        self.responses["alpha"] = raw_inventory([])
        self.inventory.refresh()
        record = self.inventory.snapshot()["alpha"]
        self.assertTrue(record["online"])
        self.assertEqual(record["teams"], [])

    def test_bound_board_attaches_activity_and_matching_model(self):
        self.inventory.refresh()
        result = sessions.enrich_snapshot(machine_snapshot(), self.inventory.snapshot())["machines"][0]
        self.assertEqual(result["boardTeamId"], "alpha:wB")
        self.assertTrue(result["routingAvailable"])
        self.assertTrue(result["terminalAvailable"])
        item = result["teams"][0]["agents"][0]
        self.assertEqual(item["provider"], "claude")
        self.assertEqual(item["status"], "working")
        self.assertEqual(item["model"], "opus")
        self.assertEqual(item["now"], "fixture activity")
        self.assertEqual(result["state"]["agents"][0]["id"], item["id"])

    def test_codex_provider_never_inherits_claude_model_metadata(self):
        self.responses["alpha"] = raw_inventory([agent(provider="codex")])
        self.inventory.refresh()
        result = sessions.enrich_snapshot(machine_snapshot(), self.inventory.snapshot())["machines"][0]
        self.assertEqual(result["teams"][0]["agents"][0]["provider"], "codex")
        self.assertEqual(result["teams"][0]["agents"][0]["model"], "")
        self.assertEqual(result["state"]["agents"][0]["model"], "")
        self.assertIsNone(result["boardTeamId"])
        self.assertFalse(result["routingAvailable"])
        self.assertFalse(result["terminalAvailable"])

    def test_future_mixed_team_can_bind_with_consistent_explicit_providers(self):
        self.responses["alpha"] = raw_inventory([agent(), agent("studio-main", "codex", pane="wB:p3")])
        self.inventory.refresh()
        snapshot = machine_snapshot()
        snapshot["machines"][0]["state"]["team"]["kind"] = "mixed"
        snapshot["machines"][0]["state"]["agents"][0]["provider"] = "claude"
        snapshot["machines"][0]["state"]["agents"].append({"name": "studio-main", "pane": "wB:p3", "role": "main",
                                                            "provider": "codex", "model": "gpt-6.1-sol"})
        result = sessions.enrich_snapshot(snapshot, self.inventory.snapshot())["machines"][0]
        self.assertTrue(result["routingAvailable"])
        self.assertEqual([a["model"] for a in result["teams"][0]["agents"]], ["opus", "gpt-6.1-sol"])

    def test_missing_pane_cannot_bind_old_board_to_new_same_named_session(self):
        self.responses["alpha"] = raw_inventory([agent(workspace="wNew", pane="wNew:p2")])
        self.inventory.refresh()
        for missing in (None, ""):
            snapshot = machine_snapshot()
            snapshot["machines"][0]["state"]["agents"][0]["pane"] = missing
            result = sessions.enrich_snapshot(snapshot, self.inventory.snapshot())["machines"][0]
            self.assertIsNone(result["boardTeamId"])
            self.assertFalse(result["routingAvailable"])
            self.assertFalse(result["terminalAvailable"])

    def test_colliding_names_disable_routes_even_if_board_pane_matches(self):
        self.responses["alpha"] = raw_inventory([agent(), agent(provider="codex", workspace="wC", pane="wC:p2")])
        self.inventory.refresh()
        result = sessions.enrich_snapshot(machine_snapshot(), self.inventory.snapshot())["machines"][0]
        self.assertIsNone(result["boardTeamId"])
        self.assertFalse(result["routingAvailable"])
        self.assertFalse(result["terminalAvailable"])
        self.assertTrue(all(not team["routingAvailable"] for team in result["teams"]))
        self.assertEqual(result["state"]["hops"], [{"id": "fixture-hop"}], "Retain original board API; availability gates attribution")

    def test_inventory_and_board_freshness_are_independent(self):
        self.inventory.refresh()
        result = sessions.enrich_snapshot(machine_snapshot(False), self.inventory.snapshot())["machines"][0]
        self.assertTrue(result["inventory"]["online"])
        self.assertEqual(result["boardTeamId"], "alpha:wB")
        self.assertFalse(result["routingAvailable"])
        self.assertEqual(result["teams"][0]["agents"][0]["now"], "")
        self.now = 1021
        result = sessions.enrich_snapshot(machine_snapshot(), self.inventory.snapshot())["machines"][0]
        self.assertIsNone(result["boardTeamId"])
        self.assertFalse(result["terminalAvailable"])

    def test_additional_team_keeps_status_without_invented_routes(self):
        self.responses["alpha"] = raw_inventory([agent(), agent("codex-architect", "codex", "wC", "wC:p2")])
        self.inventory.refresh()
        result = sessions.enrich_snapshot(machine_snapshot(), self.inventory.snapshot())["machines"][0]
        extra = result["teams"][1]
        self.assertFalse(extra["routingAvailable"])
        self.assertFalse(extra["terminalAvailable"])
        self.assertEqual(extra["agents"][0]["status"], "working")
        self.assertEqual(extra["agents"][0]["now"], "")
        self.assertNotIn("hops", extra)

    def concurrent_snapshot(self):
        self.responses["alpha"] = raw_inventory([agent(), agent("codex-architect", "codex", "wC", "wC:p2")])
        self.inventory.refresh()
        snapshot = machine_snapshot()
        codex = board("wC:p2", "codex")
        codex["agents"][0].update(name="codex-architect", model="gpt-6.1-sol", now="Codex fixture task")
        codex["hops"] = [{"id": "codex-only-route"}]
        snapshot["machines"][0]["runtimeFeeds"] = [
            {"runtimeId": "legacy", "profile": "claude", "workspaceId": "wB", "state": snapshot["machines"][0]["state"]},
            {"runtimeId": "codex", "profile": "codex", "workspaceId": "wC", "state": codex}]
        return snapshot

    def test_concurrent_runtime_feeds_bind_separate_models_tasks_and_route_histories(self):
        result = sessions.enrich_snapshot(self.concurrent_snapshot(), self.inventory.snapshot())["machines"][0]
        claude, codex = result["teams"]
        self.assertEqual(result["boardTeamId"], "alpha:wB")
        self.assertEqual([team["runtimeId"] for team in result["teams"]], ["legacy", "codex"])
        self.assertTrue(all(team["routingAvailable"] and team["terminalAvailable"] for team in result["teams"]))
        self.assertEqual(claude["agents"][0]["model"], "opus")
        self.assertEqual(codex["agents"][0]["model"], "gpt-6.1-sol")
        self.assertEqual(codex["agents"][0]["now"], "Codex fixture task")
        self.assertEqual(claude["telemetry"]["state"]["hops"], [{"id": "fixture-hop"}])
        self.assertEqual(codex["telemetry"]["state"]["hops"], [{"id": "codex-only-route"}])

    def test_stale_primary_does_not_disable_live_sibling_or_exact_terminal(self):
        snapshot = self.concurrent_snapshot()
        machine = snapshot["machines"][0]
        machine.update(online=False, stale=True)
        machine["runtimeFeeds"][0]["state"]["updated"] = 980
        result = sessions.enrich_snapshot(snapshot, self.inventory.snapshot())["machines"][0]
        claude, codex = result["teams"]
        self.assertFalse(result["routingAvailable"])
        self.assertTrue(claude["telemetry"]["stale"])
        self.assertFalse(codex["telemetry"]["stale"])
        self.assertTrue(codex["telemetry"]["online"])
        self.assertEqual(claude["agents"][0]["now"], "")
        self.assertEqual(codex["agents"][0]["now"], "Codex fixture task")
        self.assertTrue(claude["terminalAvailable"])
        self.assertTrue(claude["routingAvailable"], "Stale verified history remains inspectable")

    def test_transport_failure_flag_wins_over_recent_runtime_timestamp(self):
        snapshot = self.concurrent_snapshot()
        snapshot["machines"][0]["runtimeFeeds"][1].update(online=False, stale=True, error="Team feed unavailable")
        result = sessions.enrich_snapshot(snapshot, self.inventory.snapshot())["machines"][0]
        self.assertTrue(result["teams"][0]["telemetry"]["online"])
        self.assertFalse(result["teams"][1]["telemetry"]["online"])
        self.assertEqual(result["teams"][1]["agents"][0]["now"], "")

    def test_runtime_workspace_contradiction_disables_only_that_feed(self):
        snapshot = self.concurrent_snapshot()
        snapshot["machines"][0]["runtimeFeeds"][1]["workspaceId"] = "wB"
        result = sessions.enrich_snapshot(snapshot, self.inventory.snapshot())["machines"][0]
        self.assertTrue(result["teams"][0]["routingAvailable"])
        self.assertFalse(result["teams"][1]["routingAvailable"])
        self.assertFalse(result["teams"][1]["terminalAvailable"])
        self.assertEqual(result["teams"][1]["agents"][0]["model"], "")

    def test_duplicate_feeds_claiming_one_workspace_are_not_arbitrarily_selected(self):
        snapshot = self.concurrent_snapshot()
        duplicate = copy.deepcopy(snapshot["machines"][0]["runtimeFeeds"][0])
        duplicate["runtimeId"] = "claude"
        snapshot["machines"][0]["runtimeFeeds"].append(duplicate)
        result = sessions.enrich_snapshot(snapshot, self.inventory.snapshot())["machines"][0]
        self.assertFalse(result["teams"][0]["routingAvailable"])
        self.assertFalse(result["teams"][0]["terminalAvailable"])
        self.assertNotIn("telemetry", result["teams"][0])
        self.assertEqual(result["teams"][0]["agents"][0]["model"], "")
        self.assertTrue(result["teams"][1]["routingAvailable"])
        self.assertEqual(result["boardTeamId"], "alpha:wC")

    def test_explicit_empty_runtime_list_does_not_reintroduce_legacy_state(self):
        snapshot = self.concurrent_snapshot()
        snapshot["machines"][0]["runtimeFeeds"] = []
        result = sessions.enrich_snapshot(snapshot, self.inventory.snapshot())["machines"][0]
        self.assertIsNone(result["boardTeamId"])
        self.assertTrue(all(not team["routingAvailable"] for team in result["teams"]))

    def test_duplicate_runtime_id_across_workspaces_blocks_ambiguous_terminal_selector(self):
        snapshot = self.concurrent_snapshot()
        snapshot["machines"][0]["runtimeFeeds"][1]["runtimeId"] = "legacy"
        result = sessions.enrich_snapshot(snapshot, self.inventory.snapshot())["machines"][0]
        self.assertIsNone(result["boardTeamId"])
        self.assertTrue(all(not team["terminalAvailable"] for team in result["teams"]))

    def test_ambiguous_terminal_endpoint_is_refused_without_upstream_call(self):
        self.responses["alpha"] = raw_inventory([agent(), agent(provider="codex", workspace="wC", pane="wC:p2")])
        self.inventory.refresh()
        calls = []

        def fetch(url):
            calls.append(url)
            return board()

        telemetry = server.Telemetry(fetch, lambda: 1000, inventory=self.inventory)
        try:
            telemetry.refresh()
            before = len(calls)
            self.assertEqual(telemetry.agent_detail("alpha", "studio-architect")[0], 503)
            self.assertEqual(len(calls), before)
        finally:
            telemetry.close()


class CommandTests(unittest.TestCase):
    def test_local_inventory_uses_absolute_binary_and_read_only_subcommands(self):
        calls = []

        def run(args, **kwargs):
            calls.append((args, kwargs))
            key = "agents" if args[-2] == "agent" else "workspaces"
            return subprocess.CompletedProcess(args, 0, json.dumps({"result": {key: raw_inventory()[key]}}), "")

        with patch.object(sessions.subprocess, "run", side_effect=run):
            result = sessions.read_machine("alpha")
        self.assertEqual(result["agents"], raw_inventory()["agents"])
        self.assertEqual(len(calls), 2)
        for args, kwargs in calls:
            self.assertEqual(args[0], str(Path.home() / ".local/bin/herdr"))
            self.assertEqual(args[1:3], ["--session", "dev-studio"])
            self.assertIn(args[-2:], [["agent", "list"], ["workspace", "list"]])
            self.assertFalse(kwargs.get("shell", False))
            self.assertLessEqual(kwargs["timeout"], 3)

    def test_no_peer_alias_means_no_remote_read(self):
        with patch.dict(os.environ, {"STUDIO_3D_PEER_SSH": ""}), patch.object(sessions.subprocess, "run") as run:
            with self.assertRaises(ValueError):
                sessions.read_machine("beta")
            for bad in ("-oProxyCommand=x", "a b", "x;y"):
                with patch.dict(os.environ, {"STUDIO_3D_PEER_SSH": bad}):
                    self.assertEqual(sessions.peer_ssh_alias(), "")
        run.assert_not_called()

    def test_remote_uses_fixed_verified_ssh_target_and_bounded_command(self):
        with patch.dict(os.environ, {"STUDIO_3D_PEER_SSH": "studio-peer"}), \
                patch.object(sessions.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, json.dumps(raw_inventory()), "")) as run:
            sessions.read_machine("beta")
        args = run.call_args.args[0]
        self.assertEqual(args[0], "/usr/bin/ssh")
        self.assertIn("BatchMode=yes", args)
        self.assertIn("StrictHostKeyChecking=yes", args)
        self.assertIn("studio-peer", args)
        self.assertEqual(run.call_args.kwargs["timeout"], 9)
        with self.assertRaises(ValueError):
            sessions.read_machine("arbitrary-host")


if __name__ == "__main__":
    unittest.main()
