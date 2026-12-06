"""Cached, read-only Herdr session inventory. Never launches or prompts agents."""
import copy
import json
import os
import math
import re
import shlex
import subprocess
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path


POLL_SECONDS = 8
STALE_SECONDS = 20
SESSION = "dev-studio"
MACHINES = ("alpha", "beta")


def peer_ssh_alias():
    """STUDIO_3D_PEER_SSH: the ssh alias of the other machine, e.g. studio-peer. Empty (the default) reads this machine only."""
    alias = os.environ.get("STUDIO_3D_PEER_SSH", "").strip()
    return alias if re.fullmatch(r"[A-Za-z0-9._-]{1,64}", alias) and not alias.startswith("-") else ""
IDENTIFIER = re.compile(r"[A-Za-z0-9_:.-]{1,160}\Z")
STATUSES = frozenset(("working", "blocked", "done", "idle", "offline", "unknown"))


def text(value, limit=160):
    if not isinstance(value, str):
        return ""
    return "".join(c for c in value if ord(c) >= 32 and ord(c) != 127)[:limit]


def normalize_inventory(raw, machine_id):
    """Only explicit identity/status fields can cross into the browser snapshot."""
    if not isinstance(raw, dict) or not isinstance(raw.get("agents"), list) or len(raw["agents"]) > 512:
        raise ValueError("Invalid inventory")
    labels = {}
    if isinstance(raw.get("workspaces"), list):
        for row in raw["workspaces"][:512]:
            if isinstance(row, dict):
                labels[text(row.get("workspace_id"))] = text(row.get("label"), 120)
    teams, seen = {}, set()
    for row in raw["agents"]:
        if not isinstance(row, dict):
            continue
        workspace, pane = text(row.get("workspace_id")), text(row.get("pane_id"))
        if not IDENTIFIER.fullmatch(workspace) or not IDENTIFIER.fullmatch(pane) or (workspace, pane) in seen:
            continue
        seen.add((workspace, pane))
        provider = row.get("agent")
        provider = provider if isinstance(provider, str) and provider in ("claude", "codex") else "unknown"
        name = text(row.get("name"))
        status = row.get("agent_status")
        status = status if isinstance(status, str) and status in STATUSES else "unknown"
        role = "architect" if name.endswith("-architect") else "main" if name.endswith("-main") else "worker" if re.search(r"(?:^|-)worker-\d+$", name) else "agent"
        team_id = machine_id + ":" + workspace
        team = teams.setdefault(workspace, {"id": team_id, "workspaceId": workspace,
                                           "label": labels.get(workspace) or "Workspace " + workspace,
                                           "providers": [], "routingAvailable": False,
                                           "terminalAvailable": False, "agents": []})
        team["agents"].append({"id": team_id + ":" + pane, "name": name,
                               "short": "@" + name if name else "Unnamed agent", "role": role,
                               "model": "", "provider": provider, "providerVerified": provider != "unknown",
                               "status": status, "pane": pane, "workspaceId": workspace, "now": ""})
    for team in teams.values():
        team["providers"] = sorted(set(a["provider"] for a in team["agents"]))
    return list(teams.values())


# The remote helper prints only selected fields. No terminal content, command,
# environment, credential or working-directory data enters the SSH response.
REMOTE_SCRIPT = r'''
import json, subprocess
from pathlib import Path
binary = str(Path.home() / ".local/bin/herdr")
def query(kind, timeout):
    response = subprocess.run([binary, "--session", "dev-studio", kind, "list"], capture_output=True, text=True, timeout=timeout)
    if response.returncode or len(response.stdout) > 2097152:
        raise ValueError("inventory unavailable")
    return json.loads(response.stdout)["result"]["agents" if kind == "agent" else "workspaces"]
try:
    agents = query("agent", 3)
    if not isinstance(agents, list) or len(agents) > 512:
        raise ValueError("invalid agents")
    agents = [{k: row.get(k) for k in ("name", "agent", "agent_status", "workspace_id", "pane_id")} for row in agents if isinstance(row, dict)]
    try:
        workspaces = query("workspace", 2)
        workspaces = [{k: row.get(k) for k in ("workspace_id", "label")} for row in workspaces[:512] if isinstance(row, dict)]
    except Exception:
        workspaces = []
    print(json.dumps({"agents": agents, "workspaces": workspaces}))
except Exception:
    raise SystemExit(1)
'''


