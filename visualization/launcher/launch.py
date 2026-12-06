#!/usr/bin/env python3
"""Wake the installed studio services, then open the separate read-only 3D view.

No studio up/send commands, shell command strings, forced restarts, or model calls.
"""
import argparse
import fcntl
import json
import logging
import os
from pathlib import Path
import plistlib
import subprocess
import sys
import time
import urllib.request


LABELS = ("dev.studio.herdr", "dev.studio.web", "dev.studio.3d")
# STUDIO_3D_ROOM_URL: the address of a viewer served by another machine (shared mode), e.g.
# http://100.64.0.2:8791/. Empty by default, which leaves shared mode switched off.
SHARED_ROOM_URL = os.environ.get("STUDIO_3D_ROOM_URL", "").strip().rstrip("/")
SHARED_ROOM_URL = SHARED_ROOM_URL + "/" if SHARED_ROOM_URL else ""


def run(argv, timeout=15):
    return subprocess.run(argv, text=True, capture_output=True, timeout=timeout, check=False)


class Services:
    def __init__(self, config, runner=run):
        self.config = config
        self.runner = runner
        self.domain = "gui/%s" % os.getuid()

    def checked(self, argv):
        result = self.runner(argv)
        if result.returncode:
            # Avoid exposing arbitrary process output or environment values in alerts.
            raise RuntimeError("Service operation failed: %s" % " ".join(argv[:2]))
        return result

    def ensure(self, label):
        if label not in LABELS:
            raise ValueError("Unknown service")
        target = self.domain + "/" + label
        current = self.runner(["/bin/launchctl", "print", target])
        if current.returncode == 0:
            if any(line.strip() == "state = running" for line in current.stdout.splitlines()):
                return "already running"
            # Deliberately no -k: never terminate a running service or its agents.
            self.checked(["/bin/launchctl", "kickstart", target])
            return "started existing job"
        path = Path(self.config["launch_agents"]) / (label + ".plist")
        if not path.is_file():
            raise RuntimeError("Installed service is missing: %s. Restore the original studio installation first." % label)
        with path.open("rb") as stream:
            job = plistlib.load(stream)
        expected = self.config["expected_commands"][label]
        if job.get("Label") != label or job.get("ProgramArguments") != expected or job.get("KeepAlive") is not True:
            raise RuntimeError("Service configuration differs from this launcher: %s. Review it before starting." % label)
        self.checked(["/bin/launchctl", "bootstrap", self.domain, str(path)])
        return "loaded installed job"


def read_json(url):
    class NoRedirects(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            return None
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirects())
    with opener.open(url, timeout=3) as response:
        data = response.read(2 * 1024 * 1024 + 1)
    if len(data) > 2 * 1024 * 1024:
        raise ValueError("Unexpectedly large health response")
    return json.loads(data)


def wait_for(url, predicate, seconds=20, reader=read_json):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        try:
            if predicate(reader(url)):
                return
        except (OSError, ValueError):
            pass
        time.sleep(0.3)
    raise RuntimeError("The service did not become ready: %s" % url)


def launch(config):
    mode = config.get("mode", "local")
    expected_url = {"local": "http://127.0.0.1:8791/", "shared": SHARED_ROOM_URL}.get(mode)
    if not expected_url or config.get("url") != expected_url:
        raise ValueError("Unknown viewer mode or destination")
    services = Services(config)
    logging.info("%s: %s", LABELS[0], services.ensure(LABELS[0]))
    herdr = config["expected_commands"][LABELS[0]][:-1] + ["workspace", "list"]
    deadline = time.monotonic() + 20
    while True:
        try:
            result = run(herdr, timeout=3)
            if result.returncode == 0:
                break
        except subprocess.TimeoutExpired:
            pass  # A freshly waking Herdr may not answer its first read yet.
        if time.monotonic() >= deadline:
            raise RuntimeError("Herdr is loaded but is not responding. Existing agents were left untouched")
        time.sleep(0.3)
    logging.info("%s: %s", LABELS[1], services.ensure(LABELS[1]))
    wait_for("http://127.0.0.1:8790/api/state",
             lambda value: isinstance(value, dict) and isinstance(value.get("agents"), list)
             and isinstance(value.get("updated"), (int, float)) and -5 < time.time() - value["updated"] < 12)
    if mode == "local":
        logging.info("%s: %s", LABELS[2], services.ensure(LABELS[2]))
    wait_for(config["url"] + "health", lambda value: isinstance(value, dict) and value.get("ok") is True)
    result = run(["/usr/bin/open", config["url"]])
    if result.returncode:
        raise RuntimeError("The browser could not open the 3D view")
    logging.info("Opened 3D view; existing teams preserved")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--no-alert", action="store_true", help="Report failures to stderr without a macOS dialog")
    args = parser.parse_args()
    config = json.loads(args.config.read_text())
    runtime = Path(config["runtime"])
    runtime.mkdir(parents=True, exist_ok=True)
    logging.basicConfig(filename=str(runtime / "launcher.log"), level=logging.INFO,
                        format="%(asctime)s %(levelname)s %(message)s")
    with (runtime / "launch.lock").open("a") as lock:
        try:
            fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return 0  # A rapid second Dock click shares the first launch.
        try:
            launch(config)
            return 0
        except Exception as exc:
            message = str(exc)
            logging.error("Launch failed: %s", message)
            print(message, file=sys.stderr)
            if not args.no_alert:
                # Pass user-visible text as argv, never interpolate it into AppleScript.
                script = 'on run argv\ndisplay alert "Dev Studio 3D could not open" message (item 1 of argv) as warning\nend run'
                run(["/usr/bin/osascript", "-e", script, message + "\n\nLog: " + str(runtime / "launcher.log")])
            return 1


if __name__ == "__main__":
    sys.exit(main())
