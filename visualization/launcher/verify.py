#!/usr/bin/env python3
"""Read-only launcher smoke check; prints statuses and counts, never message text."""
import json
import os
from pathlib import Path
import subprocess
import urllib.request


def job_summary(read):
    info = {"loaded": read.returncode == 0}
    for line in read.stdout.splitlines():
        key, sep, value = line.strip().partition(" = ")
        # launchctl repeats state inside its resource-coalition sections. The
        # first occurrence describes the service; nested values must not replace it.
        if sep and key in ("state", "pid") and key not in info:
            info[key] = value
    return info


def main():
    result = {"app_installed": (Path.home() / "Applications/Dev Studio 3D.app/Contents/Info.plist").is_file(),
              "jobs": {}, "viewer": {}, "boards": {}}
    for label in ("dev.studio.herdr", "dev.studio.web", "dev.studio.3d"):
        read = subprocess.run(["/bin/launchctl", "print", "gui/%s/%s" % (os.getuid(), label)], text=True, capture_output=True)
        result["jobs"][label] = job_summary(read)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    peer = os.environ.get("STUDIO_3D_PEER_URL", "").strip().rstrip("/")   # the other machine's board server, if any
    for key, url in (("alpha", "http://127.0.0.1:8790/api/state"),
                     *((("beta", peer + "/api/state"),) if peer.startswith("http://") else ()),
                     ("viewer", "http://127.0.0.1:8791/api/state")):
        try:
            with opener.open(url, timeout=5) as response:
                data = json.load(response)
            if key == "viewer":
                result["viewer"] = {"reachable": True, "machines": [
                    {"id": machine.get("id"), "online": machine.get("online"), "stale": machine.get("stale")}
                    for machine in data.get("machines", [])]}
            else:
                result["boards"][key] = {"reachable": True, "updated": data.get("updated"), "agents": [
                    {field: agent.get(field) for field in ("name", "role", "status", "pane")}
                    for agent in data.get("agents", [])]}
        except (OSError, ValueError):
            if key == "viewer":
                result["viewer"] = {"reachable": False}
            else:
                result["boards"][key] = {"reachable": False}
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
