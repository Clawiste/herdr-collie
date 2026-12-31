# Troubleshooting

`herdr-app status` lists errors in `keys.json`, layouts and mods. Look there first when Collie does not show at all.

- **A key that should work everywhere does nothing.** Check that `keys.json` has [its line](keys.md#keys-that-work-everywhere) in
  `global`, and that the three folders `collie-run`, `collie-test` and `collie-stop` are in `mods/`. A second press within 2.5 seconds
  counts as the same one.
- **A key in the panel does nothing.** Click the panel first: it needs the keyboard. An open list or question takes all keys until
  `esc`. After you choose a run, a key that moves in the log does nothing until that log has loaded.
- **A command such as `collie.help` acts in another panel than the one you used last.** This can happen with several panels on screen
  once the mod was loaded anew, as after an update: Herdr does not tell the mod which panel is which. Click a run or a tab in the one you
  want first.

## When collie can't be read

What the panel knew stays on screen under a line that says so, with the time of the last update. When it knew nothing yet, the message
fills the panel. Where it says that it tries again by itself, you need not do anything; a button asks at once.

- **"Connecting to collie…"** Nothing to do. It shows only when connecting takes longer than 0.3 seconds.
- **"Collie isn't installed"** There is no `collie` on Herdr's PATH. Follow
  [collie's install steps](https://github.com/Clawiste/collie#install), then press "Try again".
- **"Collie didn't start"** The line below it is collie's own reason. Fix that, then press "Try again".
- **"Turn on collie's port"** Add the two lines that the panel shows to `~/.config/collie/config.toml`. It connects by itself a few
  seconds after you save them.
- **"No word from collie since `<time>`"** The connection was open and nothing came over it. The panel makes a new one by itself.
- **"Collie's daemon is gone"** It was stopped or it crashed. `collie daemon` in a terminal starts it, and so does any other collie command.
  The panel does not do that by itself, since somebody may have stopped it on purpose. On another machine there is
  [one rare exception](other-machines.md#when-the-daemon-there-was-stopped).
- **"Collie doesn't answer: `<reason>`"** The panel tries again by itself. If it stays, run `collie status` in a terminal: it says the same
  reason or a better one.
- **"Collie refused the panel's token"** Collie writes a new token to `desktop.json` each time its daemon starts, and the panel connects by
  itself then. If it stays, two daemons may use one state folder.
- **"Update collie"** Collie is older than this panel. Update it, then run `collie daemon stop` when nothing important is running: the
  runs end with the daemon.
- **"Update this panel"** The panel is older than collie. [Update it](../README.md#update-and-remove).
- **"the daemon is an older build"** You updated collie, and its old daemon still runs. All works; `collie daemon stop`, when nothing
  important is running, lets the new one start.

## On another machine

- **"Can't reach `<machine>`"** Herdr has no connection to it. The text says why. The panel tries again by itself.
- **"`<machine>` needs a login"** Run `hc machine login <machine>` in a terminal; the button copies that line. The panel connects by itself
  once you are logged in.
- **"No answer from `<machine>` since `<time>`"** The machine is connected, but collie there neither answers nor fails. It may be asleep or
  very busy. The panel tries again by itself.
- **"Collie wasn't found on `<machine>`"** It is neither on the PATH that Herdr has there nor at `~/.local/bin/collie`. Install it there, or
  link it to that place, then press "Try again".
- **"Update collie on `<machine>`"** The collie there has no `collie events`, or is older than this panel. Update it there, then run
  `collie daemon stop` there when nothing important is running.

## When there is nothing to show

- **"No targets found in `<folder>`"** Collie finds Cargo, Xcode and npm projects by itself. For anything else, add a `collie.toml`, then
  press "↻ Look again". For a Tuist project without its Xcode project, run `tuist generate`.
- **"collie.toml has a mistake"** The panel shows collie's words for it. Fix the file; the panel sees that by itself when it is shown again
  or gets the keyboard, or when you open the list of targets with `1`. Where it is there, "↻ Look again" does the same.
- **"No folder"** Only in the [right-hand panel](right-hand-panel.md): Herdr names no folder for the focused pane. Go to a terminal.
- **"Loading…"**, **"loading…"**, **"loading simulators…"** Collie has not answered yet. What you type into a list of targets or simulators
  counts already.
- **"no target matching "`<text>`""** No target of this folder has that text in its name. Type less, or press `esc`.
- **"nothing running"** No run goes on. Choose a target with `1`, then `r` starts it.
- **"not running"** The chosen target has not run yet. `r` starts it.
- **"no output yet"** The run has written nothing so far.
- **"no output"** The run ended without writing anything.
- **"no output since you cleared"** `c` cleared the view. New lines show as they come.
- **"nothing matches the filter"** The run has lines, but none that fits. Press `f` and empty the field, or click the chip `All`.
- **"not run · r to run all"** The tests of that target have no results yet.
- **"no test results: see the logs (t)"** The run ended before collie could read results from it. `t` shows its log.
- **"no builds in this worktree yet · u to scan TODOs"** Errors and warnings come from builds. Run a target, or press `u` for the TODOs.
- **"no problems"** The last builds named none.
- **"nothing new on this branch"** There are problems, but this branch added none of them. `b` shows all.
- **"no `<branch>` build of `<targets>`: their warnings aren't compared"** Collie knows which warnings are new only once those targets were
  built on that branch too. Build them there once.
- **"no iOS runtimes installed"** Xcode has no simulator runtime. Add one in Xcode's settings, under Components.
- **"no device matching "`<text>`""**, **"no device matching "`<text>`" on `<runtime>`"** No simulator has that text in its name. Type less, or
  pick another runtime with `i`.
- **"couldn't read the targets"**, **"couldn't read the results: `<reason>`"**,
  **"couldn't read the problems: `<reason>`"** The reason beside it is collie's own. What was read before stays in the list.
  The panel reads again when it is shown again or gets the keyboard.

## When it says that it can't

A message stands at the bottom for 4 seconds, and those about your shell and about an interruption for up to 20.

About a run or a target:

- **"An exec run cannot be run again: `<run>` has no target. Run its command again with collie exec."** Collie keeps no target for such a run,
  so there is nothing that `r` could start.
- **"`<target>` is not running"**, **"this run of `<target>` has ended"** There is nothing to stop or to open.
- **"this run of `<target>` has ended: a newer one is live"** `r` or `F` would stop the newer run, so nothing was started. Choose that run in
  the running list, then press `r` to restart it.
- **"`<target>` is already starting"**, **"`<target>`'s simulator is already being changed"**, **"`<target>`'s pin is already being
  changed"** Your first press counts. Wait for it.
- **"pins need a newer collie"** Collie 0.2.0 has no pins. Update it. When you have, its old daemon may still run: see "the daemon is an older
  build" above.
- **"only a target of this folder can be pinned"** What is on show is a run of another folder, or a command that `collie exec` started.
  Choose a target with `1`, then press `P`.
- **"still starting `<target>`"** Collie has not said yet that it runs. A long build does this; its log says how far it is.
- **"collie did not start `<target>` in time"** Collie did not say within 10 minutes that it runs. Look at `collie status`, then press `r` again.
- **"without the variables from your shell's startup files: `<shell>` did not finish them in 10 s"**, **"without the variables from your
  shell's startup files: `<shell>` ended before collie started"** The target runs, but it lacks what `.zshrc` and the like set. A startup
  file waits for an answer, hangs or leaves the shell. Open a new terminal to see where, fix it, then press `r` again.
  [Your shell](safety.md#your-shell) says more.
- **"without the variables from your shell's startup files: Herdr could not find out which shell you have"** The same, but the panel's
  question for `$SHELL` got no answer, as when the machine is slow. Press `r` again. When the target did not start either, these three
  messages stand in brackets after the reason, such as `PORT is not set (without …)`: the missing variables may be why.
- **"did not start `<target>`: `<shell>` hangs and could not be ended"** Nothing was started. Find the shell with `ps`, end it, and press `r`
  again.
- **"`<holder>`: run it again to take it over"** Somebody else holds what the run needs, and you had gone on to something else
  when collie said so. Choose the target and press `r`: the panel then asks whether to take it over.
- **"still reading the targets"** The panel was just opened and does not know yet what the target is. Press the key again in a moment.
- **"couldn't read the targets: `<reason>`"** The reason is collie's own. Fix that, then press `1`, which reads them again.
- **"no finished runs in this repository"** You pressed `3`, but nothing that ran in this worktree or in another one of its repository has
  ended yet, so the running list has no RECENT line. Finished runs of other projects are not listed. With collie
  0.2.0, neither is one whose worktree was deleted, unless that lay inside the repository's folder.
- **"still reading the finished runs"** You pressed `3` before collie answered. The RECENT line comes with its answer.
- **"couldn't read the history: `<reason>`"** You pressed `3`, but collie could not say what ended earlier. The reason is collie's own. The
  panel reads again when it is shown again or gets the keyboard.
- **"no dibs"** You pressed `4`, but nobody holds a port, a simulator or anything else.
- **"that dib is already gone"** You released or renewed it just when its run ended or somebody else released it. There is nothing left to do.
- **"`<dib>` was out of view: press `<key>` again"** You pressed `x` or `n` while the selected dib was scrolled out of the running list, so
  nothing was released or renewed. It is in view now: check it, then press the key again.
- **"the panel is too low to show the selected dib"** You pressed `x` or `n`, but the running list has no room for one line. Nothing was
  released or renewed. Make the panel higher.
- **"no target matching "`<text>`""** You pressed `enter`, but no target of this folder has that text in its name. Type less, or press `esc`.
- **"the highlighted target is gone: move to another first"** It went away while the list was open. Move with `↑` and `↓`, then press `enter`.
- **"`<target>` is gone: choose another"** The target that you clicked went away just before. The list shows those that are there now.

About its tests:

- **"`<target>` has no tests"** The target on show runs none, so it has no Tests tab. Choose one that does in the targets, with `1`.
- **"no target on show: choose one with 1"** Press `1` and choose a target of tests, then press `2` again.
- **"this worktree has no tests"** Collie found no targets in this folder at all.
- **"this run isn't over: F reruns the failed tests once it is"** Wait until the run on show ended, then press `F` again.
- **"it failed in another run: open that one from the recent runs (3)"** The results are of an older run than the one on show, so its log is
  not there. Choose that run under RECENT, then the test.
- **"no failed test to open"** None of the results on show failed, so `enter` has nothing to open.
- **"only a failed test opens in the logs"** The chosen test passed or was skipped, so no place in the log belongs to it. Choose a failed one,
  or press `t` for the whole log.
- **"no test selected to mark"** Move to a test or a group in the Tests tab with `j` and `k`, then press `space`.

About its port, its terminal and its simulator:

- **"`<target>` has no port or running simulator"** `o` opens one of the two.
- **"`<simulator>` is on `<machine>`: it can't be opened from here"** Open it on that machine.
- **"collie does not know which terminal started `<target>`"**, **"`<target>` runs on `<machine>`, which does not say which terminal started
  it"**, **"the terminal that started `<target>` is gone"** There is no terminal to go to.
- **"`<target>` uses no simulator"**, **"`<target>` runs on `<device>`, not on a simulator"** `d`, `i` and `h` are for a target that runs on a
  simulator.
- **"`<device>` is unavailable: unlock it and bring it onto the Mac's network, or connect it by cable"** Then pick it again.
- **"`<runtime>` has no devices"** Add a simulator for that runtime in Xcode, or pick another runtime.
- **"no iOS runtimes installed"** Add one in Xcode's settings, under Components.
- **"couldn't open port `<port>`: no address for `<machine>`"** Herdr does not know under which name that machine is reached. Open the address
  in a browser yourself.

About logs, problems and files:

- **"log no longer kept"** Collie keeps only the logs of the last runs.
- **"no further match"**, **"no file to open: the build failed without one"** There is nothing more to go to.
- **"`<path>` isn't in this worktree"** The build names a file of another checkout, or one that is gone.
- **"can't open `<path>`: focus a space on `<machine>` first"**, **"can't open `<path>`: focus a space on this computer first"** An editor
  opens in the focused space, so that one must be on the machine of the file.
- **"can't open `<path>` from here: $EDITOR is not set on `<machine>`"** Set it there in your login shell's profile.
- **"`<editor>`: no such program"** `$EDITOR` names a program that is not on the PATH. Set it to one that is, or to its whole path.
- **"couldn't open `<path>`: `<reason>`"** The reason is that of your editor's pane, or of `open`.

About the panel and its connection:

- **"can't start `<target>`: `<machine>` can't be reached"** Wait until the machine is back.
- **"There is no connection to collie."**, **"The connection to collie closed before the answer came."** What you asked for may not have
  happened. The panel connects again by itself; look at the running list, then press the key again.
  With the first message, a dib was not released or renewed, and will not be later either, since by then its number could be another dib's.
  After a pin, the panel reads the targets again, so the star shows whether it worked.
- **"Herdr interrupted Collie: look whether your last key or click did anything"**, **"Herdr interrupted Collie, so it may not have been
  sent"**, **"Herdr interrupted Collie: look whether `<target>` started before you start it again"**, **"Herdr interrupted Collie: `<path>`
  may not have opened"**, **"Herdr interrupted Collie: port `<port>` may not have opened"** The computer was so busy that Herdr broke the
  panel off in the middle. The panel goes on by itself, but never does again what you asked for, since it may have happened. Look at the
  running list, then press the key again if it is needed.
- **"The window was hidden before Collie had a connection: what you asked for was not sent."**, **"Collie's panel closed before it had a
  connection: what you asked for was not sent."** Press the key again.
- **"The request is too long to send."** You marked very many tests. Run the target, or fewer of them.
- **"Collie's answer was cut off."** Press the key again. If it stays, the collie command says more in a terminal.
- **"Herdr's window did not draw in time, so Collie did nothing"** Two or more panels were asked, and for 5 seconds none was drawn, so it was
  not clear which one you meant. The computer is very busy. Press the key again.
- **"`<key>` closes Herdr's focused pane: can't tell the Collie panes apart"**, **"Close pane in the palette closes Herdr's focused pane: can't
  tell the Collie panes apart"** Two or more Collie panes are in this tab, and Herdr tells none which one it is. Close the focused pane with
  that key, or with "Close pane" in the palette when no key is set.
- **"this layout gives the panel no column to hide"** You put the panel into a place of your own. Take it out of your layout, or hide the
  place with your own key.
- **"couldn't save the metadata choice: `<reason>`"**, **"couldn't save whether the running list is shown: `<reason>`"**, **"couldn't save whether the recent runs are open: `<reason>`"** The choice counts until the
  panel is closed. Herdr could not write its storage.

## When a key that works everywhere can't

These are Herdr's own small messages. Nothing was started or stopped unless the message says so.

- **"nothing is running in `<folder>`"**, **"no target in `<folder>`"**, **"no test target in `<folder>`"** The keys look in the folder of the
  focused terminal. Go to a terminal of the project.
- **"no folder to look in"** Herdr names no folder for the focused pane. Go to a terminal.
- **"couldn't look into `<folder>`"**, **"couldn't look up the runs of `<folder>`"** The line below it is collie's own reason.
- **"`<target>` is already starting"**, **"`<target>` is already stopping"** Your first press counts. Wait for it.
- **"without the variables from your shell's startup files: `<shell>` did not finish them in 10 s"**, **"without the variables from your
  shell's startup files: `<shell>` ended before collie started"**, **"without the variables from your shell's startup files: Herdr could not
  find out which shell you have"** The line above it says whether the target started.
  [The panel's message](#when-it-says-that-it-cant) is the same one.
- **"couldn't start `<target>`"**, **"couldn't stop `<target>`"** The line below it says why.
- **"collie does not say whether `<target>` started"** Look at the panel or at `collie status`.
- **"Herdr's window did not draw in time, so nothing was done"** The key acts on what the panel shows, and for 5 seconds Herdr drew nothing. It
  does not guess another target. Press the key again.
- **"Collie was reloaded, so nothing was done"** Press the key again.
- **"Collie was reloaded while `<doing>`"** The mod was loaded anew in the middle of it. Look at the panel or at `collie status`.
- **"Herdr interrupted Collie, so nothing was done"** The computer is very busy. Press the key again.
- **"Herdr interrupted Collie while `<doing>`"** It may have happened or not. Look at the panel or at `collie status` before you press the key
  again.
- **"collie is not installed"** Follow [collie's install steps](https://github.com/Clawiste/collie#install).
- **"collie was not found on `<machine>`, neither on Herdr's PATH there nor at ~/.local/bin/collie"** Install it there, or link it to that
  place.
- **"collie answered something that this version does not know"** Update collie and [this panel](../README.md#update-and-remove).
- **"couldn't do what the key asked for"** The line below it says why.
