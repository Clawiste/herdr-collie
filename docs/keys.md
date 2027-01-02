# Keys and commands

Press `?` in the panel, or click it at the bottom right, for all keys. A click on a key in that list does what the key does.

## Keys in the panel

These work while the panel has the keyboard. Each is also a command, `collie.<name>`, which you can bind in `keys.json`. Herdr looks in
the `mod:collie` section while the panel has the keyboard:

```json
{ "mod:collie": { "cmd-k": "collie.clear" } }
```

Now `cmd-k` clears the log, and `c` still does too. In the `global` section a command works from anywhere, as long as a panel is on
screen. With several panels, one that runs, stops or opens something, or that opens a list, acts only in the panel you used last. One
that only moves or filters, such as `collie.next`, acts in all of them.

| Command                   | Default keys    | Does                                                                          |
| ------------------------- | --------------- | ----------------------------------------------------------------------------- |
| `collie.quit`             | `q`             | Close the panel; the runs go on                                               |
| `collie.help`             | `?` `shift-/`   | Show or hide all keys                                                         |
| `collie.sidebar`          | `z`             | Hide or show the running list; below the log it folds to one line             |
| `collie.run`              | `r` `shift-r`   | Run, build or restart the target; in the tests, see below                     |
| `collie.failed`           | `shift-f`       | Run the failed tests again                                                    |
| `collie.stop`             | `s`             | Stop the run                                                                  |
| `collie.open`             | `o`             | Open its port in the browser, or its simulator                                |
| `collie.terminal`         | `a`             | Go to the terminal that started it                                            |
| `collie.report`           | `t`             | Switch between the target's tests and the log                                 |
| `collie.problems`         | `p`             | Show the problems of this worktree, or go back                                |
| `collie.next-block`       | `tab`           | Next part of the panel: the running list or the log, tests or problems        |
| `collie.previous-block`   | `shift-tab`     | Previous part                                                                 |
| `collie.targets`          | `1`             | Choose one of this folder's targets in a list                                 |
| `collie.pin`              | `shift-p`       | Pin the target, or unpin it                                                   |
| `collie.tests`            | `2`             | The tests of the target on show, beside its log                               |
| `collie.history`          | `3`             | Open or fold the recent runs, those of this repository that ended             |
| `collie.dibs`             | `4`             | Next dib in the running list: a port, simulator, device or database           |
| `collie.next`             | `j` `down`      | Next row                                                                      |
| `collie.previous`         | `k` `up`        | Previous row                                                                  |
| `collie.next-section`     | `right`         | Next section; in the tests and the problems, unfold                           |
| `collie.previous-section` | `left`          | Previous section; in the tests and the problems, fold                         |
| `collie.mark-test`        | `space`         | Mark a test or a group, to run only the marked ones                           |
| `collie.device`           | `d`             | Pick the simulator                                                            |
| `collie.runtime`          | `i`             | Pick the iOS runtime, or a physical device                                    |
| `collie.head`             | `h`             | Show the simulator's window on the next run, or not                           |
| `collie.only-new`         | `b`             | Show only the problems that this branch added, or all                         |
| `collie.next-kind`        | `w`             | Next kind of problem: errors, warnings, lint, TODOs                           |
| `collie.rescan`           | `u`             | Look for TODOs again                                                          |
| `collie.enter`            | `enter`         | Open or fold the row; on a problem, open the editor at its line               |
| `collie.back`             | `escape`        | Close what is open, else go to the running list; in the tests, unmark all     |
| `collie.start-of-log`     | `g` `home`      | Go to the top of the log                                                      |
| `collie.end-of-log`       | `shift-g` `end` | Go to the end of the log and follow it                                        |
| `collie.page-up`          | `pageup`        | A page up                                                                     |
| `collie.page-down`        | `pagedown`      | A page down                                                                   |
| `collie.older-match`      | `n`             | Next older line that the search finds                                         |
| `collie.newer-match`      | `shift-n`       | Next newer one                                                                |
| `collie.older-mark`       | `[`             | Next older mark                                                               |
| `collie.newer-mark`       | `]`             | Next newer one                                                                |
| `collie.filter`           | `f`             | Show only the lines with this text; `level=warn` and `source=stderr` work too |
| `collie.search`           | `/`             | Find text and keep the other lines                                            |
| `collie.metadata`         | `v`             | Pick what stands under the lines: time, level, source, pid                    |
| `collie.fold-all`         | `e`             | Unfold every long record, or fold them all                                    |
| `collie.mark`             | `m`             | Put a mark with the time into the log                                         |
| `collie.clear`            | `c`             | Clear the view; collie keeps the lines                                        |
| `collie.copy`             | `cmd-c`         | Copy the selected text, else the chosen record, problem or failure            |

- `q` closes the panel, and your runs go on. With two or more Collie panes in one tab it closes none, and names Herdr's key for closing
  the focused pane. Over the window, `esc` closes only what is open in the panel, such as a list; the panel itself closes with `q`, its
  ×, or `cmd-j` again. In the [right-hand panel](right-hand-panel.md), `q` closes that panel.
