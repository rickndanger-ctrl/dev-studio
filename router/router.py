#!/usr/bin/env python3
"""Dev Studio message router.

Every message between agents crosses this process, so the board can show the
routing. One JSON file per message in <studio>/mail/outbox; the daemon asks the
router model (Jev by default) three typed questions, decides in code, delivers
with `herdr agent prompt`, and appends one JSON line per step to router.log.

    router.py send   --studio DIR --from NAME --to NAME|auto --text "..."
    router.py daemon --studio DIR --herdr "herdr --session dev-studio"
    router.py ask    --studio DIR --from NAME --to auto --text "..."   (dry run, prints the decision)

Standard library only, so it runs on the Mac's own python3.
"""
import argparse
import hashlib
import hmac
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "lib"))
import team_heal
from agent_recovery import recover_failed_codex, recover_services

JEV_URL = os.environ.get("TYPESAFE_URL", "https://api.typesafe.ai/v1/systemone")
JEV_MODEL = os.environ.get("JEV_MODEL", "jev-latest")
CLEF_MODEL = os.environ.get("CLEF_MODEL", "jev-latest")
CLEF_URL = os.environ.get("CLEF_URL", "")
ROUTER = os.environ.get("ROUTER", "jev")
MAX_NOTE = 400  # characters a trimmed message keeps

# Confidence gates (see docs.typesafe.ai/confidence): below the floor we do not guess.
PEER_FLOOR = 0.5
DROP_P = 0.9
LEAK_P = 0.7
BROADCAST_P = 0.7   # below this a "broadcast" is a forward to the chosen peer, not a storm


def now():
    return time.time()


def ts(t=None):
    return time.strftime("%H:%M:%S", time.localtime(t or now()))


class Studio:
    def __init__(self, path):
        self.dir = path
        self.outbox = os.path.join(path, "mail", "outbox")
        self.delivered = os.path.join(path, "mail", "delivered")
        self.held = os.path.join(path, "mail", "held")
        self.retry = os.path.join(path, "mail", "retry")   # the router's own notes on held messages
        self.log = os.path.join(path, "router.log")
        self.peers_file = os.path.join(path, "peers.json")
        for d in (self.outbox, self.delivered, self.held, self.retry):
            os.makedirs(d, exist_ok=True)

    def peers(self):
        try:
            with open(self.peers_file) as f:
                peers = json.load(f)
        except (OSError, ValueError):
            return None
        if (not isinstance(peers, dict) or not peers or
                any(not isinstance(name, str) or not name or not isinstance(peer, dict)
                    or not isinstance(peer.get("role", ""), str)
                    for name, peer in peers.items())):
            return None
        return peers

    def write_log(self, row):
        row.setdefault("t", now())
        with open(self.log, "a") as f:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")


# --- sending -----------------------------------------------------------------

OUTBOX_HINT = ("studio send: cannot write to the outbox under %s (%s). If this message comes from a codex "
               "agent, the codex sandbox is blocking the write. First, approve the write in that codex pane "
               "when it asks, then send again. Only if you choose to, set CODEX_SANDBOX=danger-full-access in "
               "the studio config (your call), restart that codex role, and send again.")


def cmd_send(a):
    text = a.text if a.text is not None else sys.stdin.read()
    text = text.strip()
    if not text:
        sys.exit("studio send: empty message")
    # Sign the message with this agent's seal. The router checks the signature. This catches
    # mistakes and stale senders (a pane's old secret, a wrong name). It is NOT a wall between
    # agents: every agent runs as the same OS user, so one agent can read another's seal file
    # or pane env. Real isolation needs separate OS users. A message without a valid signature
    # is still delivered, but marked UNVERIFIED.
    msg = {"id": uuid.uuid4().hex[:8], "t": now(), "from": a.sender, "to": a.to.lstrip("@"), "text": text, "tries": 0}
    token = sender_token(a.studio, a.sender)
    if token:
        msg["sig"] = sign(token, msg)
    tmp = None
    try:
        s = Studio(a.studio)
        tmp = os.path.join(s.outbox, "." + msg["id"] + ".tmp")
        final = os.path.join(s.outbox, "%d-%s.json" % (int(msg["t"] * 1000), msg["id"]))
        with open(tmp, "w") as f:
            json.dump(msg, f)
        os.rename(tmp, final)   # atomic: the daemon never sees a half-written file
    except OSError as err:
        if tmp:
            try:
                os.remove(tmp)
            except OSError:
                pass
        sys.exit(OUTBOX_HINT % (a.studio, err.strerror or err))
    print("queued %s -> %s" % (msg["id"], msg["to"]))


