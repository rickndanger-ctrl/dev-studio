# Lessons

## Routing: preserve the reviewer's named delivery contract

Problem → The Linux suite found that a verified reviewer verdict no longer used
the architect's name as its delivery target.
Root cause → General pane-based routing also changed the established reviewer
relay path, while the end-to-end test still required named delivery.
Fix → Keep the live destination identity check, then deliver verified configured
reviewer relays by name. Test that missing destinations stay queued and unsigned
reviewer or ordinary worker messages retain their existing pane-based behavior.

## Recovery: optional readings must not stop message delivery

Problem → A slow memory probe crashed the board, leaving an unattended Studio
without a useful status display.
Root cause → A subprocess timeout escaped the display code; a failed reading
was also indistinguishable from zero available memory.
Fix → Bound both memory commands, validate their replies, display unknown on
failure, and supervise board and router processes. Test failure followed by a
successful refresh and a child process restart.

## Recovery: a pane is stronger evidence than a missing name

Problem → Lost Herdr names blocked dispatch and made a restored team look dead.
Root cause → Team liveness depended on names that Herdr may forget, while a
resume command can fail after Studio has finished opening the workspace.
Fix → Reconcile names against scoped pane identities, preserve uncertain live
work, and check failed native resumes after attachment before starting the
saved role afresh. Never guess between matching panes.

## Recovery: fixtures must use the installed tool's actual error

Problem → A passing recovery fixture initially used the wrong missing-session
message and would not have matched the installed Codex error.
Root cause → The test copied recalled wording before checking the installed CLI.
Fix → Verify the actual error text and API shape, then test that message with the
saved provider and session reference, including a terminal without command echo.

Mistakes Claude made while working with the owner of this studio, and the rule that
prevents each one. **Claude reads this file at the start of every session, before doing
anything else.**

---

## 2026-10-27 — Dismissed a tool the owner actually uses
**What happened:** While fact-checking a tweet about Claude Code cross-session messaging,
Claude called "JEV" filler "mixed in to sound official," because it was not in
Anthropic's docs. JEV is a real, popular model router (jev-router, Clef, Layla), and the
owner uses it in other apps.

**Rule:** "Not in the official docs" does not mean "not real." Before calling something
hype, search the wider web. When the owner names a tool, assume they know it and look it up.

