# Dev Studio Observatory

A read-only, interactive 3D view of the live studio teams, authored in Blender.
The existing studio, agents, and router remain the source of truth.
Claude and Codex share one room. An optional controller machine can be shown as a desk,
labeled with `STUDIO_3D_CONTROLLER_LABEL`; its live session is observed through that
machine's existing authenticated status node (see Settings).

Each room is labelled with the name its own board was started with (`ui/web.py --name`, `--peer-name`), read from `/api/state`. The internal ids stay `alpha` and `beta`.

## Settings

All settings are environment variables and all are empty by default: the viewer then shows
this machine only, listens on loopback, and makes no network request to anything else.
The example addresses below are made up.

| Variable | Meaning | Example |
|---|---|---|
| `STUDIO_3D_ROOM_URL` | How other devices reach this viewer (also adds that host to the allowed Host and Origin names, and to `--bind`) | `http://100.64.0.2:8791` |
| `STUDIO_3D_PEER_URL` | Board server of another machine to show beside this one | `http://100.64.0.1:8790` |
| `STUDIO_3D_PEER_SSH` | `ssh` alias used to read that machine's session list and local-model summary | `studio-peer` |
| `STUDIO_3D_LOCAL_LABEL` | Name shown for this machine until its board reports one (default: the board's own `--name`, else `This Mac`) | `Desk Mac` |
| `STUDIO_3D_PEER_LABEL` | The same for the other machine (default: its board's `--name`, else its host, else `Other Mac`) | `Shelf Mac` |
| `STUDIO_3D_CONTROLLER_URL` | Status node of a controller machine; empty switches the controller desk off | `http://100.64.0.1:5182` |
| `STUDIO_3D_CONTROLLER_NAME` | The node's name in `hub.json` and in its replies (default `controller`); its token file is `<name in lower case>.token` | `controller` |
| `STUDIO_3D_CONTROLLER_LABEL` | The label on the controller desk (default `Controller`) | `Controller` |

The installer copies the `STUDIO_3D_*` settings in effect into the service it installs.

## Open

- Machine A: `http://127.0.0.1:8791`
- Other devices on your private network: the address in `STUDIO_3D_ROOM_URL`, e.g. `http://100.64.0.2:8791`
- Editable model: `blender/dev-studio.blend`
- Original boards remain on port 8790.

On iPhone, connect Tailscale and open `http://100.64.0.2:8791/` in Safari.
Use Share → Add to Home Screen, leave **Open as Web App** on, and add **The Office**.
The supplied desk icon and standalone metadata give it its own Home Screen entry.
Machine A must remain online. The app reads live state; it does not cache agent data
for offline use or expose the room publicly.

The separate **Dev Studio 3D** launcher wakes the already installed Herdr and board
services, starts the supervised Observatory service, waits for it to answer, and opens
the view. It never rebuilds a running team or invokes `studio up`.

## Explore

Drag to orbit, scroll to zoom, right-drag to pan. Click a developer or their roster entry
for actual status and current activity. **Get closer** moves to its station.
**Fly through** enables WASD movement, Q/E height, drag-to-look, and Shift speed.
Escape returns to orbit. The overview and top-view shortcuts are 1 and 2. Both fit
all current teams between the panels. Overlapping labels yield to selected or
hovered stations; moving closer restores the ordinary labels.
Click the controller desk or its label to inspect the sole controller position.
Richard now occupies that desk, feet up and coffee in hand. The photo-inspired
plaid jacket, sunglasses and brown shoes are the default; the desk inspector also
offers **The Dude · off duty**, with an Arnold cap, geometric cardigan and barefoot
shoes. The outfit choice is remembered in that browser. This decorative owner
avatar does not add an agent or change controller activity reporting.
Provider filters show all sessions, Claude, or Codex. Provider identity comes from
Herdr's actual session inventory rather than a launcher name or a model guess.
Additional workspaces get satellite stations in the same room; mixed workspaces
retain the provider of each individual agent.

**Calm / Lively / Charged** sets animation intensity and remembers the choice in
that browser. **Motion** pauses the animation while status keeps updating.
Fresh working agents type at their consoles, lean, and gesture. Idle or finished
agents breathe, look around, and occasionally adjust a cap or their headphones;
some wear flipped-brim cycling caps. Labels follow the animated head, slightly
above and to the left, with smaller type and a solid paper background.
attention states raise a hand. A lost signal stops these agent actions. Real
messages produce paper planes and short throwing or catching reactions. Returning
to a hidden tab does not replay missed traffic as current activity. The controller desk
pulses only for observed work.

The message journal contains recorded routes. Select one and choose **Replay this
route** to see its path, with a visible recorded timestamp. The animation is local;
it does not send anything. New observed traffic animates automatically. JEV is the
relaxed seated coworker handling paper-plane handoffs. Planes track the
moving hands of their senders and recipients. JEV has a tie-dye shirt, long locs,
a knitted tam and an unbanded brown cigar with soft cloud puffs. Smoke and gestures
pause with motion and do not claim activity when telemetry is stale. Each plane follows the
recorded route; JEV's outgoing leg appears only for a matching confirmed delivery.
Unknown, held, or failed delivery is never presented as success. Cosmetic chair
movement does not create messages. The optional dashed hierarchy layer shows
Opus → Sonnet → workers; actual transport uses JEV.

**Break room** frames the lounge. When two fresh idle or finished developers meet
there, they race MoYu and GAN 16 cubes, then celebrate or demand a rematch. The
eight-second race and two-second reaction are cosmetic; actual work or attention
ends the contest immediately and sends the developer back to their lit desk.
Paper-plane reactions temporarily take priority over cubing. Pausing freezes the
current contest, and stale or hidden participants cannot keep a match running.

## Live connection

`server.py` reads `/api/teams` on Machine A and Machine B every two seconds, concurrently,
and broadcasts snapshots to browsers using server-sent events. Every runtime has
its own cached board feed and JEV core. Older boards can fall back to `/api/state`.
Separately, a shared inventory cache reads named Herdr sessions on both machines every
eight seconds, using the local CLI and the existing authenticated SSH alias in `STUDIO_3D_PEER_SSH`.
These commands inspect session metadata and make no model calls. Only an explicit
terminal-inspection click calls the existing `/api/agent` endpoint.

Agents use machine, workspace, and pane identities, so repeated display names cannot
overwrite one another. The original board's routes and terminal view are attached
only when its team can be matched unambiguously to the live inventory. Other teams
show actual session status with routing unavailable. The viewer does not invent
message paths for a workspace without a bound board feed.

Source state older than 12 seconds is stale. Network failures retain the last known
snapshot but identify it as stale/offline. Browser event streams reconnect automatically;
historical initial/reconnected events are not replayed as new work. Background tabs
disconnect and reconnect on return. One stale team cannot disable a fresh sibling.

The controller adapter reads the installed status node's `/api/node?seen=0` every eight
seconds. This uses the existing server-side credential, does not activate its
approval observer, and makes no model calls. It identifies the Dev Studio Claude
session only when its project and unique terminal/workspace association agree.
Reachability, session presence, and recent activity are separate signals. Status
events expire after 120 seconds; a reachable controller with an old event shows unknown
activity. The desk inspector lists observed status changes. No controller-to-machine message
route is animated without a corresponding communication event. The model label is
user supplied; this telemetry does not verify the controller's model version.

Local-resident observation follows the configured Hermes Ornith profile on each
machine and its Ollama endpoint. Host-side filtering exports only model identity,
runtime availability, activity, and timing metadata; prompts and generated text
stay on their source host. Observation does not submit inference requests or start
services. Floor-laptop activity requires evidence of work for that specific
profile, including its active turn while it uses tools. A shared gateway's total
work count, a reachable server, or a model loaded in memory is not sufficient.
If the configured server is unavailable or profile activity cannot be established,
the viewer shows unknown activity with a decorative sleeping pose. An unrelated
LM Studio model or an incomplete model download does not establish Ornith activity.

Access is restricted to loopback/Tailscale clients and an exact Host allowlist.
Cross-origin requests and arbitrary upstream URLs are rejected. There are no mutation
endpoints, public tunnels, browser credentials, runtime CDNs, or paid services.
The network access boundary matches the existing board's trusted tailnet; it is not
a multi-user authorization system. Agent activity can contain private project text.

## Build and validate

```sh
cd visualization
npm ci
npm run build
npm test
python3 -W error -m unittest discover -p 'test_*.py'
```

Use Python 3.9 or newer. Start `server.py` through the included launchd installer;
do not leave an unsupervised background Python process. The host must have both
existing board endpoints configured at the fixed addresses in `server.py`.

Blender rebuild instructions and geometry audit are in `blender/README.md`.
The GLB is loaded with [Three.js GLTFLoader](https://threejs.org/docs/pages/GLTFLoader)
and explored with [OrbitControls](https://threejs.org/docs/pages/OrbitControls).
All JavaScript, fonts, and assets are served locally.

## Scope

This is a separate worktree on `codex/live-3d-studio`. The runtime upgrade points the
existing Claude/Codex launchers and shared web service to this committed source.
The original source checkouts, existing agent processes, and Snap and Ride are preserved.
The authored decks contain an architect, main session, two workers, and JEV per
machine. Runtime stations extend this layout for additional discovered workspaces.
Machine addresses are explicit to avoid accidental network discovery or an open proxy.

The existing Claude runtime keeps its legacy `.studio` directory. Additional Codex
and mixed teams use `.studio/teams/<profile>`, distinct peer names, their own
worktrees and mailboxes, and an explicit runtime context in every agent process.
Supported Codex CLIs run with --no-daemon so each role retains its own identity
and signing seal. This does not change the sandbox, global hooks, or environment
policy, and no seal is written into command arguments or config files.
Repeated launcher clicks reuse only a fully verified matching team. An incomplete
or conflicting live workspace is preserved and reported instead of being replaced.
`macos/upgrade-runtime.py` prepares and applies a checked, backed-up launcher/CLI/web
upgrade without starting or stopping any process. The 3D launcher remains an observer.
See `VALIDATION.md` for the real-run evidence and remaining limitations.

## The Office

The current room is a Blender-authored cutaway loft with oak floors, low cubicles,
a coffee bar, lounge, plants, and a sleeping office cat. Each live session has a
deterministic human developer character with casual clothes and accessories,
including beanies and flipped-brim cycling caps. Livelier gestures, head turns,
and paper-plane reactions give each station personality without inventing work.
Work lamps and typing follow fresh working status. Idle developers take staggered
coffee and lounge breaks, walking through cubicle doorways and around furniture.
New work interrupts their break and sends them back to their own desk. Lamps
respond immediately, including while someone is walking home. Breaks are cosmetic
and never start, stop, or send work to an agent.

Paused motion and stale activity freeze outings in place; hidden providers release
their break spots. Labels and close-up views follow the walking person while real
hierarchy lines stay anchored to their station while paper planes track their hands.
Select someone and choose **Follow
avatar** to ride along; **Stop following** or any room preset releases the camera.
Pausing leaves a genuinely working
lamp steadily on; stale or unknown activity turns it off. controller has the same
activity lamp on its desk.

Two **Ornith 9B** residents have their own nooks beside the machine offices, separate
from the cloud-agent roster. Each has a camp cot, patchwork sleeping bag, pillow,
discarded sneakers, and a paperback. The resting pose includes gentle breathing,
sleepy twitches, and an occasional sock wiggle. During observed local-agent work,
the resident sits cross-legged on the floor and types on a small laptop; the
sleeping bag stays on the empty cot. Both the cot and floor workspace have reserved
navigation space so coffee trips avoid them.

Click a resident or their label to inspect the reported local model and activity.
The Ornith name is the room's character label; the model identity comes from the
local observer. **Motion** freezes breathing, typing, and other movement while
activity badges and the sleeping/floor-work pose still respond to fresh status.
Neither cosmetic motion nor a recorded route replay starts local inference or
changes any agent's work.

`public/office.glb` and `public/office-layout.json` are generated from
`blender/build_office.py`; `blender/office.blend` retains editable parts. The earlier
observatory assets remain available as source history. Existing Dock buttons open
the same shared room on both machines.


## Conversations and JEV’s desk routine

JEV periodically takes his cigar out, exhales soft expanding clouds, and folds a
sheet into a paper plane. These cosmetic actions yield to actual mail gestures;
pausing freezes the pose and stale data hides smoke.

An explicitly addressed, confirmed note flies between sender and recipient.
This represents who is speaking to whom: JEV still transports every Studio note
behind the scenes. Auto-routed, broadcast and escalated notes retain the two-leg
JEV handoff. Unknown, held or failed direct deliveries do not invent arrivals.
The controller status observer has no message-recipient evidence and produces no planes.

The “Who’s saying what” sidebar shows delivery in everyday language and offers
contextual explanations of technical terms. It preserves message wording rather
than guessing a summary. Saved originals come from bounded, read-only archive
lookups in each board’s own runtime; no signature fields are exported. Matching
requires sender, original addressee, preview, unique archive identity and a send
time within the router’s 600-second window. Router-shortened notes stay excerpts.
Missing, ambiguous or oversized originals remain explicitly marked excerpts.
Individual text is capped at 4,096 characters and each runtime’s saved-note map
at 192 KiB. Only the most recent matching attempt supplies full text.


Verified on 2026-10-28: 176 front-end tests, 74 board/router tests, 92 viewer
backend tests, and 145 shell assertions passed. All eight shell scripts passed
ShellCheck and macOS Bash syntax checks. The connected preview rendered JEV’s
cigar-pull/cloud routine and a recorded direct plane; its displayed frame rate
was 60 fps. Production recovered 13 saved Machine A notes and 45 Machine B notes, and
the browser displayed a complete 313-character note with its explanation.
Both boards refreshed after their committed update; both Herdr process IDs and
all 15 agent identity tuples were unchanged. Machine B fetched the same shared-room
assets as Machine A. Live requests remain read only; no test messages or model calls
were sent. Vite retains its pre-existing advisory about the main bundle size.


## Rugged office and hat fit

The office now includes stocked coffee shelving, pinned/taped notes, subtle
coffee rings and tabletop scuffs, tied-down cables, upholstery seams, a sofa
throw and rear-wall conduit. The editable Blender source retains 838 parts;
the GLB batches these into 19 materials and 70,156 triangles (4.99 MB). Layout
nodes, furniture footprints, desktop heights and owner foot contacts are unchanged.

`src/office-finishes.js` adds small deterministic wood-grain, fabric and masonry
maps at runtime. Maps are shared within each surface family and disposed when
the last owning material is disposed. Bump and roughness use separate channels;
authored maps, lamps and materials shared with non-UV geometry stay untouched.
Lighting is slightly less reflective. This pass adds no dynamic lights.

Folded beanies sit above eyebrows and glasses; the underlying hairline is trimmed
as well. Cycling caps and headphones remain mixed through the live roster, with
muted clothing, ribbed cuffs and restrained seams. Geometry tests check actual
face clearance through idle, typing, walking and mail poses.

Validated on 2026-10-28: all 182 frontend tests passed, including character contact,
navigation, pause/freshness and surface-ownership checks. The 145 shell assertions,
ShellCheck and Bash syntax checks passed for all eight scripts. Blender export
completed with UVs on all 19 material batches and no exported lights or cameras.
The connected browser preview showed clear beanie/eyewear separation, textured
desks, the new room details and approximately 60 FPS on this Mac. The production
build passed with the existing nonfatal main-bundle-size advisory.
