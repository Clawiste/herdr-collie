import {
  choosing,
  heldBy,
  isOf,
  jumping,
  newestRun,
  opening,
  starting,
  startKey,
  stopping,
  subjectOf,
  takeOver,
  unanswered,
} from "../core/actions.js";
import { commandOf } from "../core/commands.js";
import { historyRows } from "../core/history.js";
import { valueOf } from "../core/loaded.js";
import { FOLLOWING } from "../core/log-rows.js";
import { COLUMNS } from "../core/log-view.js";
import { isTestRun, reportOf, showsReport } from "../core/report.js";
import { inside, runningRows } from "../core/sections.js";
import { chosenText, deviceRows, runtimeRows } from "../core/sims.js";
import { targetRows } from "../core/targets.js";
import { failedIn, markedIn, marking, suitesOf, targetKey, testRows, unfolding } from "../core/test-tree.js";
import { NOTHING_READ } from "../flows/reads.js";
import { testsKey } from "../flows/test-reads.js";

/** @typedef {import("../core/protocol.js").Process} Process */

/** @typedef {import("../core/protocol.js").Lease} Lease */
/** @typedef {import("../core/protocol.js").SimChoice} SimChoice */
/** @typedef {import("../core/commands.js").Tab} Tab */
/** @typedef {import("../core/test-tree.js").TestRow} TestRow */
/** @typedef {import("../flows/test-reads.js").TestsOf} TestsOf */

/** How many rows of a simulator list a page key moves. */
const LIST_PAGE = 10;

/**
 * One panel's state. The log's lines are not here: they never pass through the reducer.
 *
 * @typedef {object} PanelState
 * @property {import("../core/sections.js").Place} place
 * @property {number} opened  When the panel was opened.
 * @property {ReadonlyMap<string, string | null>} repos  By worktree; null while it is being read.
 * @property {ReadonlyMap<string, Process>} processes  As collie last said.
 * @property {import("../core/sections.js").RunningRow[]} rows
 * @property {import("../core/targets.js").TargetRow[]} targets
 * @property {import("../core/history.js").PastRow[]} past
 * @property {Lease[]} leases
 * @property {ReadonlySet<string>} terminals  Those the app has.
 * @property {import("../flows/reads.js").FolderReads} reads  What collie was asked about the panel's folder.
 * @property {ReadonlyMap<string, import("../core/test-tree.js").Results>} results  The tests that were read, by `testsKey`.
 * @property {readonly import("../core/test-tree.js").Suite[]} suites
 * @property {ReadonlySet<string>} unfolded  The keys of the tree's unfolded rows.
 * @property {readonly TestRow[]} tree
 * @property {number} failedTests  In all of `suites`.
 * @property {string | null} test  The key of the row chosen in the tree.
 * @property {import("../core/test-tree.js").Marks | null} marks
 * @property {"logs" | "report" | null} prefers  What the person switched to last, for any test run.
 * @property {string | null} logsOf  The run whose log stays though it has a report: the person left that report for it, or was using a
 *   field or the columns of the log when the report came.
 * @property {number} failure  The one chosen in the report, by its place.
 * @property {string | null} tuist  The Tuist file in a folder without targets.
 * @property {{ name: string, dir: string } | null} aim The target chosen among the targets: `chosen` is always its newest run, if any.
 * @property {number | null} lease  The one chosen among the dibs; the first one when it is not held any more.
 * @property {ReadonlySet<string>} pending  The actions under way: none starts twice.
 * @property {number} turn  Counts the presses that start something: an answer to an older one changes nothing.
 * @property {Process | null} chosen  The run on show, as collie last gave it; it stays when the run is gone.
 * @property {boolean} settled
 *   False while the panel may still choose another run by itself: its first choice is from what collie said before the panel was opened.
 * @property {Tab} tab
 * @property {"tab" | "list" | "log"} focus  An empty list hands it to the tab, see `blockOf`.
 * @property {import("../core/log-rows.js").LogPlace} log
 * @property {LogView} view
 * @property {Open | null} open
 * @property {{ text: string, until: number } | null} message  Along the bottom, until that time.
 */

/** @typedef {import("../core/log-view.js").LogView} LogView */

/** @typedef {"filter" | "search"} LogField */
/** @typedef {LogField | "device"} Field */

/**
 * The one thing that is open: an input of the log, a list to choose from, or a question. What it asks is done only on "yes".
 *
 * @typedef {{ kind: LogField }
 *   | { kind: "columns", at: number }
 *   | { kind: "runtimes", at: number }
 *   | { kind: "devices", at: number, text: string }
 *   | { kind: "take", question: import("../core/actions.js").TakeOver }
 *   | { kind: "lease", lease: number }} Open
 */

/**
 * What the panel asks collie to do, over the port.
 *
 * @typedef {{ kind: "stop", run: string, name: string, dir: string }
 *   | { kind: "release" | "renew", lease: number }
 *   | { kind: "sim", target: { name: string, dir: string }, params: Record<string, unknown>, change: Parameters<typeof chosenText>[0] }} Request
 */

