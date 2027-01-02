# herdr-collie

A mod for the Herdr desktop app, in plain JavaScript: a panel with what collie runs, its logs, tests and problems. The
[README](README.md) says what it does, [CONTRIBUTING.md](CONTRIBUTING.md) how to set up and test it, and
[docs/parity.md](docs/parity.md) is the spec: every view, key, mouse action and state, and the differences D1 to D9.

## Scope and audience

These rules are for every agent working in this repo. A section marked _maintainer-only_ is for a person with write access to
this repo; `gh repo view https://github.com/Clawiste/herdr-collie --json viewerPermission` says `WRITE`, `MAINTAIN` or `ADMIN` for them.
When it says anything else, or you cannot tell, follow [External contributors](#external-contributors).

Rules for writing any Herdr mod are in Herdr's own guide, `~/.config/herdr-app/AGENTS.md`, on a computer with the app. Read it before you
touch `mods/collie/`. Every `AGENTS.md` under `.tmp/` is a copy that a test's Herdr home got: ignore those.

## Project rules

- `main` is what people install and what Herdr's gallery reads, so it is always a released state. Work on a branch.
- Commit, push, open a pull request, merge, tag or release only when the person you work for asks for that step.
- Do what was asked. List other fixes you would make instead of making them.
- Fix a bug where it starts, and add the test that would have caught it.
- Say what you ran and what you saw. Do not call a screen or a key working when only its unit test ran.
- The mod needs no change in collie, except for pins, which collie 0.2.0 lacks: a target without the field `pinned` says so.
  In `docs/parity.md`, fill in only the Test column.
- The mod never edits collie's config, never restarts or stops its daemon, and never starts it again once collie answered that it runs.
  "Other machines" names the one moment there in which that can still happen.

## Layers

All of the mod is in `mods/collie/`. Herdr loads these files as they are, so there is no build step. `mods/collie-run/`, `-test/` and
`-stop/` hold no logic: `mod.open` in `keys.json` gives a mod no props, so each only opens a copy of `collie` that says which key it was.

| Part               | Owns                                                                | May import                                           |
| ------------------ | ------------------------------------------------------------------- | ---------------------------------------------------- |
| `core/`            | the protocol, the last known data, rows, wording, rules; no effects | `core/`                                              |
| `flows/`           | the steps with effects: the link, requests, `collie run`, opening   | `core/`, `flows/`; the app only through a `FlowHost` |
| `state/reducer.js` | one panel's state: a message in, the next state and its effects out | `core/`, `flows/`                                    |
| `ui/`              | drawing the state                                                   | `core/`, `state/`, `ui/`, `gpui-kit`, `gpui-base`    |
| `host.js`          | the one adapter over the app; implements `FlowHost`                 | `core/`, `herdr`, `net`                              |
| `errand.js`        | the view of a copy that a global key opened                         | everything but `main.js`                             |
| `main.js`          | the view: wires the rest together and runs the effects              | everything                                           |

The table is about code that runs; a JSDoc type may come from any layer. ESLint checks the first four rows.

- Plain JavaScript with JSDoc types, checked by `tsc` in strict mode. No TypeScript files in the mod.
- No runtime dependencies. The app provides `herdr`, `gpui-kit`, `gpui-base` and `net`; `package.json` holds only checks.
- Make a wrong state impossible to write: a union whose members carry their data, not flags beside nullable fields.
- `gpui-kit.d.ts` and `jsconfig.json` inside the mod are written by `herdr-app check` and git-ignored. Never edit them.

## Where things go

- `core/`: whatever starts, stops or opens something asks `actions` whether it may, and shows its refusal text. A new key,
  command or help text goes into `commands`. Which parts stand where goes into `layoutOf` of `layout`, and so do the rules that shorten
  text: header facts, messages, notes and buttons are cut there by their estimated width, and the whole is in a tooltip. Names and rows
  of a list are cut by the kit's `truncate`.
- `ui/`: every sheet goes into `sheets`, one at a time, and `esc` closes it. Use the tab strip of the content, the rows of the running list, the
  banner and the full-pane state that are there. Add no other component and no layer without asking.

## Interfaces

`FlowHost` is in `flows/host.js`. `host.js` also gets `panelPanes()`, `closePane()` and `closePaneKey()`, for `main.js` only, beside its
`load` and `save`.

Herdr can end the mod's code at any point ("Gotchas"), so what waits can be started again, but for the limits below:

- Every `await` of something that Herdr settles goes through the host: `exec`, `sleep`, or `wait(promise)` for the rest. `Job` in
  `core/pieces.js` counts them. A piece that has begun, has not ended and waits for nothing at two looks, 1 s apart, was cut off. One that
  waits 600 s for a start is waiting, so it never counts as cut. A bare `await` of such a promise would look like a cut.
- The losing side of a race runs in `host.apart`, with a count of its own.
- In a panel, start such work with `spawn` and say what is to happen when it is cut. A loop begins again. A start, stop, take-over or
  release never does: the panel says that its answer is lost. The cut piece is halted first, so two copies of a loop never run.
- After a cut the link drops its connection and goes on from the last cursor whose records are all stored; what was stored after it is
  taken out.
- `close()` can be cut too. Then the next look of any panel, or the next opened one, finishes it (`closing` in `main.js`).
- What repairs a cut can be cut as well. So each step may run twice, and the mark that it is done or taken comes last, with no call
  between two marks that belong together. A loop has a place in `Jobs`: a new copy takes it from the old one in one step.
- Not covered: a cut in `init` before the panel's timer or a global key's own timer runs (that key's window of 1 by 1 px then stays, and
  nothing is said), at the first call of a panel's `close()` (what it held stays held, its connection too), between Herdr's opening a socket
  and the mod's first hold on it, and right when a wait ends, before that is counted, if the code that waited is cut too. A key cut before
  it is noted is lost. The copy of a global key gives back its claim before it closes, so a cut there does not block the next key.

Both transports give the `Link` of `flows/tcp-link.js`:

- TCP: every request that works on a folder adds `cwd`.
- Exec, for other machines (`flows/exec-link.js`): a loop of `collie events`, asked again at once on `more`, and requests as
  `collie --json` calls in the panel's folder. "Other machines" below has its rules.
- Except for a start, the mod starts collie everywhere as `env -u HC_SCOPE -u HERDR_PANE_ID -u HC_TERMINAL_ID -u CLAUDE_CODE_SESSION_ID
COLLIE_HOLDER=herdr-collie collie …`, so its CLI calls and its requests have one holder. Exit 127 from `env` means collie is
  missing.
- A start is the one call that goes through the person's shell (`callInShell` in `flows/collie.js`), for D3: `runTarget` in `flows/run.js`
  is behind every start. Nothing else may: a shell file can print, wait or take seconds. `IN_SHELL` there is one constant for `/bin/sh`
  on macOS and Linux (dash), and every value from outside is an argument after it. The shell's files run first, then the variables above
  are dropped, `COLLIE_STATE_DIR` is put back as Herdr has it, and the folder is set, then a small sh signals "ready" and becomes collie.
- Only when that signal never came, and the shell with all it started has ended, is the target started without the shell. After the signal
  a start is never made again. The 10 s count only up to the signal, since after it a slow `collie run` is normal. A program of its own
  counts them, so a hung shell is ended also after Herdr dropped the call. Before the signal, ending means the whole tree; after it, only
  collie's own process: a daemon that `collie run` started has its own session, but is its child until it exits.
- Panel props are `{ cwd: string, machine: string | null }`. Opened from the palette it gets none, and takes the focused space's.
  Commands are `collie.<name>`, one for each of K1 to K51, K61 and K64; `core/commands.js` lists them, and the other keys too. Herdr hands a
  command to every panel on screen, not only the focused one. One that acts outside the panel, closes it or covers it with a sheet,
  such as the help or the list of targets (`actsOutside`), runs only in the panel that `lastUsed` names: all are asked to draw,
  and of those that did, the one the person used last. Others move every panel, and the one that `lastUsed` names remembers its new choice.
- `lastUsed` waits until the window has drawn a panel, or the copy that a global key opened. Only that tells a slow window from one without
  a panel. From then on the others get 15 looks, 20 ms apart. After `UNDRAWN_MS`, 5 s, without any drawing it gives up: the command or
  key does nothing and says so, and a key never falls back to another target. All panels that got one command share one answer.

## State

Three separate stores, so a log line never passes through the reducer.

1. The link's, one per machine and shared by all panels: `connection` and `known` of `SharedLink` in `flows/link.js`. "Stale" is
   derived, never stored: `known` is there and the connection is not `live`.
2. Records: one bounded store per followed run, shared: `SharedLink.log(run)`.
3. The panel's, one per copy: `PanelState` in the reducer. `contentOf` gives what is beside or above the running list, as a union whose members carry
   their data: the log, the tests or the problems.

What is selected by dragging is in none of them, but in `selection` of `main.js`: only drawing and `cmd-c` need it. It counts only for the
text it was made on, so a new `LogRows` or another wrap of the problem's message ends it.

Targets, history, problems and simulators are answers, not live data: `Reads` in `flows/reads.js` keeps them per folder, one question for all
panels on it, and asks again only at the moments D2 names. `TestReads` in `flows/test-reads.js` does the same for test results, per
target and per ended run, and also asks for a target's when a run of it ends. While tests run, the counts come from the live feed.

Collie answers `problems` only after its TODO scan, so "todo …" is shown while that read is under way and needs no timer. Collie keeps
a file's problems until a build names that file again or the file is gone, so an old problem in the list can be right.

A key or a click that moves to a problem puts its run on show, at its record, as the TUI does. Nothing else in the problems does: not
opening them, a file's row, a filter or a new answer, since `s` could then stop a run that the person never chose. The panel asks collie
for the record only 0.2 s after the last move, so a held `down` asks once.

`flows/editor.js` looks for `$EDITOR` in Herdr's environment, then in the person's login shell, since Herdr started from the Dock has none.
The shell gets 3 s. Then `open` takes the file, as text if it can be run: `open` alone would run it.

Whether a target shows its tests or its log is `showsReport` in `core/report.js`: by itself only an ended run with failures shows its
tests, but once the person switched, that choice holds for later runs too.

A run belongs to the worktree that collie names for it, not to a folder that it lies under: `isOwn` in `core/sections.js` decides that for the
live and the ended runs. Agents make worktrees inside the repo, as in `repo/.claude/worktrees/x`, and a run there is not the repo's own.
Whether it is of the same repo is `isOfRepo`, for both too: by the run's `repo`, else by the repo that its worktree's folder has now.

What a run holds stands under it, made by `withDibs` in `core/dibs.js`. The link between the two is the run's own `leases`, never
`lease.process`: a dib that no live run names is "held without a run". A build slot is no dib: it has nothing to release, and `4` skips it.
`PanelState.lease` is the selected dib, or null. When it is gone, the selection is gone too and never moves to the next one: releasing a
dib stops its run, and deletes the simulator or database that collie made for it. Selecting one leaves the run on show as it is, so `s` still stops that run.
Collie gives ids again after a restart, so the selection holds only for the same dib by `isSameDib`, and a release or renewal never waits for a
connection. `x` and `n` act only on a dib that is in view (`placeOfDib`), and the second click of a double-click never presses its buttons.

The ended runs are rows of the running list, and `PanelState.recent` says how many: "folded", or "open" with their number. The running
list draws every row it has, in view or not, and collie can know 10,000 ended runs, so never hand it all: `recentRows` in
`core/history.js` cuts them, and the reducer calls it, never `render`. An open list keeps the run on show among its rows when others end
after it, up to 60 rows more. Opening, folding and "↓ more" leave the run on show as it is, and a run on show opens nothing. Only open or
folded is saved, one for all panels.

The lines of the Tests tab are made in the reducer (`withTests`), and only when the target, its results or an unfolded group changes.
Drawing, moving, marking and the live counts only read them. Moving, folding and marking there leave the run on show
as it is.

A reopened panel first chooses from what the link still knows. If that run had ended before the panel was opened, it chooses the first
live one at collie's first whole answer (`completeAt`), unless the person chose a run or moved in the log before that.

A run is chosen by itself only while the keys are in the running list and neither a target nor a dib is chosen: otherwise `s` could stop a run that
the person never chose. It is this worktree's first live one; without one the panel shows the first pinned target, else the first one.
For the same reason, a number key, `tab`, a click on a tab, or pinning leaves the run on show. With nothing running, the keys go
to the content, and the first key or click used there gives it the focus for good.

The same holds for the list of targets: opening it, typing in it and closing it leave the run on show, and only `enter` or a click on a row
chooses. While it is open, `track` in the reducer waits, and a run that would be shown waits in `next` of `open`, so nothing that collie
says changes the run under it; on closing it catches up. The rows are kept in `open` and made in the reducer, so that drawing only reads
them and the highlight stays on its target. When that is gone, nothing is highlighted, and `enter` says so. A click names its target, not
its row, since the rows can change after they were drawn.

When a pin is refused or its answer is lost, the targets are read again and the pin is not sent again.

## In Herdr's right-hand panel

A block `{ "mod": "collie", "props": { "bare": true } }` in the stack `panel-body` of the person's own layout is a docked panel (`isDocked`
in `host.js`). Herdr's Files and Changes are the pattern for its looks: when they change, it follows. The mod never writes a layout, and
never sets `workspace.panels`.

