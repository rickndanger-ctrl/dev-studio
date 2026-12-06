#!/usr/bin/env python3
"""Read-only live telemetry and built assets for the Dev Studio 3D viewer.

Run under a process supervisor. This server reads the two existing board caches
and read-only Herdr identity/status inventory; it never prompts agents or calls
a model API. Python 3.9+, stdlib only.
"""
import argparse
import copy
import ipaddress
import json
import os
import math
import mimetypes
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from sessions import SessionInventory, enrich_snapshot
from controller import ControllerTelemetry
from local_models import LocalModelTelemetry


# Settings (environment variables; all empty by default, which means this machine only):
#   STUDIO_3D_ROOM_URL  how other devices reach this viewer, e.g. http://100.64.0.2:8791
#   STUDIO_3D_PEER_URL  the board server of another machine to show beside this one,
#                       e.g. http://100.64.0.1:8790
ROOM_URL = os.environ.get("STUDIO_3D_ROOM_URL", "").strip().rstrip("/")
PEER_URL = os.environ.get("STUDIO_3D_PEER_URL", "").strip().rstrip("/")
# Optional fallback names, used only until a board reports its own name (its --name).
LOCAL_LABEL = os.environ.get("STUDIO_3D_LOCAL_LABEL", "")
PEER_LABEL = os.environ.get("STUDIO_3D_PEER_LABEL", "")
LABEL_MAX = 40


def clean_label(value):
    """A name from another machine is untrusted text: plain printable characters, capped."""
    if not isinstance(value, str):
        return ""
    return "".join(c for c in value if c.isprintable()).strip()[:LABEL_MAX].strip()


def fallback_label(configured, url, default):
    """Configured name, else the board's host from its URL (not loopback), else the default."""
    label = clean_label(configured)
    if label:
        return label
    host = urllib.parse.urlsplit(url or "").hostname or ""
    if host and host not in ("127.0.0.1", "localhost", "::1", "0.0.0.0"):
        return clean_label(host) or default
    return default


def room_host():
    """The hostname of STUDIO_3D_ROOM_URL, or '' when it is unset or not a plain http URL."""
    parts = urllib.parse.urlsplit(ROOM_URL)
    return (parts.hostname or "") if parts.scheme == "http" else ""


def build_upstreams():
    host = room_host()
    local_url = "http://%s:8790" % host if host else "http://127.0.0.1:8790"
    specs = [{"id": "alpha", "label": fallback_label(LOCAL_LABEL, local_url, "This Mac"), "upstream": "http://127.0.0.1:8790", "url": local_url}]
    if PEER_URL:
        specs.append({"id": "beta", "label": fallback_label(PEER_LABEL, PEER_URL, "Other Mac"), "upstream": PEER_URL, "url": PEER_URL})
    return tuple(specs)


UPSTREAMS = build_upstreams()
TAILNET = ipaddress.ip_network("100.64.0.0/10")
STALE_SECONDS = 12
POLL_SECONDS = 2
MAX_JSON_BYTES = 2 * 1024 * 1024
UPSTREAM_READ_SECONDS = 5
AGENT_NAME = re.compile(r"[A-Za-z0-9_.-]{1,160}\Z")


def authority_pattern():
    hosts = ["localhost", "127.0.0.1"] + ([room_host()] if room_host() else [])
    return re.compile(r"(%s)(?::([1-9][0-9]{0,4}))?\Z" % "|".join(re.escape(h) for h in hosts), re.IGNORECASE | re.ASCII)


AUTHORITY = authority_pattern()


class UpstreamError(Exception):
    """A deliberately non-sensitive error safe to display in the UI."""


class NoRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fetch_json(url):
    """Fixed upstream requests cannot escape through redirects or proxy env vars."""
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirects())
    try:
        req = urllib.request.Request(url, headers={"Accept": "application/json"})
        with opener.open(req, timeout=3) as response:
            deadline = time.monotonic() + UPSTREAM_READ_SECONDS
            chunks, size = [], 0
            while True:
                if time.monotonic() >= deadline:
                    raise UpstreamError("Board response timed out")
                chunk = response.read1(min(65536, MAX_JSON_BYTES + 1 - size))
                if not chunk:
                    break
                chunks.append(chunk)
                size += len(chunk)
                if size > MAX_JSON_BYTES:
                    raise UpstreamError("Upstream response is too large")
            raw = b"".join(chunks)
        # Router rows can contain bad probability values. Preserve the rest of
        # a healthy endpoint instead of letting one non-finite number break SSE.
        def finite_float(value):
            number = float(value)
            return number if math.isfinite(number) else None
        data = json.loads(raw, parse_constant=lambda value: None, parse_float=finite_float)
        if not isinstance(data, dict):
            raise ValueError("expected object")
        return data
    except UpstreamError:
        raise
    except (ValueError, UnicodeError):
        raise UpstreamError("Upstream returned invalid telemetry") from None
    except urllib.error.HTTPError as exc:
        # HTTPError owns a response body too; close rejected redirects/errors.
        exc.close()
        raise UpstreamError("Board is unreachable") from None
    except (OSError, urllib.error.URLError):
        raise UpstreamError("Board is unreachable") from None


def valid_state(data):
    if not isinstance(data, dict) or not isinstance(data.get("agents"), list):
        return False
    updated = data.get("updated")
    if isinstance(updated, bool) or not isinstance(updated, (int, float)) or not math.isfinite(updated) or updated <= 0:
        return False
    names = []
    for agent in data["agents"]:
        if not isinstance(agent, dict) or not isinstance(agent.get("name"), str) or not AGENT_NAME.fullmatch(agent["name"]):
            return False
        names.append(agent["name"])
    return len(names) == len(set(names))