/**
 * @typedef {{ kind: "processes", processes: ReadonlyMap<string, Process>, leases: Lease[], terminals: ReadonlySet<string>, completeAt: number }
 *   | { kind: "reads", reads: import("../flows/reads.js").FolderReads }
 *   | { kind: "tests", results: PanelState["results"] }
 *   | { kind: "test-pressed", key: string }
 *   | { kind: "failure-pressed", at: number }
 *   | { kind: "content-pressed", content: "logs" | "report" }
 *   | { kind: "button-pressed", does: "run" | "failed" | "mark" | "unmark" | "open-failure" | "rerun-failure" }
 *   | { kind: "tuist", file: string | null }
 *   | { kind: "tab-pressed", tab: Tab }
 *   | { kind: "target-pressed", target: { name: string, dir: string } }
 *   | { kind: "past-pressed", run: string }
 *   | { kind: "lease-pressed", lease: number }
 *   | { kind: "row-picked", at: number }
 *   | { kind: "slim-pressed" }
 *   | { kind: "started", start: import("../core/actions.js").Start, turn: number, ran: import("../flows/run.js").Ran, now: number }
 *   | { kind: "answered", request: Request, result: import("../core/result.js").Result<unknown, import("../core/protocol.js").CollieError> }
 *   | { kind: "repo", worktree: string, repo: string }
 *   | { kind: "key", keystroke: string }
 *   | { kind: "run-pressed", run: string }
 *   | { kind: "log-pressed", log: import("../core/log-rows.js").LogPlace }
 *   | { kind: "log-scrolled", log: import("../core/log-rows.js").LogPlace }
 *   | { kind: "log-moved", log: import("../core/log-rows.js").LogPlace }
 *   | { kind: "open", what: LogField | "columns" }
 *   | { kind: "close" }
 *   | { kind: "field-focused" | "field-left", field: LogField }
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
 *   | { kind: "find-tuist" }
 *   | { kind: "follow", run: string | null }
 *   | { kind: "reveal", run: string }
 *   | { kind: "reveal-row", row: number }
 *   | { kind: "reveal-failure", at: number }
 *   | { kind: "read-from", cursor: string | null }
 *   | { kind: "want", names: import("../flows/reads.js").Read[] }
 *   | { kind: "want-sims" }
 *   | { kind: "start", start: import("../core/actions.js").Start, take: boolean, turn: number }
 *   | { kind: "ask", request: Request }
 *   | { kind: "store-sim", target: { name: string, dir: string }, sim: SimChoice }
 *   | { kind: "browse", opening: import("../core/actions.js").Opening }
 *   | { kind: "focus-terminal", terminal: string }
 *   | { kind: "say", text: string }
 *   | { kind: "move-log", move: import("../core/log-rows.js").LogMove }
 *   | { kind: "fold" | "mark" | "clear" | "copy" | "show-cursor" }
 *   | { kind: "type", field: Field }
 *   | { kind: "stop-typing" }
 *   | { kind: "save-columns", columns: LogView["columns"] }} Effect
 *   `move-log` comes back as `log-moved`, `fold` as `fold-pressed`, `mark` as `marked` and `clear` as `cleared`: only the log can tell
 *   where a move ends, which record the cursor is on and how many there are. `want-sims` reads them only if nobody has yet. `read-from`
 *   shows the chosen run's log from the cursor on, or its whole log again.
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
    targets: [],
    past: [],
    leases: [],
    terminals: new Set(),
    reads: NOTHING_READ,
    results: new Map(),
    suites: [],
    unfolded: new Set(),
    tree: [],
    failedTests: 0,
    test: null,
    marks: null,
    prefers: null,
    logsOf: null,
    failure: 0,
    tuist: null,
    aim: null,
    lease: null,
    pending: new Set(),
    turn: 0,
    chosen: null,
    settled: false,
    tab: "targets",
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

/** @param {Open | null} opened */
function isTyped(opened) {
  return opened !== null && (opened.kind === "filter" || opened.kind === "search" || opened.kind === "devices");
}

/**
 * @param {PanelState} state
 * @param {Open} next
 * @returns {Step}
 */
function open(state, next) {
  /** @type {Effect[]} */
  const effects = isTyped(state.open) ? [{ kind: "stop-typing" }] : [];
  if (next.kind === "filter" || next.kind === "search") {
    effects.splice(0, 1, { kind: "type", field: next.kind });
  } else if (next.kind === "devices") {
    effects.splice(0, 1, { kind: "type", field: "device" });
  }
  return { state: { ...state, settled: true, open: next }, effects };
}

/**
 * @param {PanelState} state
 * @returns {Step}
 */
function close(state) {
  return { state: { ...state, open: null }, effects: isTyped(state.open) ? [{ kind: "stop-typing" }] : [] };
}

/**
 * @param {Step} first
 * @param {(state: PanelState) => Step} next
 * @returns {Step}
 */
function then(first, next) {
  const { state, effects } = next(first.state);
  return { state, effects: [...first.effects, ...effects] };
}

/**
 * @param {PanelState} state
 * @param {string} text
 * @returns {Step}
 */
function say(state, text) {
  return { state, effects: [{ kind: "say", text }] };
}

/** @param {PanelState} state */
function targetsOf({ targets }) {
  return targets.map(({ target }) => target);
}

/**
 * What the header shows and the actions work on.
 *
 * @param {PanelState} state
 */
export function subject(state) {
  const { aim, chosen } = state;
  const targets = valueOf(state.reads.targets) ?? [];
  const target = aim === null ? null : (targets.find(({ name, dir }) => name === aim.name && dir === aim.dir) ?? null);
  return subjectOf(chosen, target, targets, state.processes);
}

/**
 * What the content shows of the chosen run.
 *
 * @typedef {{ kind: "logs" } | { kind: "report", run: Process, report: import("../core/report.js").Report, at: number }} Content
 *   `at`: the chosen failure's place.
 */

/**
 * @param {PanelState} state
 * @returns {Content | null}  Null while no run is chosen.
 */
export function contentOf(state) {
  const { chosen, prefers, logsOf } = state;
  if (chosen === null) {
    return null;
  }
  if (!showsReport(chosen, prefers, logsOf)) {
    return { kind: "logs" };
  }
  return {
    kind: "report",
    run: chosen,
    report: chosenReport(chosen, state.results),
    at: Math.max(0, Math.min(state.failure, failuresOf(state).length - 1)),
  };
}

/**
 * @param {Process} run
 * @param {PanelState["results"]} results
 */
function chosenReport(run, results) {
  return reportOf(run, results.get(testsKey({ kind: "run", id: run.id })) ?? { kind: "idle" });
}

/**
 * What failed in the run on show, as far as it was read.
 *
 * @param {Pick<PanelState, "chosen" | "results">} state
 */
export function failuresOf({ chosen, results }) {
  const report = chosen !== null && isTestRun(chosen) ? chosenReport(chosen, results) : null;
  return report?.kind === "results" ? report.failures : [];
}

/**
 * The row chosen in the tree, unless it is gone.
 *
 * @param {PanelState} state
 */
export function testRow({ tree, test }) {
  return tree.find(({ key }) => key === test) ?? null;
}

/**
 * Whose tests the panel shows.
 *
 * @param {PanelState} state
 * @returns {TestsOf[]}
 */
export function testsShown({ reads, chosen }) {
  /** @type {TestsOf[]} */
  const targets = (valueOf(reads.targets) ?? [])
    .filter(({ kind }) => kind === "test")
    .map(({ name, dir }) => ({ kind: "target", name, dir }));
  return chosen !== null && chosen.ended_at !== null && isTestRun(chosen) ? [...targets, { kind: "run", id: chosen.id }] : targets;
}

/**
 * The state with the tree of what is known now. It stays as it is when nothing of the tree changed.
 *
 * @param {PanelState} state
 * @param {PanelState["unfolded"]} [unfolded]
 * @returns {PanelState}
 */
function withTree(state, unfolded = state.unfolded) {
  const past = (valueOf(state.reads.history) ?? []).map((run) => /** @type {const} */ ([run.id, run]));
  const suites = suitesOf(
    valueOf(state.reads.targets) ?? [],
    new Map([...past, ...state.processes]).values(),
    ({ name, dir }) => state.results.get(testsKey({ kind: "target", name, dir })) ?? { kind: "idle" },
    state.suites,
  );
  return suites === state.suites && unfolded === state.unfolded
    ? state
    : { ...state, suites, unfolded, tree: testRows(suites, unfolded), failedTests: failedIn(suites) };
}

