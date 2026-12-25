# herdr-collie

A mod for the [Herdr](https://herdr.dev) desktop app: what [collie](https://github.com/Clawiste/collie) runs and its logs, in a panel
beside your terminals. The panel starts, stops and restarts targets, shows tests and what failed in them, the errors, warnings and
TODOs of your worktree, and lists ended runs, dibs and simulators. Three keys run, test and stop from
[anywhere in Herdr](#keys-that-work-everywhere).

It is being built, to do what `collie tui` does in a terminal; [docs/parity.md](docs/parity.md) lists every view and key. Still missing
are spaces on other machines.

## Install

You need the Herdr desktop app and collie, with its `collie events` command, on your PATH.

1. Copy the four folders in `mods/` into the `mods/` folder of Herdr's home, `~/.config/herdr-app/`. `collie` is the panel;
   `collie-run`, `collie-test` and `collie-stop` only pass on the [keys that work everywhere](#keys-that-work-everywhere):

   ```sh
   git clone https://github.com/Clawiste/herdr-collie.git
   cp -R herdr-collie/mods/{collie,collie-run,collie-test,collie-stop} ~/.config/herdr-app/mods/
   ```

2. Let Herdr check them. It prints `check passed:` and the folder for each one that is fine:

   ```sh
   for mod in collie collie-run collie-test collie-stop; do herdr-app check ~/.config/herdr-app/mods/$mod; done
   ```

3. Open it from the command palette: "Collie: open beside the terminal", "Collie: open in a tab" or "Collie: open over the
   window".

4. The panel reads from collie's port, which is off by default. Turn it on in `~/.config/collie/config.toml`. The panel shows these
   lines too, and connects by itself a few seconds after you save them:

   ```toml
   [desktop]
   enabled = true
   ```

## In the panel

Press `?`, or click it at the bottom right, for all keys. A click on a key in that list does what the key does.

- `q` closes the panel, and your runs go on. With two or more Collie panes in one tab it closes none, and names Herdr's key for closing
  the focused pane. Over the window, `esc` closes only what is open in the panel, such as a list; the panel itself closes with `q`, its
  ×, or `cmd-j` again.
- `z` or ☰ hides the lists, so a narrow panel shows only the log. Below 860 px the lists stand above the log.
- `r` in a test report runs only the chosen failure again, or the whole target when none is chosen.

## Keys that work everywhere

| Key     | Does                                                  |
| ------- | ----------------------------------------------------- |
| `cmd-j` | opens and closes the panel over the window            |
| `cmd-r` | runs, builds or restarts a target                     |
| `cmd-u` | runs tests; the run shows in the panel's running list |
| `cmd-.` | stops a run                                           |

They work while you type in a terminal and while the panel is closed, and the cursor stays where it was. A short message says what
happened, as in "started web". Without these lines in `keys.json` they do nothing.

A key that you hold counts once. So wait 2.5 seconds before you press the same key again: a `cmd-.` sooner than that does
nothing. After you answered a question or a list you need not wait.

**To get them,** copy the lines of the repo's [`keys.json`](keys.json) into the `global` section of
`~/.config/herdr-app/keys.json`. If you have no such file, copy the whole one. If you have one, add the lines to the section that
is there: a second `global` would replace the first. The mod never edits this file.

```json
{
  "global": {
    "cmd-j": "mod.open:collie",
    "cmd-r": "mod.open:collie-run",
    "cmd-u": "mod.open:collie-test",
    "cmd-.": "mod.open:collie-stop"
  }
}
```

**What they replace.** Nothing in Herdr's own keys. But a program in a terminal no longer gets them: one that asks for all keys with
the kitty keyboard protocol, as some editors do, got `cmd-r`, `cmd-u` and `cmd-.` before. If you use one of them there, give that
line another key, such as `"cmd-shift-r"`.

**Which target.** With the panel on screen it is the one selected there; with several panels, in the one you used last. Else it is the
one you last selected for the folder of the focused terminal, else the last one that ran there, else a short list asks. `cmd-u`
does the same with tests only: a selected dev server is passed over for the folder's last test. `cmd-.` stops the last run there when
nothing is selected.

**When it asks.** Before it takes a target that somebody else holds, and before it stops a run that somebody else started, also one
that you started in a terminal: `y` goes on, `n` leaves it.

## Update and remove

To update, pull the repo and replace the same four folders:

```sh
git -C herdr-collie pull
rm -r ~/.config/herdr-app/mods/{collie,collie-run,collie-test,collie-stop}
cp -R herdr-collie/mods/{collie,collie-run,collie-test,collie-stop} ~/.config/herdr-app/mods/
```

To remove the mod, delete those four folders and take its lines out of `~/.config/herdr-app/keys.json`.

[CONTRIBUTING.md](CONTRIBUTING.md) says how to set up and test it.