- `1`, or a click on the name in the header, opens the list of targets. Type to narrow it: `1`, `ap`, `enter` shows `api`. Neither the
  list nor `enter` in it starts or stops anything.
- `P` pins the target on show; press it again to unpin it. In the list, a click on the star of a row does that. Pinned targets stand first
  there, as in `★ api`. Without a live run, a panel where you chose nothing yet shows the first one. The pins are collie's, shared with
  `collie tui` and by all worktrees of the repository; `collie pin api` sets one too. Collie 0.2.0 has none, so there are no stars.
- `3`, or a click on RECENT at the end of the running list, opens the last six ended runs and folds them again. Moving down past the last
  one shows six more. For example, `3`, then `j` until `core tests ✗ 2 failed` is chosen, shows how that run ended. Opening and folding
  leave the run on show as it is.
- `r` runs the marked tests, if there are any. Else, while the tests have the keys, it runs the chosen test or group, and without one the
  whole target. The header's first button says which, as in "Run 2 marked", or "Restart with 2 marked" when that
  stops the live run. On an ended run, `r` and `F` start nothing while a newer run of the target is live, and have no button.
- `4`, or a click on the line, selects a dib: what a run holds stands under that run, as in `holds port 8080`. Then `x` releases it and `n`
  renews it for 2 hours, without a question, also when an agent holds it. Releasing one also stops the run that holds it, and deletes the simulator or database that collie
  made for it; the bottom line says which, as in `x release, stops web`, and so does the tooltip of "Release". `esc`, or moving to a run, ends the selection. Selecting leaves the run on show as it
  is, so `s` still stops that one. When the selected line was scrolled out of view, `x` and `n` only bring it back: press the key again.
  `x` and `n` do this by key only: the command `collie.older-match` never renews.

While a list or a question is open, it gets the keys:

| Key           | Does                          |
| ------------- | ----------------------------- |
| `tab` `⇧tab`  | next / previous row           |
| `pgup` `pgdn` | a page up / down              |
| `enter`       | pick                          |
| `esc`         | close / cancel                |
| type          | filter the targets or devices |
| `space`       | flip a metadata column        |
| `v`           | close the metadata list       |
| `y`           | take over a held target       |
| `n`           | don't take it over            |

## Keys that work everywhere

| Key     | Does                                                  |
| ------- | ----------------------------------------------------- |
| `cmd-j` | opens and closes the panel over the window            |
| `cmd-r` | runs, builds or restarts a target                     |
| `cmd-u` | runs tests; the run shows in the panel's running list |
| `cmd-.` | stops a run                                           |

They work while you type in a terminal and while the panel is closed, and the cursor stays where it was. A short message says what
happened, as in "started web". Without these lines in `keys.json` they do nothing.

A key that you hold counts once. So wait 2.5 seconds before you press the same key again: a `cmd-.` sooner than that does
nothing. After you answered a question or a list you need not wait.

**To get them,** copy the lines of the repo's [`keys.json`](../keys.json) into the `global` section of
`~/.config/herdr-app/keys.json`. If you have no such file, copy the whole one. If you have one, add the lines to the section that
is there: a second `global` would replace the first. The mod never edits this file. Any edit to it makes the whole file yours: Herdr's
updates no longer add their new default keys to it, so you add those by hand.

```json
{
  "global": {
    "cmd-j": "mod.open:collie",
    "cmd-r": "mod.open:collie-run",
    "cmd-u": "mod.open:collie-test",
    "cmd-.": "mod.open:collie-stop"
  }
}
```

**What they replace.** Nothing in Herdr's own keys. But a program in a terminal no longer gets them: one that asks for all keys with
the kitty keyboard protocol, as some editors do, got `cmd-r`, `cmd-u` and `cmd-.` before. If you use one of them there, give that
line another key, such as `"cmd-shift-r"`.

**Which target.** With the panel on screen it is the one shown there, also when the panel picked it by itself; with several panels, in
the one you used last. Else it is the one that was on show when you last used the panel in the folder of the focused terminal, else the
first pinned one, else the last one that ran there, else a short list asks. `cmd-u` does the same with tests only: a selected dev server
is passed over for the first pinned tests, else the folder's last ones. `cmd-.` does not look at pins. It
stops the newest run there that still goes on when nothing is selected, or when the target you last selected has ended. It does so too
when the panel shows a target by itself that is not running. On one that you chose in the panel and that has ended, it only says so.
A run of another worktree inside the folder does not count as the last or newest one: in `app`, one in `app/.claude/worktrees/fix` is
passed over, unless you selected its target.

`cmd-r` always runs the whole target. The button at the top right of the panel does too, unless tests are marked, or one is chosen while the
keys are in the tests: then it runs only those.

In the right-hand panel, a run that you chose counts, by a key or a click, also one under "other projects". One that
Collie shows by itself counts only when its target belongs to the folder of the terminal.

**When it asks.** Before it takes a target that somebody else holds, and before it stops a run that somebody else started, also one
that you started in a terminal: `y` goes on, `n` leaves it.