- Its folder is the focused pane's, by `locationOf` in `core/dock.js`. `goAlong` in `main.js` looks at each drawing and each tick. The
  first drawing in another folder shows what is known of it, and 0.15 s on a folder must pass before anything is asked about it.
- What belongs to a folder (run, tab, log place, filter, search) is kept for the last five folders left, and collie's answers for the
  last ten, by `SharedLink.keepLeft`. Each docked panel asks for that by itself and ends it when it closes; other panels leave nothing
  behind. A folder where a run is still being started is kept longer, without its log, since the person is to be told how that ended.
- While the person types in it, or while it asks whether to take something over, it stays on its folder.
- A refusal of a run opens no question when its folder was left since or the panel is off screen, also not on the way back: it is only said.
- A run on show says who chose it (`chosenBy`), the person or the panel. A global key passes over a run that the panel chose when
  its target does not belong to the folder (`errand.js`), such as one in a folder beside it in the same worktree. One that the person chose
  is obeyed. A tab's number leaves the run on show, so it leaves that as it was. In every panel, `cmd-.` also passes over a target that the
  panel chose when nothing of it runs.
- The layout says whether it is on screen (`isDockOpen`): Herdr keeps it alive, timers too, while the column is hidden or shows Files. It
  is looked at only when a wanted drawing did not come for 0.5 s, so an idle panel notices at its next one, up to a minute later. Hidden,
  it ticks each 5 s only to save choices; a drawing starts a new tick at once.