def read_machine(machine_id):
    if machine_id == "alpha":
        binary = str(Path.home() / ".local/bin/herdr")

        def query(kind, timeout):
            result = subprocess.run([binary, "--session", SESSION, kind, "list"], capture_output=True, text=True, timeout=timeout)
            if result.returncode or len(result.stdout) > 2 * 1024 * 1024:
                raise ValueError("Inventory unavailable")
            return json.loads(result.stdout)["result"]["agents" if kind == "agent" else "workspaces"]

        agents = query("agent", 3)
        try:
            workspaces = query("workspace", 2)
        except Exception:
            workspaces = []
        return {"agents": agents, "workspaces": workspaces}
    if machine_id == "beta":
        alias = peer_ssh_alias()
        if not alias:
            raise ValueError("Inventory unavailable")
        result = subprocess.run(["/usr/bin/ssh", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes",
                                 "-o", "ConnectTimeout=3", alias, "/usr/bin/python3 -c " + shlex.quote(REMOTE_SCRIPT)],
                                capture_output=True, text=True, timeout=9)
        if result.returncode or len(result.stdout) > 2 * 1024 * 1024:
            raise ValueError("Inventory unavailable")
        return json.loads(result.stdout)
    raise ValueError("Unknown machine")


class SessionInventory:
    def __init__(self, fetcher=read_machine, clock=time.time):
        self.fetcher = fetcher
        self.clock = clock
        self.lock = threading.Lock()
        self.stop = threading.Event()
        self.thread = None
        self.pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="session-inventory")
        self.records = {machine: {"online": False, "stale": True, "updated": None,
                                  "error": "Waiting for session inventory", "teams": []} for machine in MACHINES}

    def _read(self, machine_id):
        try:
            return normalize_inventory(self.fetcher(machine_id), machine_id), self.clock()
        except Exception:
            return None, None

    def refresh(self):
        pending = [(machine, self.pool.submit(self._read, machine)) for machine in MACHINES]
        results = [(machine, future.result()) for machine, future in pending]
        with self.lock:
            for machine, (teams, updated) in results:
                if teams is None:
                    self.records[machine].update(online=False, stale=True, error="Session inventory unavailable")
                else:
                    self.records[machine].update(online=True, stale=False, error=None, updated=updated, teams=teams)

    def snapshot(self):
        with self.lock:
            result = copy.deepcopy(self.records)
        now = self.clock()
        for record in result.values():
            updated = record["updated"]
            if updated is None or now - updated > STALE_SECONDS or now - updated < -5:
                record.update(online=False, stale=True)
                if record["error"] is None:
                    record["error"] = "Session inventory is stale"
            if record["stale"]:
                for team in record["teams"]:
                    for agent in team["agents"]:
                        agent["providerVerified"] = False
        return result

    def start(self):
        def run():
            while not self.stop.is_set():
                self.refresh()
                if self.stop.wait(POLL_SECONDS):
                    break
        self.thread = threading.Thread(target=run, name="session-inventory-refresh", daemon=True)
        self.thread.start()

    def close(self):
        self.stop.set()
        if self.thread:
            self.thread.join(timeout=12)
        self.pool.shutdown(wait=True)


def _bind_feed(feed, machine, teams, record, now, legacy=False):
    """Identify a single feed before copying any metadata into an inventory team."""
    runtime_id = feed.get("runtimeId")
    if runtime_id not in ("legacy", "claude", "codex", "mixed"):
        return None, "Runtime identity is invalid"
    board = feed.get("state")
    peers = board.get("agents") if isinstance(board, dict) else None
    if not isinstance(peers, list) or not peers or any(not isinstance(peer, dict) for peer in peers):
        return None, "Board has no uniquely verified session team"
    agents = [agent for team in teams for agent in team["agents"]]
    names = Counter(agent["name"] for agent in agents if agent["name"])
    peer_names = Counter(peer.get("name") for peer in peers if isinstance(peer.get("name"), str))
    fresh_inventory = bool(record.get("online") and not record.get("stale"))
    board_kind = board.get("team", {}).get("kind") if isinstance(board.get("team"), dict) else None
    matched, reason = [], None
    for peer in peers:
        declared_provider = peer.get("provider")
        if declared_provider not in ("claude", "codex"):
            declared_provider = board_kind if board_kind in ("claude", "codex") else None
        peer.update(provider="unknown", providerVerified=False, workspaceId=None, id=None)
        name = peer.get("name")
        # Herdr's board status/read calls still resolve by name globally. An
        # exact pane alone cannot make a colliding name safe to attribute.
        if not isinstance(name, str) or not name or names[name] != 1 or peer_names[name] != 1:
            reason = "Agent names collide or are missing; board routing is ambiguous"
            continue
        candidate = next(agent for agent in agents if agent["name"] == name)
        if not peer.get("pane") or peer["pane"] != candidate["pane"]:
            reason = "Board pane does not match the live session"
            continue
        if not fresh_inventory:
            reason = "Session inventory is stale or unavailable"
            continue
        peer.update({key: candidate[key] for key in ("id", "provider", "providerVerified", "workspaceId")})
        if declared_provider != candidate["provider"]:
            peer["model"] = ""
            if declared_provider is not None:
                reason = "Board provider metadata disagrees with the live session"
        matched.append((peer, candidate, declared_provider))
    workspaces = {candidate["workspaceId"] for _, candidate, _ in matched}
    if reason or len(matched) != len(peers) or len(workspaces) != 1:
        return None, reason or "Board has no uniquely verified session team"
    workspace = next(iter(workspaces))
    declared_workspace = feed.get("workspaceId")
    if declared_workspace is not None and declared_workspace != workspace:
        return None, "Runtime workspace disagrees with the live session"
    updated = board.get("updated")
    timestamp_valid = isinstance(updated, (int, float)) and not isinstance(updated, bool) and math.isfinite(updated) and updated > 0
    current = timestamp_valid and -5 <= now - updated < 12
    transport_online = machine.get("online", False) if legacy else feed.get("online", True)
    source_stale = machine.get("stale", True) if legacy else feed.get("stale", False)
    fresh = bool(transport_online and not source_stale and current)
    error = text(feed.get("error"), 600) or (None if fresh else "Team telemetry is stale or unavailable")
    source = {"online": fresh, "stale": not fresh, "updated": updated if timestamp_valid else None,
              "error": error, "state": board}
    team = next(team for team in teams if team["workspaceId"] == workspace)
    return {"team": team, "matched": matched, "runtimeId": runtime_id, "telemetry": source}, None


