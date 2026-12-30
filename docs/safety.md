# Safety

## Collie's port and its token

The panel reads from collie's daemon over a port on `127.0.0.1`, so no other computer can reach it. The port is off until you turn it on in
collie's config. The daemon writes its number and a token to `desktop.json` in its state folder, `~/.local/state/collie`, which only you can
read. Both are new each time the daemon starts. [Collie's docs](https://github.com/Clawiste/collie/blob/main/docs/events.md) have the
details.

Whoever has the token can do what the `collie` command can, except stop the daemon. The panel reads it when it connects and sends it only to
that port. It never saves, shows or logs it.

On [another machine](other-machines.md) there is no port and no token: the panel runs collie's program there through Herdr's connection.

## What the panel never does

- It never edits collie's config, your `keys.json` or a layout. You add those lines.
- It never stops or restarts collie's daemon. It starts the daemon once, when you open the panel and none runs. After that it does so only
  when you press "Try again". On another machine, a request in the very moment in which somebody stops the daemon
  [can start it again](other-machines.md#when-the-daemon-there-was-stopped).
- It never takes a target from somebody else, and never stops somebody else's run with `cmd-.`, before you answer `y`.
- It stops no run when it closes. `s`, `cmd-.` and a restart do that.
- It connects to nothing on the internet. "Install steps ↗" and `o` open a page in your browser.

## What it runs

Each value, such as a target's name or a path, goes to a program as an argument of its own, never through a shell.

- `collie`: all that it does for you. Collie sees the panel as the holder `herdr-collie`.
- Your `$EDITOR` in a new pane, or `open` when there is none, for a problem that you open. `open` also shows a simulator.
- Your login shell: once, to ask for `$EDITOR` when Herdr does not have it, and each time you start a target.
- `/bin/sh` with a fixed script, which starts that shell for a target. The script uses `ps`, `awk`, `sleep` and `kill`, and `setsid` or
  `perl` where it needs them.
- `pwd`, `cat`, `test`, `which`, `date`, `printenv` and `hc machine ls`: small questions about folders, files and machines.

### Your shell

When you start a target, the panel starts your shell as a new terminal does, as a login and interactive one, and that shell starts
`collie run`. So your startup files, such as `.zshrc`, run once for each start. Nothing else does that: not a stop, not a live update.

- The script never changes. The target's name, its folder and the names of tests are arguments of their own there too.
- The run starts in the target's folder, also when a startup file goes to another one.
- What your startup files print is thrown away.
- They get 10 seconds. After that, or when the shell ends before collie starts, the panel ends the shell and what it started, and starts
  the target without it. [A message says so](troubleshooting.md#when-it-says-that-it-cant).
- When you close the panel meanwhile, the shell ends after those 10 seconds at the latest, and the target may not start.
- A helper that a startup file starts in the background, such as `ssh-agent`, may be ended together with that shell, by the panel or by Herdr.
- `COLLIE_STATE_DIR` in a startup file does not count: a run always goes to the daemon that the panel shows.

This works with zsh, bash and fish, when `$SHELL` names one of them. In these cases a run gets only the variables that Herdr has on that
machine, and no message says so:

- `$SHELL` names another shell, or is not set.
- The machine has no `setsid` program, and Herdr runs there without a terminal while its `/bin/sh` needs one to watch your shell. Linux
  normally has `setsid`, and macOS needs neither.

Two things a terminal has are missing in a run:

- What a tool sets only when the prompt shows, such as direnv does for a folder.
- With bash, what is only in `.bashrc`: a login bash reads `.bash_profile`. Most of those read `.bashrc` too.

## What it stores

- In Herdr's storage for the mod: which metadata columns you picked, whether the running list is hidden, and which build of the daemon collie warned
  about.
- In Herdr's shared state: the target that was on show when you last used the panel, for each folder. The keys that work everywhere read it.

Pins are not the panel's: collie stores them for the repository.

Logs, tests and problems are only in memory, at most the last 5,000 lines of each run on show. Collie keeps its own logs.

## Agents and the panel

While a panel is open, any program can send it a command with `herdr-app do collie.<name>`, as a bound key does. That can run or stop a target
and answer the panel's questions. It gives an agent nothing that it could not do with the `collie` command itself, whose
[dibs](https://github.com/Clawiste/collie/blob/main/docs/dibs.md) are an agreement, not a lock.