- What is asked of collie before the panel has a subscription, or before that has a connection, waits in `waiting` of `main.js`, with the
  link it was asked on. It is sent in order once the connection is there, and fails with a message when the panel goes off screen, closes
  or goes to another machine first, or the window is hidden; that last one is said once the window is back. How something ended while the panel is off screen is one of Herdr's small messages.
- It gets the keyboard only from Herdr: by a click or `pane.go`. Coming back on screen takes nothing from the terminal.
- `q` runs `layout.hide` on the column, and Herdr gives the keyboard back to the terminal. There is no ×, and it never closes a pane.

## Keys from anywhere

A global key opens a copy of the mod that is no panel (`errand.js`): a window of 1 by 1 px, which leaves the keyboard in the terminal.
It asks through collie's program, opens no connection to collie's port, and never counts as the panel used last. Of `SharedLink` it uses
only `heedWarning`, for the banner about an older daemon. It closes with its answer: at once for a stop, after up to 600 s for a start
that collie queues. A hidden window changes nothing in that. A question or the list is one more copy, with a size and the keyboard.

Herdr does not say that a key is held: each repeat opens a new copy. So the same key within 2.5 s of its last press or repeat does
nothing, not even a message. macOS waits up to 1.8 s before the first repeat. The price: a second press on purpose must wait 2.5 s too.
Otherwise a held `cmd-.` would stop one run after another. An answered question or list ends the wait. A window that hangs for longer
than 2.5 s still looks like a key let go.

