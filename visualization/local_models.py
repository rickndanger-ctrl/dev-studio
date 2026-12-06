"""Read-only Ornith observation: Hermes turn leases plus configured Ollama health.

Each host strips private registry/config fields before SSH transport. No model,
agent, daemon or inference is started. Children are bounded and owned by the
viewer's supervised process. Gateway timestamps are not heartbeats; live PID
start identity, exact profile namespace and turn start/end records are required.
"""
import copy
import datetime
import json
import math
import os
from pathlib import Path
import re
import selectors
import shlex
import signal
import sqlite3
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request

import sessions

PROFILES = ("ornith", "hermes-ornith")
POLL_SECONDS = 2
STALE_SECONDS = 12
MAX_METADATA_BYTES = 256 * 1024
ALIAS = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}\Z")
FIELDS = frozenset(("activity", "activityObserved", "lastSeen", "model", "loaded",
                    "available", "runtimeOnline", "configured", "aliases"))


class ProbeError(Exception):
    """Never include source data, process output or credentials in errors."""


class RuntimeOffline(ProbeError):
    """The configured loopback runtime could not be reached."""


def unknown():
    return {"activity": "unknown", "activityObserved": False, "lastSeen": None,
            "model": "Ornith", "loaded": None, "available": None,
            "runtimeOnline": None, "configured": False, "aliases": []}


def strict_json(raw):
    return json.loads(raw, parse_constant=lambda value: (_ for _ in ()).throw(ValueError()))


def read_json(path, limit=MAX_METADATA_BYTES):
    with path.open("rb") as stream:
        raw = stream.read(limit + 1)
    if len(raw) > limit:
        raise ProbeError()
    return strict_json(raw)


def configured_profiles(root):
    """Accept the small explicit model block already verified on both machines.

    This is a deliberately narrow scalar reader, not a general YAML evaluator.
    Unsupported YAML syntax or a changed provider/endpoint stays unobserved.
    """
    result = {}
    for profile in PROFILES:
        path = root / "profiles" / profile / "config.yaml"
        if not path.is_file():
            continue
        with path.open("rb") as stream:
            raw = stream.read(MAX_METADATA_BYTES + 1)
        if len(raw) > MAX_METADATA_BYTES:
            raise ProbeError()
        fields, inside, blocks = {}, False, 0
        for line in raw.decode("utf-8").splitlines():
            if line == "model:":
                inside = True; blocks += 1
                continue
            if line and not line.startswith((" ", "#")):
                inside = False
            if not inside:
                continue
            match = re.fullmatch(r"  (default|provider|base_url):\s*(.*?)\s*", line)
            if not match:
                continue
            key, value = match.groups()
            if key in fields:
                raise ProbeError()
            if value.startswith('"'):
                value = strict_json(value)
            elif value.startswith("'"):
                if not value.endswith("'"):
                    raise ProbeError()
                value = value[1:-1].replace("''", "'")
            fields[key] = value
        if (blocks != 1 or fields.get("provider") != "ollama"
                or fields.get("base_url") != "http://127.0.0.1:11434/v1"
                or not isinstance(fields.get("default"), str)
                or not ALIAS.fullmatch(fields["default"])):
            raise ProbeError()
        result[profile] = fields["default"]
    return result


class NoRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def read_ollama(endpoint):
    if endpoint not in ("tags", "ps"):
        raise ProbeError()
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirects())
    request = urllib.request.Request("http://127.0.0.1:11434/api/" + endpoint,
                                     headers={"Accept": "application/json"})
    try:
        with opener.open(request, timeout=1) as response:
            raw = response.read(MAX_METADATA_BYTES + 1)
        if len(raw) > MAX_METADATA_BYTES:
            raise ProbeError()
        data = strict_json(raw)
        models = data.get("models") if isinstance(data, dict) else None
        if (not isinstance(models, list) or len(models) > 256
                or any(not isinstance(row, dict) for row in models)):
            raise ProbeError()
        return models
    except urllib.error.HTTPError as error:
        error.close()
        raise ProbeError() from None
    except (OSError, urllib.error.URLError):
        raise RuntimeOffline() from None
    except (ValueError, RecursionError):
        raise ProbeError() from None


def same_alias(value, alias):
    # Ollama appends :latest when the configured alias has no explicit tag.
    return isinstance(value, str) and value in (alias, alias + ":latest")


