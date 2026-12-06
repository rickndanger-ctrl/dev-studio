# Validation evidence

Observed on 2026-10-27 in America/Los_Angeles. This supersedes the earlier
observer-only check: Claude and Codex now run concurrently on both machines, and controller
activity is connected. Counts and statuses can change.

## Installed source and isolation

Both machines use their separate $HOME/Projects/dev-studio-3d
checkout on codex/live-3d-studio. Runtime changes are recorded in 76432de,
0c9c8e5, and e6c5780; the final camera changes accompany this record.
Original source checkouts and Snap and Ride were not modified.

| Machine | Team | Workspace | Agents | Agent panes |
| --- | --- | --- | --- | --- |
| Machine A | Claude | wB | 4 | wB:p2, p3, p4, p5 |
| Machine A | Codex | wD | 3 | wD:p1, p3, p4 |
| Machine B | Claude | wA | 4 | wA:p2, p3, p4, p5 |
| Machine B | Codex | wB | 4 | wB:p1, p3, p4, p5 |

Claude keeps ~/DevStudio/.studio. Codex uses ~/DevStudio/.studio/teams/codex,
studio-codex-* peer names, and ~/DevStudio/.studio/worktrees/codex with nested
worker worktrees. Real Herdr process directories, providers, workspaces, and
pane identities were compared on both machines. First-team metadata was preserved.

Machine A's existing memory budget allowed one additional Codex worker; Machine B has two.
The budget was not overridden. The viewer reports 15 actual agents.

## Live identity and message verification

The operator explicitly approved trusting ~/DevStudio on both machines. All seven
new Codex roles loaded their instructions. New/changed global hooks were not
trusted; their optional warnings remain. Existing sandboxes were preserved.

An initial real readiness exchange exposed unsigned messages. Both command tools
reported all Studio variables absent: Codex 0.164's shared background server had
not inherited each Herdr pane's environment. A short-lived direct-server probe
confirmed default command tools retain synthetic Studio variables without model calls.

After committing the fix, only the new Codex CLI processes were relaunched in
their existing panes with --no-daemon. Herdr, original Claude agents, pane shells,
and per-agent seals were preserved. No seal value was printed, put into argv, or
saved to a file. Both real main sessions then reported the required variables
present. Every new Codex role produced a real, verified JEV routing record.

At approximately 16:59 PDT:

| Machine | Direction | Message ID | Effective decision | Result |
| --- | --- | --- | --- | --- |
| Machine A | Codex main → architect | ba7a1ce8 | forward | Verified and delivered |
| Machine A | Codex architect → main | 58b643e1 | forward | Verified and delivered |
| Machine B | Codex main → architect | 09156a62 | forward | Verified and delivered |
| Machine B | Codex architect → main | 6515f9d8 | forward | Verified and delivered |

All seven senders passed signature verification. JEV classified the three short
worker-ready notes as noise and dropped them; these are not claimed as deliveries.
The seven judgments used the actual JEV backend (about 187–275 ms).
Matching delivery records confirm the four main/architect transmissions above.

No Codex sender or recipient appeared in either Claude router log during this
verification. Codex router health counts its own roster: Machine A 3/3, Machine B 4/4.
Use the effective decision field, not the model's raw action field, which can
differ after explicit-recipient rules.

Repeated studio up --claude --no-attach and studio up --codex --no-attach calls on
both machines reused the existing teams. Workspace IDs and SHA-256 hashes of both
teams' team.json and peers.json remained unchanged.

## Live room and terminal checks

The room at http://127.0.0.1:8791 and http://100.64.0.2:8791 receives four
separate team feeds and two fresh provider inventories. A read-only check executed
on Machine B reached Machine A JSON and SSE endpoints with HTTP 200; both responses
contained four bound teams and 15 agents with routing and terminal access.

Browser checks observed:

- All agents: 15; Codex filter: 7/15; Claude filter: 8/15.
- Separate Codex architect/main labels and independent JEV cores.
- Machine B Codex main's terminal inspector showing its actual readiness exchange.
- Exact-pane replies from both the board API and room proxy.
- All four decks and controller inside settled Overview and Top views at 1280×720.
- Fitted-view label prioritization, retaining selected/hovered targets.
- No browser error or warning entries in the inspected current page session.
- A delivered Codex ACK inspector showed Sender signature: Verified; replay showed
  its recorded timestamp and path without sending another message.

