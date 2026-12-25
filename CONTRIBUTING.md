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
| Unit        | collie's protocol, the kept data, sections and wording, log lines, and the panel's state        | `bun run test`                               |
| Interaction | whole panels and the shared link against a made-up port: choosing, following, scrolling, hidden | `bun run test`                               |
| Integration | the link and the actions on a real collie daemon: killed, port off, a flood, a held target      | `bun run test`                               |
| UI render   | each screen's text and structure, as snapshots                                                  | `bun run test`                               |
| Mod check   | Herdr loads and draws the mod                                                                   | `herdr-app check mods/collie` in a test home |
| Install     | the mod and `keys.json` in an empty Herdr home: no error, and the panel opens                   | `bun run test:install`                       |
| End-to-end  | the real mod in a real window: each place, tab and state, logs, two panels, hidden, reload      | `bun run test:e2e`                           |

The install test and the end-to-end test start their own Herdr window, with its own home, core session and collie daemon.
They are macOS only, and need:

- a window that is drawn: work on an ordinary desktop, not beside a full-screen app, do not cover the window whole, and keep the
  display awake;
- a short path: macOS allows a socket's path 103 bytes, so in a long checkout set `COLLIE_E2E_ROOT` to a folder that does not exist yet;
- `herdr-app` and herdr-core's `hc` on PATH, and Herdr in `~/Applications/Herdr.app` (or set `COLLIE_E2E_APP`).

Screenshots go to `.tmp/e2e-shots/`.
