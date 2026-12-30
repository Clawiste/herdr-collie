# Collie

A panel for what [collie](https://github.com/Clawiste/collie) runs: dev servers, builds, tests and apps, shared by a person and their
agents. It lists every live run, follows the log of the chosen one, and starts, stops and restarts targets. It also shows tests and what
failed in them, the problems of the worktree, ended runs, dibs and simulators. It stands beside a terminal, in a tab, over the window or in
Herdr's right-hand panel, and works the same for a space on another machine.

![Collie](preview.png)

## What you see

The panel fills the place it is given, on the theme's `background`, in 13 px text in `foreground`. From 860 px of width the running list
stands in a sidebar of 290 px left of the content; below that it stands under it, and below 520 px texts get shorter too. It works from 280 px. In
the right-hand panel it has a 32 px header, "Collie" and the folder in `dim`, and buttons without a border, as Files and Changes have.

- **Header** of the chosen run: its name in 16 px on a button with ▾ that opens the list of targets, its state as a mark and
  a word, then facts in `muted`: port, folder, holder, age. On another machine its name comes first. Under it or beside it the buttons:
  Restart, Stop, Open, Terminal, and for tests Failed. Buttons are 12 px text, 6 px rounded, with a 1 px `input` border; the main one is
  `accent` with `canvas` text; one that can't act now is `dim`. × closes the panel.
- **Banner**, only when something is wrong, on `raised` with a `working` line under it: "Collie's daemon is gone", "last update 14:02:11"
  and a button "Try now". What was known stays below it.
- **Running list**, in the sections yours, agents, other worktrees and other projects. A run is a state mark, the name, its port or
  progress, who holds it and its age. What it holds stands under it in 11 px `muted`, as in "holds port 8080", and what no run holds under
  "held without a run". `4` or a click selects such a line, and it shows "Renew 2h" and "Release". Under the content the list takes at
  most half of the height, scrolls, and folds to its own line, "▸ RUNNING · 5 1 waiting". At the end of the list one line names the last ended run, as in "▸ RECENT core tests ✗ 2 failed · 4m". `3` or a click opens it to six rows of 26 px, with "↓ more" for older ones.
  The chosen row has the `selected` fill, a hovered one the `hover` fill.
- **Content**, one of three behind two or three tabs:
  - _Logs_: a filter and a search field, 26 px high, chips that count errors, warnings and each source, and buttons. Then the lines in the
    12 px mono font, wrapped, with time, level, source and pid in 11 px `muted` under the records that share them. A record of many lines
    shows its first and `+12 lines`. Errors are in `blocked`, warnings in `working`, and a hit of the search colours its whole line.
  - _Problems_: chips for errors, warnings, lint, TODOs and New, then the files, each with its problems. `+` marks what the branch added.
  - _Tests_, for a target that has some: failed and passed in 20 px bold numbers, skipped and the time beside them, each failure with its
    place and message, then "ALL TESTS", a tree in the mono font that folds, and "SLOWEST".
- **Simulator bar** for an iOS target: the runtime, the device, and whether its window shows.
- **Bottom line**, 12 px: the keys of the focused part and "? all keys", or for 4 seconds what an action did or why it could not.
- **Sheets** lie over the dimmed panel, one at a time: all keys, a picker with a filter for targets (`1`) and simulators, "Take over
  web?" with who holds it. A target's row has a star, a dot, its name, and its last result and age, as in `✗ 2 failed · 4m`. The star
  is `★` in `working` for a pinned target, and those stand first; else it is a dim `☆`. The header has it before the name. A collie
  without pins gets no stars.
- **Empty and broken states** stand in the middle, at most 360 px wide: a 24 px mark, a 15 px title, a sentence that says what to do, and
  its button. For example "Turn on collie's port" with the two config lines and "Copy the lines".

## How it behaves

- **Run states**, by colour: queued and building are in `working`, running in `ansi2`, crashed and timed out in `blocked`, exited and stopped
  in `muted`.
- **The log follows its end.** Scrolled up, it stays on the same record while new lines come, and counts them: `↑12 (G to follow)`. It
  keeps the last 5,000 records and draws only the rows on screen, so a flood of lines does not slow Herdr down.
- **Keys**: `j` `k` move, `tab` goes to the next part, `r` runs or restarts, `s` stops, `o` opens the port or simulator, `a` goes to the
  terminal that started the run, `P` pins the target, `f` filters, `/` searches, `t` switches tests and log, `p` shows the problems,
  `z` hides the running list, `?` lists every key, `q` closes the panel and leaves the runs alone. Every action is also a `collie.<command>`.
- **Mouse**: everything a key does can be clicked. A click on a key in the list of keys does what that key does.
- **Keys from anywhere**: `cmd-r` runs, `cmd-u` tests and `cmd-.` stops the target selected in the panel, else the folder's first
  pinned one (not for `cmd-.`), else its last one, else a short list asks. The cursor stays in the terminal, and one of
  Herdr's small messages says what happened. A held key counts once.
- **Dibs are respected.** A target that somebody else holds is taken over only after `y`.
- **The right-hand panel goes along** to the folder of the terminal you work in, and each of the last five folders keeps its run, tab,
  filter and search.
- **A lost connection heals by itself.** The log goes on where it stopped, without a missing line. The panel starts collie's daemon once,
  when it is opened and none runs, and never stops or restarts it. On another machine every request but `collie events` starts a daemon, so
  before a read that no key asked for the panel asks that one whether the daemon still runs.
- **All panels share one connection** per machine, and none is open while the window is hidden.

## Built from

- Four mods. `mods/collie/` is the panel, with `"place": "none"`, an overlay of kind `window`, 0.85 by 0.85, and three palette entries that
  run `pane.split`, `tab.new` and `mod.open`. Props: `{ cwd, machine }`, and `{ "bare": true }` in a layout's `panel-body` stack.
  `mods/collie-run/`, `-test/` and `-stop/` are windows of 1 by 1 px that only open `collie` again and say which key it was.
- `main.js` holds the `View` and `errand.js` that of the keys from anywhere. `host.js` is the one adapter over the app. `core/` is pure logic, `flows/` the steps
  with effects, `state/reducer.js` one reducer from state and message to state and effects, and `ui/` the screens, from `gpui-kit` and
  `gpui-base`. The log is a `v_virtual_list`.
- `herdr` functions: `spaces`, `panes`, `terminals`, `focused`, `layout`, `keys`, `settings`, `theme`, `window`, `props`, `checking`,
  `nextCommand`, `exec`, `hc`, `run`, `notify`, `readTextFile`, `watchFolder`, `shared`, `setShared`, `openOverlay`, `closeOverlay`, and
  `localStorage`. `connect` from `net` opens collie's port on `127.0.0.1`.
- App commands: `mod.open`, `pane.split`, `tab.new`, `pane.focus`, `pane.rename`, `pane.close`, `terminal.open`, `layout.hide`. Through
  `hc`: `machine ls`.
- Programs: `collie`; the person's `$EDITOR`, or `open`; and `env`, `printenv`, `pwd`, `cat`, `test`, `which` and `date` for small questions.
- Files, all only read: collie's `desktop.json` with the port and token, and `.git` of each worktree, which names its repo.
- On another machine there is no port: a loop of `collie events` through Herdr's own connection brings the same data.

## Watch out

- The port is off until collie's `config.toml` has `[desktop]` with `enabled = true`. The port and the token are new with each start of
  the daemon.
- When an `exec` through Herdr ends, herdr-core ends every program with its `HC_SCOPE`. A daemon started that way must not have it.
- `cx.notify()` redraws the whole Herdr window. Panels draw at most twice a second for new lines, and ages step in minutes.
- A mod can't tell which pane it is in, so with two or more Collie panes in one tab `q` closes none.
- Herdr can't tell a held key: each repeat opens the mod again. The same key within 2.5 seconds counts as held.
- A window that is hidden or covered draws nothing, but its timers go on. A panel that was not drawn for 5 seconds counts as hidden.
- Herdr selects no text in a mod's rows. The mod does it itself, in the log and the chosen problem's message: a drag marks the text with
  a box behind it, and `cmd-c` copies that, or else the chosen record, problem or failure.
- `herdr-app check` runs `init()` for real: guard with `checking()`.
- Assumes collie 0.2.0 or later with protocol 1, and macOS. Tested with Herdr app 0.1.21 and herdr-core 0.1.23.

## Done when

- `herdr-app check` passes for the four mods in an app home that holds nothing else.
- "Collie: open beside the terminal" opens the panel in the focused space's folder, and a run started with `collie run` in a terminal
  shows up with its live log.
- With the port off, the panel shows the two config lines, and connects by itself once they are saved.
- `r` on a target starts it, `s` stops it, and `q` closes the panel while a run goes on.
- A target held by somebody else is not taken over before `y`.
- With 5,000 lines printed at once, the log ends at the last one, and none is missing.
- When the daemon is stopped, the panel keeps what it knew and says so; when it is started again, the panel is live without a click.
- With the lines of `keys.json` bound, `cmd-r` in a terminal starts the folder's target, and the next typed letter still goes to
  the terminal.
