# herdr-collie

A mod for the Herdr desktop app, in plain JavaScript: a panel with what collie runs, its logs, tests and problems. The
[README](README.md) says what it does, [CONTRIBUTING.md](CONTRIBUTING.md) how to set up and test it, and
[docs/parity.md](docs/parity.md) is the spec: every view, key, mouse action and state, and the differences D1 to D8.

Rules for writing any Herdr mod are in Herdr's own guide, `~/.config/herdr-app/AGENTS.md`. Read it before you touch
`mods/collie/`. Every `AGENTS.md` under `.tmp/` is a copy that a test's Herdr home got: ignore those.

## Project rules

- `main` is what people install, so it is always a released state. Work on a branch.
- Commit, push, open a pull request, merge, tag or release only when the person you work for asks for that step.
- Do what was asked. List other fixes you would make instead of making them.
- Fix a bug where it starts, and add the test that would have caught it.
- Say what you ran and what you saw. Do not call a screen or a key working when only its unit test ran.
- The mod needs no change in collie. In `docs/parity.md`, fill in only the Test column.
- The mod never edits collie's config, never restarts or stops its daemon, and starts it at most once per module load.

## Layers

All of the mod is in `mods/collie/`. Herdr loads these files as they are, so there is no build step.

| Part               | Owns                                                                | May import                                           |
| ------------------ | ------------------------------------------------------------------- | ---------------------------------------------------- |
| `core/`            | the protocol, the last known data, rows, wording, rules; no effects | `core/`                                              |
| `flows/`           | the steps with effects: the link, requests, `collie run`, opening   | `core/`, `flows/`; the app only through a `FlowHost` |
| `state/reducer.js` | one panel's state: a message in, the next state and its effects out | `core/`, `flows/`                                    |
| `ui/`              | drawing the state                                                   | `core/`, `state/`, `ui/`, `gpui-kit`, `gpui-base`    |
| `host.js`          | the one adapter over the app; implements `FlowHost`                 | `core/`, `herdr`, `net`                              |
| `main.js`          | the view: wires the rest together and runs the effects              | everything                                           |

The table is about code that runs; a JSDoc type may come from any layer. ESLint checks the first four rows.

- Plain JavaScript with JSDoc types, checked by `tsc` in strict mode. No TypeScript files in the mod.
- No runtime dependencies. The app provides `herdr`, `gpui-kit`, `gpui-base` and `net`; `package.json` holds only checks.
- Make a wrong state impossible to write: a union whose members carry their data, not flags beside nullable fields.
- `gpui-kit.d.ts` and `jsconfig.json` inside the mod are written by `herdr-app check` and git-ignored. Never edit them.

## Module map

Only `core/result`, `flows/host`, `flows/link`, `ui/palette`, `ui/states`, `host.js` and `main.js` exist so far. The rest is
the plan. The names are a guide: merge small files, and add no layers.

- `core/`: `result`; `keys`, `age`; `protocol` (hello, line splitter, joining `part` lines, a line to a typed message,
  refusals); `snapshot` (applies one message to the last known data, `reset` over several pages included); `records` (the
  bounded record store); `log-rows` (filter, search, fold, marks, wrapping: records in, display rows out); `sections` (sections,
  which run a target shows, badges, queue and dibs wording); `repos` (`.git` text to repo); `report`, `test-tree`, `problems`;
  `actions` (what an action may do now, and its refusal text); `commands` (the one list of commands, keys and help text).
- `flows/`: `host` (types only); `link` (the shared link: connect, retry, pause, subscribers); `tcp-link` and `exec-link` (the two
  transports); `requests`; `run` and `open` (`collie run`; open a port, simulator or file).
- `ui/`: `palette`, `frame`, `buttons`, `drawing`, `screen`, `sidebar`, `header`, `log`, `report`, `problems`, `sheets`, `states`.

Components: extend spacr's buttons, frame and sheets (one sheet at a time, `esc` works). One tab strip for sidebar and content,
one sidebar row for runs, targets, history and dibs, one banner and one full-pane state driven by `Connection`. The log view is
`v_virtual_list`. Add no other component without asking.

Tickets, in order: 1 scaffold; 2 link; 3 running list, header, live log, wide layout; 4 full log view; 5 actions, targets, history,
dibs, simulator; 6 tests tab, report, problems; 7 all sizes, keys, mouse, help; 8 remote spaces; 9 docs, recipe, preview, audit.

## Interfaces

`FlowHost` is in `flows/host.js`. It has `exec` now, and grows to this:

```js
exec(program, args, { cwd?, on, timeout? })  // ExecOutcome; ticket 8 adds the reasons "unreachable" and "needs-login"
connect(port)                                // Promise<Socket>, 127.0.0.1 only
readFile(path, on)                           // Promise<string | null>
sleep(ms); now(); visible()                  // visible: the window
command(name, args)                          // Result: pane.focus, pane.split, …
openUrl(url)                                 // http and https only
// Socket: write(text) => Promise<void>, read() => Promise<string | null> (null: closed), close()
```

`host.js` also gets `load(key)`, `save(key, value)`, `copy(text)`, `bindings()` and `panelShown()`, for `main.js` only.

Both transports give the same link:

```js
/** @typedef {object} Link
 * @property {() => Promise<LinkEvent>} next
 * @property {(logs: string[]) => void} follow
 * @property {(method: string, params: object) => Promise<Result>} request
 * @property {() => void} close */
/** @typedef {{ kind: "message", message: Message }
 *   | { kind: "refused", code: "protocol" | "bad_token" | "bad_request", daemon: number | null }
 *   | { kind: "closed", reason: string }} LinkEvent */
// open(host, { since: string | null, logs: string[], tail: 5000 }) => Promise<Result<Link>>
```

- TCP: one socket and a line splitter. Every request adds `cwd`, `holder: "herdr-collie"` and `terminal: null`.
- Exec, for other machines: a loop of `collie events --since … --logs … --tail 5000 --timeout 20s --group 500ms`, asked again at
  once on `more`. `follow` applies from the next call. Requests become `collie --json` calls in the panel's folder: `targets`,
  `sims`; `sim.set` is `sims set <target> …`; `history` is `history --all --limit N`; `tests` is `tests <target>` or
  `tests --run <id>`; `problems [--new] [--rescan]`; `logs --since <cursor>`; `stop <target>`; `lease.release` and `lease.renew`
  are `dibs release <id>` and `dibs renew <id>`.
- The mod starts collie everywhere as `env -u HERDR_PANE_ID -u HC_TERMINAL_ID -u CLAUDE_CODE_SESSION_ID
COLLIE_HOLDER=herdr-collie collie …`, so its CLI calls and its requests have one holder. Exit 127 from `env` means collie is
  missing.
- Panel props are `{ cwd: string, machine: string | null }`. Opened from the palette it gets none, and takes the focused space's.
  Commands are `collie.<name>`, one for each of K1 to K51.

## State

Three separate stores, so a log line never passes through the reducer.

1. The link's, one per machine and shared by all panels:

   ```js
   /** @typedef {{ kind: "connecting", since: number }
    *   | { kind: "live", lastMessageAt: number }
    *   | { kind: "silent", lastMessageAt: number }                     // 25 s without a message
    *   | { kind: "retrying", lastTryAt: number, reason: string }       // the daemon is gone
    *   | { kind: "paused" }                                            // the window is hidden
    *   | { kind: "not-installed" }
    *   | { kind: "port-off" }                                          // this computer only
    *   | { kind: "wrong-protocol", daemon: number }
    *   | { kind: "refused-token" }
    *   | { kind: "unreachable", machine: string, lastTryAt: number, reason: string }} Connection */ // another machine only
   ```

   Beside it `known: null | { snapshot, cursor, at }`. "Stale" is derived, never stored: `known` is there and the connection is not
   `live`.

2. Records: one bounded store per followed run, shared.
3. The panel's, one per copy, in the reducer: folder, selection; the tab as a union (`logs`, `report`, `problems`) with its own data;
   requests as `idle`, `loading`, `failed`, `ready`; at most one `sheet`; the log view: at the bottom or anchored to a record, plus
   filter, search, expanded records and marks.

## The link

- A module-level `Map<machine | null, SharedLink>`, made from `init`, never on import: module code runs once per window and all
  copies share it. Copies subscribe with `{ logs, wake }`; the link follows the union of the runs on screen.
- `cx.notify()` redraws only the copy that owns that `cx`, so each copy waits in its own task and the link wakes it. Join all wakes
  of a window into one beat: status at once, then at most two a second.
- Start the read loop with `cx.spawn(body, { owner: null })` and end it when the last subscriber leaves. Unproven, for ticket 2: that a
  mod reload ends the old loop and socket. If not, one copy owns the loop and another takes over.
- Send the hello at once after connecting: the daemon drops a silent connection.

Opening:

1. Once per module load, `collie --json daemon`. It starts the daemon when none runs, tells "not installed", and names the socket,
   whose folder is the state folder.
2. Read `desktop.json` there and connect. After a start or a config change, allow about 6 s for the file before `port-off`.
3. On `bad_token`, read the file again once, then `refused-token`.
4. On a later loss, retry by reading the file again. Never call `collie daemon` again.
5. If the file stays away or its port is dead, run `collie events` once per loss: `unavailable` means the daemon is gone, success
   means the port is off.

