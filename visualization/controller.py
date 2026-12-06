"""Read-only controller observation through its already installed status node.

Only GET /api/node?seen=0 is used. This does not activate the glasses approval
observer, prompt an agent, or invoke a model. Credentials stay on the server.
"""
import copy
import json
import math
import os
from pathlib import Path
import re
import threading
import time
import urllib.error
import urllib.request


# Settings (environment variables). Both are optional: with no URL the controller desk shows
# "not configured" and nothing is fetched.
#   STUDIO_3D_CONTROLLER_URL   the controller machine's status node, e.g. http://100.64.0.1:5182
#   STUDIO_3D_CONTROLLER_NAME  the node's name in its hub.json and in its replies (default "controller");
#                              its token file is <name, lower case>.token next to hub.json
CONTROLLER_URL = os.environ.get("STUDIO_3D_CONTROLLER_URL", "").strip().rstrip("/")
CONTROLLER_NAME = os.environ.get("STUDIO_3D_CONTROLLER_NAME", "").strip() or "controller"
if not re.fullmatch(r"[A-Za-z0-9._-]{1,64}", CONTROLLER_NAME) or CONTROLLER_NAME.startswith("."):
    CONTROLLER_NAME = "controller"
POLL_SECONDS = 8
STALE_SECONDS = 20
STATUS_SECONDS = 120
MAX_BYTES = 2 * 1024 * 1024
LABEL = os.environ.get("STUDIO_3D_CONTROLLER_LABEL", "").strip()[:60] or "Controller"  # User-supplied name, not observed model metadata.
SOURCE = "Controller agent status node"
PROJECTS = frozenset(("re-studio", "dev-studio", "devstudio"))
STATES = frozenset(("working", "attention", "done", "idle", "error", "stopped"))
SESSION_ID = re.compile(r"[A-Za-z0-9:_-]{1,160}\Z")
WINDOW_ID = re.compile(r"0x[0-9a-fA-F]{1,32}\Z")
WORKSPACE = re.compile(r"[1-9][0-9]{0,5}\Z")
CONTROLLER_TITLE = re.compile(r"\b(?:dev[ -]studio|studio controller)\b", re.I)
TERMINALS = frozenset(("com.mitchellh.ghostty", "alacritty", "kitty", "org.gnome.terminal", "foot"))


class ControllerError(Exception):
    """A deliberately generic, non-sensitive error suitable for the viewer."""


class NoRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def clean(value, limit=160):
    if not isinstance(value, str):
        return ""
    return "".join(character for character in value if ord(character) >= 32 and ord(character) != 127)[:limit].strip()


def read_controller_node(config_root=None, opener=None):
    """Reuse only the existing Controller credential and its exact configured endpoint."""
    root = Path(config_root) if config_root is not None else Path.home() / ".config/agent-glasses"
    if not CONTROLLER_URL:
        raise ControllerError("Controller telemetry is not configured")
    try:
        config = json.loads((root / "hub.json").read_text())
        nodes = config.get("nodes")
        if not isinstance(nodes, list):
            raise ValueError()
        matches = [node for node in nodes if isinstance(node, dict) and node.get("name") == CONTROLLER_NAME]
        if len(matches) != 1:
            raise ValueError()
        node = matches[0]
        if node.get("url", "").rstrip("/") != CONTROLLER_URL:
            raise ValueError()
        token_path = Path(node["tokenFile"]).expanduser()
        if token_path.resolve() != (root / (CONTROLLER_NAME.lower() + ".token")).resolve():
            raise ValueError()
        token = token_path.read_text().strip()
        if not token or len(token) > 4096 or "\n" in token or "\r" in token:
            raise ValueError()
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        raise ControllerError("Existing Controller telemetry configuration or credential is unavailable") from None
    if opener is None:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirects())
    request = urllib.request.Request(CONTROLLER_URL + "/api/node?seen=0",
                                     headers={"Accept": "application/json", "Authorization": "Bearer " + token})
    try:
        with opener.open(request, timeout=5) as response:
            raw = response.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise ValueError()
        data = json.loads(raw, parse_constant=lambda value: (_ for _ in ()).throw(ValueError(value)))
        if not isinstance(data, dict) or data.get("machine") != CONTROLLER_NAME or data.get("online") is not True:
            raise ValueError()
        return data
    except urllib.error.HTTPError as exc:
        code = exc.code
        exc.close()
        raise ControllerError("Controller telemetry authentication failed" if code in (401, 403) else "Controller telemetry is unavailable") from None
    except (OSError, ValueError, TypeError, UnicodeError):
        raise ControllerError("Controller telemetry is unavailable") from None


def blank():
    return {"label": LABEL, "online": False, "stale": True, "updated": None,
            "status": "unknown", "task": "", "model": None, "modelVerified": False,
            "source": SOURCE, "error": "Waiting for Controller telemetry", "healthObserved": False,
            "sessionObserved": False, "events": [], "candidates": [], "sessionId": None,
            "window": None, "workspace": None, "lastStatus": None, "lastEventAt": None,
            "eventAgeSeconds": None, "statusObserved": False, "statusReason": None,
            "statusTransitions": []}


