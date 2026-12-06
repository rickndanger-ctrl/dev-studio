# Recovery defaults

Studio checks its saved team against Herdr when opening a team, displaying its
status, and refreshing the board or router. When Herdr loses an agent's name,
Studio restores it only when the roster and live pane identify the same agent.
An ambiguous match or failed inventory read leaves the pane alone. Opening a
workspace must not erase a live team just because its names disappeared.

Memory readings are optional. A timeout, failed command or malformed reply
displays `unknown`; the next refresh tries again. The board and router run under
restart loops so a failed Python process does not silently stop the service.

Every Studio Codex launch uses `-c check_for_update_on_startup=false`, including
the reviewer. This changes only that launch; it does not edit the user's global
Codex configuration. The setting and its early return before the update popup
were checked in every upstream release tag from 0.166.0 through 0.174.0. See the
[0.166.0 implementation](https://github.com/openai/codex/blob/rust-v0.166.0/codex-rs/tui/src/updates.rs)
and [0.174.0 implementation](https://github.com/openai/codex/blob/rust-v0.174.0/codex-rs/tui/src/updates.rs).

Herdr can attempt to resume Codex after a client attaches. If the saved session
no longer exists, recovery must confirm that the exact saved agent pane has
returned to a shell before starting a fresh agent with its role brief. A running
agent, uncertain process information or an unrelated terminal error is not a
reason to replace a session.

Herdr sends recovery commands through the confirmed shell. Its API cannot
atomically detect an unfinished line being typed there; automatic recovery is
therefore limited to the recorded failed agent and service panes.

Run the checks before publishing:

```sh
/bin/bash test/run.sh
RE_STUDIO_CI_NO_SHOT=1 /bin/bash control/test/ci.sh
/bin/bash control/test/privacy.sh .
```

The existing test workflow also runs on feature branch pushes, allowing the full
macOS checks to finish before a pull request is opened. Tests use disposable
projects and fake agents; they must not restart a real Studio team.
