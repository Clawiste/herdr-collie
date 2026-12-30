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
`COLLIE_BIN` names. They copy it and give the copy a home and a state folder of its own, so your own daemon is never reached. For
the integration tests these are in `/tmp/herdr-collie-…`, for the other two under `.tmp/`.

```sh
COLLIE_BIN=~/code/collie/target/debug/collie bun run test
```

| Layer       | Proves                                                                                            | Run with                                |
| ----------- | ------------------------------------------------------------------------------------------------- | --------------------------------------- |
| Unit        | collie's protocol, the kept data, wording, log lines, the panel's state, the tables in `docs/`    | `bun run test`                          |
| Interaction | whole panels and the shared link against a made-up port: choosing, following, clicks, sizes       | `bun run test`                          |
| Integration | the link and the actions on a real collie daemon: killed, port off, a flood, a held target        | `bun run test`                          |
| UI render   | each screen's text and structure, as snapshots; the states in `docs/troubleshooting.md`           | `bun run test`                          |
| Mod check   | Herdr loads and draws all four mods                                                               | `herdr-app check mods/…` in a test home |
| Install     | the docs' steps in an empty Herdr home: mods, `keys.json`, the right-hand panel                   | `bun run test:install`                  |
| End-to-end  | in a real window: each place, tab, state and size, two panels, keys from anywhere, hidden, reload | `bun run test:e2e`                      |

The install test and the end-to-end test start their own Herdr window, with its own home, core session and collie daemon.
They are macOS only, and need:

- a window that is drawn: work on an ordinary desktop, not beside a full-screen app, do not cover the window whole, and keep the
  display awake;
- a short path: macOS allows a socket's path 103 bytes, and Herdr's longest one is in the test's folder. When the checkout's path is
  too long, the test says so at once, and how long the path of `COLLIE_E2E_ROOT` may be. Set that to a folder that does not exist yet;
- a test folder outside `~/Documents`: macOS can hold up each terminal there for seconds. When the checkout is in there, set
  `COLLIE_E2E_ROOT`, for example to `/private/tmp/collie-e2e`;
- `herdr-app` and herdr-core's `hc` on PATH, and Herdr in `~/Applications/Herdr.app` (or set `COLLIE_E2E_APP`).

Screenshots go to `.tmp/e2e-shots/`. The end-to-end test also makes the gallery's picture there: a shot of the wide panel over the window,
on made-up projects, which gets even margins in the window's colour up to the gallery's 16:10, whatever the window's size, and is
scaled to 1920 by 1200. To make `preview.png` again:

```sh
bun run test:e2e && cp .tmp/e2e-shots/preview.png preview.png
```

A weekly job type-checks the mod against the API types of Herdr's newest version tag, so a change in Herdr's API shows up before
people hit it. GitHub turns a scheduled job off after 60 days without activity in the repo; the Actions tab turns it back on.
Write in plain words, keep comments for a reason the code cannot show, and keep `bun run check` and `bun run test` green.