def has_alias(rows, aliases):
    return any(same_alias(row.get(key), alias) for row in rows
               for key in ("name", "model") for alias in aliases)


def run_bounded(command, *, env=None, timeout=5, limit=MAX_METADATA_BYTES,
                stop=None, process_group=True):
    """Bound output and wall time; EOF, cancellation and errors reap the child."""
    process = None
    completed = False
    chunks, size = [], 0
    try:
        process = subprocess.Popen(command, stdin=subprocess.DEVNULL,
                                   stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                   env=env, start_new_session=process_group)
        deadline = time.monotonic() + timeout
        with selectors.DefaultSelector() as selector:
            selector.register(process.stdout, selectors.EVENT_READ)
            while selector.get_map():
                if (stop is not None and stop.is_set()) or time.monotonic() >= deadline:
                    raise ProbeError()
                for key, _ in selector.select(min(.1, max(0, deadline - time.monotonic()))):
                    chunk = os.read(key.fd, min(65536, limit + 1 - size))
                    if not chunk:
                        selector.unregister(key.fileobj)
                        continue
                    chunks.append(chunk)
                    size += len(chunk)
                    if size > limit:
                        raise ProbeError()
        while process.poll() is None:
            if (stop is not None and stop.is_set()) or time.monotonic() >= deadline:
                raise ProbeError()
            time.sleep(.02)
        if process.returncode:
            raise ProbeError()
        completed = True
        return b"".join(chunks)
    except (OSError, ValueError):
        raise ProbeError() from None
    finally:
        if process is not None:
            # A child can exit while a descendant retains stdout. Kill the
            # allocated group on failure even after its original leader exits.
            if process_group and not completed:
                try:
                    os.killpg(process.pid, signal.SIGTERM)
                except OSError:
                    pass
            if process.poll() is None:
                try:
                    if process_group:
                        os.killpg(process.pid, signal.SIGTERM)
                    else:
                        process.terminate()
                    process.wait(timeout=.4)
                except (OSError, subprocess.TimeoutExpired):
                    try:
                        if process_group:
                            os.killpg(process.pid, signal.SIGKILL)
                        else:
                            process.kill()
                    except OSError:
                        pass
                    process.wait(timeout=1)
            if process_group and not completed:
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except OSError:
                    pass
            process.stdout.close()



def process_matches(pid, started, runner=run_bounded):
    if (isinstance(pid, bool) or not isinstance(pid, int) or pid <= 1
            or isinstance(started, bool) or not isinstance(started, (float, int))
            or not math.isfinite(started) or started <= 0):
        return False
    try:
        raw = runner(["ps", "-p", str(pid), "-o", "lstart="], timeout=1, limit=256,
                     process_group=False)
        actual = time.mktime(time.strptime(raw.decode().strip(), "%a %b %d %H:%M:%S %Y"))
        return abs(actual - started) < 1.1
    except (ProbeError, OSError, ValueError, UnicodeError):
        return False


def active_turn_marker(home, session, lease_started, now):
    """Read only marker presence/time, never its private token or transcript.

    The SQLite routing index is authoritative. Its JSON mirror can lag fast
    per-turn clears and must never be used to revive a finished turn.
    """
    database = home / "state.db"
    if not database.is_file():
        return False
    try:
        connection = sqlite3.connect(database.as_uri() + "?mode=ro", uri=True, timeout=.08)
        try:
            connection.execute("PRAGMA query_only=ON")
            connection.execute("PRAGMA busy_timeout=80")
            result = connection.execute("""
                SELECT CASE WHEN json_type(entry_json, '$.active_turn_token') = 'text'
                             AND length(json_extract(entry_json, '$.active_turn_token')) > 0
                             AND (json_type(entry_json, '$.model_override') IS NULL
                                  OR json_type(entry_json, '$.model_override') = 'null')
                            THEN 1 ELSE 0 END,
                       json_extract(entry_json, '$.active_turn_started_at')
                FROM gateway_routing WHERE scope = ? AND session_key = ? LIMIT 2
                """, (str((home / "sessions").resolve()), session)).fetchall()
        finally:
            connection.close()
        if len(result) != 1 or result[0][0] != 1 or not isinstance(result[0][1], str):
            return False
        started = datetime.datetime.fromisoformat(result[0][1].replace("Z", "+00:00")).timestamp()
        return math.isfinite(started) and lease_started - 1 <= started <= now + 5
    except (OSError, ValueError, sqlite3.Error):
        return False