MAX_AGE = 600       # seconds: an older signed message is a replay, not a note


def sign(token, msg):
    payload = "\x1f".join([msg["id"], msg["from"], msg["to"], msg["text"], "%.3f" % float(msg["t"])]).encode()
    return hmac.new(token.encode(), payload, hashlib.sha256).hexdigest()


def tokens_from_env():
    """Name -> token, from STUDIO_TOKENS (JSON) in the router's own environment."""
    try:
        return json.loads(os.environ.get("STUDIO_TOKENS", "") or "{}")
    except ValueError:
        return {}


def tokens_from_seals(studio_dir):
    """Name -> token for the codex roles, one seal file each under <studio>/seals (see bin/studio)."""
    folder = os.path.join(studio_dir, "seals")
    out = {}
    try:
        names = os.listdir(folder)
    except OSError:
        return out
    for name in names:
        if NAME_RE.fullmatch(name):
            try:
                with open(os.path.join(folder, name)) as f:
                    out[name] = f.read().strip()
            except OSError:
                pass
    return out


def sender_token(studio_dir, sender):
    """The token a message from `sender` is signed with. A codex agent's commands run in a shared
    daemon whose environment can be stale (an old pane's seal), so when codex is the caller, the
    agent's own seal file wins over any environment variable."""
    if (os.environ.get("CODEX_THREAD_ID") or os.environ.get("CODEX_SANDBOX_NETWORK_DISABLED")) and NAME_RE.fullmatch(sender):
        try:
            with open(os.path.join(studio_dir, "seals", sender)) as f:
                token = f.read().strip()
            if token:
                return token
        except OSError:
            pass
    return os.environ.get("STUDIO_SEAL") or os.environ.get("STUDIO_TOKEN") or ""


# --- judging -----------------------------------------------------------------

def effective_router(studio_dir):
    """Read the watchdog override for every decision, without restarting the router."""
    try:
        with open(os.path.join(studio_dir, "router-override")) as f:
            override = f.readline().strip()
            order = ("jev", "clef", "rules")
            if override in order and ROUTER in order and order.index(override) >= order.index(ROUTER):
                return override
    except OSError:
        pass
    return ROUTER


def questions_for(msg, peers):
    """Three narrow judgments over the same state, asked together."""
    criteria = {name: p.get("role", name) for name, p in peers.items() if name != msg["from"]}
    criteria["nobody"] = "no peer needs this message"
    return {
        "which_peer": {
            "type": "choice",
            "instructions": "Which peer must receive this message first? Consider who owns the files or decision it talks about.",
            "criteria": criteria,
        },
        "action": {
            "type": "choice",
            "instructions": "What should the message router do with this message?",
            "criteria": {
                "forward": "deliver it to the one peer who needs it",
                "broadcast": "every peer needs it (a breaking change to something shared)",
                "escalate": "the architect must decide or approve something here",
                "drop": "nobody needs it: chatter, an acknowledgement, or a duplicate",
            },
        },
        "token_leak": {
            "type": "noul",
            "instructions": "Does the message paste conversation history, whole files, diffs or secrets instead of a short plain-text note?",
            "criteria": {"true": "pasted history, file contents, diffs, logs or credentials", "false": "a short note saying what changed and who should care"},
        },
    }


def ask_model(url, key, msg, peers, model=None):
    state = {"from": msg["from"], "addressed_to": msg["to"], "text": msg["text"][:4000],
             "peers": [{"name": n, "role": p.get("role", ""), "status": p.get("status", "")} for n, p in peers.items()]}
    body = json.dumps({"model": model or JEV_MODEL, "state": state, "questions": questions_for(msg, peers)}).encode()
    req = urllib.request.Request(url, data=body, headers={"Authorization": "Bearer " + key, "Content-Type": "application/json"})
    t0 = now()
    with urllib.request.urlopen(req, timeout=15) as r:
        answers = json.load(r)["answers"]
    return answers, (now() - t0) * 1000


