import { keyAction } from "../core/keys.js";
import { FOLLOWING } from "../core/log-rows.js";
import { COLUMNS } from "../core/log-view.js";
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
 * @property {LogView} view
 * @property {Open | null} open
 * @property {{ text: string, until: number } | null} message  Along the bottom, until that time.
 */

/** @typedef {import("../core/log-view.js").LogView} LogView */

/** @typedef {"filter" | "search"} Field */

/** @typedef {{ kind: Field } | { kind: "columns", at: number }} Open  The input that is typed into, or the list of metadata columns. */

/**
 * @typedef {{ kind: "processes", processes: ReadonlyMap<string, Process>, completeAt: number }
 *   | { kind: "repo", worktree: string, repo: string }
 *   | { kind: "key", keystroke: string }
 *   | { kind: "run-pressed", run: string }
 *   | { kind: "log-pressed", log: import("../core/log-rows.js").LogPlace }
 *   | { kind: "log-scrolled", log: import("../core/log-rows.js").LogPlace }
 *   | { kind: "log-moved", log: import("../core/log-rows.js").LogPlace }
 *   | { kind: "open", what: Open["kind"] }
 *   | { kind: "close" }
 *   | { kind: "field-focused" | "field-left", field: Field }
 *   | { kind: "typed", field: Field, text: string }
 *   | { kind: "level", level: LogView["level"] }
 *   | { kind: "source", source: LogView["source"] }
 *   | { kind: "column-pressed", column: import("../core/log-view.js").Column }
 *   | { kind: "fold-pressed", record: number }
 *   | { kind: "marked", after: number, ts: number }
 *   | { kind: "cleared", from: number }
 *   | { kind: "view-moved", view: LogView }
 *   | { kind: "said", text: string, until: number }} Message
 *   `log-scrolled`: the person moved it. `log-moved`: where the log's rows put it. `view-moved`: the same view of the log collie sent anew.
 *   `after` and `from` are how many records the log had by then.
 */

/**
 * @typedef {{ kind: "read-repo", worktree: string }
 *   | { kind: "follow", run: string }
 *   | { kind: "reveal", run: string }
 *   | { kind: "move-log", move: import("../core/log-rows.js").LogMove }
 *   | { kind: "fold" | "mark" | "clear" | "copy" | "show-cursor" }
 *   | { kind: "type", field: Field }
 *   | { kind: "stop-typing" }
 *   | { kind: "save-columns", columns: LogView["columns"] }} Effect
 *   `move-log` comes back as `log-moved`, `fold` as `fold-pressed`, `mark` as `marked` and `clear` as `cleared`: only the log can tell
 *   where a move ends, which record the cursor is on and how many there are.
 */

/** @typedef {{ state: PanelState, effects: Effect[] }} Step */

/**
 * @param {import("../core/sections.js").Place} place
 * @param {number} opened  When the panel was opened.
 * @param {LogView["columns"]} columns
 * @returns {PanelState}
 */
export function initialState(place, opened, columns) {
  return {
    place,
    opened,
    repos: new Map(),
    processes: new Map(),
    rows: [],
    chosen: null,
    settled: false,
    focus: "list",
    log: FOLLOWING,
    view: {
      filter: "",
      search: "",
      level: null,
      source: null,
      expanded: { kind: "some", records: new Set() },
      marks: [],
      cleared: 0,
      columns,
    },
    open: null,
    message: null,
  };
}

/**
 * The view without what belongs to the records on show until now.
 *
 * @param {LogView} view
 * @param {number} cleared
 * @returns {LogView}
 */
function fresh(view, cleared) {
  return { ...view, expanded: view.expanded.kind === "all" ? view.expanded : { kind: "some", records: new Set() }, marks: [], cleared };
}

/**
 * @param {PanelState} state
 * @param {Partial<LogView>} change
 * @returns {PanelState}
 */
function viewing(state, change) {
  return { ...state, settled: true, view: { ...state.view, ...change } };
}

/**
 * @param {PanelState} state
 * @param {Open["kind"]} what
 * @returns {Step}
 */
function open(state, what) {
  const typing = state.open !== null && state.open.kind !== "columns";
  const next = { ...state, settled: true };
  return what === "columns"
    ? { state: { ...next, open: { kind: what, at: 0 } }, effects: typing ? [{ kind: "stop-typing" }] : [] }
    : { state: { ...next, open: { kind: what } }, effects: [{ kind: "type", field: what }] };
}

/**
 * @param {PanelState} state
 * @returns {Step}
 */
function close(state) {
  const typing = state.open !== null && state.open.kind !== "columns";
  return { state: { ...state, open: null }, effects: typing ? [{ kind: "stop-typing" }] : [] };
}

/**
 * @param {PanelState} state
 * @param {import("../core/log-view.js").Column | undefined} flipped
 * @returns {Step}
 */
function flip(state, flipped) {
  const { columns } = state.view;
  const next = COLUMNS.filter((column) => (column === flipped ? !columns.includes(column) : columns.includes(column)));
  return { state: viewing(state, { columns: next }), effects: [{ kind: "save-columns", columns: next }] };
}

