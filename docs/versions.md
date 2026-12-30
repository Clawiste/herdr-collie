# Versions

## Tested versions and limits

Tested with:

- Herdr app 0.1.21 and herdr-core 0.1.23, on macOS;
- collie 0.2.0, the first version with `collie events`. The panel needs that one or a later one that speaks protocol 1. Pins need a later
  one than 0.2.0; without them the panel shows no stars.

Herdr's mod API is young, and the mod does not check Herdr's version. Collie's protocol has a number: when the two differ, the panel says
which side to update.

Limits of this release:

- macOS only. It was not tried on Linux.
- Text can be selected with the mouse only in the log and in the message of the chosen problem. `cmd-c` copies it, or else the chosen
  record, problem or failure.
- The panel keeps the last 5,000 lines of a run. `collie logs` has the rest.
- Ages move every 10 seconds in the first minute and then every minute, since each redraw draws the whole Herdr window again.
- A new target, or a pin set elsewhere, shows when the panel is shown or gets the keyboard, when a run starts or ends, when you open
  the list of targets, or on "↻ Look again", not at once.
- The results of a test run that was stopped halfway may show only when its target is shown again.
- With two or more Collie panes in one tab, `q` closes none: Herdr does not tell a panel which pane it is in.
- The copies of a layout and of the tab row for the [right-hand panel](right-hand-panel.md) do not get Herdr's updates.

[Parity with `collie tui`](parity.md) lists every view and key, and what differs from the TUI and why.

## Versioning

herdr-collie follows [semantic versioning](https://semver.org). These are public, and other people build on them:

- the `collie.<command>` names;
- the names of the four mods, `collie`, `collie-run`, `collie-test` and `collie-stop`, which `keys.json` and layouts use;
- the prop `"bare": true` of the panel in a layout.

A minor release only adds to them. Removing one, or changing what it means, needs a major release and a changelog entry. A release that needs
a newer collie or a newer Herdr says so in the changelog.

What the panel [stores](safety.md#what-it-stores) is not public. It holds only choices, and a release may drop them.

The default branch is always a released state, because the gallery and manual installs read it. Work happens on other branches. Each release
is tagged `v<version>` and listed in the [changelog](../CHANGELOG.md).