def observe_hermes(root, profiles, now, matcher=process_matches):
    """Only gateway leases are turn-scoped. Open CLI/Desktop leases are unknown."""
    roots = [(None, root)] + [(profile, root / "profiles" / profile) for profile in profiles]
    gateways, entries, uncertain = [], [], False
    checks, deadline = {}, time.monotonic() + 3
    def live(pid, started):
        nonlocal uncertain
        if type(pid) is not int or type(started) not in (float, int):
            return False
        key = (pid, started)
        if key not in checks:
            if len(checks) >= 16 or time.monotonic() > deadline:
                uncertain = True
                return False
            checks[key] = matcher(pid, started)
        return checks[key]
    for owner, home in roots:
        state = home / "gateway_state.json"
        if state.is_file():
            try:
                gateway = read_json(state)
                started = gateway.get("start_time") if isinstance(gateway, dict) else None
                if (not isinstance(started, (float, int)) or isinstance(started, bool)
                        or gateway.get("kind") != "hermes-gateway"
                        or gateway.get("gateway_state") != "running"):
                    raise ProbeError()
                # Hermes status.py stores macOS process start identity in centiseconds.
                if live(gateway.get("pid"), started / 100):
                    served = gateway.get("served_profiles")
                    served = served if isinstance(served, list) and served else ([owner] if owner else [])
                    gateways.append((gateway, set(p for p in served if isinstance(p, str)), home))
            except (OSError, ValueError, TypeError, RecursionError, ProbeError):
                uncertain = True
        registry = home / "runtime/active_sessions.json"
        if registry.is_file():
            try:
                value = read_json(registry)
                rows = value.get("entries") if isinstance(value, dict) else value
                if (not isinstance(rows, list) or len(rows) > 2048
                        or any(not isinstance(row, dict) for row in rows)):
                    raise ProbeError()
                entries.extend((owner, row) for row in rows)
            except (OSError, ValueError, TypeError, RecursionError, ProbeError):
                uncertain = True
    covered, idle, working, cli_unknown = set(), set(), False, False
    for profile in profiles:
        owners = [(gateway, home) for gateway, served, home in gateways if profile in served]
        if len(owners) != 1:
            continue
        gateway, gateway_home = owners[0]
        count = gateway.get("active_agents")
        if isinstance(count, bool) or not isinstance(count, int) or count < 0:
            continue
        covered.add(profile)
        if count == 0:
            idle.add(profile)
        for registry_owner, entry in entries:
            session = entry.get("session_id")
            namespace = isinstance(session, str) and session.startswith("agent:" + profile + ":")
            surface = entry.get("surface")
            if not namespace and registry_owner != profile:
                continue
            if not live(entry.get("pid"), entry.get("process_start_time")):
                continue
            if not isinstance(surface, str) or not surface.startswith("gateway:"):
                cli_unknown = True
                continue
            # Exact profile namespace AND the current owning gateway are required.
            if (namespace and entry.get("pid") == gateway.get("pid") and count > 0):
                started = entry.get("started_at")
                if (isinstance(started, (int, float)) and not isinstance(started, bool)
                        and math.isfinite(started) and -5 <= now - started
                        and active_turn_marker(gateway_home, session, started, now)):
                    working = True
    if working:
        return "working", True
    if not uncertain and not cli_unknown and set(profiles) == covered == idle:
        return "idle", True
    return "unknown", False


def probe_local(home=None, ollama=read_ollama, matcher=process_matches, clock=time.time):
    root = (Path(home) if home is not None else Path.home()) / ".hermes"
    result = unknown()
    try:
        profiles = configured_profiles(root)
        if not profiles:
            return result
        aliases = list(dict.fromkeys(profiles.values()))
        result.update(configured=True, model=profiles.get("ornith", aliases[0]), aliases=aliases)
        try:
            catalog = ollama("tags")
        except RuntimeOffline:
            result.update(runtimeOnline=False, lastSeen=clock())
            return result
        except ProbeError:
            result["lastSeen"] = clock()
            return result
        result.update(runtimeOnline=True, available=has_alias(catalog, aliases))
        try:
            result["loaded"] = has_alias(ollama("ps"), aliases)
        except ProbeError:
            result["loaded"] = None
        result["lastSeen"] = clock()
        if not result["available"]:
            return result
        available_profiles = {profile: alias for profile, alias in profiles.items()
                              if has_alias(catalog, [alias])}
        activity, observed = observe_hermes(root, available_profiles, clock(), matcher)
        if activity == "idle" and len(available_profiles) != len(profiles):
            activity, observed = "unknown", False
        result.update(activity=activity, activityObserved=observed)
        return result
    except (OSError, ValueError, TypeError, RecursionError, ProbeError):
        return unknown()


