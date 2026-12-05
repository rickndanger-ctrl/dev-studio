"""Conservative recovery of Studio-owned shells after Herdr native restore.

No shell evidence, no input. Unknown inventory and ambiguous bindings are left
alone. A failure is attempted once per shell/session under an interprocess lock.
"""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import time


def _call(herdr, *args, text=False):
    result = subprocess.run([*shlex.split(herdr), *args], capture_output=True,
                            text=True, timeout=2, check=True)
    if len(result.stdout) > 262144:
        raise ValueError("oversized Herdr reply")
    return result.stdout if text else json.loads(result.stdout)["result"]


def _read(path):
    if path.is_symlink() or path.stat().st_size > 262144:
        raise ValueError("invalid recovery metadata")
    result = json.loads(path.read_text())
    if not isinstance(result, dict):
        raise ValueError("invalid recovery metadata")
    return result


def _shell(herdr, binding, session=None):
    pane = binding.get("pane_id")
    workspace = binding.get("workspace_id")
    label = binding.get("pane_label")
    if not all(isinstance(v, str) and v for v in (pane, workspace, label)):
        return None
    if not pane.startswith(workspace + ":"):
        return None
    current = _call(herdr, "pane", "get", pane)["pane"]
    if not isinstance(current, dict):
        return None
    if (current.get("pane_id") != pane or current.get("workspace_id") != workspace
            or current.get("label") != label or current.get("agent")):
        return None
    if session is not None:
        reference = current.get("agent_session")
        if (not isinstance(reference, dict) or reference.get("agent") != "codex"
                or reference.get("value") != session):
            return None
    info = _call(herdr, "pane", "process-info", "--pane", pane)["process_info"]
    if not isinstance(info, dict):
        return None
    shell = info.get("shell_pid")
    processes = info.get("foreground_processes")
    if (info.get("pane_id") != pane or type(shell) is not int or shell <= 0
            or info.get("foreground_process_group_id") != shell
            or not isinstance(processes, list) or len(processes) != 1):
        return None
    process = processes[0]
    if not isinstance(process, dict):
        return None
    if (process.get("pid") != shell
            or Path(process.get("name", "")).name.lstrip("-") not in {"bash", "zsh", "sh", "fish"}):
        return None
    return shell


def _agents(herdr):
    agents = _call(herdr, "agent", "list")["agents"]
    if not isinstance(agents, list) or any(not isinstance(a, dict) for a in agents):
        raise ValueError("invalid inventory")
    return agents


def _recover(herdr, studio_dir, services=False):
    studio = Path(studio_dir)
    if not studio.is_dir() or studio.is_symlink():
        return []
    recovered = []
    try:
        # flock releases even after a crash. Never follow a substituted lock symlink.
        fd = os.open(studio / "recovery.lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, "a") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                return []
            peers = _read(studio / "peers.json") if not services else {}
            bindings = _read(studio / "team.json").get("services", {}) if services else peers
            if not isinstance(bindings, dict):
                return []
            agents = _agents(herdr)
            attempts_path = studio / "recovery-attempts.json"
            attempts = _read(attempts_path) if attempts_path.exists() else {}
            deadline = time.monotonic() + 8
            for name, binding in bindings.items():
                if time.monotonic() >= deadline:
                    break
                if not isinstance(binding, dict) or (not services and binding.get("kind") != "codex"):
                    continue
                pane = binding.get("pane_id")
                if not pane or sum(isinstance(b, dict) and b.get("pane_id") == pane for b in bindings.values()) != 1:
                    continue
                if any(a.get("pane_id") == pane or a.get("name") == name for a in agents):
                    continue
                command = binding.get("launch_command")
                if not isinstance(command, str) or not command or len(command) > 65536:
                    continue
                shell = _shell(herdr, binding)
                if shell is None:
                    continue
                session = "service"
                if not services:
                    output = _call(herdr, "pane", "read", pane, "--source", "visible", "--lines", "40", "--format", "text", text=True)
                    error = re.search(r"(?mi)^ERROR: No saved session found with ID ([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})(?:\.|\s|$)", output)
                    if not error:
                        continue
                    session = error[1]
                    echoed = re.findall(r"\bcodex\s+resume\s+([a-fA-F0-9-]{36})\b", output)
                    if echoed and echoed[-1] != session:
                        continue
                fingerprint = hashlib.sha256(f"{pane}\0{shell}\0{session}\0{command}".encode()).hexdigest()
                previous = attempts.get(name)
                if services:
                    if (isinstance(previous, dict) and previous.get("fingerprint") == fingerprint
                            and time.time() - previous.get("time", 0) < 30):
                        continue
                elif previous == fingerprint:
                    continue
                # Recheck after reading the terminal; never feed a newly active agent.
                latest = _agents(herdr)
                if any(a.get("pane_id") == pane or a.get("name") == name for a in latest):
                    continue
                if _shell(herdr, binding, None if services else session) != shell:
                    continue
                # Persist BEFORE admission: a timeout may mean the command was queued.
                attempts[name] = {"fingerprint": fingerprint, "time": time.time()} if services else fingerprint
                temp = studio / f".recovery-attempts.{os.getpid()}"
                try:
                    with temp.open("x") as stream:
                        json.dump(attempts, stream)
                    os.replace(temp, attempts_path)
                finally:
                    temp.unlink(missing_ok=True)
                _call(herdr, "pane", "run", pane, command)
                recovered.append(name)
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        # Loss of evidence never grants permission to send input.
        pass
    return recovered


def recover_failed_codex(herdr, studio_dir):
    return _recover(herdr, studio_dir)


def recover_services(herdr, studio_dir):
    return _recover(herdr, studio_dir, services=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--herdr", required=True)
    parser.add_argument("--studio", required=True)
    parser.add_argument("--services", action="store_true")
    args = parser.parse_args()
    print(json.dumps(recover_services(args.herdr, args.studio) if args.services
                     else recover_failed_codex(args.herdr, args.studio)))