/**
 * Where the keys go.
 *
 * @param {PanelState} state
 * @returns {import("../core/commands.js").Block}
 */
export function blockOf(state) {
  if (state.open !== null) {
    return state.open.kind === "filter" || state.open.kind === "search" ? "input" : state.open.kind;
  }
  if (state.focus === "log") {
    return contentOf(state)?.kind === "report" ? "report" : "log";
  }
  return state.focus === "list" && state.rows.length > 0 ? "runs" : state.tab;
}

/**
 * @param {PanelState} state
 * @returns {Lease | null}
 */
export function chosenLease({ leases, lease }) {
  return leases.find(({ id }) => id === lease) ?? leases[0] ?? null;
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

/** @param {Request} request */
function requestKey(request) {
  switch (request.kind) {
    case "stop":
      return `stop ${request.run}`;
    case "release":
    case "renew":
      return `lease ${String(request.lease)}`;
    case "sim":
      return `sim ${request.target.dir} ${request.target.name}`;
  }
}

/**
 * @param {PanelState} state
 * @param {import("../core/actions.js").Start} start
 * @param {boolean} take
 * @returns {Step}
 */
function start(state, start, take) {
  const key = startKey(start);
  if (state.pending.has(key)) {
    return say(state, `${start.name} is already starting`);
  }
  const turn = state.turn + 1;
  return {
    state: { ...state, settled: true, turn, pending: new Set([...state.pending, key]) },
    effects: [{ kind: "start", start, take, turn }],
  };
}

/**
 * @param {PanelState} state
 * @param {Request} request
 * @returns {Step}
 */
function ask(state, request) {
  const key = requestKey(request);
  if (state.pending.has(key)) {
    return request.kind === "sim" ? say(state, `${request.target.name}'s simulator is already being changed`) : { state, effects: [] };
  }
  return { state: { ...state, pending: new Set([...state.pending, key]) }, effects: [{ kind: "ask", request }] };
}

/**
 * The rows of the open simulator list, as they are on screen.
 *
 * @param {PanelState} state
 * @param {ReturnType<typeof subject>} chosen
 * @param {Extract<Open, { kind: "runtimes" | "devices" }>} opened
 */
export function simRows(state, chosen, opened) {
  const simulators = valueOf(state.reads.sims);
  const sim = chosen?.target?.sim ?? null;
  if (simulators === null) {
    return { rows: [], split: 0, total: 0 };
  }
  if (opened.kind === "runtimes") {
    const { runtimes, physical } = runtimeRows(simulators, sim);
    return { rows: [...runtimes, ...physical], split: runtimes.length, total: runtimes.length };
  }
  const { devices, physical, total } = deviceRows(simulators, sim, opened.text);
  return { rows: [...devices, ...physical], split: devices.length, total };
}

/**
 * @param {PanelState} state
 * @param {Extract<Open, { kind: "runtimes" | "devices" }>} opened
 * @param {number} at
 * @returns {Step}
 */
function pick(state, opened, at) {
  const chosen = subject(state);
  const row = simRows(state, chosen, opened).rows[at];
  if (row === undefined || chosen === null) {
    return { state, effects: [] };
  }
  const allowed = choosing(chosen, "destination");
  if (!row.pick.ok) {
    return say({ ...state, open: { ...opened, at } }, row.pick.error);
  }
  if (!allowed.ok) {
    return close(state);
  }
  const { value } = row.pick;
  const { target, sim } = allowed.value;
  return then(close(state), (closed) =>
    ask(closed, {
      kind: "sim",
      target: { name: target.name, dir: target.dir },
      params: value.kind === "physical" ? { physical: value.device.udid } : { runtime: value.runtime, device: value.device },
      change: { wanted: "place", from: opened.kind === "runtimes" ? sim : null },
    }),
  );
}

/**
 * Where a key leads in an open list; null when it moves nothing.
 *
 * @param {Pick<Extract<Open, { at: number }>, "kind" | "at">} opened
 * @param {string} word
 * @param {number} count  How many rows there are.
 * @returns {number | null}
 */
export function moved({ kind, at }, word, count) {
  const last = Math.max(0, count - 1);
  switch (word) {
    case "down":
    case "tab":
      return at >= last ? 0 : at + 1;
    case "up":
    case "shift-tab":
      return at === 0 ? last : at - 1;
    case "j":
      return kind === "devices" ? null : kind === "columns" ? (at + 1) % count : Math.min(last, at + 1);
    case "k":
      return kind === "devices" ? null : kind === "columns" ? (at + last) % count : Math.max(0, at - 1);
    case "pagedown":
      return kind === "columns" ? null : Math.min(last, at + LIST_PAGE);
    case "pageup":
      return kind === "columns" ? null : Math.max(0, at - LIST_PAGE);
    default:
      return null;
  }
}

/** @type {ReadonlyMap<string, string>}  The commands that mean something while something is open, as the key each is. */
const KEYS = new Map([
  ["back", "escape"],
  ["next", "down"],
  ["previous", "up"],
  ["page-down", "pagedown"],
  ["page-up", "pageup"],
]);

/**
 * A key while something is open: none does what it does elsewhere.
 *
 * @param {PanelState} state
 * @param {Open} opened
 * @param {string} keystroke
 * @returns {Step}
 */
function keyIn(state, opened, keystroke) {
  const word = KEYS.get(keystroke) ?? keystroke;
  if (word === "escape") {
    return close(state);
  }
  switch (opened.kind) {
    case "filter":
    case "search":
      return word === "enter" ? close(state) : { state, effects: [] };
    case "take":
      if (word === "y") {
        return then(close(state), (closed) => start(closed, opened.question.start, true));
      }
      return word === "n" ? close(state) : { state, effects: [] };
    case "lease":
      if (word === "x" || word === "n") {
        return then(close(state), (closed) => ask(closed, { kind: word === "x" ? "release" : "renew", lease: opened.lease }));
      }
      return { state, effects: [] };
    case "columns":
    case "runtimes":
    case "devices": {
      const at = moved(opened, word, opened.kind === "columns" ? COLUMNS.length : simRows(state, subject(state), opened).rows.length);
      if (at !== null) {
        return { state: { ...state, open: { ...opened, at } }, effects: [] };
      }
      if (opened.kind !== "columns") {
        return word === "enter" ? pick(state, opened, opened.at) : { state, effects: [] };
      }
      if (word === "v") {
        return close(state);
      }
      return word === "space" || word === "enter" ? flip(state, COLUMNS[opened.at]) : { state, effects: [] };
    }
  }
}

/**
 * Puts a run on show, or none.
 *
 * @param {PanelState} state
 * @param {Process | null} run
 * @returns {Step}
 */
function show(state, run) {
  if (run?.id === state.chosen?.id) {
    return { state: { ...state, chosen: run }, effects: [] };
  }
  return {
    state: keepLog(state, { ...state, chosen: run, log: FOLLOWING, view: fresh(state.view, 0), failure: 0 }),
    effects: [{ kind: "follow", run: run?.id ?? null }],
  };
}

/**
 * Shows the log of the run on show, if its report is there now.
 *
 * @param {PanelState} state
 * @returns {PanelState}
 */
function leaveReport(state) {
  return state.chosen !== null && contentOf(state)?.kind === "report" ? { ...state, logsOf: state.chosen.id } : state;
}

/**
 * A report does not take the place of a log whose field or columns are open.
 *
 * @param {PanelState} before
 * @param {PanelState} after
 * @returns {PanelState}
 */
function keepLog(before, after) {
  const kind = before.open?.kind;
  const isUsed = (kind === "filter" || kind === "search" || kind === "columns") && contentOf(before)?.kind === "logs";
  return isUsed ? leaveReport(after) : after;
}

/**
 * Asks for the simulators once something that uses them is on show.
 *
 * @param {Step} step
 * @returns {Step}
 */
function withSims(step) {
  return then(step, (next) => ({
    state: next,
    effects: next.reads.sims.kind === "idle" && subject(next)?.target?.sim !== undefined ? [{ kind: "want-sims" }] : [],
  }));
}

/**
 * Keeps the chosen target's newest run on show. With nothing on show and nothing running, it chooses the first target.
 *
 * @param {PanelState} state
 * @returns {Step}
 */
function track(state) {
  const targets = targetsOf(state);
  const { chosen } = state;
  const lost =
    state.aim !== null &&
    state.reads.targets.kind === "ready" &&
    !targets.some(({ name, dir }) => name === state.aim?.name && dir === state.aim.dir);
  const kept = lost ? null : state.aim;
  const aim = kept ?? (chosen === null && state.settled && state.rows.length === 0 ? (targets[0] ?? null) : null);
  return withSims(
    aim === null
      ? { state: { ...state, aim }, effects: [] }
      : show({ ...state, aim }, newestRun(state.processes.values(), aim) ?? (chosen !== null && isOf(chosen, aim) ? chosen : null)),
  );
}

/**
 * @param {PanelState} state
 * @param {Process} run
 * @returns {Step}
 */
function choose(state, run) {
  return then(withSims(show({ ...state, aim: null, focus: "list" }, run)), (next) => ({
    state: next,
    effects: [{ kind: "reveal", run: run.id }],
  }));
}

/**
 * @param {PanelState} state
 * @param {{ name: string, dir: string }} target
 * @returns {Step}
 */
function aimAt(state, target) {
  const row = targetsOf(state).findIndex(({ name, dir }) => name === target.name && dir === target.dir);
  return row === -1
    ? { state, effects: [] }
    : then(track({ ...state, aim: { name: target.name, dir: target.dir }, tab: "targets", focus: "tab", settled: true }), (next) => ({
        state: next,
        effects: [{ kind: "reveal-row", row }],
      }));
}

/**
 * @param {PanelState} state
 * @param {TestRow} row
 * @returns {Step}
 */
function selectTest(state, row) {
  return then(track({ ...state, test: row.key, aim: row.target, tab: "tests", focus: "tab", settled: true }), (next) => ({
    state: next,
    effects: [{ kind: "reveal-row", row: next.tree.indexOf(row) }],
  }));
}

/**
 * Folds or unfolds a row of the tree.
 *
 * @param {PanelState} state
 * @param {TestRow} row
 * @returns {Step}
 */
function fold(state, row) {
  const unfolded = new Set(state.unfolded);
  if (!unfolded.delete(row.key)) {
    unfolded.add(row.key);
  }
  return { state: withTree(state, unfolded), effects: [] };
}

/**
 * Shows a run's log, at a failed test or else at its errors.
 *
 * @param {PanelState} state
 * @param {string} id
 * @param {string | null} cursor  Where in the log the test failed.
 * @returns {Step}
 */
function openFailure(state, id, cursor) {
  const { chosen, processes, reads } = state;
  const run = processes.get(id) ?? (valueOf(reads.history) ?? []).find((each) => each.id === id) ?? (chosen?.id === id ? chosen : null);
  if (run === null) {
    return say(state, `${id} is no longer in the history`);
  }
  return then(show(id === chosen?.id ? state : { ...state, aim: null }, run), (next) => {
    const view = fresh(next.view, 0);
    return {
      state: {
        ...next,
        logsOf: id,
        focus: "log",
        settled: true,
        log: cursor === null ? FOLLOWING : { kind: "held", cursor: 0, top: { record: 0, part: 0 } },
        view: cursor === null ? { ...view, level: "error" } : view,
      },
      effects: [{ kind: "read-from", cursor }],
    };
  });
}

/**
 * Opens the failure that is chosen in the report, or the errors of a run that did not build.
 *
 * @param {PanelState} state
 * @returns {Step}
 */
function openReported(state) {
  const content = contentOf(state);
  if (content?.kind !== "report") {
    return { state, effects: [] };
  }
  const failure = failuresOf(state)[content.at];
  if (failure !== undefined) {
    return openFailure(state, content.run.id, failure.failure?.cursor ?? null);
  }
  return content.report.kind === "unbuilt" ? openFailure(state, content.run.id, null) : { state, effects: [] };
}

/**
 * @param {PanelState} state
 * @param {TestRow} row
 * @returns {Step}
 */
function openTest(state, row) {
  if (row.kind !== "test") {
    return fold(state, row);
  }
  const { test } = row;
  return test.status === "failed" ? openFailure(state, test.process, test.failure?.cursor ?? null) : { state, effects: [] };
}

/**
 * @param {PanelState} state
 * @param {string | undefined} id
 * @returns {Step}
 */
function choosePast(state, id) {
  const row = state.past.findIndex((each) => each.kind === "run" && each.run.id === id);
  const found = state.past[row];
  return found?.kind !== "run"
    ? { state, effects: [] }
    : then(withSims(show({ ...state, aim: null, tab: "history", focus: "tab", settled: true }, found.run)), (next) => ({
        state: next,
        effects: [{ kind: "reveal-row", row: row === 1 && next.past[0]?.kind === "section" ? 0 : row }],
      }));
}

/**
 * Opens a tab and gives it the keys. What is on show stays.
 *
 * @param {PanelState} state
 * @param {Tab} tab
 * @returns {Step}
 */
function openTab(state, tab) {
  return {
    state: { ...state, tab, focus: "tab", settled: true },
    effects: tab === "history" ? [{ kind: "want", names: ["history"] }] : [],
  };
}

/**
 * Whether the run on show is one of the target's, but not the one that choosing the target would show.
 *
 * @param {PanelState} state
 * @param {{ name: string, dir: string }} target
 */
function isOlderRunOf({ aim, chosen, processes }, target) {
  return aim === null && chosen !== null && isOf(chosen, target) && (newestRun(processes.values(), target) ?? chosen).id !== chosen.id;
}

/**
 * Goes to the open tab. History then has a row chosen; targets too, and tests one of the target on show, unless an older run of that
 * target is on show.
 *
 * @param {PanelState} state
 * @returns {Step}
 */
function focusTab(state) {
  return then(openTab(state, state.tab), (opened) => {
    const { aim, chosen } = opened;
    switch (opened.tab) {
      case "targets": {
        const targets = targetsOf(opened);
        const target = aim ?? (chosen && targets.find((each) => isOf(chosen, each))) ?? targets[0];
        return target === undefined || isOlderRunOf(opened, target) ? { state: opened, effects: [] } : aimAt(opened, target);
      }
      case "tests": {
        /** @param {TestRow} row */
        const isShown = ({ target }) => (aim !== null ? targetKey(target) === targetKey(aim) : chosen !== null && isOf(chosen, target));
        const kept = testRow(opened);
        const row = kept !== null && isShown(kept) ? kept : opened.tree.find(isShown);
        return row === undefined || isOlderRunOf(opened, row.target) ? { state: opened, effects: [] } : selectTest(opened, row);
      }
      case "history": {
        const runs = listedRuns(opened.past);
        return choosePast(opened, (runs.find(({ id }) => id === chosen?.id) ?? runs[0])?.id);
      }
      case "dibs":
        return { state: opened, effects: [] };
    }
  });
}

/**
 * @param {PanelState} state
 * @returns {Step}
 */
function focusList(state) {
  const runs = listedRuns(state.rows);
  const run = runs.find(({ id }) => id === state.chosen?.id) ?? runs[0];
  return run === undefined ? { state, effects: [] } : choose({ ...state, settled: true }, run);
}

/**
 * The next block that has something in it.
 *
 * @param {PanelState} state
 * @param {1 | -1} by
 * @returns {Step}
 */
function nextBlock(state, by) {
  const { tab, rows, targets, tree, past, leases, chosen } = state;
  const blocks = /** @type {const} */ (["tab", "list", "log"]);
  const filled = {
    tab: { targets, tests: tree, history: past, dibs: leases }[tab].length > 0,
    list: rows.length > 0,
    log: chosen !== null,
  };
  const at = blocks.indexOf(state.focus === "list" && !filled.list ? "tab" : state.focus);
  const next = [blocks[(at + by + 3) % 3], blocks[(at + 2 * by + 3) % 3]].find((block) => block !== undefined && filled[block]);
  switch (next) {
    case "tab":
      return focusTab(state);
    case "list":
      return focusList(state);
    case "log":
      return { state: { ...state, focus: "log", settled: true }, effects: [] };
    case undefined:
      return { state, effects: [] };
  }
}

/**
 * The row a step leads to: the first one when none is chosen, and no further than the ends.
 *
 * @template T
 * @param {readonly T[]} items
 * @param {(item: T) => boolean} isChosen
 * @param {1 | -1} by
 * @returns {T | undefined}
 */
function beside(items, isChosen, by) {
  const from = items.findIndex(isChosen);
  return items[from === -1 ? 0 : Math.max(0, Math.min(items.length - 1, from + by))];
}

/**
 * @param {PanelState} state
 * @param {1 | -1} by
 * @returns {Step}
 */
function step(state, by) {
  /** @param {Process} run */
  const isChosen = (run) => run.id === state.chosen?.id;
  switch (blockOf(state)) {
    case "runs": {
      const run = beside(listedRuns(state.rows), isChosen, by);
      return run === undefined ? { state, effects: [] } : choose({ ...state, settled: true }, run);
    }
    case "targets": {
      const { aim } = state;
      const target = beside(targetsOf(state), ({ name, dir }) => name === aim?.name && dir === aim.dir, by);
      return target === undefined ? { state, effects: [] } : aimAt(state, target);
    }
    case "tests": {
      const row = beside(state.tree, ({ key }) => key === state.test, by);
      return row === undefined ? { state, effects: [] } : selectTest(state, row);
    }
    case "report": {
      const content = contentOf(state);
      const at = content?.kind === "report" ? Math.max(0, Math.min(failuresOf(state).length - 1, content.at + by)) : 0;
      return { state: { ...state, failure: at, settled: true }, effects: [{ kind: "reveal-failure", at }] };
    }
    case "history":
      return choosePast(state, beside(listedRuns(state.past), isChosen, by)?.id);
    case "dibs": {
      const from = chosenLease(state);
      const lease = beside(state.leases, ({ id }) => id === from?.id, by);
      return lease === undefined
        ? { state, effects: [] }
        : { state: { ...state, lease: lease.id, focus: "tab" }, effects: [{ kind: "reveal-row", row: state.leases.indexOf(lease) }] };
    }
    case "log":
    case "input":
    case "columns":
    case "devices":
    case "runtimes":
    case "take":
    case "lease":
      return state.chosen === null ? { state, effects: [] } : { state, effects: [{ kind: "move-log", move: by === 1 ? "down" : "up" }] };
  }
}

/**
 * Forwards, unfolds the chosen row of the tree. Backwards, folds it, or goes to the row it is under.
 *
 * @param {PanelState} state
 * @param {1 | -1} by
 * @returns {Step}
 */
function stepFold(state, by) {
  const row = testRow(state);
  if (row === null) {
    return { state, effects: [] };
  }
  const unfolded = row.kind !== "test" && row.open;
  if (by === 1 || unfolded) {
    return row.kind === "test" || (by === 1) === unfolded ? { state, effects: [] } : fold(state, row);
  }
  const above = state.tree
    .slice(0, state.tree.indexOf(row))
    .reverse()
    .find(({ depth }) => depth < row.depth);
  return above === undefined ? { state, effects: [] } : selectTest(state, above);
}

/**
 * The first run of the next section; backwards, of this one, or of the one before from its first run.
 *
 * @param {PanelState} state
 * @param {1 | -1} by
 * @returns {Step}
 */
function stepSection(state, by) {
  const block = blockOf(state);
  if (block === "tests") {
    return stepFold(state, by);
  }
  if (block !== "runs" && block !== "history") {
    return { state, effects: [] };
  }
  const runs = (block === "runs" ? state.rows : state.past).flatMap((row) => (row.kind === "run" ? [row] : []));
  const at = runs.findIndex(({ run }) => run.id === state.chosen?.id);
  const firsts = runs.flatMap(({ section }, index) => (section === runs[index - 1]?.section ? [] : [index]));
  const to = by === 1 ? firsts.find((index) => index > at) : firsts.filter((index) => index < at).at(-1);
  const run = to === undefined ? undefined : runs[to]?.run;
  if (run === undefined) {
    return { state, effects: [] };
  }
  return block === "runs" ? choose({ ...state, settled: true }, run) : choosePast(state, run.id);
}

/**
 * @param {PanelState} state
 * @param {"runtimes" | "devices"} what
 * @returns {Step}
 */
function openSims(state, what) {
  const chosen = subject(state);
  if (chosen === null) {
    return { state, effects: [] };
  }
  const allowed = choosing(chosen, what === "runtimes" ? "destination" : "simulator");
  if (!allowed.ok) {
    return say(state, allowed.error);
  }
  const { sims } = state.reads;
  /** @type {Effect[]} */
  const again = sims.kind === "failed" ? [{ kind: "want", names: ["sims"] }] : sims.kind === "idle" ? [{ kind: "want-sims" }] : [];
  const opened = what === "runtimes" ? { kind: what, at: 0 } : { kind: what, at: 0, text: "" };
  const known = valueOf(sims);
  const { rows } = simRows(state, chosen, opened);
  const refusal =
    known === null
      ? sims.kind === "failed"
        ? sims.error
        : "loading simulators\u2026"
      : known.runtimes.length === 0 && rows.length === 0
        ? "no iOS runtimes installed"
        : null;
  const at = Math.max(
    0,
    rows.findIndex(({ current }) => current),
  );
  return then(refusal === null ? open(state, { ...opened, at }) : say(state, refusal), (next) => ({ state: next, effects: again }));
}

/**
 * @param {PanelState} state
 * @param {"head" | "slim"} wanted
 * @returns {Step}
 */
function flipSim(state, wanted) {
  const chosen = subject(state);
  if (chosen === null) {
    return { state, effects: [] };
  }
  const allowed = choosing(chosen, "simulator");
  if (!allowed.ok) {
    return say(state, allowed.error);
  }
  const { target, sim } = allowed.value;
  if (sim === null) {
    return say(state, "no iOS runtimes installed");
  }
  const params = wanted === "head" ? { head: !sim.head } : { slim: Array.isArray(sim.slim) ? "off" : "on" };
  return ask(state, { kind: "sim", target: { name: target.name, dir: target.dir }, params, change: { wanted } });
}

/**
 * @param {PanelState} state
 * @param {readonly string[]} only  Empty for the whole target.
 * @returns {Step}
 */
function begin(state, only) {
  const chosen = subject(state);
  if (chosen === null) {
    return { state, effects: [] };
  }
  const allowed = starting(chosen, only);
  return allowed.ok ? start(state, allowed.value, false) : say(state, allowed.error);
}

/**
 * Runs what is marked, or the whole target.
 *
 * @param {PanelState} state
 * @returns {Step}
 */
function beginMarked(state) {
  return begin(state, markedIn(state.marks, subject(state)));
}

/**
 * Runs the failure or the test that the keys are on, if they are on one. Marks count before the test.
 *
 * @param {PanelState} state
 * @returns {Step}
 */
function beginHere(state) {
  const block = blockOf(state);
  if (block === "report") {
    return rerun(state);
  }
  const row = block === "tests" ? testRow(state) : null;
  if (row === null) {
    return beginMarked(state);
  }
  return then(selectTest(state, row), (next) =>
    row.kind === "target" || markedIn(next.marks, row.target).length > 0 ? beginMarked(next) : begin(next, [row.id]),
  );
}

/**
 * Runs the test that is chosen in the report.
 *
 * @param {PanelState} state
 * @returns {Step}
 */
function rerun(state) {
  const content = contentOf(state);
  const failure = content?.kind === "report" ? failuresOf(state)[content.at] : undefined;
  return failure === undefined ? beginMarked(state) : begin(state, [failure.id]);
}

/**
 * @param {PanelState} state
 * @returns {Step}
 */
function beginFailed(state) {
  const failures = failuresOf(state);
  return failures.length === 0
    ? { state, effects: [] }
    : begin(
        state,
        failures.map(({ id }) => id),
      );
}

/**
 * Marks the chosen test or group, or takes its mark away.
 *
 * @param {PanelState} state
 * @returns {Step}
 */
function check(state) {
  const row = testRow(state);
  return row === null
    ? { state, effects: [] }
    : then(selectTest(state, row), (next) => ({
        state: row.kind === "target" ? next : { ...next, marks: marking(next.marks, row) },
        effects: [],
      }));
}

/**
 * Shows the report or the log, of this test run and of those to come.
 *
 * @param {PanelState} state
 * @param {"logs" | "report"} content
 * @returns {Step}
 */
function prefer(state, content) {
  return { state: state.chosen !== null && isTestRun(state.chosen) ? { ...state, prefers: content, logsOf: null } : state, effects: [] };
}

/**
 * @param {PanelState} state
 * @param {"stop" | "browse" | "jump"} what
 * @returns {Step}
 */
function act(state, what) {
  const chosen = subject(state);
  if (chosen === null) {
    return { state, effects: [] };
  }
  switch (what) {
    case "stop": {
      const allowed = stopping(chosen);
      if (!allowed.ok) {
        return say(state, allowed.error);
      }
      const { id, name, dir } = allowed.value;
      return ask(state, { kind: "stop", run: id, name, dir });
    }
    case "browse": {
      const allowed = opening(chosen);
      return allowed.ok ? { state, effects: [{ kind: "browse", opening: allowed.value }] } : say(state, allowed.error);
    }
    case "jump": {
      const allowed = jumping(chosen, state.terminals);
      return allowed.ok ? { state, effects: [{ kind: "focus-terminal", terminal: allowed.value }] } : say(state, allowed.error);
    }
  }
}

/** @param {readonly ({ kind: "section" } | { kind: "run", run: Process })[]} rows */
function listedRuns(rows) {
  return rows.flatMap((row) => (row.kind === "run" ? [row.run] : []));
}

/**
 * @param {PanelState} state
 * @param {string} keystroke
 * @returns {Step}
 */
function press(state, keystroke) {
  const action = commandOf(keystroke);
  if (action === null) {
    return { state, effects: [] };
  }
  switch (action.kind) {
    case "step":
      return step(state, action.by);
    case "section":
      return stepSection(state, action.by);
    case "block":
      return nextBlock(state, action.by);
    case "tab":
      return openTab(state, action.tab);
    case "run":
      return beginHere(state);
    case "failed":
      return beginFailed(state);
    case "stop":
    case "browse":
    case "jump":
      return act(state, action.kind);
    case "content":
      return prefer(state, contentOf(state)?.kind === "report" ? "logs" : "report");
    case "head":
      return flipSim(state, "head");
    case "check":
      return blockOf(state) === "tests" ? check(state) : { state, effects: [] };
    case "enter":
      return enter(state);
    case "open":
      if (action.what === "devices" || action.what === "runtimes") {
        return openSims(state, action.what);
      }
      return state.chosen === null ? { state, effects: [] } : openLog(state, action.what);
    case "log":
    case "fold-all":
    case "mark":
    case "clear":
    case "copy":
      return state.chosen === null ? { state, effects: [] } : pressInLog(state, state.chosen, action);
    case "back":
      if (blockOf(state) === "tests") {
        return { state: { ...state, marks: null }, effects: [] };
      }
      return state.chosen === null ? { state, effects: [] } : pressInLog(state, state.chosen, action);
  }
}

/**
 * @param {PanelState} state
 * @returns {Step}
 */
function enter(state) {
  switch (blockOf(state)) {
    case "dibs": {
      const lease = chosenLease(state);
      return lease === null ? { state, effects: [] } : open({ ...state, focus: "tab" }, { kind: "lease", lease: lease.id });
    }
    case "tests": {
      const row = testRow(state);
      return row === null ? { state, effects: [] } : openTest(state, row);
    }
    case "report":
      return openReported(state);
    case "log":
      return { state, effects: state.chosen === null ? [] : [{ kind: "fold" }] };
    case "runs":
    case "targets":
    case "history":
    case "input":
    case "columns":
    case "devices":
    case "runtimes":
    case "take":
    case "lease":
      return { state, effects: [] };
  }
}

/**
 * @param {PanelState} state
 * @param {LogField | "columns"} what
 * @returns {Step}
 */
function openLog(state, what) {
  return open(leaveReport(state), what === "columns" ? { kind: what, at: 0 } : { kind: what });
}

/**
 * @param {PanelState} state
 * @param {Process} chosen
 * @param {import("../core/commands.js").LogAction} action
 * @returns {Step}
 */
function pressInLog(state, chosen, action) {
  const settled = { ...state, settled: true };
  switch (action.kind) {
    case "log":
      return { state: settled, effects: [{ kind: "move-log", move: action.move }] };
    case "fold-all":
      return {
        state: viewing(state, { expanded: state.view.expanded.kind === "all" ? { kind: "some", records: new Set() } : { kind: "all" } }),
        effects: [],
      };
    case "mark":
    case "clear":
      return { state: settled, effects: [{ kind: action.kind }] };
    case "copy":
      return { state, effects: blockOf(state) === "log" ? [{ kind: "copy" }] : [] };
    case "back":
      if (state.focus !== "log") {
        return { state, effects: [] };
      }
      return state.aim !== null
        ? openTab(state, state.tab === "tests" ? "tests" : "targets")
        : listedRuns(state.rows).some(({ id }) => id === chosen.id)
          ? { state: { ...state, focus: "list" }, effects: [] }
          : openTab(state, chosen.ended_at === null ? state.tab : "history");
  }
}

/**
 * @param {ReadonlyMap<string, Process>} processes
 * @param {PanelState["repos"]} repos
 * @param {PanelState["place"]} place
 * @param {PanelState["reads"]} reads
 */
function pastOf(processes, repos, place, reads) {
  return historyRows(processes.values(), valueOf(reads.history) ?? [], place, repos);
}

/**
 * The state with the tabs' rows of what collie now has. The history is made anew only when an ended run came or went: a build changes its
 * progress often.
 *
 * @param {PanelState} state
 * @param {ReadonlyMap<string, Process>} processes
 * @param {PanelState["repos"]} repos
 * @param {PanelState["reads"]} reads
 * @returns {PanelState}
 */
function withRows(state, processes, repos, reads) {
  const targets = valueOf(reads.targets);
  const ended = [...processes.values()].filter((run) => run.ended_at !== null);
  const before = [...state.processes.values()].filter((run) => run.ended_at !== null);
  const same =
    reads.history === state.reads.history &&
    repos === state.repos &&
    ended.length === before.length &&
    ended.every((run, index) => run === before[index]);
  return {
    ...state,
    processes,
    repos,
    targets:
      processes === state.processes && targets === valueOf(state.reads.targets) ? state.targets : targetRows(targets ?? [], processes),
    past: same ? state.past : pastOf(processes, repos, state.place, reads),
  };
}

/**
 * @param {PanelState} state
 * @param {readonly Process[]} runs  Those whose section needs the repo of their worktree.
 * @returns {{ repos: PanelState["repos"], effects: Effect[] }}
 */
function withRepos({ place, repos }, runs) {
  const outside = new Set(runs.filter((run) => !inside(place.root, run.dir)).map((run) => run.worktree));
  const missing = [...outside].filter((worktree) => !repos.has(worktree));
  return {
    repos: missing.length === 0 ? repos : new Map([...repos, ...missing.map((worktree) => /** @type {const} */ ([worktree, null]))]),
    effects: missing.map((worktree) => ({ kind: "read-repo", worktree })),
  };
}

/**
 * The state with new answers about tests. The groups with a new failure are unfolded.
 *
 * @param {PanelState} state
 * @param {PanelState["results"]} results
 * @returns {PanelState}
 */
function withResults(state, results) {
  const next = withTree({ ...state, results });
  const failed = next.suites.flatMap((suite) => {
    const last = state.suites.find(({ target }) => targetKey(target) === targetKey(suite.target));
    return suite.results === null || suite.results === last?.results ? [] : unfolding(suite.target, suite.results, last?.results ?? null);
  });
  return failed.every((key) => next.unfolded.has(key)) ? next : withTree(next, new Set([...next.unfolded, ...failed]));
}

/**
 * A button that does what no key does wherever the keys are.
 *
 * @param {PanelState} state
 * @param {Extract<Message, { kind: "button-pressed" }>["does"]} does
 * @returns {Step}
 */
function pressButton(state, does) {
  switch (does) {
    case "run":
      return beginMarked(state);
    case "failed":
      return beginFailed(state);
    case "mark":
      return check(state);
    case "unmark":
      return { state: { ...state, marks: null }, effects: [] };
    case "open-failure":
      return openReported(state);
    case "rerun-failure":
      return rerun(state);
  }
}

/**
 * @param {PanelState} state
 * @param {Extract<Message, { kind: "started" }>} message
 * @returns {Step}
 */
function started(state, { start, turn, ran, now }) {
  const { only } = start;
  const { marks } = state;
  const used = ran.kind === "started" && only.length > 0 && String(markedIn(marks, start)) === String(only);
  const after = { ...state, pending: new Set([...state.pending].filter((key) => key !== startKey(start))), marks: used ? null : marks };
  const late = turn !== state.turn;
  switch (ran.kind) {
    case "started": {
      if (late) {
        return { state: after, effects: [] };
      }
      const { run } = ran;
      const { aim, chosen } = state;
      const waits = run !== null && aim === null && chosen !== null && isOf(chosen, start);
      return then(say(after, `started ${start.name}${only.length === 0 ? "" : ` (${String(only.length)} of its tests)`}`), (next) =>
        waits ? show(next, state.processes.get(run.id) ?? run) : { state: next, effects: [] },
      );
    }
    case "held":
      // Not over something else that is open: a key meant for that could take the target.
      return !late && state.open === null
        ? open(after, { kind: "take", question: takeOver(start, ran.refusal, state.processes.values(), { root: state.place.root, now }) })
        : say(after, `${heldBy(ran.refusal)}: run it again to take it over`);
    case "timeout": {
      if (late) {
        return { state: after, effects: [] };
      }
      return say(after, unanswered(start.name, newestRun(state.processes.values(), start)));
    }
    case "failed":
      return say(after, ran.text);
  }
}

/**
 * @param {PanelState} state
 * @param {Extract<Message, { kind: "answered" }>} message
 * @returns {Step}
 */
function answered(state, { request, result }) {
  const after = { ...state, pending: new Set([...state.pending].filter((key) => key !== requestKey(request))) };
  if (!result.ok) {
    return say(after, result.error.message);
  }
  switch (request.kind) {
    case "stop":
      return say(after, `stopped ${request.name}`);
    case "release":
      return say(after, `released dibs ${String(request.lease)}`);
    case "renew":
      return say(after, `renewed dibs ${String(request.lease)} for 2h`);
    case "sim": {
      const { sim } = /** @type {{ sim: SimChoice }} */ (result.value);
      const { target, change } = request;
      const live = newestRun(state.processes.values(), target)?.ended_at === null;
      return {
        state: after,
        effects: [
          { kind: "store-sim", target, sim },
          { kind: "say", text: chosenText(change, sim, live) },
        ],
      };
    }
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
      const { processes, leases, terminals } = message;
      const settled = state.settled || message.completeAt >= state.opened;
      if (processes === state.processes && settled === state.settled && leases === state.leases) {
        return { state: terminals === state.terminals ? state : { ...state, terminals }, effects: [] };
      }
      const live = [...processes.values()].filter((run) => run.ended_at === null);
      const { repos, effects } = withRepos(state, live);
      const now = state.chosen === null ? undefined : processes.get(state.chosen.id);
      const endedBefore = now === undefined || (now.ended_at !== null && now.ended_at < state.opened);
      const next = {
        ...withTree(withRows(state, processes, repos, state.reads)),
        rows: runningRows(live, state.place, repos),
        leases,
        terminals,
        chosen: now ?? state.chosen,
        settled,
        open:
          state.open?.kind === "lease" && !leases.some(({ id }) => state.open?.kind === "lease" && id === state.open.lease)
            ? null
            : state.open,
      };
      const [first] = listedRuns(next.rows);
      // Not once the person put the keys elsewhere: "s" would stop a run they did not choose.
      const chooses = next.aim === null && state.focus === "list" && (next.chosen === null || (!state.settled && settled && endedBefore));
      return then({ state: keepLog(state, next), effects }, (listed) =>
        chooses && first !== undefined ? choose(listed, first) : track(listed),
      );
    }
    case "reads": {
      const { reads } = message;
      const { repos, effects } =
        reads.history === state.reads.history ? { repos: state.repos, effects: [] } : withRepos(state, valueOf(reads.history) ?? []);
      if (reads.targets !== state.reads.targets && reads.targets.kind === "ready" && reads.targets.value.length === 0) {
        effects.push({ kind: "find-tuist" });
      }
      return then({ state: withTree({ ...withRows(state, state.processes, repos, reads), reads }), effects }, track);
    }
    case "tests":
      return { state: withResults(state, message.results), effects: [] };
    case "test-pressed": {
      const row = state.tree.find(({ key }) => key === message.key);
      if (row === undefined) {
        return { state, effects: [] };
      }
      const again = blockOf(state) === "tests" && state.test === row.key;
      return then(selectTest(state, row), (next) => (row.kind !== "test" || again ? openTest(next, row) : { state: next, effects: [] }));
    }
    case "failure-pressed": {
      const content = contentOf(state);
      const again = blockOf(state) === "report" && content?.kind === "report" && content.at === message.at;
      const next = /** @type {PanelState} */ ({ ...state, failure: message.at, focus: "log", settled: true });
      return again ? openReported(next) : { state: next, effects: [] };
    }
    case "content-pressed":
      return prefer({ ...state, focus: "log", settled: true }, message.content);
    case "button-pressed":
      return pressButton(state, message.does);
    case "tuist":
      return { state: { ...state, tuist: message.file }, effects: [] };
    case "tab-pressed":
      return openTab(state, message.tab);
    case "target-pressed":
      return aimAt(state, message.target);
    case "past-pressed":
      return choosePast(state, message.run);
    case "lease-pressed":
      return open({ ...state, lease: message.lease, tab: "dibs", focus: "tab" }, { kind: "lease", lease: message.lease });
    case "row-picked":
      return state.open?.kind === "runtimes" || state.open?.kind === "devices"
        ? pick(state, state.open, message.at)
        : { state, effects: [] };
    case "slim-pressed":
      return flipSim(state, "slim");
    case "started":
      return started(state, message);
    case "answered":
      return answered(state, message);
    case "repo": {
      const repos = new Map([...state.repos, [message.worktree, message.repo]]);
      return {
        state: {
          ...state,
          repos,
          rows: runningRows(state.processes.values(), state.place, repos),
          past: pastOf(state.processes, repos, state.place, state.reads),
        },
        effects: [],
      };
    }
    case "key":
      return state.open === null ? press(state, message.keystroke) : keyIn(state, state.open, message.keystroke);
    case "run-pressed": {
      const run = listedRuns(state.rows).find(({ id }) => id === message.run);
      return run === undefined ? { state, effects: [] } : choose({ ...state, settled: true }, run);
    }
    case "log-pressed":
      return { state: { ...state, focus: "log", log: message.log, settled: true }, effects: [] };
    case "log-scrolled":
      return { state: message.log === state.log ? state : { ...state, log: message.log, settled: true }, effects: [] };
    case "log-moved":
      return { state: { ...state, log: message.log }, effects: [] };
    case "open":
      return openLog(state, message.what);
    case "close":
      return close(state);
    case "field-focused":
      return { state: { ...leaveReport(state), open: { kind: message.field } }, effects: [] };
    case "field-left":
      return { state: state.open?.kind === message.field ? { ...state, open: null } : state, effects: [] };
    case "typed":
      if (message.field === "device") {
        return {
          state: state.open?.kind === "devices" ? { ...state, open: { ...state.open, at: 0, text: message.text } } : state,
          effects: [],
        };
      }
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
