# Contributing and testing

You need [Bun](https://bun.sh) at the version in `.bun-version`, and [actionlint](https://github.com/rhysd/actionlint) for
`check`. The mod itself uses nothing from `node_modules`; the packages are only the checks.

```sh
bun install --frozen-lockfile
bun run types:fetch   # Herdr's API types, at the tested tag, into types/app/
bun run check         # format, lint, type check, spelling, dead code, workflows, licences, audit
bun run test          # unit, interaction, integration and render tests
```

The integration, install and end-to-end tests run a real collie that has `collie events`: the one on PATH, or the one
`COLLIE_BIN` names. They copy it and give the copy a home and a state folder of its own under `.tmp/`, so your own daemon is
never reached.

```sh
COLLIE_BIN=~/code/collie/target/debug/collie bun run test
```

| Layer       | Proves                                                                                          | Run with                                     |
| ----------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Unit        | reading collie's protocol, the last known data and the kept log records                         | `bun run test`                               |
| Interaction | what the panel starts, what it makes of each answer, and the shared link against a made-up port | `bun run test`                               |
| Integration | the link on a real collie daemon: killed, stopped, port off, a flood of lines                   | `bun run test`                               |
| UI render   | each screen's text and structure, as snapshots                                                  | `bun run test`                               |
| Mod check   | Herdr loads and draws the mod                                                                   | `herdr-app check mods/collie` in a test home |
| Install     | the mod and `keys.json` in an empty Herdr home: no error, and the panel opens                   | `bun run test:install`                       |
| End-to-end  | the real mod in a real window: each place, each connection state, two panels, hidden, reloaded  | `bun run test:e2e`                           |

The install test and the end-to-end test start their own Herdr window, with its own home, core session and collie daemon.
They are macOS only, and need:

- a window that is drawn: work on an ordinary desktop, not beside a full-screen app, and keep the display awake;
- `herdr-app` and herdr-core's `hc` on PATH, and Herdr in `~/Applications/Herdr.app` (or set `COLLIE_E2E_APP`).

Screenshots go to `.tmp/e2e-shots/`.