After a reload Herdr opens the same copies again. So what each has begun is kept on `globalThis`, by its overlay's id (`keys` in
`host.js`): the new copy does nothing again, and only says what was under way. How it ended is lost with the old copy.

When collie says that a target does not exist, or its folder is gone, the keys pass over it until it has run again (`gone` in
`flows/errand.js`).

The choice of the target and the refusals are in `core/errand.js`, on top of `core/actions.js`. `flows/used.js` holds the panels in the
order of use and the last chosen target per folder. That goes to `setShared`, since each copy has its own localStorage, but only 1 s
after the last change, and only if it differs. A target that the panel shows by itself is not saved until the person uses the panel.

## The link

- One `SharedLink` per machine, made from `init`, never on import: module code runs once per window and all copies share it. The link
  follows the union of the runs on screen.
- `cx.notify()` redraws only the copy that owns that `cx`, so each copy waits in its own task and the link wakes it: status at once,
  other news at most twice a second.
- One panel runs the read loop, as its own task. When that panel closes, its connection is closed, and another one takes the loop over
  at its next tick, at most 0.5 s later, from the same cursor (`Subscription.takeRun`). What only the closed panel knew, such as an
  unanswered `collie daemon`, is asked again.
- Only the panel that runs the loop writes `follow`, since a write ends with its panel and later ones wait for it. What the other
  panels show is sent at the loop's next look, at most 0.5 s later.
- The start of collie belongs to the link, not to a panel. Once collie answered that it runs, `collie daemon` is not called again until the
  mod is loaded anew; after a failed start, only when the person presses "Try again". A reopened panel shows a failed start as it was.
  When the last panel closes before collie answered, the answer is lost, so the next panel asks at once. That is safe: `collie daemon`
  leaves a running daemon alone, and of two that start at once, collie's lock lets one live.
- A new `desktop.json` is written up to 5 s after a start or a config change, so the link waits 6 s for it before it asks why it is
  missing. Then one `collie events` per loss tells: `unavailable` means the daemon is gone, success means the port is off.
- While the panel says that the daemon is gone or does not answer, the link watches collie's state folder. A change asks
  `collie events` once more, at most every 10 s. The window being hidden or any other state ends the watch; shown again, it asks anew.
  Herdr may end or refuse a watch: the next try, 2 s later, starts it again and asks collie nothing.
- An outage whose cause is known is not replaced by `paused`, neither in a hidden window nor when the last panel closes. A panel that
  comes back shows it at once, while the link checks it again.
- A connection that closes before collie's first word counts as no collie on that port. The answer to `follow` is such a word.
- The hello names only runs whose records the link still has. A run followed again after its records were dropped is named after the
  hello: the cursor may still hold its old place, and collie would send everything since.

"The daemon is an older build" (X3): the CLI warns once per holder and daemon build, on stderr. So every CLI call's stderr is read, the
warned `built` is saved in localStorage, and the banner shows while the port's answers carry that `built`. The program's own answers carry no
`built`, so on another machine it goes otherwise: see "Other machines".

The repo of a run is its `repo`. An older collie sends `worktree` only: then `readRepo` reads `<worktree>/.git` once per new worktree, and
the state keeps the answer. `gitdir: <common>/worktrees/x` gives `<common>`, any other `gitdir:` is itself the repo, and a `.git` folder is
the repo. With neither, the folders above are asked, so a deleted `repo/.claude/worktrees/x` still belongs to `repo`. A deleted worktree
beside the repo cannot be told from another project then. The panel's own tick starts the read.