def controller_candidates(data):
    """Require a studio project AND a currently observed terminal/window identity.

    The node's desktop summary lacks window addresses. Therefore title correlation
    is accepted only when a workspace has exactly one terminal and one matching
    studio session. It is never inferred from a generic Claude process or activity
    aggregate. All candidates remain visible when this association is ambiguous.
    """
    sessions = data.get("sessions")
    if not isinstance(sessions, list) or len(sessions) > 2048:
        raise ControllerError("Controller session inventory is invalid")
    workspaces = {}
    desktop = data.get("desktop")
    if isinstance(desktop, dict) and isinstance(desktop.get("workspaces"), list):
        for workspace in desktop["workspaces"][:128]:
            if not isinstance(workspace, dict) or not isinstance(workspace.get("windows"), list):
                continue
            ident = str(workspace.get("id", ""))
            if not WORKSPACE.fullmatch(ident):
                continue
            terminals = []
            for raw_title in workspace["windows"][:128]:
                if not isinstance(raw_title, str):
                    continue
                app, separator, title = raw_title.partition(":")
                if separator and app.lower().strip() in TERMINALS:
                    terminals.append(clean(title, 180))
            workspaces[ident] = terminals
    rows, seen = [], set()
    for session in sessions:
        if not isinstance(session, dict) or session.get("agent") != "claude":
            continue
        project = clean(session.get("page")).lower()
        window = clean(session.get("window"))
        workspace = clean(session.get("workspace"))
        ident = clean(session.get("session"))
        if (project not in PROJECTS or not WINDOW_ID.fullmatch(window)
                or not WORKSPACE.fullmatch(workspace) or not SESSION_ID.fullmatch(ident)):
            continue
        if (ident, window) in seen:
            continue
        seen.add((ident, window))
        event_at = session.get("at")
        if (isinstance(event_at, bool) or not isinstance(event_at, (int, float))
                or not math.isfinite(event_at) or event_at <= 0):
            event_at = None
        state = session.get("state")
        state = state if isinstance(state, str) and state in STATES else None
        rows.append({"sessionId": ident, "window": window, "workspace": workspace,
                     "project": project, "lastStatus": state, "lastEventAt": event_at,
                     "task": "", "identityVerified": False})
    for candidate in rows:
        titles = workspaces.get(candidate["workspace"], [])
        same_workspace = [row for row in rows if row["workspace"] == candidate["workspace"]]
        if len(titles) == 1 and len(same_workspace) == 1 and CONTROLLER_TITLE.search(titles[0]):
            candidate.update(task=titles[0], identityVerified=True)
    return rows


def apply_event_age(value, now):
    event_at = value.get("lastEventAt")
    age = now - event_at if event_at is not None else None
    valid = age is not None and -5 <= age <= STATUS_SECONDS and value.get("lastStatus") in STATES
    value["eventAgeSeconds"] = round(max(age, 0), 1) if age is not None and age >= -5 else None
    value["statusObserved"] = bool(valid and value["sessionObserved"] and not value["stale"])
    if value["sessionObserved"] and not value["stale"]:
        value["status"] = value["lastStatus"] if valid else "unknown"
        value["statusReason"] = None if valid else "Controller window is present; its latest status event is old or unavailable"
    return value


def normalize_controller(data, now):
    if not isinstance(data, dict) or data.get("machine") != CONTROLLER_NAME or data.get("online") is not True:
        raise ControllerError("Controller telemetry is invalid")
    result = blank()
    result.update(online=True, stale=False, updated=now, error=None, healthObserved=True)
    candidates = controller_candidates(data)
    result["candidates"] = candidates
    verified = [candidate for candidate in candidates if candidate["identityVerified"]]
    if len(candidates) == 1 and len(verified) == 1:
        chosen = verified[0]
        result.update({key: chosen[key] for key in ("sessionId", "window", "workspace", "task", "lastEventAt", "lastStatus")})
        result["sessionObserved"] = True
        return apply_event_age(result, now)
    if len(candidates) > 1 or len(verified) > 1:
        result.update(status="unselected", error="Several studio sessions are present; the controller is not uniquely identified")
    elif candidates:
        result.update(status="unselected", error="Studio session is present, but its controller window cannot be uniquely identified")
    else:
        result.update(status="unknown", error="Controller is reachable; no matching studio controller window is currently observed")
    return result


class ControllerTelemetry:
    def __init__(self, fetcher=read_controller_node, clock=time.time):
        self.fetcher = fetcher
        self.clock = clock
        self.lock = threading.Lock()
        self.stop = threading.Event()
        self.thread = None
        self.record = blank()

    def refresh(self):
        try:
            record = normalize_controller(self.fetcher(), self.clock())
        except Exception as exc:
            error = str(exc) if isinstance(exc, ControllerError) else "Controller telemetry is unavailable"
            with self.lock:
                self.record.update(online=False, stale=True, healthObserved=False, sessionObserved=False,
                                   status="unknown", statusObserved=False, error=error)
            return
        with self.lock:
            previous = self.record
            transitions = list(previous.get("statusTransitions", []))
            if record["sessionId"] != previous.get("sessionId"):
                transitions = []
            if (record["statusObserved"] and record["lastEventAt"] != previous.get("lastEventAt")
                    and (not transitions or transitions[-1]["status"] != record["status"])):
                transitions.append({"at": record["lastEventAt"], "status": record["status"]})
            record["statusTransitions"] = transitions[-20:]
            self.record = record

    def snapshot(self):
        with self.lock:
            result = copy.deepcopy(self.record)
        now = self.clock()
        updated = result["updated"]
        if updated is None or now - updated > STALE_SECONDS or now - updated < -5:
            result.update(online=False, stale=True, healthObserved=False, sessionObserved=False,
                          status="unknown", statusObserved=False,
                          error=result["error"] or "Controller telemetry is stale")
        return apply_event_age(result, now)

    def start(self):
        def run():
            while not self.stop.is_set():
                self.refresh()
                if self.stop.wait(POLL_SECONDS):
                    break
        self.thread = threading.Thread(target=run, name="controller-controller-refresh", daemon=True)
        self.thread.start()

    def close(self):
        self.stop.set()
        if self.thread:
            self.thread.join(timeout=7)