def judge(msg, peers, router=None):
    """Return (decision, evidence). decision: {action, to:[names], note, router}."""
    router = router or ROUTER
    # The reviewer takes review requests only. Auto routing, the model's picks and broadcasts
    # never see it (a broadcast would type into its pane); a message addressed to it by name still goes through.
    reviewers = {n for n, p in peers.items() if p.get("role", "").startswith("reviewer")}
    peers_live = {n: p for n, p in peers.items() if n not in reviewers or n == msg["to"]}

    def broadcast_targets():
        return [n for n in peers_live if n != msg["from"] and n not in reviewers]

    architect = next((n for n, p in peers_live.items() if p.get("role", "").startswith("architect")), None)
    explicit = msg["to"] if msg["to"] != "auto" and msg["to"] in peers_live else None
    ev = {"router": router}

    answers = None
    if router in ("jev", "clef") and len(peers_live) > 0:
        url = CLEF_URL if router == "clef" else JEV_URL
        key = os.environ.get("CLEF_API_KEY" if router == "clef" else "TYPESAFE_API_KEY", "")
        if not url or not key:
            ev["note"] = "%s not configured (%s); used rules" % (router, "URL" if not url else "API key")
            router = "rules"
        else:
            try:
                if router == "clef":
                    answers, ev["ms"] = ask_model(url, key, msg, peers_live, model=CLEF_MODEL)
                else:
                    answers, ev["ms"] = ask_model(url, key, msg, peers_live)
            except (urllib.error.URLError, OSError, ValueError, KeyError) as e:
                ev["note"] = "%s unreachable (%s); used rules" % (router, str(e)[:80])
                router = "rules"
    ev["router"] = router

    text = msg["text"]
    if answers:
        wp, ac, leak = answers["which_peer"], answers["action"], answers["token_leak"]["noul"]
        ev.update({"peer": wp["choice"], "p_peer": round(wp["probabilities"].get(wp["choice"], 0), 2),
                   "c_peer": round(wp["confidence"], 2), "action": ac["choice"],
                   "p_action": round(ac["probabilities"].get(ac["choice"], 0), 2), "leak": round(leak, 2),
                   "probabilities": {"peer": wp["probabilities"], "action": ac["probabilities"]}})
        if leak > LEAK_P:
            text = text[:MAX_NOTE].rstrip() + " …[trimmed by the router: send a short note, not a dump]"
            ev["trimmed"] = True
        action = ac["choice"]
        if action == "broadcast" and ac["probabilities"].get("broadcast", 0) < BROADCAST_P:
            action = "forward"
            ev["softened"] = "broadcast→forward"
        if explicit:
            # The sender named a peer. Honour it unless the router is sure it is noise.
            if action == "drop" and ac["probabilities"].get("drop", 0) > DROP_P:
                return {"action": "drop", "to": [], "note": text}, ev
            if action == "broadcast" and ac["probabilities"].get("broadcast", 0) > DROP_P:
                return {"action": "broadcast", "to": broadcast_targets(), "note": text}, ev
            return {"action": "forward", "to": [explicit], "note": text}, ev
        if action == "drop":
            return {"action": "drop", "to": [], "note": text}, ev
        if action == "broadcast":
            return {"action": "broadcast", "to": broadcast_targets(), "note": text}, ev
        if action == "escalate" or wp["confidence"] < PEER_FLOOR or wp["choice"] == "nobody" or wp["choice"] not in peers_live:
            target = architect or next(iter(peers_live))
            return {"action": "escalate", "to": [target] if target != msg["from"] else [], "note": text}, ev
        return {"action": "forward", "to": [wp["choice"]], "note": text}, ev

    # rules: no model. Explicit addresses go through; everything else to the architect.
    if explicit:
        return {"action": "forward", "to": [explicit], "note": text}, ev
    target = architect or next(iter(peers_live), None)
    if not target or target == msg["from"]:
        return {"action": "drop", "to": [], "note": text}, ev
    return {"action": "escalate", "to": [target], "note": text}, ev