## Other machines

- One `collie events` waits there for 20 s, whatever the number of panels, and none while nothing is shown. When a panel shows a run
  whose log is not followed yet, the link asks again at once, from the same cursor, and ignores what the older call says later, its
  cursor included. A run that is followed already costs no call.
- Never more than two of the link's calls (`events`, `daemon`, `date`, `--version`) are out per machine. An `exec` that is given up on
  runs on there, so it counts until its own time is over, also for the next link. While an older one is out, the current ones wait 3 s in
  place of 20, so a third choice waits 3 s at most. The link asks 0.15 s after a choice, so going down the list with `j` asks once.
- The look-ups of folders (which worktree, which repo, a Tuist file) have two places of their own (`callsOn` in `flows/exec-link.js`). One
  look-up runs several programs, and each takes its own place (`inTurns`). Both counts are on `globalThis`, so they outlive a reload.
  Each window of Herdr counts for itself: two windows can have two times as many calls out.
- Two calls start at least 0.5 s apart, except after `more` and after a choice. So a busy log costs about two calls a second, not at
  most two: a flood of 5,000 lines a second took 2.2.
- A call that does not wait, the first one and one after `more`, may take 20 s to bring its page over a slow line.
- A cursor that collie refuses is dropped, and the link asks at once without one, as the port's loop does.
- "No answer" is said after 25 s of silence, counted from when a call really went out: waiting behind abandoned calls is not silence.
- An older build of the daemon: collie warns each holder once per build, and no answer there says `built`. So the first `collie events`
  after the mod is loaded asks under a new holder name, `herdr-collie-<random>`, and so does the next one after a `reset`: a new name is
  warned exactly when the daemon is older. Everything else asks as `herdr-collie`, so stops and dibs have one holder. A dropped line
  without a `reset` is the same daemon: what is known is kept, and no new name is used, since collie keeps each name.
- After a `reset` the banner stays until that next answer. A call under a new name that brings no answer is made again under another name.
- A warning on any other call counts too, also in an answer that came too late, and the next `collie events` checks it under one more new
  name. That is how an update of collie's program under a running daemon is noticed. It is lost when the answer that brought the warning
  does not reach this window, until the next reload or `reset`: its panel closed, the call was cut off, or another window made it.
- Tries slow down from 2 s to one each 30 s, and to one each 5 minutes while the machine is silent. A missing, too old or
  other-protocol collie waits for "Try again".
- Exit 127 makes `flows/collie.js` try `<its home>/.local/bin/collie` once, and it remembers per machine which one worked. When the
  remembered one is gone, plain `collie` is tried again first.
- The person picks the dib, so `x` and `n` always say `take`: also for an agent's. The port of an older collie ignores that field, but its
  program refuses `--take` as an unknown option. Only after exactly that refusal, which comes before it asks its daemon for anything, is
  the same command sent again without it. Not after a `reset` meanwhile: collie gives ids again, so the id may be another dib's.
- "Not there" and "not reached" are two answers (`FileRead` in `flows/host.js`). Only the first one says that a folder has no repo; the
  other is asked again.
- The other clock is asked once per connection (`date +%s`), and every time in an answer is moved by the difference where it comes in.
  A difference smaller than the way there and back counts as none. A time that still lies ahead shows as age 0.
