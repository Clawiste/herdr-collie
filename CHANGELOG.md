# Changelog

Every release of herdr-collie, newest first. It follows [semantic versioning](https://semver.org); the docs'
[Versioning](docs/versions.md#versioning) section says what counts as public.

## 0.1.0 — not released yet

The first release. Tested with Herdr app 0.1.21, herdr-core 0.1.23 and collie 0.2.0, on macOS.

- A Collie panel in the Herdr desktop app, opened from the command palette or with `cmd-j`, beside the terminal, in a tab or over the
  window. Opening it starts collie's daemon when none runs.
- Collie can stand in Herdr's right-hand panel, beside Files and Changes, once a layout of your own names it;
  [In the right-hand panel](docs/right-hand-panel.md) has the lines. There it looks as they do and goes along to the folder of the terminal you work in. Each of the last five folders gets its run, tab,
  filter and search back. It stays on its folder while you type in it or while it asks you something. `q` closes the panel.
- The running list: every live run of every project, in the sections yours, agents, other worktrees and other projects, with its state,
  port, build progress, holder and age. A run belongs to the worktree it ran in, also when that lies inside another one.
- The chosen run's header and its live log: the last 5,000 lines, long ones wrapped. It follows the end; scrolled up it stays where it
  is and counts the new lines, as in `↑12 (G to follow)`.
- The log can be narrowed: `f` filters by text, also with `level=warn` and `source=stderr`, and chips do the same with a click and count
  what they hold: a second click takes one off again, and `All` takes off the level and the source. A low panel has no chips, so the
  line above its log says what narrows it, and a click there takes all of it off. `/` searches, and `n` `N` go to the next older
  or newer match. `c` clears the view; collie keeps the lines.
- A record of many lines shows its first one and `+12 lines`; `enter` or a click unfolds it, `e` all of them. `m` puts a mark with the
  time into the log, and `[` `]` go to the marks.
- Drag over the log, or over the chosen problem's message, to select text; past the log's edge it scrolls on. `cmd-c` copies the
  selection as it is shown, without the breaks that only the panel's width made. With nothing selected it copies the chosen record,
  problem or failure, or all the problems of a file.
- `v` picks which of time, level, source and pid are shown under the records that share them. The choice is remembered.
- A target with tests has a Tests tab beside its log, with `✗n` on it: the totals, each failed test with its place and message, all tests
  as a tree, and the slowest ones. `2` or a click opens it, `t` switches between tests and log, and the choice is kept. By itself it
  opens when a run ends with failures. While a run is live, it counts.
- In the tests, `enter` or a second click on a failed one shows the log from its message on, and `←` `→` or a click fold a group. `space`
  or its button marks tests and groups. `r` runs the marked ones, else the chosen line, else the whole target, and the header's button
  names which. `F` reruns all that failed, and `esc` takes the marks away. Moving, folding and marking leave the run on
  show as it is.
- `p` or the Problems tab shows the errors, warnings, lint and TODOs of this worktree by file, and goes back to the log. The tab counts
  them, as in `✗1 ⚠3 (+2)`. A `+` marks what this branch added. `b` shows only those, compared with the last build of main, `w` goes
  through the kinds, and `u` scans again; chips and a button do the same. `←` `→` or a click fold a file. Moving to a problem puts the
  build that found it on show: `p` then shows its log from the line that the build printed, and `r` runs it again. `esc` gives the keys
  to the running list. `enter` or a second click on a problem opens it at its line in `$EDITOR`, in a split. Herdr does not know an `$EDITOR`
  that only your shell sets, so your login shell is asked for it. Without one, the app that macOS picks opens the file.
- When the chosen test is gone after a rerun, a test near its place is chosen and in view, as in the problems.
- `1`, or a click on the name in the header, opens the list of this folder's targets with their last result and its age, as in
  `✗ 2 failed · 4m`. Type to narrow it: `1`, `ap`, `enter` shows `api`. `enter` or a click only shows the target and starts nothing;
  `esc` changes nothing. Open problems stay on show and only the header changes to `api`, but when the last run of `api` ended with
  failed tests, those are shown. Targets with the same name also say their folder, as in `a/web` and `b/web`. Without targets the panel
  says why, such as a mistake in `collie.toml`.
- `P`, or a click on a star in that list, pins a target or unpins it. Pinned targets stand first, as in `★ api`, and a panel where you
  chose nothing and nothing runs shows the first one. Pinning leaves the run on show as it is. Collie keeps the pins, so `collie tui` and
  all worktrees of the repository have the same ones. This needs a collie newer than 0.2.0; with 0.2.0 there are no stars.
- The ended runs of this repository are one line at the end of the running list, about the last of them:
  `▸ RECENT core tests ✗ 2 failed · 4m`. `3` or a click opens it: the last six, newest end first, with the branch of a run from another
  worktree. "↓ more", or moving down past the last row, shows older ones. Opening and folding leave the run on show as it is, and the
  next panel opens the line as you left it.
- What a run holds stands under it, as in `holds port 8080` or `holds build slot 1 of 2`; in a narrow panel only the run on show has these
  lines. What no live run holds, and who waits without one, stands under "held without a run". `4` or a click selects a dib: then `x`
  releases it and `n` renews it for 2 hours, or its two buttons do, also when an agent holds it. The bottom line says what else `x` does,
  as in `x release, stops web`. Selecting one leaves the run on show as it is.
- `r` or `R` runs, builds or restarts the chosen target, `s` stops it, `o` opens its port or simulator, and `a` goes to the terminal that
  started it; the header has a button for each. On an ended run, while a newer run of the target is live, `r` has no button,
  and pressing it only says so. A target that somebody else holds is taken over only after `y`.
- Each start goes through your own shell, here and on another machine, so a run has the variables of a new terminal, those of `.zshrc`
  included. This works with zsh, bash and fish. When the shell takes longer than 10 seconds or ends too early, the target starts without
  them and a message says so; [Your shell](docs/safety.md#your-shell) has the details.
- `cmd-r` runs, `cmd-u` tests and `cmd-.` stops from anywhere in Herdr, also while you type in a terminal and while the panel is closed.
  They take the target selected in Collie, else the folder's first pinned one, else its last one, else a short list asks; `cmd-.` does not
  look at pins. A run of another worktree inside the folder is not the folder's last one. In the right-hand panel, a run of another project
  counts only if you chose it yourself. A message says what happened. A held key counts once: the same key works again after 2.5 seconds,
  or at once when you answered a question or the list. They need three more mod folders and three lines in `keys.json`;
  [Keys that work everywhere](docs/keys.md#keys-that-work-everywhere) says how.
- With several panels on screen, a command that starts, stops, opens, copies, releases or renews acts once, in the panel used last;
  so do quitting, the help, the list of targets and the metadata list. When Herdr's window draws nothing for 5 seconds, such a command
  does nothing and says so.
- The simulator bar of an iOS target: `i` picks its runtime or a physical device, `d` a device, narrowed by what you type, and `h`
  switches its window on and off. The choice applies on the next run.
- The bottom line shows the keys of the focused part, and for 4 seconds what an action did or why it could not.
- A banner says when collie's daemon is an older build than its command.
- When the computer is so busy that Herdr breaks the panel off in the middle, the panel goes on by itself within a few seconds, without a
  lost or doubled log line. What you asked for at that moment is never done twice: a message asks you to look.
- Keys: `j` `k` and the arrows move in the focused list or log, `g` `G` go to the log's ends, `pgup` `pgdn` move it by a page, `tab`
  goes to the next part, and `←` `→` to the next section. A click chooses a run or a line, and the wheel scrolls.
  Under the pointer, what can be clicked lights up without a delay, and a log record lights up whole, on however many lines it stands.
- `?` shows all keys. Everything a key does can be clicked too: what has no button of its own is a key to click in that list.
- The panel fits any width from 280 px, such as two or three side by side: the running list stands beside the log from 860 px, else below it,
  where it takes at most half of the height. A low panel still shows log lines. A header fact, message or note that is cut is whole in its
  tooltip. `z` hides the running list; below the log it folds to one line, as in `▸ RUNNING · 5  1 waiting`, and a click on that line does
  the same. A new panel opens as you left the last one.
- `q` or the × closes the panel, and the runs go on. With two or more Collie panes in a tab it closes none, and names Herdr's key for it.
  Over the window the panel has the keyboard at once, and `esc` closes only what is open in it.
- A key that shows something, such as `4`, also works when you press it before the panel shows anything. One that acts, such as `r` or
  `s`, does nothing until then. An early `1`, `/`, `f` or `d` waits for collie's first answer, and what you type behind it goes into
  the field it opens: `/run` searches for "run". An `enter` that early chooses nothing in the lists of `1` and `d`. While it waits, `q` is
  typed too: `esc` then `q` closes the panel. In a folder without a run to search, `/` opens nothing, and keys pressed after that answer
  are commands again.
- All panels of a window share one connection to collie. It closes while the window is hidden, and catches up when it is back.
  When the panel that keeps it up closes, another one takes over.
- The panel says what is wrong and what to do when collie is not installed, does not start, has its port off, speaks another protocol,
  refuses the token, is gone or goes silent. What it knew stays on screen, with the time of the last update, and it connects again
  by itself. While collie's daemon is gone or does not answer, a change in collie's folder makes the panel look for the reason again.
- In a space on another machine the panel shows the collie of that machine, with the machine's name in the header. The log is live, and
  runs, tests, ended runs, problems and dibs work as they do here, the keys from anywhere included. `o` opens a port under that machine's
  name. A simulator there cannot be opened from here, and its button says so. Collie is looked for on the PATH there, then in
  `~/.local/bin`. When the machine cannot be reached, needs a login, does not answer, or has no collie or a too old one, the panel says
  so with the next step, and after an outage the log goes on without a missing line. While it cannot be reached, needs a login or does not
  answer, nothing is started there: the buttons are dim, and a press says why. When somebody stops collie's daemon there,
  the panel leaves it stopped, but for [two rare moments](docs/other-machines.md#when-the-daemon-there-was-stopped).
- A build whose number of targets collie does not know, such as a cargo build, shows its progress, as in `838/867 crates`, instead of
  an error.