def validate_observation(value, now):
    if not isinstance(value, dict) or set(value) != FIELDS:
        return unknown()
    if value == unknown():
        return unknown()
    if (not isinstance(value.get("model"), str) or not ALIAS.fullmatch(value["model"])
            or value.get("activity") not in ("idle", "working", "unknown")
            or type(value.get("activityObserved")) is not bool
            or type(value.get("configured")) is not bool
            or any(value.get(key) is not None and type(value[key]) is not bool
                   for key in ("loaded", "available", "runtimeOnline"))):
        return unknown()
    aliases = value.get("aliases")
    if (not isinstance(aliases, list) or not 1 <= len(aliases) <= 2
            or any(not isinstance(alias, str) or not ALIAS.fullmatch(alias) for alias in aliases)
            or value["model"] not in aliases):
        return unknown()
    seen = value.get("lastSeen")
    if (isinstance(seen, bool) or not isinstance(seen, (int, float))
            or not math.isfinite(seen) or not -5 <= now - seen <= STALE_SECONDS):
        return unknown()
    if ((value["activity"] == "unknown") != (not value["activityObserved"])
            or value["configured"] is not True
            or (value["activityObserved"] and (value["runtimeOnline"] is not True
                                               or value["available"] is not True))):
        return unknown()
    return {key: value[key] for key in FIELDS}


class LocalModelTelemetry:
    def __init__(self, probe=None, clock=time.time, interval=POLL_SECONDS):
        self.clock = clock
        self.interval = interval
        self.probe = probe or self._probe
        self.stop = threading.Event()
        self.lock = threading.Lock()
        self.threads = []
        self.values = {machine: unknown() for machine in ("alpha", "beta")}

    def _probe(self, machine):
        script = str(Path(__file__).resolve())
        if machine == "alpha":
            command = [sys.executable, script, "--probe"]
        else:
            alias = sessions.peer_ssh_alias()
            if not alias:
                raise ValueError("No peer machine is configured")
            command = ["ssh", "-T", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes",
                       "-o", "ConnectTimeout=3", "-o", "ServerAliveInterval=3",
                       "-o", "ServerAliveCountMax=1", alias,
                       "python3 " + shlex.quote(script) + " --probe"]
        raw = run_bounded(command, timeout=10, limit=4096, stop=self.stop)
        return strict_json(raw)

    def refresh(self, machine):
        try:
            value = validate_observation(self.probe(machine), self.clock())
        except Exception:
            value = unknown()
        with self.lock:
            self.values[machine] = value

    def start(self):
        if self.threads or self.stop.is_set():
            return
        def run(machine):
            while not self.stop.is_set():
                self.refresh(machine)
                if self.stop.wait(self.interval):
                    break
        for machine in self.values:
            thread = threading.Thread(target=run, args=(machine,), name="local-model-" + machine, daemon=True)
            self.threads.append(thread)
            thread.start()

    def snapshot(self):
        with self.lock:
            return {machine: validate_observation(copy.deepcopy(value), self.clock())
                    for machine, value in self.values.items()}

    def close(self):
        self.stop.set()
        for thread in self.threads:
            thread.join(timeout=8)
        with self.lock:
            self.values = {machine: unknown() for machine in self.values}


if __name__ == "__main__":
    if sys.argv[1:] != ["--probe"]:
        raise SystemExit(2)
    def deadline_expired(signum, frame):
        raise ProbeError()
    signal.signal(signal.SIGALRM, deadline_expired)
    signal.alarm(8)
    try:
        observation = probe_local()
    except ProbeError:
        observation = unknown()
    finally:
        signal.alarm(0)
    print(json.dumps(observation, allow_nan=False, separators=(",", ":")), flush=True)
