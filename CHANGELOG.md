# Changelog

Every release of herdr-collie, newest first, by [semantic versioning](https://semver.org).

## 0.1.0 — not released yet

- A Collie panel in the Herdr desktop app, opened from the command palette beside the terminal, in a tab or over the window.
  Opening it starts collie's daemon when none runs.
- The running list: every live run of every project, in the sections yours, agents, other worktrees and other projects, with its state,
  port, build progress, holder and age.
- The chosen run's header and its live log: the last 5,000 lines, long ones wrapped. It follows the end; scrolled up it stays where it
  is and counts the new lines, as in `↑12 (G to follow)`.
- Keys: `j` `k` and the arrows move in the focused list or log, `g` `G` go to the log's ends, `pgup` `pgdn` move it by a page. A click
  chooses a run or a line, and the wheel scrolls.
- All panels of a window share one connection to collie. It closes while the window is hidden, and catches up when it is back.
- The panel says what is wrong and what to do when collie is not installed, does not start, has its port off, speaks another protocol,
  refuses the token, is gone or goes silent. What it knew stays on screen, with the time of the last update, and it connects again
  by itself. While collie's daemon is gone or does not answer, a change in collie's folder makes the panel look for the reason again.