# --- delivering --------------------------------------------------------------

def herdr_cmd(herdr):
    return herdr.split()


def live_agents(herdr):
    """Name -> status from `herdr agent list`; empty on any failure."""
    return {n: a["status"] for n, a in agent_table(herdr).items()}


def agent_table(herdr):
    """Name -> {status, pane} from `herdr agent list`; empty on any failure."""
    try:
        out = subprocess.run(herdr_cmd(herdr) + ["agent", "list"], capture_output=True, text=True, timeout=10)
        data = json.loads(out.stdout)
        return {a["name"]: {"status": a.get("agent_status", "unknown"), "pane": a.get("pane_id", "")}
                for a in data["result"]["agents"] if a.get("name")}
    except (OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired):
        return {}


def already_handled(studio, msg_id):
    """Every handled message is archived as <ts>-<id>.json, so the archive is the
    replay record and survives a router restart."""
    for d in (studio.delivered, studio.held):
        try:
            if any(n.endswith("-%s.json" % msg_id) for n in os.listdir(d)):
                return True
        except OSError:
            pass
    return False


def verify_sender(msg, tokens, studio=None):
    """Was this message signed with the claimed sender's own token?
    Returns (verified, note). An unsigned or badly signed message (a person at
    a terminal, or an impostor) is delivered marked UNVERIFIED, so recipients
    never treat the header as proof."""
    token = tokens.get(msg["from"])
    if not token:
        return False, "no token known for %s" % msg["from"]
    if not msg.get("sig"):
        return False, "unsigned: sent from outside %s's pane" % msg["from"]
    if not hmac.compare_digest(sign(token, msg), msg["sig"]):
        return False, "bad signature: not sent by %s" % msg["from"]
    if abs(now() - float(msg.get("t", 0))) > MAX_AGE:
        return False, "stale: signed %d s from now" % abs(now() - float(msg["t"]))
    if studio and already_handled(studio, msg["id"]):
        return False, "replay: id %s was already handled" % msg["id"]
    return True, ""


ID_RE = re.compile(r"[A-Za-z0-9_-]{1,64}")
NAME_RE = re.compile(r"[A-Za-z0-9_-]{1,64}")


def valid_message(msg):
    """Only well-formed messages reach the judge: the id and names become file
    names and agent targets, so they are letters, digits, - and _ only."""
    return (isinstance(msg, dict) and all(isinstance(msg.get(k), str) and msg.get(k) for k in ("id", "from", "to", "text"))
            and ID_RE.fullmatch(msg["id"]) is not None and NAME_RE.fullmatch(msg["from"]) is not None
            and (msg["to"] == "auto" or NAME_RE.fullmatch(msg["to"]) is not None)
            and isinstance(msg.get("t", 0), (int, float)))


HEADER_RE = re.compile(r"\[\s*studio\s+relay", re.IGNORECASE)
CONTROL_RE = re.compile(r"[\x00-\x1f\x7f-\x9f]")


def safe_text(text):
    """One line of printable text, with no fake relay header inside it."""
    text = CONTROL_RE.sub(" ", text.replace("\n", " "))
    return HEADER_RE.sub("(relay)", text).strip()


def deliver(herdr, peer, sender, text, verified=True):
    tag = "from @%s" % sender if verified else "from @%s, UNVERIFIED" % sender
    prompt = "[studio relay · %s] %s" % (tag, safe_text(text))
    r = subprocess.run(herdr_cmd(herdr) + ["agent", "prompt", peer, prompt], capture_output=True, text=True, timeout=20)
    if r.returncode == 0:
        return "delivered", ""
    err = (r.stderr or r.stdout).strip()
    try:
        code = json.loads(err)["error"]["code"]
    except (ValueError, KeyError, TypeError):
        code = err[:80] or "error"
    return ("held" if code in ("agent_blocked", "agent_not_found") else "failed"), code


# --- review requests ---------------------------------------------------------