An empty recent terminal history was reproduced against a visible Codex prompt.
The board now makes one bounded visible-screen fallback on the same exact pane
after stripping terminal escapes. Later live reads were nonempty; the final check
did not recreate the initial blank condition. Regression tests cover the fallback
and prohibit a fallback by name.

## controller

The existing authenticated controller node at 100.64.0.1:5182 is observed through
GET /api/node?seen=0. Credentials remain server-side in their existing location.
No controller SSH authentication or account configuration was changed.

The room observed the current Dev Studio session/window, the task title
“Dev studio across three machines,” and real Working, Finished, and attention
transitions. The source correlates a current process/window with available status
hooks. Session presence and activity remain separate: events older than 120 seconds
become unknown even while the machine remains reachable.

“Controller” is the operator's supplied label; telemetry does not verify that
model version. No controller-to-machine traffic is invented from a heartbeat or title.

## Launchers and supervision

Existing Claude/Codex app entrypoints and the global studio command point to the
committed feature checkout. Checked upgrade plans and atomic backups are under
~/.dev-studio/upgrades/runtime-76432de/ on both machines.

The installed Dev Studio 3D.app was opened through Finder from a stopped viewer
state. It started the viewer successfully while preserving Herdr. Its repeat-click
logic preserves existing jobs. The 3D launcher starts installed services and opens
the observer; it does not rebuild a team. Machine A has exactly one Dev Studio 3D
Dock entry. The shared room is reached from other devices through its Tailscale URL.

| Machine | Service | PID after live message checks |
| --- | --- | --- |
| Machine A | dev.studio.herdr | 57202 (original) |
| Machine A | dev.studio.web | 43921 |
| Machine A | dev.studio.3d | 19000 |
| Machine B | dev.studio.herdr | 39019 (original) |
| Machine B | dev.studio.web | 99948 |

All listed services reported running. New Codex routers remain under their Bash
supervisors in Herdr. Replacement child PIDs and newer health events verified reloads.

## Automated validation

Final source passed 324 distinct assertions/tests:

| Suite | Result |
| --- | --- |
| test/run.sh shell integration assertions | 145 passed, 0 failed |
| test/test_*.py | 61 passed |
| visualization/test_*.py | 71 passed |
| visualization/test/*.test.js | 38 passed |
| visualization/launcher/test_*.py | 9 passed |

The 21 runtime and 4 team-status tests invoked by test/run.sh are already included
in the 61-test row, so they are not counted twice. Python suites passed with warnings
treated as errors. All eight shell scripts passed ShellCheck and the Mac's
/bin/bash -n. git diff --check passed.

The production Vite build passed. The single JavaScript bundle is approximately
711 kB before gzip (183 kB compressed), producing a nonfatal chunk-size advisory.
After testing, both live runtime logs on each machine contained zero foreign/fixture
senders in the inspected 15-minute window.

Current asset: index-Cw-wbqBT.js. JavaScript, fonts, and Blender assets are local.
The observer makes no paid-model requests.

## Machine B Dock installation follow-up

The shared-viewer launcher change was committed as fe71377 before installation.
Machine B now has ~/Applications/Dev Studio 3D.app configured to open the same room
at http://100.64.0.2:8791/. It verifies its local supervised Herdr and board,
then checks the shared room. It does not install a second viewer service.

Real Screen Sharing checks opened the app through Finder at 17:27:51 PDT and
through its new orange Dock button at 17:28:24. Both launch records succeeded,
with no failures and both local services already running. Safari visibly rendered
15 agents, four team decks, the controller, and “Both machines connected.”
Machine B's network check returned HTTP 200 with four online, fresh teams and snapshot
ages of 1.4–2.0 seconds.

All eight Machine B agent name/pane/workspace/provider identities matched the saved
pre-install inventory. Herdr PID 39019 and board PID 99948 remained unchanged.
The live Dock preferences contain exactly one Dev Studio 3D entry at the installed
app path, with all 40 previous entry GUIDs preserved in their original order.
There is no local dev.studio.3d job or LaunchAgent plist on Machine B.

Validation for this follow-up: 14 launcher tests passed with warnings treated as
errors (five added), 145 shell assertions passed with zero failures, and all eight
shell scripts passed ShellCheck and Mac Bash syntax checks. The shell run also
passed its 21 runtime and four team-status tests. Independent review found no
blocking issue. Unchanged 3D rendering and backend suites retain the earlier
record above; they were not rerun for this launcher-only follow-up.

## Live animation upgrade

Commits dd90244 and f697db8 add articulated characters, compact consoles,
status-driven gestures, brighter observed-route trails, JEV movement, and
Calm/Lively/Charged intensity. The final asset is index-B7VnWGNK.js. Both source
checkouts contain the changes; both machines returned HTTP 200 for the shared HTML
and JavaScript. Assets were activated after committing, with index.html replaced
last and previous assets retained. No service was restarted.

Validation: all 56 frontend tests passed (11 character, seven route-effect, and
38 existing camera/telemetry tests), Vite production build passed, 145 shell
assertions passed, and all eight shell scripts passed ShellCheck and Mac Bash
syntax checks. Independent review checked freshness, confirmed-delivery rules,
instance-buffer cleanup, and animation lifecycle. The existing nonfatal bundle
size advisory remains: about 720 kB JavaScript, 187 kB compressed.

The real room displayed four fresh team feeds and 15 agents. During the final
check all agents were idle/finished, so productive typing and attention poses
were verified by state-driven character tests; no dummy work was sent to make
the room look busy. Browser checks exercised character close-up, Charged mode,
pause/resume, recorded-route replay, and the Codex filter (7/15, then all 15).
Two normal-viewport paused screenshots were byte-identical while the connection
remained live. The toolbar fit at 1280px and the normal 319px panel width.
The inspected page session reported no browser errors or warnings.

Machine A Herdr/board/viewer PIDs remain 57202/43921/19000. Machine B Herdr/board PIDs
remain 39019/99948, with no duplicate viewer service. New animation affects the
observer only; it makes no model calls or agent commands.


## Cozy office and paper interface

On 2026-10-27 the room was replaced with a Blender-authored cutaway loft: oak
flooring, cubicles, brick/window wall, coffee bar, lounge, plants, sleeping cat,
and a controller desk. The GLB has 60,580 triangles in 17 material batches;
its editable office.blend keeps the authored parts. New office assets are separate
from the preserved earlier observatory assets.

Actual session identities receive deterministic human developer characters with
beanies, headphones, glasses, hoodies and desk props. Each cubicle has 53 meshes.
Task lamps have a warm emissive rim and desk pool, lit only for fresh working
status. Paused animation preserves steady work lamps; stale or idle status turns
them off. The controller lamp uses its separate observed controller status.

The operator's requested floating headline and its entire caption block are gone.
All controls use cream paper cards, sage buttons and warm labels. The inspector
starts closed to give the room more space; selecting an agent or opening the
notebook makes it available. The provider-filter/journal-selection corner found
in review was fixed and exercised in the real browser.

Observed in the local live preview: both machines connected, four feeds, 15 agents;
Machine B Claude workers entered real Working states, with a task lamp/typing pose
visibly checked on worker-2. No dummy work or messages were sent. The preview
reported about 60 fps at 1280x720 with the full room (1,655 render calls including
shadows/effects). This is a local browser observation, not a hardware benchmark
for Machine B. No warning/error entries appeared in the inspected browser log.

UI checks covered Overview, Top view, close inspection, Claude/Codex filters,
notebook open/close, pause/resume and disabled intensity while paused. At 319px,
the toolbar measured 295px and the notebook 280px; 390px layout was also visually
inspected. The temporary viewport override was reset. The removed caption was
confirmed absent from the DOM.

Final automated checks: 60 frontend tests passed, including 4,800 hand/contact
samples through entering work and steady typing; Vite production build passed;
145 shell assertions passed; all 8 scripts passed ShellCheck and Mac Bash syntax.
The shell suite also passed 21 runtime and 4 team-status tests. Static review caught
and repaired floor z-fighting, authored color-space mismatch and wrist/desk
intersections before release. Lessons were logged. The existing nonfatal bundle
size advisory remains (~734kB JavaScript,191kB gzip).

Staged production JavaScript: /assets/index-CUZAWKD9.js. Production activation and remote checks
are recorded below after deployment.


Office release activation: committed as 3f0ba68, then activated new assets with
index.html replaced last and previous assets retained. Machine B was fast-forwarded
to the same source. Both machines fetched the new HTML, JavaScript, office GLB
and layout with HTTP 200 and matching hashes. The room reported four fresh team
feeds and 15 agents; all original agent identity/pane/provider tuples matched the
saved baseline. Herdr/web/viewer PIDs remained unchanged on both machines.

The production browser loaded index-CUZAWKD9.js, displayed both machines connected,
and opened a real Machine B Haiku 2 inspector in Working state. The final office was
captured from the production page. The headline/caption block is absent. The
supervised temporary preview service was removed after validation. Existing Dock
launchers continue to open the shared room and need no reinstall.


## Coffee breaks and roaming developers

On 2026-10-27 idle/finished developers gained deterministic, staggered outings to
the coffee counter and lounge. The avatar separates from its fixed workstation,
stands, walks, sips coffee, gestures, carries the cup home, and sits down. Work or
attention interrupts the outing and uses a faster return. The work lamp responds
immediately even while its avatar is away. No agent command or model call is sent.

Cubicles now have a real left doorway; satellite columns/rows are spaced at
4.0/3.7 metres. Navigation covers 22 authored fixtures, current cubicles and JEV
cabinets with 0.43m body clearance. Four outings reserve unique destinations;
ready developers remain queued fairly. Paused/stale/unknown outings freeze, hidden
providers release reservations offscreen, and removed identities are pruned.
Furniture avoidance is covered; avatars do not actively dodge other walkers.

Labels, click targets and close-up cameras move with the person. The new Follow
avatar control tracks their movement and releases on room presets, another
selection, message inspection, journal, filtering away the person, or fly mode.
Real communication paths remain at their permanent desk anchors.

Validation: 81 frontend tests passed and the production build completed. The
real 15-developer navigation simulation runs 180s idle plus 60s working: all agents
take a break, both destinations are used, all intermediate movement samples stay
clear of furniture/other stations, speed is bounded, and every agent returns to
its own desk. The combined navigation/character test covers standing turns,
coffee, work interruption and sitting with no hand/desk intersections; 4,800
existing typing contact samples and 400 doorway samples also pass. ShellCheck
and Mac Bash syntax passed for all 8 scripts; the shell suite passed 145 assertions
plus 21 runtime and 4 team-status tests.

The live preview showed four feeds and 15 real agents, with coffee and lounge
outings alongside genuinely working agents. Close views verified the cup,
walking pose and tracking camera. Pause kept every avatar activity and label
position unchanged while telemetry remained connected; full screenshot bytes
differed as live interface content continued updating. Resume and the Claude/all
filters were exercised; filtering away the followed Codex avatar closed its
inspector and stopped following. The removed floating caption remains absent.
The local 1280x720 preview reported 60–61 fps (about 1,732 render calls); this is not
a Machine B hardware benchmark. No browser warning/error entries were observed.

Review caught and fixed inter-frame corner cutting, unfair retry scheduling,
standing/sitting hand clearance, and following that persisted into a message
selection. Lessons were recorded. The existing nonfatal bundle-size advisory
remains (~747 kB JavaScript,197 kB gzip). Staged script: assets/index-Ev2dscRC.js.
Production activation and cross-machine evidence follow below.

Release activation: committed as 3655a0b, then installed the new JavaScript/CSS
with index.html replaced last and prior assets retained. Machine B source was
fast-forwarded to the same commit. Both machines fetched the HTML and both new
assets with HTTP 200 and identical SHA-256 values; API showed four team feeds,
15 agents and both machines online/non-stale. All saved agent identity, pane,
workspace and provider tuples were unchanged. Machine A Herdr/board/viewer PIDs
remain 57202/43921/19000; Machine B Herdr/board remain 39019/99948. No service restart
or launcher replacement was required.

Production browser loaded index-Ev2dscRC.js, showed live coffee/walking/returning
activity, and retained all 15 agents. The production tracking camera followed a
real Codex avatar back to its desk. Browser warning/error log was empty. The
compact 319px layout had a 295px toolbar and no horizontal document overflow;
viewport was reset afterward. The supervised temporary preview job was removed.
controller stayed reachable; its activity remained explicitly unknown whenever its
separate observed-status hook was stale.


## Paper-plane office, local residents and the owner desk

On 2026-10-28 the room gained flipped-brim caps; a seated, tie-dye JEV with long
locs, an unbanded brown cigar and soft smoke clouds; hand-to-hand paper-plane
routes; Ornith cot/floor-laptop residents; paired MoYu/GAN 16 lounge races; and
Richard’s feet-up front-desk avatar. The owner defaults to the supplied photo’s
plaid jacket and sunglasses and can switch to the Dude outfit. No photograph or
photo metadata is stored in the application. Labels are smaller, above-left of
animated heads, clipped to the usable scene and prioritized in orbit views.

Frontend validation: 142 tests pass. The production build succeeds with the
existing nonfatal large-bundle advisory. Coverage includes late delivery handoff
deadlines, moving recipients, low-frame-rate visual clocks, stale/replay
boundaries, paused smoke/cube/owner motion, cube resolution and fair outcomes,
work/attention interruption, texture cleanup, and authored furniture navigation.
The owner’s six tests include 2,080 shoe samples across both outfits and raycasts
against the actual GLB desk/chair. All 92 Python tests pass with warnings as errors;
ShellCheck and Mac Bash syntax pass for all 8 scripts, and test/run.sh passes
145 assertions plus its 21 runtime and 4 team-status tests.

A read-only integration review also exercised authored-room breaks, contests,
mail priority, exact paused cube matrices and immediate return to a lit work desk.
Preview rendering verified both owner outfits, the plain cigar and cloud smoke,
smaller selected labels, and actual fresh idle Claude/Codex visitors racing in
the lounge. Both inbound and confirmed outbound plane legs were captured from
a recorded route replay; no message was sent. A separate explicitly simulated
resident preview verified the floor-laptop pose and work/idle changes while
paused, then its temporary files were removed. The local preview reported 60 fps;
this is not a physical Machine B graphics benchmark.

Backend observer commit 54aa889 was committed and synchronized to both machines
before activation. It reads the configured Hermes Ornith profiles and Ollama
availability, requires an exact live-profile turn lease plus authoritative
session evidence for work, rejects model overrides and bounds child-process
cleanup. The two real configured Ollama endpoints were offline during validation.
Consequently both residents report unknown activity/runtime offline; their
working poses and positive observer paths are fixture-tested, not verified
through live local inference. No local runtime was started or model downloaded.

Release activation and final connected-browser evidence follow below.

Release c417d62 is active. Machine B fast-forwarded to the same source commit. The
new assets were installed atomically with index.html last and old hashed files
retained. Only dev.studio.3d restarted (PID 89529); Machine A Herdr/board remained
57202/43921 and Machine B remained 39019/99948. All 15 saved agent identity, workspace,
pane and provider tuples matched after release. Both machines stayed online and
fresh with four team feeds; controller reachability, session and status were observed.

Machine A loopback and Machine B’s shared-room URL both returned HTTP 200 and identical
SHA-256 hashes for index-Dgqtno2e.js and index-Bhb-wmYN.css. Machine B’s installed
Dev Studio 3D launcher still uses shared mode and http://100.64.0.2:8791/.
The production browser loaded the new hash, showed both machines connected and 15
agents, switched both wardrobe options, and rendered JEV’s unbanded cigar/cloud
puffs. Live lounge telemetry showed paired MoYu/GAN 16 race and outcome states;
the earlier combined scene tests cover exact pause and interruption behavior.
No warning/error console entries were observed after the production navigation.
The final photo outfit and JEV close-ups were saved as screenshot artifacts.

Both supervised preview jobs were booted out and confirmed absent in a fresh
check; ports 8792/8793 were closed. No Herdr team, paid-model session, local model
runtime, or Dock launcher was restarted or replaced.


## iPhone Home Screen app

On 2026-10-28 release 83344ca added The Office manifest, Apple standalone metadata,
and opaque 180/192/512px desk icons using the existing office brand artwork.
The viewer explicitly serves application/manifest+json and retains the same
private Tailscale URL, Host/Origin restrictions and no-store policy. No service
worker or offline agent-data cache was added.

Build succeeded. All 35 server tests passed with warnings as errors; ShellCheck
and Mac Bash syntax passed for all 8 scripts; test/run.sh passed 145 assertions
plus its embedded 21 runtime and 4 team-status tests. Manifest and all PNGs returned
HTTP 200 with correct content types/dimensions. Machine B fetched the same standalone
manifest from the shared room. All 15 saved agent identity tuples were unchanged.
Source was committed and synchronized to Machine B before the viewer-only restart.

Actual device verification used the existing iPhone Mirroring connection to the
owner’s iPhone 17 Pro. Safari opened the private room. Add to Home Screen displayed
the supplied icon and The Office name with Open as Web App enabled; Add completed.
The installed app was then launched by its exact name from iPhone app search.
It opened without Safari’s address bar, rendered the live room with four feeds
and both inventories, and responded to the Break room camera button. A screenshot
of the running standalone app was saved as iphone-office-installed.jpg.