- A state that only the port has, such as `port-off`, cannot come from this link by its type.
- Every collie command but `events` starts a daemon when none runs. So a read that no key asked for (`WantedBy` in `flows/reads.js`) goes
  out only after an `events` that started after the read's cause has succeeded. That call does not wait 20 s, and all reads that are held
  back share it. When it says that the daemon is gone, nothing is read. What a key asks for goes out at once. A stop between
  the check and the read, or just before such a key, can still be undone; [the docs](docs/other-machines.md#when-the-daemon-there-was-stopped) say so.
- `Host.origin()` says where a panel was opened. For an overlay it is kept on `globalThis` by its id, so it outlives a reload; `close()`
  deletes it, since nothing says that Herdr never gives an id twice. A pane has no id: if all Collie panes are on one machine, it
  is that one, else the focused space's.
- An editor opens in the focused space, so it opens only while that space is on the panel's machine.

## Logs

- Keep 5,000 records per run in a ring with a version counter. Every record reaches the store in order. Drop a run's store when no
  panel shows it and it is not the last one shown.
- Compute display rows step by step: append the new, drop the evicted. Rebuild only when width, filter, search, fold or metadata
  changes. `render()` also runs on unrelated Herdr changes, so it only reads prepared rows.
- Typed text rebuilds the rows once, up to 0.1 s later, in the panel's own task. Any other message rebuilds them before it is handled.
- One list item per wrapped display row, all the same height. Anchor a scrolled-up view to a record's key, not an index.
- Clear, marks and unfolded records are the panel's: they name records by key and are gone with the next chosen run. Filter, search,
  chips and metadata columns stay. The held place is kept while its record is filtered out, so it is back once the filter goes.
- A key that an input takes must not run a command too: while an input is open, the reducer knows only `enter` and `escape`.

## Gotchas

Protocol (collie's `docs/events.md`):

- `reset: true` is only on the first page. It can come without `processes`, which means none.
- A reset, also after a daemon restart or on an open connection, replaces the processes, leases, queue and builds only. The places in
  the followed logs stay valid and collie goes on from them, so keep the records.
- Records may come in the same message as a state change, the first message included, and they can lag behind the state.
- A log that is in the cursor always catches up completely, however far behind. `tail` counts only for a newly followed log. To jump
  to the end instead, `follow` without the run, then `follow` with it again.
- Hello's `logs` replaces the cursor's runs, so name every run again on reconnect.
- `part` lines join into the whole answer frame, `{ id, result | error, … }`.
- One line can span many reads, and one read hold many lines. All of it is ASCII, and there is no TextDecoder: go by char code.
- A line that is no JSON object, or is over 256 KB, gets an `error` with a null id, and the connection goes on. A refused hello also
  has a null id, but carries the daemon's `protocol` beside the `error`, and the connection closes.
- While collie's config has a mistake in it, the port stays as it was.
- Run ids contain spaces: `cargo test-17`.

Herdr:

- A cancelled task leaves its promise pending for ever. Never await another copy's task.
- A socket read times out after 30 s. The 25 s silence check needs its own timer.
- Writes that are under way together can arrive in another order. Start one only when the one before has ended.
- Every task ends when its panel closes; `{ owner: null }` changes nothing in Herdr 0.1.21. A timer, task or program belongs to the
  panel whose code runs at that moment, not to the `cx` it is called on: code that goes on because panel A settled a promise runs as
  A's, and what it starts ends with A. So start such things only after the panel's own timer, as `tick` in `main.js` does. That counts
  for a promise that `render` settles too: panels drawn together would go on as one panel's code.
- Herdr 0.1.21 ends any stretch of a mod's code that runs for about 0.5 s without a wait: 500 ms still finished, 750 ms never did. It counts
  time on the clock, so on a busy computer it also hits short code: 400 ms of work never finished in a window stopped for 1.2 s. Neither
  `catch` nor `finally` runs, nothing is logged, and the promise of that async function stays pending for ever. So a loop ends without a
  word. A `cx.timer.every` goes on after such a call. A cut `render` leaves the last picture, with a banner, until the next drawing. A cut
  key handler loses that key. Our heaviest pieces, in a real window: all rows of a 5,000-line log 49 ms, a message of 252 KB 4 ms.
- A closed panel's timer can go off once more after its `close()`, as seen in Herdr 0.1.21. What it takes or starts then, nobody ends. So
  no tick goes on or begins once `ended` is set, and `takeRun` gives an ended subscriber nothing.
- A reload of the mod calls no `close()` and leaves old sockets open. The tasks of the build that Herdr loaded first even run on. Only
  `globalThis` outlives the reload, so `host.js` keeps its sockets there, the new build closes the old ones, and a replaced build
  stops at its next step.
- Herdr 0.1.21 can abort, and the whole window with it, when an async function waits for a promise and a function kept elsewhere
  captures the variable, `const` or `let`, through which that promise is settled. Inside an async function this is enough:
  `let wake; const woken = new Promise((r) => { wake = r; }); kept.add(() => wake()); await woken;`. Make such functions in a plain
  function and hand them over themselves, as `wakeUp` in `main.js` does; `() => signal.wake()` around one aborts too.
- Herdr tells no panel which pane it is in: `props()` is null in a pane, and `panes()` does not give back the props of one. As seen in
  Herdr 0.1.21, a handle's `focus()` gives the panel the keyboard, but the mark of `panes()` and `focused()` does not follow, also not when
  keys are pressed there. So `q` and × close a pane only when it is the tab's one Collie pane; else they close none and name Herdr's key
  for `pane.close`, which closes the marked pane. Never search by moving the focus: typed letters could land in a terminal.
- For the same reason the order of use is lost at a reload: panes opened without props all look the same and share one localStorage, so
  none can be known again. Each panel counts as used when Herdr opens it again, so `lastUsed` names the one opened last until the person
  uses one.
- While a docked panel has the keyboard, `focused()` and `panes()` still name the pane beside it.
- Herdr's own tab row closes the right-hand panel at a switch to another space, unless that space last showed a panel that it knows.
- When the last panel closes, its `close()` runs and all tasks end, but module state stays. After a socket's `close()`, a waiting
  `read()` gives null.
- Timers run while the window is hidden, `render` does not. No flag says "this panel is visible", so a panel whose redraw is not drawn
  for 5 s counts as hidden: it neither follows logs nor redraws, and a command changes only its state. The next `render` shows it again and
  follows the run chosen by then. This also covers a background tab.
- A window that other windows cover counts as hidden too.
- `setShared` saves to disk and redraws every mod. Never use it for live data.
- A copy that `openOverlay` opens starts while the opener's code runs, so what its `init` starts belongs to the opener and hangs when
  that one closes. Wait for the copy's own timer first, as `errand.js` does.
- Herdr takes `esc` itself in an overlay of kind `dialog`, and closes it. In one of kind `window` the mod gets `esc`, but it opens without
  the keyboard, so the panel takes that itself. This is why `mod.json` opens the panel as a `window`.
- `v_virtual_list` needs a definite height, stated row heights and unique keys. No handlers inside rows; use `on_item_click`.
- `scroll_to_item(i, "top")` puts row `i` on top only when it was above the view. A row below the view ends at the bottom edge, and one
  in view does not move; `"center"` always centres. So the log's list is a whole number of lines high, and to go down, `main.js` asks
  for the last row of the wanted page.
- `InputState.set_value` changes the text without a `change` event; `replace` sends one.
- Make inputs and scroll handles in `init`, never in `render`. Never keep a `cx`.
- `herdr-app check` runs `init` for real and refuses 127.0.0.1: return early on `checking()`.
- `open_url` takes only http and https. Simulators and files need a short `open …` through exec.
- When an `exec` that Herdr's core runs has ended, the core ends every program that has its `HC_SCOPE`, detached ones too. A daemon
  that `collie daemon` started would go with the call, so the mod drops that variable.
- Remote terminals are `machine/t7`: prefix them before `pane.focus`. `terminal` is null on runs forwarded to collie's `[remote]` Mac, so
  jumping is off there, with a reason.
- The colour of a row's text cannot change in part outside markdown: colour the whole row for search hits, as the TUI does. A box behind
  the text can mark a part of it, in the code font only, as `selectedPart` in `ui/drawing.js` does.
- `line_height(28)` is 28 times the text size, whatever the types say. Write `line_height("28px")`.
- `TextView.markdown` ignores the text colour around it and draws its own box with a language label for code. Draw short texts yourself.
- Herdr's own interface font shows no bold, whatever `font_weight` says.
- Sizes come from `on_size_change` divided by `settings().zoom`.

Actions:

- `collie run` can outlast exec's 30 s. Give it the 600 s maximum, and treat a timeout as "still starting" when the run is in the
  snapshot.
- Exec keeps running after a panel closes: ignore late answers by generation number.
- `held` opens the take-over dialog. Runs from `collie exec` cannot be run again.

Speed: each redraw redraws the whole window. Measure native spinners before using them. Ages step as D5 says. Start no program from a live
update.

## Checks

Use the Bun version in `.bun-version`. Run these before you call work done:

```sh
bun run types:fetch   # once per checkout, and after the tested Herdr version changes
bun run check
bun run test
```

- `check` stops at the first failure. It needs `actionlint` on PATH.
- Markdown is checked too. Fix one file with `bun x prettier --write <file>`. Add a word to `cspell.json` only when it is a real name.
- An `eslint-disable` comment needs a reason. Fix the code first.
- After a change to `mods/`, run `herdr-app check` on copies in a test home, as the "Mod check" step of `.github/workflows/ci.yml` does, not
  in the home of the Herdr you work in.
- Run `bun run test:install` when you change `mod.json`, `keys.json` or the install steps, and `bun run test:e2e` when you change
  `host.js`, `main.js`, `flows/` or a screen. Both are macOS only and open a real window. If you cannot run them, say so.

CI runs on every pull request and every push to `main`; `api.yml` checks the types against Herdr's newest version each Monday.

## Tests

[CONTRIBUTING.md](CONTRIBUTING.md) lists the layers. Put a test in the lowest one that can fail for your reason.

- A test must never reach the person's daemon. With `COLLIE_STATE_DIR` unset, collie finds the real one, so every integration and
  end-to-end run uses `tests/support/collie.js` or `smoke.js`: an own `HOME`, `PATH`, state folder and copy of the binary. Each
  checks that collie names the test's own state folder, and stops only a daemon whose socket is in that folder. Never run
  `collie daemon stop` without that variable set.
- With `COLLIE_STATE_DIR` set, collie reads `config.toml` from that folder, not from `~/.config`.
- Collie looks for targets in the parent folders too, past a repo's root. Give a test's folder its own `package.json`, or it lists this repo's scripts.
- No test reads the person's shell files: each test home has its own, and `tests/support/collie.js` and `smoke.js` set `SHELL` themselves.
  `tests/integration/shell.test.js` runs with each of zsh, bash and fish that is on PATH, and with dash in place of `/bin/sh` where there
  is one.
- No test boots a simulator: `tests/support/xcode.js` puts an `xcrun` that only lists on the test's PATH. `smoke.js` does the same with
  `sysctl`, since collie starts one run at a time while macOS is short of memory.
- Bun shares mocked modules between test files: every `mock.module("herdr", …)` must have every name the mod imports from it.
- It also shares the mod's own modules, and with them the links that `sharedLink` keeps: give a test its own machine or run names, or
  let collie say an empty reset at its end.
- `kit.js` stands in for the drawing kit, `app.js` for Herdr and collie's port under a whole panel, tasks that end with their panel
  included. `cutAt` in `app.js` drops a piece of code as Herdr does, without `catch` or `finally`. Extend them instead of writing others.
- A changed screen changes `tests/ui/__snapshots__/`. Run `bun test tests/ui --update-snapshots`, then read the diff line by line.
- `tests/unit/docs.test.js` compares the keys, commands and versions in `docs/` with the code, and `tests/ui/docs.test.js` the states. A new
  command or a new state of the connection fails them until it is documented.
- `smoke.js` shows light and dark by `appearance` in the test home's `settings.json`; `app.theme` sets only one half of the pair. Never use
  `app.show_all`: it brings back every app the person has hidden.
- `smoke.js` sends real keys to its own window only. Clicks and wheel turns sent the same way do nothing there, and any other way moves
  the person's pointer, so those are tested in `tests/interaction/`.
- The other machine in `smoke.js` is a second core in a home of its own, added with `hc machine add --via`. That core starts through
  launchd and passes no `COLLIE_STATE_DIR` on, so the collie there is a script that sets it. No other collie may be on the PATH there.
- Keep load tests short, stop only what the test started, and leave no window, core or daemon behind.

## Contracts and compatibility

People's files depend on what [Versioning](docs/versions.md#versioning) lists: the `collie.<command>` names, the names of the four mods and
the prop `bare`.

- Adding to them is a minor release. Removing or changing one needs a major release. Stop and ask first.
- Keep the oldest collie in [Tested versions and limits](docs/versions.md#tested-versions-and-limits) working. CI builds that one.

## Safety

[Safety](docs/safety.md) is the promise to users. Keep it true:

- Every value from outside, such as a run's name or a path, goes to a program as its own argument. Never build a command by joining strings.
- Never store, print or log the token in `desktop.json`.
- Pin each GitHub action to a commit, with its version in a comment. Keep `permissions: contents: read`.

## Docs

- `README.md` and `docs/` are the manual. Each fact has one home; link to it.
- `RECIPE.md` is the brief that Herdr's gallery shows. Change it only when what it describes changes.
- Each change a user can see gets an entry in `CHANGELOG.md`, in the same change. Between releases, entries go under a heading with
  the next version, such as `## 0.2.0 — not released yet`. Add it if it is missing.
- Write short, plain sentences with an example. A code comment gives a reason the code cannot show.
- No picture and no page shows a real person's name, path or project. The screenshots use made-up ones.

## Branches, commits and pull requests

[Conventional Commits](https://www.conventionalcommits.org): `<type>: <subject>`.

- Types: `feat`, `fix`, `perf`, `refactor`, `test`, `docs`, `build`, `ci`, `chore`. A release commit is `release: v<version>`.
- The subject is imperative and lowercase, has no full stop, and is under 72 characters. For `feat` and `fix`, name what the user sees:
  `fix: keep the log in place when the panel gets narrow`.
- The body says why, when the diff does not.
- Name a branch `<type>/<short-name>`, with the same types: `feat/log-filter`, `docs/keys`.
- A pull request's title follows the commit style. Its body fills in `.github/pull_request_template.md`.
- One change per commit. Do not rewrite commits that are pushed.

## Releases (maintainer-only)

Prepare on the branch, then stop and ask before each step that others can see.

1. Pick the version by [Versioning](docs/versions.md#versioning). Set it in `package.json`.
2. In `CHANGELOG.md`, date its heading: `## 0.2.0 — 2027-01-15`. Check that the entry covers every change since the last tag.
3. Check that the versions in [Tested versions and limits](docs/versions.md#tested-versions-and-limits) are the ones you tested with, and that
   collie has a release with the oldest one.
4. Run `check`, `test`, `test:install` and `test:e2e`. **Stop here: show the changelog entry and wait for the go.**
5. Commit as `release: v<version>` and get the branch onto `main`. Wait until CI is green on that commit of `main`.
6. Tag that commit and push the tag: `git tag -a v<version> -m "herdr-collie <version>"`.
7. Make the GitHub release "herdr-collie `<version>`" from the tag, with the changelog entry as its notes.

Never move or reuse a published tag. Fix a bad release with a new patch release.

## External contributors

- Work in a fork and open a pull request against `main`. Do not push branches or tags here, and leave out the version number and the
  release date.
- Ask in an issue before you change a contract, a safety rule or the link.
- For a bug, search the open and closed issues first. Then give the steps, what you saw and expected, and the versions of Herdr and collie.
  Report only what you reproduced, and leave out tokens and private project names.
- Say in the pull request which checks and tests you ran, and which you could not.

## Upkeep

When a command, layer, contract or release step changes, update `README.md`, `docs/` or `CONTRIBUTING.md` first, then this file, in the same
change. This file holds what the code cannot say: link to the docs instead of repeating them. `CLAUDE.md` only includes this file.
