# herdr-collie

A mod for the [Herdr](https://herdr.dev) desktop app: what [collie](https://github.com/Clawiste/collie) runs and its logs, in a panel
beside your terminals. The panel does what `collie tui` does in a terminal. It starts, stops and restarts targets, follows their logs, shows
tests and what failed in them, the errors, warnings and TODOs of your worktree, and lists ended runs, dibs and simulators.

For example: an agent starts your dev server with `collie run web`. The panel shows it at once, with its port and its live log. Press `r`
to restart it, or `cmd-r` while you type in a terminal.

![The Collie panel with its running list and a live log](preview.png)

herdr-collie is a few folders of plain JavaScript that Herdr loads. There is no build step and no binary.

## Contents

- [Install](#install)
- [Your first run](#your-first-run)
- [Update and remove](#update-and-remove)
- [Keys and commands](docs/keys.md)
- [Keys that work everywhere](docs/keys.md#keys-that-work-everywhere)
- [In the right-hand panel](docs/right-hand-panel.md)
- [Other machines](docs/other-machines.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Safety](docs/safety.md)
- [Tested versions and limits](docs/versions.md#tested-versions-and-limits)
- [Versioning](docs/versions.md#versioning)
- [Parity with `collie tui`](docs/parity.md)
- [Contributing and testing](CONTRIBUTING.md)
- [Licence](#licence)

## Install

You need macOS, the Herdr desktop app, and [collie](https://github.com/Clawiste/collie#install) 0.2.0 or later on your PATH.

1. Copy the four folders in `mods/` into the `mods/` folder of Herdr's home, `~/.config/herdr-app/`. `collie` is the panel;
   `collie-run`, `collie-test` and `collie-stop` only pass on the [keys that work everywhere](docs/keys.md#keys-that-work-everywhere):

   ```sh
   git clone https://github.com/Clawiste/herdr-collie.git
   mkdir -p ~/.config/herdr-app/mods
   cp -R herdr-collie/mods/{collie,collie-run,collie-test,collie-stop} ~/.config/herdr-app/mods/
   ```

2. Let Herdr check them. It prints `check passed:` and the folder for each one that is fine:

   ```sh
   for mod in collie collie-run collie-test collie-stop; do herdr-app check ~/.config/herdr-app/mods/$mod; done
   ```

3. Turn on collie's port, which the panel reads from and which is off by default. Add these lines to `~/.config/collie/config.toml`. The
   panel shows them too, and connects by itself a few seconds after you save them:

   ```toml
   [desktop]
   enabled = true
   ```

4. For the keys that work everywhere, such as `cmd-j` for the panel, add the lines of [`keys.json`](keys.json) to your own.
   [Keys that work everywhere](docs/keys.md#keys-that-work-everywhere) says how, and what they replace.

That is all. Herdr loads the mods at once. The panel is also in the command palette: "Collie: open beside the terminal", "Collie: open in
a tab" and "Collie: open over the window". To have it beside Files and Changes, see
[In the right-hand panel](docs/right-hand-panel.md).

## Your first run

1. Go to a terminal in the folder of a project that has, for example, a `package.json` with a `dev` script.
2. Open the panel: "Collie: open beside the terminal" in the command palette, or `cmd-j`. It starts collie's daemon when none runs.
3. Press `1` for the targets of that folder, type a part of a name, such as `de`, and press `enter`: the panel shows that target. Then `r`
   starts it. The run comes up in the running list and its log beside or above that. `P` pins it, so it stands first in the list from then
   on; this needs a collie newer than 0.2.0.
4. Press `s` to stop it. `q` closes the panel, and what still runs goes on.

`?` shows every key, and a click on one of them does what it does. `z` hides the running list; a narrow panel folds
it to one line below the log.

## Update and remove

To update, pull the repo and replace the same four folders:

```sh
git -C herdr-collie pull
rm -r ~/.config/herdr-app/mods/{collie,collie-run,collie-test,collie-stop}
cp -R herdr-collie/mods/{collie,collie-run,collie-test,collie-stop} ~/.config/herdr-app/mods/
```

The [changelog](CHANGELOG.md) says what is new.

To remove the mod, delete those four folders and take its lines out of `~/.config/herdr-app/keys.json`. If you put the panel into a
layout of your own, take its block out there too.

## Licence

[MIT](LICENSE).