class Telemetry:
    def __init__(self, fetcher=fetch_json, clock=time.time, inventory=None, multiteam=False, controller=None, local_models=None):
        self.fetcher = fetcher
        self.clock = clock
        self.inventory = inventory
        self.multiteam = multiteam
        self.controller = controller
        self.local_models = local_models
        self.condition = threading.Condition()
        self.stop = threading.Event()
        self.revision = 0
        self.thread = None
        self.pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="board-read")
        self.machines = {
            spec["id"]: {"id": spec["id"], "label": spec["label"], "fallbackLabel": spec["label"], "url": spec["url"],
                         "online": False, "stale": True, "error": "Waiting for board",
                         "lastSeen": None, "state": None}
            for spec in UPSTREAMS
        }

    def _read(self, spec):
        catalog_error = None
        if self.multiteam:
            try:
                catalog = self.fetcher(spec["upstream"] + "/api/teams")
                feeds = catalog.get("teams")
                if not isinstance(feeds, list) or len(feeds) > 4:
                    raise UpstreamError("Team catalog is unavailable")
                if any(not isinstance(feed, dict) or feed.get("runtimeId") not in ("legacy", "claude", "codex", "mixed")
                       or not valid_state(feed.get("state")) for feed in feeds):
                    raise UpstreamError("Team catalog returned invalid telemetry")
                if len({feed["runtimeId"] for feed in feeds}) != len(feeds):
                    raise UpstreamError("Team catalog has duplicate runtime identities")
                primary = next((feed for feed in feeds if feed["runtimeId"] == "legacy"), feeds[0] if feeds else None)
                state = primary["state"] if primary else {"updated": catalog.get("generatedAt"), "agents": [], "team": {},
                                                          "hops": [], "deliveries": [], "feed": []}
                if not valid_state(state):
                    raise UpstreamError("Team catalog returned invalid telemetry")
                return state, None, feeds, None
            except Exception:
                catalog_error = "Team catalog is unavailable; retained team feeds are stale"
        try:
            state = self.fetcher(spec["upstream"] + "/api/state")
            if not valid_state(state):
                raise UpstreamError("Upstream returned invalid telemetry")
            return state, None, None, catalog_error
        except UpstreamError as exc:
            return None, str(exc), None, catalog_error
        except Exception:
            # An unexpected provider failure must not kill the shared refresh loop.
            return None, "Board is unreachable", None, catalog_error

    def refresh(self):
        pending = [(spec, self.pool.submit(self._read, spec)) for spec in UPSTREAMS]
        results = [(spec, future.result()) for spec, future in pending]
        now = self.clock()
        with self.condition:
            for spec, (state, error, feeds, catalog_error) in results:
                machine = self.machines[spec["id"]]
                if feeds is not None:
                    machine["runtimeFeeds"] = copy.deepcopy(feeds)
                    for feed in machine["runtimeFeeds"]:
                        age = now - feed["state"]["updated"]
                        feed.update(online=-5 <= age <= STALE_SECONDS, stale=not -5 <= age <= STALE_SECONDS,
                                    error=None if -5 <= age <= STALE_SECONDS else "Team telemetry is stale")
                elif self.multiteam and "runtimeFeeds" in machine:
                    for feed in machine["runtimeFeeds"]:
                        feed.update(online=False, stale=True, error=catalog_error or "Team telemetry is unavailable")
                        if feed["runtimeId"] == "legacy" and state is not None:
                            age = now - state["updated"]
                            feed.update(state=copy.deepcopy(state), online=-5 <= age <= STALE_SECONDS,
                                        stale=not -5 <= age <= STALE_SECONDS,
                                        error=None if -5 <= age <= STALE_SECONDS else "Team telemetry is stale")
                if state is not None:
                    machine["label"] = clean_label(state.get("name")) or machine["fallbackLabel"]
                    age = now - state["updated"]
                    stale = age > STALE_SECONDS or age < -5
                    machine.update(state=state, lastSeen=now, online=not stale, stale=stale,
                                   error="Board telemetry is stale" if stale else None)
                else:
                    machine.update(online=False, stale=True, error=error)
            self.revision += 1
            self.condition.notify_all()

    def _snapshot_locked(self):
        now = self.clock()
        machines = copy.deepcopy(list(self.machines.values()))
        # Age on every request too: a stuck refresh must never leave a green badge.
        for machine in machines:
            state = machine["state"]
            if state and (now - state["updated"] > STALE_SECONDS or now - state["updated"] < -5):
                machine.update(online=False, stale=True)
                if machine["error"] is None:
                    machine["error"] = "Board telemetry is stale"
        return {"generatedAt": now, "machines": machines}

    def enrich(self, snapshot):
        if self.inventory is not None:
            snapshot = enrich_snapshot(snapshot, self.inventory.snapshot())
        if self.controller is not None:
            snapshot["controller"] = self.controller.snapshot()
        if self.local_models is not None:
            models = self.local_models.snapshot()
            for machine in snapshot["machines"]:
                machine["localModel"] = models.get(machine["id"])
        return snapshot

    def snapshot(self):
        with self.condition:
            snapshot = self._snapshot_locked()
        return self.enrich(snapshot)

    def wait(self, previous_revision, timeout=15):
        with self.condition:
            self.condition.wait_for(lambda: self.revision != previous_revision or self.stop.is_set(), timeout)
            revision, snapshot = self.revision, self._snapshot_locked()
        return revision, self.enrich(snapshot)

    def agent_detail(self, machine_id, name, team_id=None, agent_id=None):
        if (team_id is not None or agent_id is not None) and (not team_id or not agent_id):
            return 400, {"error": "Team and agent identity must both be provided"}
        if machine_id not in self.machines or not AGENT_NAME.fullmatch(name):
            return 400, {"error": "Invalid machine or agent"}
        machine = next(m for m in self.snapshot()["machines"] if m["id"] == machine_id)
        query = {"name": name}
        expected_pane = None
        if team_id:
            team = next((item for item in machine.get("teams", []) if item.get("id") == team_id), None)
            if not team or not agent_id:
                return 404, {"error": "No such team or agent identity"}
            agent = next((item for item in team.get("agents", []) if item.get("name") == name and item.get("id") == agent_id), None)
            if not agent:
                return 404, {"error": "No such team or agent identity"}
            if not team.get("terminalAvailable"):
                return 503, {"error": "This team's terminal is unavailable or its identity is ambiguous"}
            runtime_id = team.get("runtimeId")
            if runtime_id not in ("legacy", "claude", "codex", "mixed"):
                return 503, {"error": "This team has no connected terminal source"}
            expected_pane = agent.get("pane")
            query.update(team=runtime_id, pane=expected_pane)
        else:
            state = machine["state"]
            if state is None or name not in [agent["name"] for agent in state["agents"]]:
                return 404, {"error": "No such agent"}
            if not machine["online"]:
                return 503, {"error": "Live agent details are unavailable while this board is stale or offline"}
            if self.inventory is not None and not machine.get("terminalAvailable"):
                return 503, {"error": "Agent identity is ambiguous or session inventory is unavailable"}
        spec = next(s for s in UPSTREAMS if s["id"] == machine_id)
        try:
            detail = self.fetcher(spec["upstream"] + "/api/agent?" + urllib.parse.urlencode(query))
            if not isinstance(detail, dict) or detail.get("name") != name:
                raise UpstreamError("Upstream returned invalid agent details")
            if expected_pane and detail.get("pane") != expected_pane:
                raise UpstreamError("Agent identity changed while reading its terminal")
            return 200, detail
        except UpstreamError as exc:
            return 502, {"error": str(exc)}
        except Exception:
            return 502, {"error": "Agent details are unavailable"}

    def start(self):
        if self.inventory is not None:
            self.inventory.start()
        if self.controller is not None:
            self.controller.start()
        if self.local_models is not None:
            self.local_models.start()
        self.refresh()

        def run():
            while not self.stop.wait(POLL_SECONDS):
                self.refresh()

        self.thread = threading.Thread(target=run, name="telemetry-refresh", daemon=True)
        self.thread.start()

    def close(self):
        self.stop.set()
        with self.condition:
            self.condition.notify_all()
        if self.thread:
            self.thread.join(timeout=8)
        self.pool.shutdown(wait=True)
        if self.inventory is not None:
            self.inventory.close()
        if self.controller is not None:
            self.controller.close()
        if self.local_models is not None:
            self.local_models.close()


