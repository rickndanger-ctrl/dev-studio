# Shared Dev Studio 3D Dock launcher

This adds **Dev Studio 3D.app** alongside the existing Claude and Codex launchers.
It wakes the existing Herdr service, checks that Herdr responds, wakes the existing
board, and opens the live 3D view. The 3D server runs under its own launchd job with
KeepAlive, so it survives the launcher and recovers from a crash.

This is one observatory for every discovered team, regardless of whether its agents
use Claude or Codex. It does not select a provider, replace the original Claude/Codex
launchers, or start a new team when a provider is absent. Provider selection and team
inspection belong in the shared 3D view; keep the app and Dock name **Dev Studio 3D**.
Claude and Codex now run concurrently on both machines. Teams are shown from actual
per-agent inventory, not inferred from a Dock button or a model name in the scenery.
See ../VALIDATION.md for the current live verification record.

The launcher never runs `studio up`, `send`, or `ask`, never creates an agent team,
never restarts a running service, and never modifies the original studio settings.
If there is no team, Herdr still starts and the viewer shows the actual empty state.
Repeated clicks are serialized; existing agents and their pane IDs are preserved.

## Prepare, review, commit, then install

Run from the visualization checkout after building `visualization/dist`:

```sh
/usr/bin/python3 visualization/launcher/install.py --prepare /tmp/dev-studio-3d-launcher-review
```

This creates a complete app, launchd plist, and SHA-256 installation manifest in the
new staging directory. It changes no application, service, Dock preference, or agent.
The default bind is `127.0.0.1` (this machine only). To let other devices on your private
network use it, set `STUDIO_3D_ROOM_URL` (for example `http://100.64.0.2:8791`) and pass
`--bind` with that interface address; the server itself still restricts requests to
loopback/Tailscale-range clients with Host and Origin checks.

Review the staged configuration and commit the launcher/server configuration source
before activating it. Then:

```sh
/usr/bin/python3 visualization/launcher/install.py --install /tmp/dev-studio-3d-launcher-review
```

Installation copies only:

- `~/Applications/Dev Studio 3D.app`
- `~/Library/LaunchAgents/dev.studio.3d.plist`
- It creates the runtime log directory `~/.dev-studio-3d/`.

Installation does **not** load or restart services and does not modify the Dock.
Use the native Dock UI to pin this new app without replacing either existing button.
Click the new button to activate Herdr and open the 3D view. It can also be opened
from Finder. Runtime logs are `~/.dev-studio-3d/{launcher,server}.log`.

## Machine B: open the same shared room

Prepare on Machine B with `--shared-viewer --studio-home "$HOME/Projects/dev-studio-3d"`
and a new staging directory, then install that stage normally. This mode builds
the same app without requiring a local frontend build or installing a 3D service.
It wakes Machine B's existing Herdr and board, checks Machine A's shared room at
`STUDIO_3D_ROOM_URL` (for example `http://100.64.0.2:8791/`), and opens it in Machine B's browser. Machine A remains the
viewer host. Both machines therefore see the same teams and controller activity.
If a local 3D service is already installed, the installer preserves it and refuses
to replace its launcher with shared mode.

## Verify real behavior

```sh
/usr/bin/python3 visualization/launcher/verify.py > /tmp/studio-3d-before.json
# Open the new app, wait for the 3D view, then click it again.
/usr/bin/python3 visualization/launcher/verify.py > /tmp/studio-3d-after.json
```

Both boards should remain reachable, both machine badges should be live, and the
original agent names/pane IDs should match. Existing Herdr and board process IDs
should remain unchanged. Only `dev.studio.3d` should be newly loaded. The helper
prints no terminal text or message bodies. Inspect the actual browser view too.

For launcher logic tests, which use temporary files and fake launchctl responses:

```sh
/usr/bin/python3 -m unittest discover -s visualization/launcher -p 'test_*.py'
```

To update this installation, first commit and review the new source/configuration.
Stop **only** `gui/$(id -u)/dev.studio.3d` using `launchctl bootout`, prepare a new
staging directory, install it, and open the app again. Never stop `dev.studio.herdr`
or `dev.studio.web` as part of a viewer update. The installer refuses to overwrite
an active 3D job or an unrelated application occupying the destination.

The launcher uses the original installed service definitions for Herdr and the
existing board. If those definitions are missing or differ from the expected
installation, it reports that fact rather than manufacturing a replacement team.

## Runtime commands and the controller

The installed viewer service deliberately has a small PATH. Runtime inventory readers
should use `$HOME/.local/bin/herdr` and `/usr/bin/ssh` directly on this
Machine A installation. `/opt/homebrew/bin/herdr` is absent. A read-only Machine B SSH request
works with `BatchMode=yes`, `ConnectTimeout=7`, and `StrictHostKeyChecking=yes`, with
only HOME, the system PATH, and LANG set; it does not require a shell profile or an
SSH authentication-agent environment variable. Keep these commands read-only.

The controller machine is the user's single control machine, described by the user
as using **a custom label**. The viewer observes its existing authenticated status
node and separates reachability, session presence, and fresh activity. The model
version remains user supplied. The launcher does not log in to controller or launch models.
