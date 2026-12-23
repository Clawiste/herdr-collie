# herdr-collie

A mod for the [Herdr](https://herdr.dev) desktop app: what [collie](https://github.com/Clawiste/collie) runs, its logs, tests
and problems, in a panel beside your terminals. It does what `collie tui` does in a terminal; [docs/parity.md](docs/parity.md)
lists every view and key.

It is being built. For now the panel connects to collie and says how many runs it has; it does not list them yet.

## Install

You need the Herdr desktop app and collie, with its `collie events` command, on your PATH.

1. Copy the folder `mods/collie/` into the `mods/` folder of Herdr's home, `~/.config/herdr-app/`:

   ```sh
   git clone https://github.com/Clawiste/herdr-collie.git
   cp -R herdr-collie/mods/collie ~/.config/herdr-app/mods/
   ```

2. Let Herdr check it. It prints `check passed:` and the folder when the mod is fine:

   ```sh
   herdr-app check ~/.config/herdr-app/mods/collie
   ```

3. Open it from the command palette: "Collie: open beside the terminal", "Collie: open in a tab" or "Collie: open over the
   window".

4. The panel reads from collie's port, which is off by default. Turn it on in `~/.config/collie/config.toml`. The panel shows these
   lines too, and connects by itself a few seconds after you save them:

   ```toml
   [desktop]
   enabled = true
   ```

For a key, add a line to the `global` section of `~/.config/herdr-app/keys.json`. The repo's [`keys.json`](keys.json) holds this
one, which opens and closes the panel over the window:

```json
{ "global": { "cmd-j": "mod.open:collie" } }
```

To remove the mod, delete `~/.config/herdr-app/mods/collie/`.

[CONTRIBUTING.md](CONTRIBUTING.md) says how to set up and test it.