def allowed_client(address):
    try:
        ip = ipaddress.ip_address(address)
        return ip.is_loopback or ip in TAILNET
    except ValueError:
        return False


def authority(value):
    """Only exact known hosts; userinfo, trailing dots and malformed ports fail."""
    if not isinstance(value, str):
        return None
    match = AUTHORITY.fullmatch(value)
    if match is None:
        return None
    port = int(match.group(2)) if match.group(2) else 80
    return (match.group(1).lower(), port) if port <= 65535 else None


def allowed_request(client, host, origin=None, fetch_site=None):
    target = authority(host)
    if not allowed_client(client) or target is None or fetch_site == "cross-site":
        return False
    if origin is not None:
        if not isinstance(origin, str) or origin[:7].lower() != "http://":
            return False
        # Parse the serialized origin directly: urlsplit silently normalizes
        # controls and empty '?'/'#' suffixes that an Origin must not contain.
        if authority(origin[7:]) != target:
            return False
    return True


class StudioHTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    block_on_close = False
    request_queue_size = 32

    def __init__(self, *args, max_requests=32, **kwargs):
        self.request_slots = threading.BoundedSemaphore(max_requests)
        super().__init__(*args, **kwargs)

    def process_request(self, request, client_address):
        # Bound slow headers and ordinary requests as well as long-lived SSE.
        if not self.request_slots.acquire(blocking=False):
            try:
                request.settimeout(0.25)
                request.sendall(b"HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\nRetry-After: 2\r\n\r\n")
            except OSError:
                pass
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except Exception:
            self.request_slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.request_slots.release()