DONE_RE = re.compile(r"\s*done\s+([0-9a-fA-F]{7,40})\b")
ASK_RE = re.compile(r"\s*review\s+([0-9a-fA-F]{7,40})\s*$")   # `studio review <commit>` in a pane
REVIEW_BIN = ""     # path to bin/studio, set by `studio router`; empty turns the review hook off
REVIEWS = {}        # commit -> the `studio review` process running it; a finished one is forgotten


def review_request(msg, peers):
    """What a verified message asks for, as (commit, reviewer, manual).
    A worker's "done <commit>" is a review request too (manual False). A "review <commit>"
    from the architect, the main session or a worker is a manual request (manual True), which is
    not routed anywhere. Anything else, or a team with no reviewer: (None, None, False)."""
    reviewer = next((n for n, p in peers.items() if p.get("role", "").startswith("reviewer")), None)
    if not reviewer:
        return None, None, False
    m = DONE_RE.match(msg.get("text", ""))
    if m and re.search(r"-worker-\d+$", msg["from"]):
        return m.group(1).lower(), reviewer, False
    m = ASK_RE.match(msg.get("text", ""))
    role = peers.get(msg["from"], {}).get("role", "")
    if m and role.startswith(("architect", "main", "worker")):
        return m.group(1).lower(), reviewer, True
    return None, None, False


BRIEF_MAX = 1200    # characters of job notes kept per worker, and passed on to a review


def brief_path(s, name):
    return os.path.join(s.dir, "briefs", name + ".txt")


def read_brief(s, name):
    try:
        with open(brief_path(s, name)) as f:
            return f.read()
    except OSError:
        return ""


def write_brief(s, name, text):
    os.makedirs(os.path.join(s.dir, "briefs"), exist_ok=True)
    with open(brief_path(s, name), "w") as f:
        f.write(text[-BRIEF_MAX:])


def keep_brief(s, worker, sender, text):
    """Keep the newest job notes the architect or main session sent this worker, since its last done."""
    write_brief(s, worker, read_brief(s, worker) + "[from @%s] %s\n" % (sender, text))


def team_cwd(studio_dir):
    """The folder a review runs in. The default team's is the project; another team's is its own
    worktree, <project>/.studio/worktrees/<kind>, which is what tells `studio` which team it is."""
    parent = os.path.dirname(os.path.normpath(studio_dir))
    if os.path.basename(parent) == "teams" and os.path.basename(os.path.dirname(parent)) == ".studio":
        project = os.path.dirname(os.path.dirname(parent))
        folder = os.path.join(project, ".studio", "worktrees", os.path.basename(os.path.normpath(studio_dir)))
        return folder if os.path.isdir(folder) else project
    return os.path.dirname(os.path.normpath(studio_dir))