def enrich_snapshot(snapshot, inventories):
    """Bind independent runtime feeds only to exact, unambiguous inventory teams."""
    now = snapshot.get("generatedAt", time.time())
    if isinstance(now, bool) or not isinstance(now, (int, float)) or not math.isfinite(now):
        now = time.time()
    for machine in snapshot["machines"]:
        record = inventories.get(machine["id"], {"online": False, "stale": True, "updated": None,
                                                "error": "Session inventory unavailable", "teams": []})
        teams = copy.deepcopy(record.get("teams", []))
        for team in teams:
            team.update(routingAvailable=False, terminalAvailable=False)
            team.pop("telemetry", None)
            team.pop("runtimeId", None)
        machine.update(inventory={key: record.get(key) for key in ("online", "stale", "updated", "error")},
                       teams=teams, boardTeamId=None, routingAvailable=False, terminalAvailable=False,
                       routingReason="Board has no uniquely verified session team")
        legacy = "runtimeFeeds" not in machine
        feeds = [{"runtimeId": "legacy", "state": machine.get("state")}] if legacy else machine.get("runtimeFeeds")
        if not isinstance(feeds, list):
            continue
        bindings, reasons = [], []
        for feed in feeds:
            if not isinstance(feed, dict):
                continue
            binding, reason = _bind_feed(feed, machine, teams, record, now, legacy=legacy)
            if binding:
                bindings.append(binding)
            elif reason:
                reasons.append(reason)
        workspace_counts = Counter(binding["team"]["id"] for binding in bindings)
        runtime_counts = Counter(binding["runtimeId"] for binding in bindings)
        accepted = []
        for binding in bindings:
            team = binding["team"]
            if workspace_counts[team["id"]] != 1 or runtime_counts[binding["runtimeId"]] != 1:
                reasons.append("Multiple runtime feeds claim the same team or runtime identity")
                continue
            source = binding["telemetry"]
            fresh = source["online"] and not source["stale"]
            # A bound but stale source stays visible as historical routing data;
            # freshness separately gates live animations and current task text.
            team.update(runtimeId=binding["runtimeId"], telemetry=source,
                        routingAvailable=True, terminalAvailable=bool(record.get("online") and not record.get("stale")))
            for peer, candidate, declared_provider in binding["matched"]:
                if peer.get("role") in ("architect", "main", "worker", "agent"):
                    candidate["role"] = peer["role"]
                if isinstance(peer.get("short"), str):
                    candidate["short"] = text(peer["short"])
                if declared_provider == candidate["provider"] and isinstance(peer.get("model"), str):
                    candidate["model"] = text(peer["model"])
                peer["model"] = candidate["model"]
                candidate["now"] = text(peer.get("now"), 600) if fresh else ""
            accepted.append(binding)
        if accepted:
            primary = next((binding for binding in accepted if binding["runtimeId"] == "legacy"), accepted[0])
            machine["boardTeamId"] = primary["team"]["id"]
            fresh = primary["telemetry"]["online"] and not primary["telemetry"]["stale"]
            machine.update(routingAvailable=bool(fresh), terminalAvailable=primary["team"]["terminalAvailable"],
                           routingReason=None if fresh else "Board telemetry is stale or unavailable")
        elif reasons:
            machine["routingReason"] = reasons[0]
    return snapshot
