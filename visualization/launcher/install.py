#!/usr/bin/env python3
"""Prepare reviewable launcher files, then install them without starting anything."""
import argparse
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import plistlib
import shlex
import shutil
import subprocess
import tempfile


APP_NAME = "Dev Studio 3D.app"
LABEL = "dev.studio.3d"
BUNDLE_ID = "dev.studio.viewer3d"


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def settings_env():
    """The STUDIO_3D_* settings in effect now, so the installed service sees the same ones."""
    return {k: v for k, v in os.environ.items() if k.startswith("STUDIO_3D_") and v}


def prepare(stage, repo, studio_home, home, python, bind, shared_viewer=False):
    if stage.exists():
        raise ValueError("Choose a new staging directory; preparation never overwrites files")
    required = [studio_home / "bin/studio", python]
    if not shared_viewer:
        required += [repo / "visualization/server.py", repo / "visualization/dist/index.html"]
    for path in required:
        if not path.is_file():
            raise ValueError("Required installed/built file is missing: %s" % path)
    stage.mkdir(parents=True)
    app = stage / APP_NAME
    resources = app / "Contents/Resources"
    executable = app / "Contents/MacOS/launch"
    resources.mkdir(parents=True)
    executable.parent.mkdir(parents=True)
    launch_agents = home / "Library/LaunchAgents"
    runtime = home / ".dev-studio-3d"
    command = [str(python), str(repo / "visualization/server.py"), "--bind", bind,
               "--port", "8791", "--dist", str(repo / "visualization/dist")]
    job = {"Label": LABEL, "ProgramArguments": command, "WorkingDirectory": str(repo),
           "RunAtLoad": True, "KeepAlive": True, "ThrottleInterval": 10,
           "EnvironmentVariables": {"PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "PYTHONUNBUFFERED": "1", **settings_env()},
           "StandardOutPath": str(runtime / "server.log"), "StandardErrorPath": str(runtime / "server.log")}
    if not shared_viewer:
        (stage / (LABEL + ".plist")).write_bytes(plistlib.dumps(job))
    config = {"url": "http://127.0.0.1:8791/", "runtime": str(runtime), "launch_agents": str(launch_agents),
              "expected_commands": {"dev.studio.herdr": [str(home / ".local/bin/herdr"), "--session", "dev-studio", "server"],
                                    "dev.studio.web": [str(studio_home / "bin/studio"), "web", "serve"], LABEL: command}}
    if shared_viewer:
        config["mode"] = "shared"
        room_url = os.environ.get("STUDIO_3D_ROOM_URL", "").strip().rstrip("/")
        if not room_url.startswith("http://"):
            raise SystemExit("Shared viewer: set STUDIO_3D_ROOM_URL to the other machine's viewer address, e.g. http://100.64.0.2:8791")
        config["url"] = room_url + "/"
        del config["expected_commands"][LABEL]
    (resources / "config.json").write_text(json.dumps(config, indent=2) + "\n")
    shutil.copy2(Path(__file__).with_name("launch.py"), resources / "launch.py")
    executable.write_text('#!/bin/bash\nset -eu\nLAUNCH_APP_DIR=$(cd "$(dirname "$0")/.." && pwd)\nexec '
                          + shlex.quote(str(python)) + ' "$LAUNCH_APP_DIR/Resources/launch.py" --config "$LAUNCH_APP_DIR/Resources/config.json"\n')
    executable.chmod(0o755)
    info = {"CFBundleName": "Dev Studio 3D", "CFBundleDisplayName": "Dev Studio 3D",
            "CFBundleIdentifier": BUNDLE_ID, "CFBundleExecutable": "launch", "CFBundlePackageType": "APPL",
            "CFBundleShortVersionString": "1.0", "LSMinimumSystemVersion": "12.0", "LSUIElement": True}
    icon = repo / "assets/icon-workshop.png"
    if icon.is_file():
        with tempfile.TemporaryDirectory(prefix="studio-3d-icon-") as scratch:
            iconset = Path(scratch) / "AppIcon.iconset"
            iconset.mkdir()
            for size in (16, 32, 128, 256, 512):
                for scale in (1, 2):
                    suffix = "@2x" if scale == 2 else ""
                    output = iconset / ("icon_%sx%s%s.png" % (size, size, suffix))
                    subprocess.run(["/usr/bin/sips", "-z", str(size * scale), str(size * scale), str(icon), "--out", str(output)], check=True, stdout=subprocess.DEVNULL)
            subprocess.run(["/usr/bin/iconutil", "-c", "icns", str(iconset), "-o", str(resources / "AppIcon.icns")], check=True)
        info["CFBundleIconFile"] = "AppIcon"
    (app / "Contents/Info.plist").write_bytes(plistlib.dumps(info))
    files = {str(path.relative_to(stage)): digest(path) for path in stage.rglob("*") if path.is_file()}
    manifest = {"application": str(home / "Applications" / APP_NAME),
                "plist": None if shared_viewer else str(launch_agents / (LABEL + ".plist")), "runtime": str(runtime), "sha256": files}
    (stage / "install.json").write_text(json.dumps(manifest, indent=2) + "\n")
    return manifest


def install(stage):
    manifest = json.loads((stage / "install.json").read_text())
    for relative, expected in manifest["sha256"].items():
        path = stage / relative
        if path.resolve().is_relative_to(stage.resolve()) is False or digest(path) != expected:
            raise ValueError("Staged artifact changed: %s" % relative)
    app = Path(manifest["application"])
    plist = Path(manifest["plist"]) if manifest["plist"] is not None else None
    installed_plist = Path.home() / "Library/LaunchAgents" / (LABEL + ".plist")
    # Only these two exact user destinations are valid; no arbitrary manifest writes.
    if (app != Path.home() / "Applications" / APP_NAME
            or (plist is not None and plist != installed_plist)
            or Path(manifest["runtime"]) != Path.home() / ".dev-studio-3d"):
        raise ValueError("Staged destinations must belong to the current macOS user")
    if plist is None and installed_plist.exists():
        raise ValueError("A local viewer service is already installed; preserve it instead of replacing its launcher")
    active = subprocess.run(["/bin/launchctl", "print", "gui/%s/%s" % (os.getuid(), LABEL)], capture_output=True)
    if active.returncode == 0:
        raise ValueError("The 3D service is already loaded. Review and stop only that service before updating its installation")
    if app.exists():
        old_info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
        if old_info.get("CFBundleIdentifier") != BUNDLE_ID:
            raise ValueError("An unrelated application already uses this name")
    Path(manifest["runtime"]).mkdir(parents=True, exist_ok=True)
    app.parent.mkdir(parents=True, exist_ok=True)
    if plist is not None:
        plist.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(stage / APP_NAME, app, dirs_exist_ok=True)
    if plist is not None:
        shutil.copy2(stage / (LABEL + ".plist"), plist)
    print("Installed without starting services:")
    print(app)
    if plist is not None:
        print(plist)


def bind_address(value):
    if value == "0.0.0.0":
        return value
    try:
        return str(ipaddress.ip_address(value))
    except ValueError:
        raise argparse.ArgumentTypeError("not an IP address: %r" % value) from None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--prepare", type=Path, metavar="NEW_DIRECTORY")
    action.add_argument("--install", type=Path, metavar="STAGED_DIRECTORY")
    parser.add_argument("--repo", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--studio-home", type=Path, default=Path.home() / "dev-studio")
    parser.add_argument("--python", type=Path, default=Path("/usr/bin/python3"))
    parser.add_argument("--bind", type=bind_address, default="127.0.0.1",
                        help="127.0.0.1 (this machine only, default), 0.0.0.0, or one interface address such as 100.64.0.2")
    parser.add_argument("--shared-viewer", action="store_true", help="Open Machine A's existing room; install no local 3D service")
    args = parser.parse_args()
    if args.prepare:
        manifest = prepare(args.prepare.resolve(), args.repo.resolve(), args.studio_home.resolve(), Path.home(), args.python.resolve(), args.bind, args.shared_viewer)
        print(json.dumps({"stage": str(args.prepare.resolve()), "application": manifest["application"], "plist": manifest["plist"]}, indent=2))
    else:
        install(args.install.resolve())


if __name__ == "__main__":
    main()