/**
 * A key while an input or the columns are open: none does what it does elsewhere.
 *
 * @param {PanelState} state
 * @param {Open} opened
 * @param {string} keystroke
 * @returns {Step}
 */
function keyIn(state, opened, keystroke) {
  if (keystroke === "escape" || keystroke === (opened.kind === "columns" ? "v" : "enter")) {
    return close(state);
  }
  if (opened.kind !== "columns") {
    return { state, effects: [] };
  }
  switch (keystroke) {
    case "j":
    case "down":
    case "tab":
      return { state: { ...state, open: { kind: "columns", at: (opened.at + 1) % COLUMNS.length } }, effects: [] };
    case "k":
    case "up":
    case "shift-tab":
      return { state: { ...state, open: { kind: "columns", at: (opened.at + COLUMNS.length - 1) % COLUMNS.length } }, effects: [] };
    case "space":
    case "enter":
      return flip(state, COLUMNS[opened.at]);
    default:
      return { state, effects: [] };
  }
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
        state: { ...state, chosen: run, focus: "list", log: FOLLOWING, view: fresh(state.view, 0) },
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
 * @param {string} keystroke
 * @returns {Step}
 */
function press(state, keystroke) {
  const action = keyAction(keystroke);
  if (action === null) {
    return { state, effects: [] };
  }
  if (action.kind === "step" && state.focus === "list") {
    const runs = listedRuns(state);
    const from = runs.findIndex((run) => run.id === state.chosen?.id);
    const run = runs[from === -1 ? 0 : Math.max(0, Math.min(runs.length - 1, from + action.by))];
    return run === undefined ? { state, effects: [] } : choose({ ...state, settled: true }, run);
  }
  if (state.chosen === null) {
    return { state, effects: [] };
  }
  const settled = { ...state, settled: true };
  switch (action.kind) {
    case "step":
      return { state, effects: [{ kind: "move-log", move: action.by === 1 ? "down" : "up" }] };
    case "log":
      return { state: settled, effects: [{ kind: "move-log", move: action.move }] };
    case "open":
      return open(state, action.what);
    case "fold-all":
      return {
        state: viewing(state, { expanded: state.view.expanded.kind === "all" ? { kind: "some", records: new Set() } : { kind: "all" } }),
        effects: [],
      };
    case "mark":
    case "clear":
      return { state: settled, effects: [{ kind: action.kind }] };
    case "fold":
    case "copy":
      return { state, effects: state.focus === "log" ? [{ kind: action.kind }] : [] };
    case "back":
      return { state: { ...state, focus: "list" }, effects: [] };
  }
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
    case "key":
      return state.open === null ? press(state, message.keystroke) : keyIn(state, state.open, message.keystroke);
    case "run-pressed": {
      const run = listedRuns(state).find(({ id }) => id === message.run);
      return run === undefined ? { state, effects: [] } : choose({ ...state, settled: true }, run);
    }
    case "log-pressed":
      return { state: { ...state, focus: "log", log: message.log, settled: true }, effects: [] };
    case "log-scrolled":
      return { state: message.log === state.log ? state : { ...state, log: message.log, settled: true }, effects: [] };
    case "log-moved":
      return { state: { ...state, log: message.log }, effects: [] };
    case "open":
      return open(state, message.what);
    case "close":
      return close(state);
    case "field-focused":
      return { state: { ...state, open: { kind: message.field } }, effects: [] };
    case "field-left":
      return { state: state.open?.kind === message.field ? { ...state, open: null } : state, effects: [] };
    case "typed":
      return state.view[message.field] === message.text
        ? { state, effects: [] }
        : { state: viewing(state, { [message.field]: message.text }), effects: [] };
    case "level":
      return { state: viewing(state, { level: message.level }), effects: [] };
    case "source":
      return { state: viewing(state, { source: message.source }), effects: [] };
    case "column-pressed":
      return flip(state, message.column);
    case "fold-pressed": {
      const { expanded } = state.view;
      if (expanded.kind === "all") {
        return { state, effects: [] };
      }
      const records = new Set(expanded.records);
      if (!records.delete(message.record)) {
        records.add(message.record);
      }
      return { state: viewing(state, { expanded: { kind: "some", records } }), effects: [{ kind: "show-cursor" }] };
    }
    case "marked": {
      const { marks } = state.view;
      const beside = marks.filter((mark) => mark.place > message.after - 1).length;
      return {
        state: viewing(state, { marks: [...marks, { place: message.after - 1 / (beside + 2), ts: message.ts }] }),
        effects: [],
      };
    }
    case "cleared":
      return { state: { ...state, settled: true, log: FOLLOWING, view: fresh(state.view, message.from) }, effects: [] };
    case "view-moved":
      return { state: { ...state, view: message.view }, effects: [] };
    case "said":
      return { state: { ...state, message: { text: message.text, until: message.until } }, effects: [] };
  }
}