Decided for `port-off`: show the two config lines (`[desktop]`, `enabled = true`) with a Copy button, and connect by itself once they
are saved.

"The daemon is an older build" (X3): the CLI warns once per holder and daemon build, on stderr. Read stderr of every CLI call, save the
warned `built` in localStorage, and show the banner while the port's answers carry that `built`.

The repo of a run: rows carry `worktree` only. Read `<worktree>/.git` once per new worktree and cache it. `gitdir: <common>/worktrees/x`
gives `<common>`, any other `gitdir:` is itself the repo, and no readable file gives `<worktree>/.git`.

## Logs

- Keep 5,000 records per run in a ring with a version counter. Every record reaches the store in order. Drop a run's store when no
  panel shows it and it is not the last one shown.
- Compute display rows step by step: append the new, drop the evicted. Rebuild only when width, filter, search, fold or metadata
  changes. `render()` also runs on unrelated Herdr changes, so it only reads prepared rows.
- One list item per wrapped display row, all the same height. Anchor a scrolled-up view to a record's key, not an index.

## Gotchas

Protocol (collie's `docs/events.md`):

- `reset: true` is only on the first page. It can come without `processes`, which means none.
- Records can lag behind state. The first message is state only.
- Hello's `logs` replaces the cursor's runs, so name every run again on reconnect.
- `part` lines join into the whole answer frame, `{ id, result | error, … }`.
- One line can span many reads, and one read hold many lines. All of it is ASCII, and there is no TextDecoder: go by char code.
- `skipped` happens on the exec link. Show it as a gap row.
- Run ids contain spaces: `cargo test-17`.

Herdr:

- A cancelled task leaves its promise pending for ever. Never await another copy's task.
- A socket read times out after 30 s. The 25 s silence check needs its own timer.
- Timers run while the window is hidden, `render` does not: notice hiding from a timer. No flag says "this panel is visible"; derive
  it from `panes()` and `spaces()`. Hidden panels neither follow logs nor redraw.
- `setShared` saves to disk and redraws every mod. Never use it for live data.
- `v_virtual_list` needs a definite height, stated row heights and unique keys. No handlers inside rows; use `on_item_click`.
- Make inputs and scroll handles in `init`, never in `render`. Never keep a `cx`.
- `herdr-app check` runs `init` for real and refuses 127.0.0.1: return early on `checking()`.
- `open_url` takes only http and https. Simulators and files need a short `open …` through exec.
- After a reload in a remote space, a panel opened from the palette takes the machine of the space that is focused then, which may
  be another one than it was opened in. Ticket 8 settles it.
- Remote terminals are `machine/t7`: prefix them before `pane.focus`. `terminal` is null on runs forwarded to collie's `[remote]` Mac, so
  jumping is off there, with a reason.
- Highlighting inside a row is not possible outside markdown: colour the whole row for search hits, as the TUI does.
- `line_height(28)` is 28 times the text size, whatever the types say. Write `line_height("28px")`.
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
- Bun shares mocked modules between test files: every `mock.module("herdr", …)` must have every name the mod imports from it.
- `kit.js` stands in for the drawing kit. Extend it instead of writing another.
- A changed screen changes `tests/ui/__snapshots__/`. Run `bun test tests/ui --update-snapshots`, then read the diff line by line.
- Keep load tests short, stop only what the test started, and leave no window, core or daemon behind.

## Safety

- Every value from outside, such as a run's name or a path, goes to a program as its own argument. Never build a command by joining strings.
- Never store, print or log the token in `desktop.json`.
- Pin each GitHub action to a commit, with its version in a comment. Keep `permissions: contents: read`.

## Docs

- `README.md` and `docs/` are the manual. Each fact has one home; link to it.
- Each change a user can see gets an entry in `CHANGELOG.md`, in the same change.
- Write short, plain sentences with an example. A code comment gives a reason the code cannot show.

## Commits and pull requests

[Conventional Commits](https://www.conventionalcommits.org): `<type>: <subject>`, with the types `feat`, `fix`, `perf`, `refactor`, `test`,
`docs`, `build`, `ci`, `chore`. The subject is imperative and lowercase, has no full stop, and is under 72 characters. A pull request's
title follows the same style; its body fills in `.github/pull_request_template.md`. Do not rewrite commits that are pushed.

## Upkeep

When a command, layer, interface or rule changes, update this file in the same change. When a planned part is built, its code is the
truth: shorten the plan here to what the code cannot say.