def make_handler(telemetry, dist, max_streams=12, heartbeat_seconds=15):
    root = Path(dist).resolve()
    streams = threading.BoundedSemaphore(max_streams)

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def setup(self):
            super().setup()
            self.connection.settimeout(20)

        def log_message(self, *args):
            pass

        def security_headers(self):
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Cross-Origin-Resource-Policy", "same-origin")
            self.send_header("Cross-Origin-Opener-Policy", "same-origin")
            self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")

        def send_bytes(self, code, body, content_type):
            self.send_response(code)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.security_headers()
            self.end_headers()
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError, TimeoutError):
                pass

        def send_json(self, code, payload):
            self.send_bytes(code, json.dumps(payload, allow_nan=False, separators=(",", ":")).encode(), "application/json; charset=utf-8")

        def authorized(self):
            if (len(self.headers.get_all("Host", [])) != 1
                    or len(self.headers.get_all("Origin", [])) > 1
                    or not allowed_request(self.client_address[0], self.headers.get("Host"),
                                           self.headers.get("Origin"), self.headers.get("Sec-Fetch-Site"))):
                self.send_json(403, {"error": "Forbidden"})
                return False
            return True

        def do_GET(self):
            if not self.authorized():
                return
            try:
                parsed = urllib.parse.urlsplit(self.path)
                if parsed.scheme or parsed.netloc:
                    return self.send_json(400, {"error": "Invalid path"})
                path = urllib.parse.unquote(parsed.path, errors="strict")
            except (ValueError, UnicodeError):
                return self.send_json(400, {"error": "Invalid path"})
            if path == "/api/state":
                return self.send_json(200, telemetry.snapshot())
            if path == "/api/events":
                return self.events()
            if path == "/api/agent":
                params = urllib.parse.parse_qs(parsed.query, keep_blank_values=True)
                if set(params) not in ({"machine", "name"}, {"machine", "name", "team", "agentId"}) or any(len(v) != 1 for v in params.values()):
                    return self.send_json(400, {"error": "Provide one machine, team and exact agent identity"})
                return self.send_json(*telemetry.agent_detail(params["machine"][0], params["name"][0],
                                      params.get("team", [None])[0], params.get("agentId", [None])[0]))
            if path == "/health":
                snapshot = telemetry.snapshot()
                return self.send_json(200, {"ok": True, "generatedAt": snapshot["generatedAt"],
                                           "machines": [{k: m[k] for k in ("id", "online", "stale", "lastSeen")}
                                                        for m in snapshot["machines"]]})
            if path.startswith("/api/"):
                return self.send_json(404, {"error": "Not found"})
            return self.static(path)

        def static(self, path):
            if "\x00" in path or "\\" in path:
                return self.send_json(400, {"error": "Invalid path"})
            try:
                candidate = (root / (path.lstrip("/") or "index.html")).resolve()
            except (OSError, RuntimeError):
                return self.send_json(400, {"error": "Invalid path"})
            try:
                candidate.relative_to(root)
            except ValueError:
                return self.send_json(403, {"error": "Forbidden"})
            if not candidate.is_file():
                return self.send_json(404, {"error": "Not found"})
            content_type = {".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
                            ".css": "text/css; charset=utf-8", ".html": "text/html; charset=utf-8",
                            ".glb": "model/gltf-binary", ".gltf": "model/gltf+json", ".wasm": "application/wasm",
                            ".webmanifest": "application/manifest+json"}.get(candidate.suffix.lower())
            content_type = content_type or mimetypes.guess_type(str(candidate))[0] or "application/octet-stream"
            try:
                body = candidate.read_bytes()
            except OSError:
                return self.send_json(404, {"error": "Not found"})
            return self.send_bytes(200, body, content_type)

        def events(self):
            if not streams.acquire(blocking=False):
                return self.send_json(503, {"error": "Too many live viewers"})
            self.close_connection = True
            try:
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                self.send_header("Connection", "close")
                self.send_header("X-Accel-Buffering", "no")
                self.security_headers()
                self.end_headers()
                revision = -1
                while not telemetry.stop.is_set():
                    current, snapshot = telemetry.wait(revision, heartbeat_seconds)
                    if telemetry.stop.is_set():
                        break
                    # A stalled poller still needs to mark cached data stale.
                    # Include the aged snapshot with heartbeat frames as well.
                    data = json.dumps(snapshot, allow_nan=False, separators=(",", ":"))
                    frame = ": heartbeat\n\n" if current == revision else ""
                    frame += "id: %d\nevent: state\ndata: %s\n\n" % (current, data)
                    revision = current
                    self.wfile.write(frame.encode())
                    self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, TimeoutError, OSError):
                pass
            finally:
                streams.release()

        def reject_mutation(self):
            self.close_connection = True
            if self.authorized():
                self.send_json(405, {"error": "This viewer is read-only"})

        do_POST = reject_mutation
        do_PUT = reject_mutation
        do_PATCH = reject_mutation
        do_DELETE = reject_mutation
        do_OPTIONS = reject_mutation

    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bind", default="127.0.0.1", choices=tuple(dict.fromkeys(("127.0.0.1", "0.0.0.0") + ((room_host(),) if room_host() else ()))))
    parser.add_argument("--port", type=int, default=8791)
    parser.add_argument("--dist", type=Path, default=Path(__file__).resolve().parent / "dist")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("port must be between 1 and 65535")
    telemetry = Telemetry(inventory=SessionInventory(), multiteam=True,
                          controller=ControllerTelemetry(), local_models=LocalModelTelemetry())
    server = StudioHTTPServer((args.bind, args.port), make_handler(telemetry, args.dist))
    try:
        telemetry.start()
        print("Dev Studio 3D: http://%s:%d (read-only, loopback/Tailscale access)" % (args.bind, args.port), flush=True)
        server.serve_forever(poll_interval=0.25)
    except KeyboardInterrupt:
        pass
    finally:
        telemetry.close()
        server.server_close()


if __name__ == "__main__":
    main()
