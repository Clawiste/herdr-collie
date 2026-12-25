import { keyAction } from "../core/keys.js";
import { FOLLOWING } from "../core/log-rows.js";
import { inside, runningRows } from "../core/sections.js";

/** @typedef {import("../core/protocol.js").Process} Process */

/**
 * One panel's state. The log's lines are not here: they never pass through the reducer.
 *
 * @typedef {object} PanelState
 * @property {import("../core/sections.js").Place} place
 * @property {number} opened  When the panel was opened.
 * @property {ReadonlyMap<string, string | null>} repos  By worktree; null while it is being read.
 * @property {ReadonlyMap<string, Process>} processes  As collie last said.
 * @property {import("../core/sections.js").RunningRow[]} rows
 * @property {Process | null} chosen  The run on show, as collie last gave it; it stays when the run is gone.
 * @property {boolean} settled
 *   False while the panel may still choose another run by itself: its first choice is from what collie said before the panel was opened.
 * @property {"list" | "log"} focus
 * @property {import("../core/log-rows.js").LogPlace} log
 */

/**
 * @typedef {{ kind: "processes", processes: ReadonlyMap<string, Process>, completeAt: number }
 *   | { kind: "repo", worktree: string, repo: string }
 *   | { kind: "key", keystroke: string }
 *   | { kind: "run-pressed", run: string }
 *   | { kind: "log-pressed", log: import("../core/log-rows.js").LogPlace }
 *   | { kind: "log-scrolled", log: import("../core/log-rows.js").LogPlace }
 *   | { kind: "log-moved", log: import("../core/log-rows.js").LogPlace }} Message
 *   `log-scrolled`: the person moved it. `log-moved`: where the log's rows put it.
 */

/**
 * @typedef {{ kind: "read-repo", worktree: string }
 *   | { kind: "follow", run: string }
 *   | { kind: "reveal", run: string }
 *   | { kind: "move-log", move: import("../core/log-rows.js").LogMove }} Effect
 *   `move-log` comes back as `log-moved`: only the log's own rows can tell where a move ends.
 */

/** @typedef {{ state: PanelState, effects: Effect[] }} Step */

/**
 * @param {import("../core/sections.js").Place} place
 * @param {number} opened  When the panel was opened.
 * @returns {PanelState}
 */
export function initialState(place, opened) {
  return { place, opened, repos: new Map(), processes: new Map(), rows: [], chosen: null, settled: false, focus: "list", log: FOLLOWING };
}

/**
 * @param {PanelState} state
 * @param {Process} run
 * @returns {Step}
 */
function choose(state, run) {
  return run.id === state.chosen?.id
    ? { state: { ...state, focus: "list" }, effects: [{ kind: "reveal", run: run.id }] }
    : {
        state: { ...state, chosen: run, focus: "list", log: FOLLOWING },
        effects: [
          { kind: "follow", run: run.id },
          { kind: "reveal", run: run.id },
        ],
      };
}

/** @param {PanelState} state */
function listedRuns({ rows }) {
  return rows.flatMap((row) => (row.kind === "run" ? [row.run] : []));
}

/**
 * @param {PanelState} state
 * @param {Message} message
 * @returns {Step}
 */
export function reduce(state, message) {
  switch (message.kind) {
    case "processes": {
      const { processes } = message;
      const settled = state.settled || message.completeAt >= state.opened;
      if (processes === state.processes && settled === state.settled) {
        return { state, effects: [] };
      }
      const live = [...processes.values()].filter((run) => run.ended_at === null);
      const unread = new Set(live.filter((run) => !inside(state.place.root, run.dir)).map((run) => run.worktree));
      const missing = [...unread].filter((worktree) => !state.repos.has(worktree));
      const repos =
        missing.length === 0
          ? state.repos
          : new Map([...state.repos, ...missing.map((worktree) => /** @type {const} */ ([worktree, null]))]);
      const now = state.chosen === null ? undefined : processes.get(state.chosen.id);
      const endedBefore = now === undefined || (now.ended_at !== null && now.ended_at < state.opened);
      const next = {
        ...state,
        processes,
        repos,
        rows: runningRows(live, state.place, repos),
        chosen: now ?? state.chosen,
        settled,
      };
      /** @type {Effect[]} */
      const effects = missing.map((worktree) => ({ kind: "read-repo", worktree }));
      const [first] = listedRuns(next);
      const chooses = next.chosen === null || (!state.settled && settled && endedBefore);
      if (!chooses || first === undefined) {
        return { state: next, effects };
      }
      const chosen = choose(next, first);
      return { state: chosen.state, effects: [...effects, ...chosen.effects] };
    }
    case "repo": {
      const repos = new Map([...state.repos, [message.worktree, message.repo]]);
      return { state: { ...state, repos, rows: runningRows(state.processes.values(), state.place, repos) }, effects: [] };
    }
    case "key": {
      const action = keyAction(message.keystroke);
      if (action === null) {
        return { state, effects: [] };
      }
      if (action.kind === "log") {
        return { state: { ...state, settled: true }, effects: [{ kind: "move-log", move: action.move }] };
      }
      if (state.focus === "log") {
        return { state, effects: [{ kind: "move-log", move: action.by === 1 ? "down" : "up" }] };
      }
      const runs = listedRuns(state);
      const from = runs.findIndex((run) => run.id === state.chosen?.id);
      const run = runs[from === -1 ? 0 : Math.max(0, Math.min(runs.length - 1, from + action.by))];
      return run === undefined ? { state, effects: [] } : choose({ ...state, settled: true }, run);
    }
    case "run-pressed": {
      const run = listedRuns(state).find(({ id }) => id === message.run);
      return run === undefined ? { state, effects: [] } : choose({ ...state, settled: true }, run);
    }
    case "log-pressed":
      return { state: { ...state, focus: "log", log: message.log, settled: true }, effects: [] };
    case "log-scrolled":
      return { state: { ...state, log: message.log, settled: state.settled || message.log !== state.log }, effects: [] };
    case "log-moved":
      return { state: { ...state, log: message.log }, effects: [] };
  }
}
