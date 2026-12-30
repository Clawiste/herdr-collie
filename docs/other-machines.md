# Other machines

In a space on another machine, the panel shows the collie of that machine. Its header names the machine, as in "macmini". For example:
in a space on `macmini`, `r` starts the target there and its log comes to you live. Tests, ended runs, problems, dibs and the
[keys that work everywhere](keys.md#keys-that-work-everywhere) work as they do here.

The panel goes through the connection that Herdr has to that machine. It opens none of its own and needs no port there.

## What it needs there

- The machine is in Herdr, and `hc machine ls` lists it as connected.
- Collie with its `collie events` command, on the PATH that Herdr has there or at `~/.local/bin/collie`.
- Nothing in collie's config: `[desktop]` counts only for the computer that you sit at.

## What is different

- A run gets the variables of your shell on that machine, not of the one here. [Your shell](safety.md#your-shell) says which.
- `o` opens the port of a run under the machine's name, such as `http://macmini:5173`, not `localhost`. The server there must listen on more
  than its own `127.0.0.1`.
- A simulator there cannot be opened from here, and its button says so.
- `enter` on a problem opens the editor of that machine, and only while the focused space is on it.
- The log comes in small steps, at most about two a second.
- After an outage the log goes on where it stopped, without a missing line.
- While the machine cannot be reached, the panel keeps what it knew, with the time of the last update, and does not start anything
  there. It tries again by itself, less and less often; "Try again" asks at once.

## When the daemon there was stopped

On another machine the panel works through collie's program, and that starts a daemon for every request but `collie events`. Before the
panel reads something by itself, such as the list of ended runs after one ended, it therefore asks `collie events` whether the daemon still runs.
If not, it reads nothing and says that the daemon is gone. The results in the Tests tab wait for that answer too, so they show
a moment later than on this computer.

Two rare moments are left in which a daemon that somebody just stopped starts again:

- It was stopped in the instant between that answer and the read.
- You pressed a key such as `r` before the panel noticed.

What the panel says about another machine, and what to do then, is in [Troubleshooting](troubleshooting.md#on-another-machine).