## 2026-10-27 — Shipped a script that crashed on the Mac's bash 3.2
**What happened:** The Dock app failed on first launch with "syntax error near unexpected
token `('". The AppleScript project picker was a heredoc inside `$( ... )`, and its
apostrophes ("Let's go", "AppleScript's") confuse bash 3.2's parser. Tests only ran on
Linux bash 5, so they passed.

**Rule:** Never put heredocs, `case` statements, or comments with apostrophes inside
`$( ... )`. Put AppleScript in its own `.applescript` file. Every script must pass
`/bin/bash -n` on a real Mac (CI does this on `macos-latest`) before it ships.

## 2026-10-27 — Asked too many questions before building
**What happened:** Claude asked several setup questions in a row (terminal app, RAM,
machine split) instead of picking sensible defaults and building.

**Rule:** The owner is the creative lead, not the technician. Pick safe defaults, build,
and say which defaults were chosen. Ask only when the answer truly changes the result.

## 2026-10-27 — Built against Herdr's docs, not Herdr
**What happened:** Two things the docs left vague were wrong on the real `herdr 0.9.3`:
`pane split --ratio` is the share the *original* pane keeps (0.25 left the architect with a
quarter of the screen), and `agent list` reports `agent_status`, with no `name` until the
agent is named with `agent rename` — so the dashboard would have shown "waiting for agents"
forever. The mock copied the docs, so 28 tests passed.

**Rule:** Before trusting a CLI's JSON shape, run the real command once and paste its
actual reply into the mock, with the date. Verify ratio-style arguments with a throwaway
workspace and `pane layout` instead of assuming which side they apply to.

## 2026-10-27 — The window opened on the wrong Mac, and the board measured the wrong terminal
**What happened:** Three real-run surprises. (1) `osascript … do script` put the studio in a
tab of the owner's minimized OMAC window, and "resize front window" shrank *his* window, not
ours. (2) The Herdr TUI remembers the saved SSH machine it showed last
(`~/.local/state/herdr/client`), so every new client opened on Mini 2's workspace, even in the
studio's own `--session`. (3) The dashboard read its size with `$(tput cols)`, whose stdout is
a pipe, so it always got 80x24 and wrapped inside a 44x5 pane.

**Rule:** Size the tab `do script` returns, never "front window". Give the studio's client its
own `XDG_STATE_HOME` so no saved machine can steal the view; keep the server on the normal
environment. Measure a terminal with `stty size </dev/tty`, every frame. And confirm a window
with a screenshot of the window (the pane's text read looked fine while the user would have
seen another Mac).

## 2026-10-27 — A test run sent fake teammate messages into the live studio
**What happened:** Running `test/run.sh` from the repo folder leaked three fixture messages
("the user schema changed to UUID", "blocked on the api key", "thanks") into the real
`.studio` mailbox. `studio send` finds its project from the folder it runs in, and the test
called it from the repo, not from the throwaway fixture project. The live router delivered
them to the real main session as if teammates had written them.

**Rule:** Any test that calls `studio send`, `ask` or the router must run from inside the
fixture project (`cd "$PROJECT"`), never the real repo. After a test run, check the real
`.studio/mail` for new files. A relay from a name that is not on this team (`omac-*`) is a
fixture leak: ignore it and say so.

## 2026-10-27 — A test sent messages to the live team, and a commit landed red
**What happened:** `studio send` found the mailbox by walking up from the current folder;
the test ran from the repo, which also had a live `.studio`, so two test notes were delivered
to the real agents. Separately, the commit chain read grep's exit status (`test | grep FAIL`)
instead of the test's, so the commit went in with four failures (lesson 53 again, in a new
sibling). And a per-agent secret map built inside `$( )` was silently empty, because the
assignment happened in a subshell.

**Rule:** tests `cd` into their own project before any command that resolves state from the
working directory. Gate a commit on the test's exit code captured on the very next line, never
on a pipe. Never mutate a variable inside `$( )`; set it in the parent and pass it down.

## 2026-10-27 — The board "went crazy": it scrolled two lines a second
**What happened:** In an OMAC tile the board duplicated its header endlessly. I suspected the
terminal size, autowrap, wide characters — all wrong. A pty capture showed the truth in one
look: Python 3.15 prints a DeprecationWarning for `os.path.commonprefix` to stderr on every
frame, and those two lines scrolled the pane each second.

**Rule:** a full-screen TUI owns its terminal: silence warnings and send stderr to a file, and
test it with `python3 -W error`. When a screen misbehaves, capture the raw bytes on a pty of the
same size before theorising about the emulator.

## 2026-10-27 — The studio died every time the Dock started Herdr, and a restart lost the agents' names
**What happened:** `studio up` started the Herdr server with `nohup … &` from inside the Dock
app's launcher; when the launcher exited a second later macOS reaped its children and the
server with them (the log showed a clean shutdown two seconds after start). Separately, a Herdr
restart restores the space and resumes Claude sessions, but not the names the studio gave them,
so the router could no longer address anyone and the board showed nothing.

**Rule:** anything that must outlive its launcher runs under launchd with KeepAlive, never as a
background child. After a restore, treat a space whose team is not live (architect not a named
agent) as dead and rebuild it. Test both with a real `kill -9`.

## 2026-10-27 — A deploy by rsync --delete would have erased the team's own commits
**What happened:** Mini 2 was kept in sync with `rsync -a --delete` of this repo from Mini 1.
Meanwhile the studio's own team on Mini 2 committed and pushed real work into this repo
(`examples/camera-motion`, a license). One more rsync would have deleted it. Caught only
because `git log -1` on Mini 2 showed a commit that was not mine.

**Rule:** a folder that is a git repo on another machine is updated with `git pull`, never by
copying a tree over it. Before any copy-deploy, check `git log -1` and `git status` on the
target. And brace variables before a colon in zsh (`${ws}:t2`): `$ws:t2` is a history modifier.

## 2026-12-05 — Running the test suite shut down the live studio
**What happened:** `test/run.sh` mocked herdr and stubbed claude and codex, but not `launchctl`.
`studio stop` and the web view call `launchctl bootout` for real, and launchd belongs to the user,
not to the throwaway HOME the test uses. Starting the suite booted out the real herdr job, and the
live studio went down 36 seconds later. I ran the suite without first checking what it could reach.

**Rule:** before running a test suite for the first time on a machine with a live studio, list
every command the code can reach that acts outside the sandbox (launchctl, osascript, open, pkill,
sounds, brew) and put a logging stub for each first on PATH. Absolute paths skip PATH stubs, so
grep for those too. The suite now fails if a stub is not first on PATH or if `studio stop` does not
reach the stub.

## 2026-10-28 — "Delivered" to a Codex worker that could not read it
**What happened:** The router logged the architect's review request to the Codex worker as
`delivered`, and the team waited on it for a long time. The worker's pane showed why: a Codex
account pop-up ("Set up Advanced Account Security… esc to dismiss") had the focus, so the typed
request never reached the prompt. Before that restart, the same worker had exited over its sandbox
flag. Both times the team was waiting on a worker that could not answer.

**Rule:** `delivered` means typed, not read. When a teammate is silent past its usual time, read its
pane (`herdr pane read <pane>`) before waiting longer. A pop-up that says "esc to dismiss" may be
dismissed; an account or security setup is the owner's decision: never complete it for him.

## 2026-10-29 — A fire-and-forget child wrote test data into the real state folder
**What happened:** The placement hook started `bin/place` in the background so dispatch and localq never
wait. Tests passed, but the real `state/placement/decisions.jsonl` filled with 62 fixture rows: the detached
child outlived the test, the test deleted its temp config, and the child fell back to the default config and
the real state folder. A second copy of the same leak came from a test-started viewer's report loop.

**Rule:** a detached child gets everything it needs as a snapshot at launch (config, absolute state dir),
never a path to a temp file the parent may delete. `test/ci.sh` fails if anything under the real state
folder is created or changed during a run.
