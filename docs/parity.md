# Parity with `collie tui`

Every view, key, mouse action and state of `collie tui` (read from collie's `src/tui/` at `81b4d7c`, the tests at `939e8e9`), and what the panel does
with it. "Same" means the same key, words and behaviour. A row is done when its last column names the test that holds it.

Rows marked **D1** to **D9** work differently from the TUI on purpose; the reasons are in [Differences](#differences). Rows marked
**new** are not in the TUI.

## Layout

| Id  | In the TUI                                                                                         | In the panel                                                                                                | Test                                                       |
| --- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| L1  | From 100 columns: a left column with the tabs above and the running block below                    | Same, from 860 px                                                                                           | `layout`, `sizes`; e2e 05                                  |
| L2  | Under 100 columns: tabs and running side by side in a band on top                                  | Same, from 520 to 860 px                                                                                    | `layout`, `sizes`                                          |
| L3  | Under 70 columns: chips on their own line, buttons lose their words                                | Same, under 520 px, with icons as buttons; the running list stands under the tabs. A low panel has no chips | `layout`, `sizes`; e2e 05                                  |
| L4  | The running block takes at most 2/5 of the height                                                  | Same                                                                                                        | `live`; e2e 04                                             |
| L5  | Sidebar hidden: a `☰` button and "⟳ N running" or "nothing running" in the header                 | The `☰` is always there; the count is in the header, in a narrow panel on the bottom line                  | `sizes`; e2e 05                                            |
| L6  | The sidebar choice and the metadata columns are remembered                                         | Same, in Herdr's storage for the mod (not the TUI's `tui.json`)                                             | `log-view`, `panel`, `sizes`; e2e 04 (columns)             |
| L7  | The focused block has a brighter border                                                            | Same, with the theme's accent                                                                               | `live`, `ui/tabs`; e2e 04                                  |
| L8  | The terminal's colours                                                                             | The Herdr theme's colours, light and dark                                                                   | e2e, each picture in both                                  |
| L9  | Bottom line: keys for the focused block, "? keys", messages for 4 s                                | Same                                                                                                        | `commands`, `live`, `sizes`, `interaction/actions`; e2e 05 |
| L10 | A pane in a terminal, opened with `collie tui`                                                     | A Herdr pane, tab or overlay (**D1**)                                                                       | `sizes`, `dock`; e2e 01, 02, 05, 06                        |
| L11 | Sidebar hidden: `3` and `4` bring it back; `1` and `2` leave it hidden, `tab` and `esc` do nothing | Same                                                                                                        | `reducer`                                                  |

## Running block

| Id  | In the TUI                                                                                                | In the panel                                                                         | Test                                  |
| --- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------- |
| R1  | Every live process of every project, in sections: yours, agents, other worktrees, other projects          | Same                                                                                 | `sections`, `live`; e2e 04            |
| R2  | Section headers show only when there is more than "yours"                                                 | Same                                                                                 | `sections`, `live`; e2e 04            |
| R3  | Title with the count, and ↑/↓ for rows out of view                                                        | Same                                                                                 | `live`; e2e 04                        |
| R4  | Badge: state, exit code or signal, port, simulator, `→host` or `@host`, "waiting for a lock"              | Same                                                                                 | `sections`                            |
| R5  | Colours: running green, building and queued yellow, crashed and timed-out red, others dim                 | Same                                                                                 | `sections`, `live`                    |
| R6  | Build progress: bar, `31/126 crates`, `target 2/4 · ~210/323 steps`; `~` when estimated, no total past it | Same                                                                                 | `sections`, `live`                    |
| R7  | `(exec)`, `(build only)`                                                                                  | The same words without the parentheses                                               | `sections`, `live`; e2e 04            |
| R8  | "quiet 12m" when a run that should print has gone silent                                                  | Same                                                                                 | `sections`, `live`                    |
| R9  | Who holds it, the folder for other sections, the age                                                      | Same, but your own runs name no holder; ages step as **D5** says                     | `sections`, `live`; e2e 04            |
| R10 | Choosing a row shows its header and logs                                                                  | Same                                                                                 | `reducer`, `panel`; e2e 04            |
| R11 | Empty: "nothing running"                                                                                  | Same; where the lists stand side by side (**L2**) the empty one is left out          | `live`, `ui/tabs`; e2e 04             |
| R12 | –                                                                                                         | **new** `a`: go to the terminal that started the run; dim when it is gone or unknown | `unit/actions`, `interaction/actions` |

## Target list (`1`)

The TUI has it since [collie's pull request 9](https://github.com/Clawiste/collie/pull/9), later than the commit named above.

| Id  | In the TUI                                                                             | In the panel                                                                                 | Test                                                            |
| --- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| T1  | This folder's targets with their last result and its age; those that only build last   | Same; targets with the same name also say their folder                                       | `unit/tabs`, `ui/targets`; e2e 04                               |
| T2  | Picks up new targets and `collie.toml` edits within 2 s                                | When shown or focused, after a run here, when the list opens, and on "↻ Look again" (**D2**) | `reads`, `shared-link`, `interaction/actions`                   |
| T3  | "no targets found in …", with the error when there is one                              | Same                                                                                         | `unit/tabs`, `ui/targets`, `ui/tabs`; e2e 04                    |
| T4  | "Project.swift found, run `tuist generate`"                                            | Same                                                                                         | `unit/tabs`, `ui/tabs`; e2e 04                                  |
| T5  | A broken `collie.toml`: the error and "fix it; the pane picks it up"                   | Same                                                                                         | `ui/targets`, `interaction/actions`; `integration/link`; e2e 04 |
| T6  | `1` or a click on the name in the header opens it, with the target on show highlighted | Same                                                                                         | `reducer`, `ui/targets`, `interaction/actions`; e2e 04          |
| T7  | What you type narrows it by name, and the highlight goes to the first one              | Same, with a count as in "2 of 8"                                                            | `reducer`, `ui/targets`, `interaction/actions`; e2e 04          |
| T8  | `enter` or a click shows the target and starts nothing. `esc` changes nothing          | Same                                                                                         | `reducer`, `interaction/actions`, `interaction/dock`; e2e 04    |

## Tests tab, beside the logs (`2`)

The TUI has it since [collie's pull request 12](https://github.com/Clawiste/collie/pull/12), later than the commit named above.

The panel also has buttons above the list, each for the chosen test or group: "Open in logs", "Rerun it" and "Mark test". They differ from
`r` and the header's first button in one case: while tests are marked, those two run the marks, and "Rerun it" still runs only the chosen
one. While a run is live, both buttons name a restart, as in "Restart with it". `F` and `↻ Failed` rerun the failed tests of the results on
show, also those of an older run after one that did not build.

Three more differences from the TUI:

- While a target's tests run, `F` always says that it isn't over. The TUI says so only when it knows of failed tests.
- The chosen test stays chosen when you pick another run of the same target that has it too. The TUI chooses none.
- When the chosen test is gone, also after a rerun, one near its place is chosen; in place of a failed test, another failed one while there
  is one. The TUI chooses none until it is back.

| Id  | In the TUI                                                                                                                      | In the panel                              | Test                                                          |
| --- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------- |
| E1  | The tests of the target on show: an ended run's own, else the target's newest. No tab for a target without tests                | Same                                      | `reducer`, `ui/tests`; `integration/link`; e2e 04             |
| E2  | Shows by itself for an ended run with failures; `t` switches and the choice is kept, as is the log once it was opened from here | Same                                      | `report`, `reducer`, `interaction/tests`; e2e 04              |
| E3  | Failed tests first, each on two lines: name and time, then file:line and message                                                | Same                                      | `test-tree`, `report`, `ui/tests`; `integration/link`; e2e 04 |
| E4  | ALL TESTS: a tree of groups and tests, folded until you unfold it; groups with one child are joined                             | Same                                      | `test-tree`, `reducer`, `ui/tests`; e2e 04                    |
| E5  | ✓ ✗ ⊘ with durations; a group shows `✗ n/total`                                                                                 | Same                                      | `test-tree`, `ui/tests`; e2e 04                               |
| E6  | The 5 slowest tests                                                                                                             | Same                                      | `test-tree`, `ui/tests`                                       |
| E7  | Totals, duration, when it ended                                                                                                 | Same                                      | `report`, `ui/tests`; e2e 04                                  |
| E8  | While running: "⟳ 41 done · 2 failed so far · 12s"                                                                              | Same words; the time steps as **D5** says | `report`, `ui/tests`; `integration/link`; e2e 04              |
| E9  | Results of another run than the one on show are dim, after "from another run:"                                                  | Same                                      | `reducer`, `ui/tests`                                         |
| E10 | Marks `●` on tests and groups of one target; the button says "run N marked"                                                     | Same                                      | `test-tree`, `ui/tests`, `interaction/tests`; e2e 04          |
| E11 | A failure of the run on show opens in the logs, from its message on; one of another run says: open that one from the history    | Same                                      | `reducer`, `interaction/tests`; `integration/link`; e2e 04    |
| E12 | `✗n` on the tab                                                                                                                 | Same                                      | `ui/tests`, `interaction/tests`; e2e 04                       |
| E13 | Moving, folding and marking here leave the run on show                                                                          | Same                                      | `reducer`, `interaction/tests`                                |
| E14 | "build failed — enter for its errors" opens the logs at errors; with a test chosen it says "build failed: see the logs (t)"     | Same                                      | `report`, `reducer`, `ui/tests`, `interaction/tests`; e2e 04  |
| E15 | "not run · r to run all", "no test results: see the logs (t)", "X has no tests", "no target on show: choose one with 1"         | Same                                      | `report`, `reducer`, `ui/tests`; e2e 04                       |

## History tab (`3`)

| Id  | In the TUI                                                               | In the panel | Test                           |
| --- | ------------------------------------------------------------------------ | ------------ | ------------------------------ |
| H1  | Ended runs, newest first: this worktree, other worktrees, other projects | Same         | `unit/tabs`, `ui/tabs`; e2e 04 |
| H2  | `✓ 4m ago · 1m12s`, `✗ 65`, `✗ sig 9`, `⏱`, `■`                          | Same         | `unit/tabs`, `ui/tabs`; e2e 04 |
| H3  | "(only)", "(build only)", the folder; dim when it is not here            | Same         | `unit/tabs`, `ui/tabs`         |
| H4  | Choosing a run shows its logs, or its tests when it has failures         | Same         | `reducer`, `interaction/tests` |
| H5  | "no ended runs"                                                          | Same         | `ui/tabs`; e2e 04              |

## Dibs tab (`4`)

| Id  | In the TUI                                                               | In the panel | Test                                                         |
| --- | ------------------------------------------------------------------------ | ------------ | ------------------------------------------------------------ |
| D-1 | Build slots, simulators, devices and ports, each with its holder and age | Same         | `unit/tabs`, `ui/tabs`; e2e 04                               |
| D-2 | Dim lines for who waits for what                                         | Same         | `unit/tabs`, `ui/tabs`                                       |
| D-3 | The remote Mac: "1 of 2 slots free, 3 queued", or its error              | Same         | `unit/tabs`                                                  |
| D-4 | `enter`: "dibs N: x release / n renew 2h / esc cancel"                   | Same         | `ui/tabs`, `interaction/actions`; `integration/link`; e2e 04 |
| D-5 | The count on the tab; "no dibs"                                          | Same         | `ui/tabs`; e2e 04                                            |

## Header and simulator

| Id  | In the TUI                                                                                                             | In the panel                                                          | Test                                                                      |
| --- | ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| P1  | Name, badge, progress, "build only", quiet, holder, up time or how long it took                                        | Same                                                                  | `live`; e2e 04                                                            |
| P2  | "queued for a build slot (2 of 2 busy, machine short of memory)", "queued for a build slot on …", "moving to …"        | Same                                                                  | `sections`, `live`                                                        |
| P3  | "queued for <device> behind <holder>"                                                                                  | Same                                                                  | `sections`                                                                |
| P4  | The folder when the run is not here; "not running"                                                                     | Same                                                                  | `live`                                                                    |
| P5  | Buttons: what `r` starts, as in "Run 2 marked" or "Rerun it" (none for exec), `↻ failed`, `■ stop`, `↗ open`, `⚑ mark` | Same, and open says what it opens: `↗ Open :8080`, `↗ Open simulator` | `ui/tests`, `ui/tabs`, `interaction/tests`, `interaction/actions`; e2e 04 |
| S1  | Runtime ▾ and device ▾; default; template; "(not installed)"; a physical device with its model and state               | Same                                                                  | `sims`, `ui/tabs`; `integration/link`; e2e 04                             |
| S2  | Head on/off, slim on/off, "except …", "running: …", "running slim"                                                     | Same                                                                  | `sims`, `ui/tabs`, `interaction/actions`                                  |
| S3  | Runtime list, then physical devices; an unavailable one is dim and says why                                            | Same                                                                  | `sims`, `ui/tabs`, `interaction/actions`; e2e 04                          |
| S4  | Device list: type to filter, count, "no match", `•` on the current one                                                 | Same                                                                  | `sims`, `ui/tabs`, `interaction/actions`; e2e 04                          |
| S5  | A runtime without the chosen device falls back to its first iPhone and says so                                         | Same                                                                  | `sims`, `interaction/actions`                                             |
| S6  | "applies on next run (r to restart)"                                                                                   | Same                                                                  | `sims`, `interaction/actions`                                             |
| S7  | "loading simulators…", "no iOS runtimes installed"                                                                     | Same                                                                  | `sims`, `reducer`, `ui/tabs`                                              |

## Logs

| Id  | In the TUI                                                                                            | In the panel                                                                                                                                                            | Test                                                   |
| --- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| G1  | The last 5,000 records of the chosen run, live; no line lost                                          | Same, drawn twice a second                                                                                                                                              | `log-rows`, `shared-link`; `integration/link`; e2e 04  |
| G2  | Filter text, with `level=` and `source=` words                                                        | Same                                                                                                                                                                    | `log-view`, `log-rows`, `panel`; e2e 04                |
| G3  | Level chips all, err, warn, info with counts; a chip shows that level and worse                       | Same chips but one "All" for level and source together; a second click on a chip takes it off                                                                           | `log-view`, `log-rows`, `panel`, `live`; e2e 04        |
| G4  | Source chips all, build, out, err                                                                     | Same chips, with the "All" of G3: it takes off the level and the source                                                                                                 | `log-view`, `log-rows`, `panel`, `live`                |
| G5  | Search: matches highlighted, next and previous                                                        | Same                                                                                                                                                                    | `log-rows`, `panel`, `live`; e2e 04                    |
| G6  | A record of many lines folds: `▸ +12 lines`                                                           | Same                                                                                                                                                                    | `log-rows`, `panel`; e2e 04                            |
| G7  | A line of metadata (time, level, source, pid) under records that share it; `meta ▾` picks the columns | Same                                                                                                                                                                    | `log-rows`, `panel`, `live`; e2e 04                    |
| G8  | Marks are rules across the log                                                                        | Same                                                                                                                                                                    | `log-rows`, `panel`, `live`; e2e 04                    |
| G9  | Follows the end; scrolled up it stays put and shows `↑N (G to follow)`                                | Same                                                                                                                                                                    | `log-rows`, `panel`; e2e 04                            |
| G10 | Clear hides what is there now, in this view only                                                      | Same                                                                                                                                                                    | `log-rows`, `panel`; e2e 04                            |
| G11 | When the daemon says it fell behind, the tail is read again and the place kept                        | The tail is not read again: it goes on from where it was, and the place is kept                                                                                         | `log-rows`, `shared-link`, `panel`; `integration/link` |
| G12 | Long lines wrap                                                                                       | Same                                                                                                                                                                    | `log-rows`; e2e 04                                     |
| G13 | Empty: no output yet, nothing matches the filter                                                      | Same                                                                                                                                                                    | `panel`, `live`; e2e 04                                |
| G14 | Copy with the terminal's own selection                                                                | **new** drag in the log or in the chosen problem's message to select, and `cmd-c` copies the selection, else the chosen record; with neither it copies nothing (**D7**) | `log-rows`, `panel`, `problems`                        |

## Problems

| Id  | In the TUI                                                                                      | In the panel                                                                      | Test                                                           |
| --- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| B1  | Errors, warnings, lint and TODOs by file; files sorted by errors, new, count, path              | Same: files with any error first, however many; each file has its counts per kind | `unit/problems`, `ui/problems`; `integration/link`; e2e 04     |
| B2  | Chips all, new, ✗, ⚠, lint, todo with totals; "todo …" while scanning                           | Same                                                                              | `unit/problems`, `ui/problems`, `interaction/problems`; e2e 04 |
| B3  | `+` for a problem this branch added; "vs main: +1✗ −2⚠ · main built 3h ago"                     | Same; the line only while New is on                                               | `unit/problems`, `ui/problems`; `integration/link`; e2e 04     |
| B4  | "no main build of X: their warnings aren't compared", "TODO scan off: …"                        | Same; the first only while New is on                                              | `unit/problems`, `ui/problems`; e2e 04                         |
| B5  | Files with errors or new problems start unfolded                                                | Same                                                                              | `unit/problems`, `ui/problems`; e2e 04                         |
| B6  | Dim while its target rebuilds                                                                   | Same                                                                              | `ui/problems`, `interaction/problems`                          |
| B7  | The chosen one shows its whole message, its path, how old it is, and its log record             | Same                                                                              | `unit/problems`, `ui/problems`, `interaction/problems`; e2e 04 |
| B8  | "(not found in this worktree)"                                                                  | Same                                                                              | `unit/problems`                                                |
| B9  | `enter` opens `$EDITOR` at the line in a split, else `open`                                     | Same, in a Herdr split                                                            | `editor`, `interaction/problems`; e2e 04 (`$EDITOR`)           |
| B10 | Read again after each run here ends                                                             | Same, also for a run in a subfolder outside a repo                                | `reads`, `interaction/problems`; e2e 04                        |
| B11 | "no builds in this worktree yet · u to scan TODOs", "nothing new on this branch", "no problems" | Same                                                                              | `unit/problems`, `ui/problems`; e2e 04                         |
| B12 | The tab shows `✗n ⚠n (+new)`, coloured by the worst new one                                     | Same                                                                              | `unit/problems`, `ui/problems`, `interaction/problems`; e2e 04 |

## Keys

Every key is also a command, `collie.<name>`, for `keys.json`. Keys work while the panel has the keyboard; K52 to K54 work in all of Herdr,
also with the panel closed, once they are in Herdr's `keys.json`. [Keys and commands](keys.md#keys-that-work-everywhere) says which target they take.

| Id  | Where               | Key             | Does                            | In the panel                                                                                          | Test                                                                     |
| --- | ------------------- | --------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| K1  | anywhere            | `q`             | quit                            | Closes the panel (**D1**)                                                                             | `sizes`, `interaction/dock`; e2e 05, 06                                  |
| K2  | anywhere            | `?`             | these keys; `?` or `esc` closes | Same                                                                                                  | `commands`, `sizes`; e2e 05                                              |
| K3  | anywhere            | `tab` `⇧tab`    | next / previous block           | Same                                                                                                  | `reducer`, `interaction/actions`, `interaction/tests`                    |
| K4  | anywhere            | `1`             | choose a target                 | Same                                                                                                  | `reducer`, `interaction/actions`; e2e 04                                 |
| K5  | anywhere            | `z`             | hide / show the sidebar         | Same                                                                                                  | `layout`, `sizes`; e2e 05                                                |
| K6  | anywhere            | `j`/`k` `↑`/`↓` | move in the focused list        | Same                                                                                                  | `reducer`, `panel`                                                       |
| K7  | anywhere            | `r`             | run, build or restart           | Same (**D3**)                                                                                         | `unit/actions`, `run`; `integration/link`, `shell`; e2e 04, 04-variables |
| K8  | anywhere            | `F`             | rerun the failed tests          | Same                                                                                                  | `reducer`, `run`, `interaction/tests`; `integration/link`                |
| K9  | anywhere            | `s`             | stop                            | Same                                                                                                  | `unit/actions`, `interaction/actions`; `integration/link`                |
| K10 | anywhere            | `o`             | open its port or simulator      | Same (**D8** on a remote)                                                                             | `unit/actions`, `interaction/actions`, `far-panel`                       |
| K11 | anywhere            | `t`             | tests / logs                    | Same                                                                                                  | `reducer`, `interaction/tests`; e2e 04                                   |
| K12 | anywhere            | `p`             | problems / back                 | Same                                                                                                  | `reducer`, `interaction/problems`; e2e 04                                |
| K13 | anywhere            | `f`             | filter the logs                 | Same                                                                                                  | `reducer`, `panel`; e2e 04                                               |
| K14 | anywhere            | `/`             | search the logs                 | Same                                                                                                  | `reducer`, `panel`, `interaction/tests`; e2e 04                          |
| K15 | anywhere            | `v`             | metadata columns                | Same                                                                                                  | `reducer`, `panel`; e2e 04                                               |
| K16 | running, history    | `←`/`→`         | previous / next section         | Same                                                                                                  | `reducer`, `interaction/actions`                                         |
| K17 | logs                | `j`/`k` `↑`/`↓` | move the cursor a record        | Same, but at first no record is chosen: then `k` chooses the last one in view, `j` the first (**D9**) | `reducer`, `log-rows`, `panel`                                           |
| K18 | logs                | `enter`         | expand / fold the record        | Same, for the chosen record (**D9**)                                                                  | `reducer`, `panel`                                                       |
| K19 | logs                | `esc`           | back to the sidebar             | Same                                                                                                  | `reducer`                                                                |
| K20 | logs, from anywhere | `m`             | add a mark                      | Same                                                                                                  | `reducer`, `panel`; e2e 04                                               |
| K21 | logs, from anywhere | `[` `]`         | older / newer mark              | Same                                                                                                  | `log-rows`, `panel`                                                      |
| K22 | logs, from anywhere | `n` `N`         | older / newer match             | Same                                                                                                  | `log-rows`, `panel`                                                      |
| K23 | logs, from anywhere | `e`             | expand all / none               | Same                                                                                                  | `reducer`, `panel`; e2e 04                                               |
| K24 | logs, from anywhere | `c`             | clear                           | Same                                                                                                  | `reducer`, `panel`; e2e 04                                               |
| K25 | logs, from anywhere | `g` `G`         | top / end (`home` `end`)        | Same                                                                                                  | `reducer`, `log-rows`, `panel`                                           |
| K26 | logs, from anywhere | `pgup` `pgdn`   | a page up / down                | Same                                                                                                  | `reducer`, `log-rows`, `panel`                                           |
| K27 | anywhere            | `2`             | the target's tests              | Same                                                                                                  | `reducer`, `interaction/tests`; e2e 04                                   |
| K28 | anywhere            | `3` `4`         | history, dibs                   | Same                                                                                                  | `reducer`, `interaction/tests`; e2e 04                                   |
| K29 | tests               | `j`/`k` `↑`/`↓` | select a test or group          | Same                                                                                                  | `reducer`, `interaction/tests`; e2e 04                                   |
| K30 | tests               | `enter`         | open in the logs / fold         | Same                                                                                                  | `reducer`, `interaction/tests`; e2e 04                                   |
| K31 | tests               | `←`/`→`         | fold / unfold                   | Same                                                                                                  | `reducer`, `interaction/tests`; e2e 04                                   |
| K32 | tests               | `space`         | mark a test or group            | Same                                                                                                  | `test-tree`, `reducer`, `interaction/tests`; e2e 04                      |
| K33 | tests               | `r`             | the marked, or it, or all       | Same                                                                                                  | `reducer`, `interaction/tests`; `integration/link`; e2e 04               |
| K34 | tests               | `esc`           | unmark all / back               | Same                                                                                                  | `reducer`, `interaction/tests`; e2e 04                                   |
| K35 | problems            | `enter`         | edit at the line / fold         | Same                                                                                                  | `reducer`, `editor`, `interaction/problems`; e2e 04                      |
| K36 | problems            | `←`/`→`         | fold / unfold                   | Same                                                                                                  | `reducer`, `interaction/problems`; e2e 04                                |
| K37 | problems            | `b`             | new only / all                  | Same                                                                                                  | `reducer`, `interaction/problems`; e2e 04                                |
| K38 | problems            | `w`             | next kind                       | Same                                                                                                  | `reducer`, `interaction/problems`; e2e 04                                |
| K39 | problems            | `u`             | rescan                          | Same                                                                                                  | `reducer`, `interaction/problems`; `integration/link`; e2e 04            |
| K40 | dibs tab            | `enter`         | release (`x`) / renew (`n`)     | Same                                                                                                  | `interaction/actions`; `integration/link`; e2e 04                        |
| K41 | simulator           | `d`             | pick a device                   | Same                                                                                                  | `interaction/actions`; e2e 04                                            |
| K42 | simulator           | `i`             | pick a runtime or device        | Same                                                                                                  | `interaction/actions`; e2e 04                                            |
| K43 | simulator           | `h`             | head on / off                   | Same                                                                                                  | `interaction/actions`                                                    |
| K44 | lists, prompts      | `enter`         | pick                            | Same                                                                                                  | `interaction/actions`                                                    |
| K45 | lists, prompts      | `esc`           | close / cancel                  | Same                                                                                                  | `interaction/actions`, `panel`; e2e 04                                   |
| K46 | lists, prompts      | type            | filter the targets or devices   | Same                                                                                                  | `sims`, `interaction/actions`; e2e 04                                    |
| K47 | lists, prompts      | `space`         | flip a metadata column          | Same                                                                                                  | `reducer`, `panel`; e2e 04                                               |
| K48 | lists, prompts      | `y`             | take over a held target         | Same                                                                                                  | `interaction/actions`; `integration/link`; e2e 04                        |
| K49 | lists, prompts      | `n`             | don't take it over              | Same                                                                                                  | `interaction/actions`; e2e 04                                            |
| K50 | anywhere            | `a`             | –                               | **new**: go to its terminal                                                                           | `unit/actions`, `interaction/actions`                                    |
| K51 | logs                | `cmd-c`         | –                               | **new**: copy the selection, else the chosen record, also while the keys are in the lists             | `reducer`, `panel`                                                       |
| K52 | all of Herdr        | `cmd-r`         | –                               | **new**: run or restart                                                                               | `unit/errand`, `interaction/errand`; e2e 04                              |
| K53 | all of Herdr        | `cmd-u`         | –                               | **new**: run tests                                                                                    | `unit/errand`, `interaction/errand`; e2e 04                              |
| K54 | all of Herdr        | `cmd-.`         | –                               | **new**: stop                                                                                         | `unit/errand`, `interaction/errand`; install, e2e 04                     |
| K55 | anywhere            | `R`             | same as `r`                     | Same                                                                                                  | `commands`, `interaction/actions`                                        |
| K56 | lists, prompts      | `tab` `⇧tab`    | next / previous row             | Same                                                                                                  | `reducer`                                                                |
| K57 | lists, prompts      | `pgup` `pgdn`   | a page up / down                | Same, 10 rows at a time                                                                               | `reducer`                                                                |
| K58 | lists, prompts      | `v`             | close the metadata list         | Same                                                                                                  | `reducer`                                                                |
| K59 | problems            | `cmd-c`         | –                               | **new**: copy the selection or the problem, or all of a file                                          | `unit/problems`, `reducer`, `interaction/problems`                       |
| K60 | tests               | `cmd-c`         | –                               | **new**: copy the failure                                                                             | `unit/report`, `reducer`, `interaction/tests`                            |

## Mouse

| Id  | In the TUI                                   | In the panel                                                                                                                                         | Test                                            |
| --- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| M1  | Click a row, button or chip                  | Same, with a hover colour; a log record lights up whole                                                                                              | `sizes`, `panel`                                |
| M2  | Click a log line: the cursor                 | Same: it chooses the record (**D9**)                                                                                                                 | `log-rows`, `panel`                             |
| M3  | Click a long record: expand                  | Same                                                                                                                                                 | `panel`                                         |
| M4  | Click outside a popup: close                 | Same                                                                                                                                                 | `interaction/actions`                           |
| M5  | Wheel: move a list; scroll the help and logs | Scrolls every list; the choice stays where it is                                                                                                     | `sizes`, `tests`, `problems`                    |
| M6  | –                                            | **new**: what only a key does in the TUI is also clickable: fold, mark a test, filter, search, clear, go to end, help, close, dibs release and renew | `reducer`, `panel`, `actions`, `tests`, `sizes` |
| M7  | –                                            | **new**: drag over the log or the chosen problem's message: select text; past the log's edge it scrolls                                              | `panel`, `interaction/problems`                 |

## Messages and states

| Id  | In the TUI                                                         | In the panel                                                                                                                                                                    | Test                                                                                 |
| --- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| X1  | "X is held by Y. Take it over? y take over / n cancel"             | A sheet "Take over X?" that says who holds it and that taking over stops their process; `y` and `n`                                                                             | `unit/actions`, `run`, `ui/tabs`, `interaction/actions`; `integration/link`; e2e 04  |
| X2  | "daemon gone, reconnecting…"; waits, never starts a second daemon  | A banner "Collie's daemon is gone. Reconnecting…" with "last update 14:02:11" and "Try now"; the old data stays. It starts none by itself, but for the moment that **D4** names | `shared-link`, `states`; `integration/link`; e2e 05, 09                              |
| X3  | "⚠ the daemon is an older build"                                   | Same                                                                                                                                                                            | `ui/tabs`, `interaction/actions`                                                     |
| X4  | Opening the TUI starts the daemon when none runs                   | Same (**D4**)                                                                                                                                                                   | `interaction/link`; `integration/link`; e2e                                          |
| X5  | An exec run cannot be run again; "this run of X has ended" on stop | Same                                                                                                                                                                            | `unit/actions`, `interaction/actions`                                                |
| X6  | A failed action shows the daemon's error                           | Same                                                                                                                                                                            | `run`, `interaction/actions`                                                         |
| X7  | –                                                                  | **new** loading: "connecting to collie…", only after 300 ms                                                                                                                     | `states`; e2e 07                                                                     |
| X8  | –                                                                  | **new** collie is not installed: what to run                                                                                                                                    | `interaction/link`, `states`; e2e 06                                                 |
| X9  | –                                                                  | **new** wrong protocol number: which side to update, and how                                                                                                                    | `shared-link`, `states`; e2e 10, 11                                                  |
| X10 | –                                                                  | **new** token refused: read the file again once, then say so                                                                                                                    | `shared-link`, `states`; e2e 12                                                      |
| X11 | –                                                                  | **new** no message for 25 s (a heartbeat comes every 20 s): "no word from collie since 14:02:11"                                                                                | `shared-link`, `states`; e2e 13                                                      |
| X12 | –                                                                  | **new** a space on another machine: its name in the header; "can't reach macmini" with Try again                                                                                | `exec-link`, `far-link`, `far-panel`, `ui/far`, `states`; `integration/link`; e2e 07 |
| X13 | –                                                                  | **new** a hidden window closes the connection and catches up when shown                                                                                                         | `shared-link`; e2e                                                                   |

## Differences

- **D1 A pane, not a program.** The panel opens beside the terminal, in a tab or as an overlay, all from the command palette.
  `q` closes the panel; runs go on, as they do when the TUI quits. With two or more Collie panes in one tab, `q` and × close none:
  Herdr tells no panel which pane is its own, so it names Herdr's key for closing the focused pane. Over the window it is a window
  of the mod's own: it has the keyboard at once, `esc` closes only what is open in it, and a click beside it does not close it. `q`, its ×,
  or the key that opened it does.
- **D2 No polling for targets.** The TUI asks every 2 s. The panel reads the targets again when it is shown or gets the
  keyboard, when a run here starts or ends, when the list of targets opens, and on a click on "↻ Look again". So a target added while
  you look at the panel shows after one of those, not within 2 s.
- **D3 `r` runs `collie run` through your own shell**, so the run gets the variables that a new terminal of yours has, those of
  `.zshrc` included, also on another machine. So does every other start: a restart, taking over, selected tests, and the keys that work
  everywhere. The TUI passes the environment of the terminal it was started in, which a panel does not have: a variable you exported by
  hand in one terminal is not seen. [Your shell](safety.md#your-shell) says how, and when a run starts without it. Live updates never
  start a program; a button press starts a short one.
- **D4 The panel makes sure once that the daemon runs**, when it opens, with `collie daemon`. It asks again only when the answer was
  lost with a closed panel, or on Try again. It never restarts it. On another machine, collie's program starts a daemon for every request
  but `events`. So there the panel first asks with `events` whether the daemon runs, before it reads anything that no key asked for. A
  stop in the instant between that answer and the read can still be undone, and so can one just before a key such as `r`.
- **D5 Ages move less often.** The TUI redraws every second. Every redraw of a mod redraws the whole Herdr window, so ages
  step at 10 s in the first minute and then each minute.
- **D6 Settings are the panel's own.** It does not read or write the TUI's `tui.json`.
- **D7 Copying.** Text can be selected by dragging only in the log and in the chosen problem's message. `cmd-c` copies the
  selection. Without one it copies the chosen record, all its lines, or in the problems the chosen row, or in the tests the
  chosen failure. In the log, with nothing selected and no record chosen, it copies nothing.
- **D8 Another machine.** `o` on a run there opens the port on that machine's name, not `localhost`; a simulator there cannot
  be opened from here, and the button says so.
- **D9 A record is chosen only by you.** The TUI's cursor is always on a record, and scrolling pulls it along. In the panel no record is
  chosen until you click one, press `j` or `k`, or open a failure or problem at its place in the log. It then stays chosen wherever the
  view goes.