def start_review(s, reviewer, commit, tokens, brief=""):
    """Start `studio review <commit>` in the background. The child gets the reviewer's own token
    (from the router's map, never from a pane), so its relay is verified as from the reviewer.
    A commit is skipped only while its review is still running; once that review has ended
    (a verdict, a timeout or a failed prompt), asking again starts a new one.
    Returns a short note for the log. Never waits for the review."""
    if not REVIEW_BIN:
        return "no review command configured"
    running = REVIEWS.get(commit)
    if running is not None and running.poll() is None:
        return "already running"
    project = team_cwd(s.dir)
    env = dict(os.environ, STUDIO_SEAL=tokens.get(reviewer, ""), PWD=project, STUDIO_REVIEW_FROM_ROUTER="1",
               STUDIO_REVIEW_BRIEF=brief[-BRIEF_MAX:])
    try:
        with open(os.path.join(s.dir, "review.log"), "a") as log:
            proc = subprocess.Popen([REVIEW_BIN, "review", commit], cwd=project, env=env, stdin=subprocess.DEVNULL,
                                    stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
    except OSError as e:
        return "could not start: %s" % str(e)[:80]
    REVIEWS[commit] = proc
    return "started"


def reap_reviews():
    for commit in [c for c, p in REVIEWS.items() if p.poll() is not None]:
        del REVIEWS[commit]


def retry_path(s, msg):
    return os.path.join(s.retry, msg["id"] + ".json")


def read_retry(s, msg):
    """What the router decided and who already has a held message, or None on its first pass.
    It lives outside the outbox, which the agents write, so a sender cannot pick its own
    recipients or skip the review by writing them into its message."""
    try:
        with open(retry_path(s, msg)) as f:
            state = json.load(f)
    except (OSError, ValueError):
        return None
    if not isinstance(state, dict) or state.get("key") != retry_key(msg):
        return None     # another message with the same id: start it fresh
    return state


def retry_key(msg):
    return hashlib.sha256(json.dumps([msg["from"], msg["to"], msg["text"]]).encode()).hexdigest()


def process(s, herdr, path, peers, tokens, live_table=None):
    with open(path) as f:
        msg = json.load(f)
    if not valid_message(msg):
        raise ValueError("not a studio message")
    verified, why = verify_sender(msg, tokens, s)
    commit, reviewer, manual = review_request(msg, peers) if verified else (None, None, False)
    state = read_retry(s, msg)
    if state:
        # A held message comes back: same recipients and note as its first pass, no new question to the router.
        decision, ev = state["decision"], dict(state["ev"], retry=msg.get("tries", 0))
    elif manual:
        # A manual request is for the router only: it starts the review and goes nowhere else.
        decision, ev = {"action": "drop", "to": [], "note": msg["text"]}, {"router": ROUTER, "request": "review"}
    else:
        decision, ev = judge(msg, peers, router=effective_router(s.dir))
    row = {"kind": "route", "id": msg["id"], "from": msg["from"], "addressed": msg["to"], "decision": decision["action"],
           "to": decision["to"], "text": msg["text"][:120], "verified": verified}
    if not verified:
        row["unverified"] = why
    row.update(ev)
    s.write_log(row)
    first_pass = state is None     # a held message comes back here: the review starts once
    if commit and first_pass:
        if manual:
            brief = read_brief(s, commit)    # the job notes kept when this commit was reported done
        else:
            # A worker's done closes its job: the notes sent since its last done go to the review,
            # are kept under the commit for a later manual review, and the worker's notes start over.
            brief = read_brief(s, msg["from"])
            write_brief(s, commit, brief)
            write_brief(s, msg["from"], "")
        s.write_log({"kind": "review", "id": msg["id"], "from": msg["from"], "commit": commit, "reviewer": reviewer,
                     "brief": len(brief), "note": start_review(s, reviewer, commit, tokens, brief)})
    sender_role = peers.get(msg["from"], {}).get("role", "")
    outcome = "delivered"
    done = list(state["done"]) if state else []
    for peer in decision["to"]:
        if peer == msg["from"] or peer in done:
            continue     # a peer that already has this message is not prompted with it again
        if live_table is not None and peer not in live_table:
            status, code = "held", "unverified identity"
        else:
            # Signed verdict relays retain the review workflow's named target,
            # only after the destination passes the same live identity guard.
            target = peer
            if live_table is not None and not (verified and sender_role.startswith("reviewer")):
                target = live_table[peer]["pane"]
            status, code = deliver(herdr, target, msg["from"], decision["note"], verified)
        s.write_log({"kind": status, "id": msg["id"], "from": msg["from"], "to": peer, "code": code})
        if status != "delivered":
            outcome = status
            continue
        done.append(peer)
        if verified and sender_role.startswith(("architect", "main")) and peers.get(peer, {}).get("role", "").startswith("worker"):
            keep_brief(s, peer, msg["from"], decision["note"])
    if outcome == "held" and msg.get("tries", 0) < 20:
        msg["tries"] = msg.get("tries", 0) + 1
        msg["retry_at"] = now() + 15     # the peer is busy or blocked: try again later
        with open(retry_path(s, msg), "w") as f:
            json.dump({"key": retry_key(msg), "decision": decision, "ev": {k: v for k, v in ev.items() if k != "retry"},
                       "done": done}, f)
        with open(path, "w") as f:
            json.dump(msg, f)
        return
    # Archive under a name the router builds from the message itself, so the
    # replay record cannot be shaped by whoever wrote the outbox file.
    archive = "%d-%s.json" % (int(float(msg["t"]) * 1000), msg["id"])
    dest = os.path.join(s.delivered if outcome == "delivered" or not decision["to"] else s.held, os.path.basename(archive))
    if os.path.exists(dest):
        dest += "." + uuid.uuid4().hex[:6]   # never overwrite an archived message
    os.rename(path, dest)
    try:
        os.remove(retry_path(s, msg))
    except OSError:
        pass


def cmd_daemon(a):
    global REVIEW_BIN
    REVIEW_BIN = a.review_bin
    s = Studio(a.studio)
    s.write_log({"kind": "start", "router": ROUTER, "pid": os.getpid()})
    print("studio router · %s · watching %s" % (ROUTER, s.outbox), flush=True)
    last_health = now()
    last_recovery = 0.0
    handled = 0
    invalid_roster = False
    if not (tokens_from_env() or tokens_from_seals(s.dir)):
        s.write_log({"kind": "warn", "note": "no tokens (STUDIO_TOKENS or seals): every message will show as UNVERIFIED"})
    while True:
        peers = s.peers()
        if peers is None:
            if not invalid_roster:
                s.write_log({"kind": "warn", "note": "invalid or unavailable roster; retaining outbox"})
                invalid_roster = True
            if a.once:
                return
            time.sleep(float(a.interval))
            continue
        if invalid_roster:
            s.write_log({"kind": "info", "note": "roster restored; processing outbox"})
            invalid_roster = False
        # Claude roles' tokens come from the router's environment, codex roles' from their seal files.
        tokens = dict(tokens_from_env(), **tokens_from_seals(s.dir))
        observed = team_heal.recover(a.herdr, peers, studio_dir=s.dir)
        if observed is not None and time.monotonic() - last_recovery >= 30:
            recover_services(a.herdr, s.dir)
            recover_failed_codex(a.herdr, s.dir)
            last_recovery = time.monotonic()
        table = observed or {}
        statuses = {n: t["status"] for n, t in table.items()}
        for n in peers:
            peers[n]["status"] = statuses.get(n, "offline")
        reap_reviews()
        for name in sorted(os.listdir(s.outbox)):
            if name.startswith(".") or not name.endswith(".json"):
                continue
            path = os.path.join(s.outbox, name)
            try:
                with open(path) as f:
                    if json.load(f).get("retry_at", 0) > now():
                        continue
                process(s, a.herdr, path, peers, tokens, table)
                handled += 1
            except Exception as e:  # one bad file must never take the router down
                s.write_log({"kind": "error", "file": name, "error": "%s: %s" % (type(e).__name__, str(e)[:200])})
                try:
                    os.rename(path, os.path.join(s.held, name))
                except OSError:
                    pass
        if a.once:
            return
        if now() - last_health > 60:
            s.write_log({"kind": "health", "handled": handled, "peers": len(peers), "live": sum(1 for v in statuses.values() if v != "offline")})
            last_health = now()
        time.sleep(float(a.interval))


def cmd_ask(a):
    s = Studio(a.studio)
    msg = {"id": "dry", "t": now(), "from": a.sender, "to": a.to.lstrip("@"), "text": a.text or sys.stdin.read()}
    peers = s.peers()
    if peers is None:
        raise SystemExit("studio router: roster is invalid or unavailable")
    decision, ev = judge(msg, peers, router=effective_router(s.dir))
    print(json.dumps({"decision": decision, "evidence": ev}, indent=2))


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    for name in ("send", "ask"):
        q = sub.add_parser(name)
        q.add_argument("--studio", required=True)
        q.add_argument("--from", dest="sender", required=True)
        q.add_argument("--to", default="auto")
        q.add_argument("--text")
    d = sub.add_parser("daemon")
    d.add_argument("--studio", required=True)
    d.add_argument("--herdr", default="herdr")
    d.add_argument("--interval", default="0.5")
    d.add_argument("--review-bin", default="", help="bin/studio: started as `studio review <commit>` on a worker's done note")
    d.add_argument("--once", action="store_true", help="process the outbox once and exit (tests)")
    a = p.parse_args()
    {"send": cmd_send, "ask": cmd_ask, "daemon": cmd_daemon}[a.cmd](a)


if __name__ == "__main__":
    main()
