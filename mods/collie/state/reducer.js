import {
  choosing,
  heldBy,
  isOf,
  jumping,
  newestRun,
  opening,
  pinning,
  starting,
  startKey,
  stopping,
  subjectOf,
  takeOver,
  unanswered,
  unreachable,
  withoutShell,
  withReason,
} from "../core/actions.js";
import { commandOf } from "../core/commands.js";
import { dibName, isSameDib, releaseAlso, withDibs } from "../core/dibs.js";
import { pastRuns, RECENT_STEP, recentRows } from "../core/history.js";
import { valueOf } from "../core/loaded.js";
import { FOLLOWING } from "../core/log-rows.js";
import { COLUMNS } from "../core/log-view.js";
import { PROBLEM_KINDS, problemRows, problemText } from "../core/problems.js";
import { failureText, isTestRun, reportOf, showsReport } from "../core/report.js";
import { fail } from "../core/result.js";
import { isOwn, runningRows } from "../core/sections.js";
import { chosenText, deviceRows, runtimeRows } from "../core/sims.js";
import { noTargets, targetRows } from "../core/targets.js";
import { failedIn, markedIn, marking, testLines } from "../core/test-tree.js";
import { NOTHING_READ } from "../flows/reads.js";
import { testsKey } from "../flows/test-reads.js";

/** @typedef {import("../core/protocol.js").Process} Process */

/** @typedef {import("../core/protocol.js").Lease} Lease */
/** @typedef {import("../core/protocol.js").SimChoice} SimChoice */
/** @typedef {import("../core/history.js").Recent} Recent */
/** @typedef {import("../core/protocol.js").TestResults} TestResults */
/** @typedef {import("../core/test-tree.js").TestLine} TestLine */
/** @typedef {import("../core/test-tree.js").TestRow} TestRow */
/** @typedef {import("../flows/test-reads.js").TestsOf} TestsOf */
/** @typedef {import("../core/problems.js").ProblemsView} ProblemsView */
/** @typedef {"person" | "panel"} ChosenBy  "panel": it took the choice by itself, so a key that works anywhere may pass over it. */

/** How many ended runs an open "recent" adds at most to have the run on show among them: its rows are all drawn, in view or not. */
const RECENT_REACH = 60;
/** How many rows of a list a page key moves. */
const LIST_PAGE = 10;
/** @type {Effect[]} */
const NOTHING_TO_COPY = [{ kind: "say", text: "nothing to copy" }];
/** @type {import("../core/log-rows.js").LogPlace}  A log that is read from a record on has that record first. */
const AT_FIRST = { kind: "held", cursor: 0, top: { record: 0, part: 0 } };

/**
 * One panel's state. The log's lines are not here: they never pass through the reducer.
 *
 * @typedef {object} PanelState
 * @property {string | null} machine  Where collie runs; null for this computer.
 * @property {string | null} away  That other machine while it cannot be reached.
 * @property {import("../core/sections.js").Place} place
 * @property {number} opened  When the panel was opened.
 * @property {ReadonlyMap<string, string | null>} repos  By worktree; null while it is being read.
 * @property {ReadonlyMap<string, Process>} processes  As collie last said.
 * @property {import("../core/sections.js").RunningRow[]} rows
 * @property {import("../core/targets.js").TargetRow[]} targets
 * @property {import("../core/history.js").PastRun[]} past  All of them; `rows` has the part that `recent` shows.
 * @property {Recent} recent
 * @property {Lease[]} leases
 * @property {import("../core/snapshot.js").Snapshot["queue"]} queue
 * @property {import("../core/snapshot.js").Snapshot["builds"]} builds
 * @property {ReadonlySet<string>} terminals  Those the app has.
 * @property {import("../flows/reads.js").FolderReads} reads  What collie was asked about the panel's folder.
 * @property {ReadonlyMap<string, import("../core/test-tree.js").Results>} results  The tests that were read, by `testsKey`.
 * @property {ReadonlySet<string>} unfolded  The keys of the tree's unfolded groups.
 * @property {{ key: string | null, results: TestResults | null, unfolded: PanelState["unfolded"], lines: readonly TestLine[],
 *   rows: ReadonlyMap<string, TestRow>, failures: readonly TestRow[] }} tests
 *   The lines of the Tests tab, and what they were made of. `key` is a `testsKey`, null while the target on show has no tests. `rows`: those of
 *   the lines that can be chosen, by their key. `failures`: those of the failed tests.
 * @property {{ key: string, at: number, picked: TestRow } | null} test
 *   The line chosen among the tests, and its place in `rows`. It stays while its target has no lines, as when they are being read. `picked`:
 *   the line that the person chose, as it was then; `key` is another one's while that is gone. `at` stays the failure's while no test fails.
 * @property {import("../core/test-tree.js").Marks | null} marks
 * @property {"logs" | "tests" | null} prefers  What the person switched to last, for any target with tests.
 * @property {string | null} logsOf  The run whose log stays though it has tests to show: the person left those for it, or was using a
 *   field or the columns of the log when they came.
 * @property {{ view: ProblemsView, rows: readonly import("../core/problems.js").ProblemRow[], at: number, picked: string | null }} problems
 *   `at`: the chosen row's place. `picked`: the key of the row that the person chose; null when the panel chose one.
 * @property {PanelState["focus"] | null} problemsFrom  Where the keys were when the problems were opened; null while they are not on show.
 * @property {string | null} tuist  The Tuist file in a folder without targets.
 * @property {{ name: string, dir: string, chosenBy: ChosenBy } | null} aim
 *   The target chosen among the targets: `chosen` is always its newest run, if any.
 * @property {number | null} lease  The dib selected in the running list, one that is held; null for none.
 * @property {ReadonlySet<string>} pending  The actions under way: none starts twice.
 * @property {number} turn  Counts the presses that start something: an answer to an older one changes nothing.
 * @property {(Process & { chosenBy: ChosenBy }) | null} chosen  The run on show, as collie last gave it; it stays when the run is gone.
 * @property {boolean} settled
 *   False while the panel may still choose another run by itself: its first choice is from what collie said before the panel was opened.
 * @property {"list" | "log"} focus  A list without a run or a selected dib hands the keys to the content, see `blockOf`, and the first one
 *   used there makes this "log".
 * @property {import("../core/log-rows.js").LogPlace} log
 * @property {LogView} view
 * @property {Open | null} open
 * @property {boolean} sidebar  Whether the person has it shown. While it is hidden the keys are in the content, whatever `focus` says.
 * @property {{ text: string, until: number } | null} message  Along the bottom, until that time.
 */

/** @typedef {import("../core/log-view.js").LogView} LogView */

/** @typedef {"filter" | "search"} LogField */
/** @typedef {LogField | "target" | "device"} Field */

/**
 * The one thing that is open: an input of the log, a list to choose from, the help, or a question. What it asks is done only on "yes".
 *
 * @typedef {{ kind: LogField | "help" }
 *   | { kind: "columns", at: number }
 *   | { kind: "targets", at: number | null, text: string, rows: PanelState["targets"], next: PanelState["chosen"] }
 *   | { kind: "runtimes", at: number }
 *   | { kind: "devices", at: number, text: string }
 *   | { kind: "take", question: import("../core/actions.js").TakeOver }} Open
 *   `rows`: the targets with `text` in their name. `at` is null once the highlighted one is gone. `next`: the run that comes on show when the
 *   list closes without a choice; null while the one on show stays.
 */

/**
 * What the panel asks collie to do, over the port.
 *
 * @typedef {{ kind: "stop", run: string, name: string, dir: string }
 *   | { kind: "release", lease: number, name: string, also: ReturnType<typeof releaseAlso> }
 *   | { kind: "renew", lease: number, name: string }
 *   | { kind: "sim", target: { name: string, dir: string }, params: Record<string, unknown>, change: Parameters<typeof chosenText>[0] }
 *   | { kind: "pin", target: { name: string, dir: string }, pinned: boolean }} Request
 */

/**
 * @typedef {({ kind: "processes", terminals: ReadonlySet<string>, completeAt: number } & import("../core/snapshot.js").Snapshot)
 *   | { kind: "away", machine: string | null }
 *   | { kind: "reads", reads: import("../flows/reads.js").FolderReads }
 *   | { kind: "tests", results: PanelState["results"] }
 *   | { kind: "test-pressed", key: string }
 *   | { kind: "content-pressed", content: Content["kind"] }
 *   | { kind: "problem-pressed", key: string }
 *   | { kind: "problem-dragged" }
 *   | { kind: "only-new-pressed", on: boolean }
 *   | { kind: "problem-kind-pressed", of: import("../core/protocol.js").ProblemKind }
 *   | { kind: "button-pressed", does: "run" | "failed" | "mark" | "unmark" | "open-errors" | "open-failure" | "rerun-failure" | "rescan" }
 *   | { kind: "frame-pressed", does: "quit" | "help" | "sidebar" | "targets" }
 *   | { kind: "tuist", file: string | null }
 *   | { kind: "recent-pressed" | "more-pressed" }
 *   | { kind: "lease-pressed" | "release-pressed" | "renew-pressed", lease: number }
 *   | { kind: "row-picked", at: number }
 *   | { kind: "target-picked" | "star-pressed", name: string, dir: string }
 *   | { kind: "slim-pressed" }
 *   | { kind: "started", start: import("../core/actions.js").Start, turn: number, ran: import("../flows/run.js").Ran, now: number, left?: boolean }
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
 *   | { kind: "all-pressed" }
 *   | { kind: "column-pressed", column: import("../core/log-view.js").Column }
 *   | { kind: "fold-pressed", record: number }
 *   | { kind: "marked", after: number, ts: number }
 *   | { kind: "cleared", from: number }
 *   | { kind: "view-moved", view: LogView }
 *   | { kind: "said", text: string, until: number }} Message
 *   `frame-pressed` works while something is open, which takes the keys. `level` and `source`: the one that is on goes off. `all-pressed`:
 *   nothing narrows the log or is searched any more. `log-scrolled`: the person moved it. `log-moved`: where the log's rows put it.
 *   `view-moved`: the same view of the log collie sent anew. `after` and `from` are how many records the log had by then.
 *   `left`: the panel shows another folder by now, or is off screen.
 */

/**
 * @typedef {{ kind: "read-repo", worktree: string }
 *   | { kind: "find-tuist" }
 *   | { kind: "follow", run: string | null }
 *   | { kind: "reveal", run: string }
 *   | { kind: "reveal-recent", rows: number }
 *   | { kind: "reveal-dib", lease: number }
 *   | { kind: "reveal-test", row: number }
 *   | { kind: "reveal-problem" | "keep-problem", at: number }
 *   | { kind: "rescan" }
 *   | { kind: "edit", root: string, path: string, line: number }
 *   | { kind: "read-from" | "read-record", cursor: string | null }
 *   | { kind: "want", names: import("../flows/reads.js").Read[] }
 *   | { kind: "want-sims", by: import("../flows/reads.js").WantedBy }
 *   | { kind: "start", start: import("../core/actions.js").Start, take: boolean, turn: number }
 *   | { kind: "ask", request: Request }
 *   | { kind: "store-sim", target: { name: string, dir: string }, sim: SimChoice }
 *   | { kind: "store-pin", target: { name: string, dir: string }, pinned: boolean }
 *   | { kind: "browse", opening: import("../core/actions.js").Opening }
 *   | { kind: "focus-terminal", terminal: string }
 *   | { kind: "say", text: string, isLong?: boolean }
 *   | { kind: "move-log", move: import("../core/log-rows.js").LogMove }
 *   | { kind: "fold" | "mark" | "clear" | "copy" | "show-cursor" }
 *   | { kind: "copy-text", text: string, said: string }
 *   | { kind: "type", field: Field }
 *   | { kind: "stop-typing" | "empty-fields" }
 *   | { kind: "scroll-help", by: 1 | -1 }
 *   | { kind: "quit" }
 *   | { kind: "save-sidebar", shown: boolean }
 *   | { kind: "save-recent", recent: Recent["kind"] }
 *   | { kind: "save-columns", columns: LogView["columns"] }} Effect
 *   `move-log` comes back as `log-moved`, `fold` as `fold-pressed`, `mark` as `marked` and `clear` as `cleared`: only the log can tell
 *   where a move ends, which record the cursor is on and how many there are. `want-sims` reads them only if nobody has yet. `read-from`
 *   shows the chosen run's log from the cursor on, or its whole log again. `read-record` does the same for a run that may have just been
 *   chosen, and asks collie only for the last one of many in a row. `keep-problem` leaves a list alone that the person scrolled.
 *   `reveal-recent` brings the first of that many last rows of the running list into view with as many after it as fit.
 *   Text that the person selected by dragging goes before what `copy` and `copy-text` name.
 */

/** @typedef {{ state: PanelState, effects: Effect[] }} Step */

/**
 * @param {import("../core/sections.js").Place} place
 * @param {number} opened  When the panel was opened.
 * @param {LogView["columns"]} columns
 * @param {boolean} sidebar  Whether it was shown last.
 * @param {Recent} recent  As it was last.
 * @param {string | null} machine  null for this computer.
 * @returns {PanelState}
 */
export function initialState(place, opened, columns, sidebar, recent, machine) {
  return {
    machine,
    away: null,
    place,
    opened,
    repos: new Map(),
    processes: new Map(),
    rows: [],
    targets: [],
    past: [],
    recent,
    leases: [],
    queue: [],
    builds: null,
    terminals: new Set(),
    reads: NOTHING_READ,
    results: new Map(),
    unfolded: new Set(),
    tests: { key: null, results: null, unfolded: new Set(), lines: [], rows: new Map(), failures: [] },
    test: null,
    marks: null,
    prefers: null,
    logsOf: null,
    problems: { view: { onlyNew: false, kind: null, flipped: new Set() }, rows: [], at: 0, picked: null },
    problemsFrom: null,
    tuist: null,
    aim: null,
    lease: null,
    pending: new Set(),
    turn: 0,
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
    sidebar,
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
export function isTyped(opened) {
  return opened !== null && ["filter", "search", "targets", "devices"].includes(opened.kind);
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
  } else if (next.kind === "targets" || next.kind === "devices") {
    effects.splice(0, 1, { kind: "type", field: next.kind === "targets" ? "target" : "device" });
  }
  return { state: { ...state, settled: state.settled || next.kind !== "targets", open: next }, effects };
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
 * The target on show, if it has tests, and whose results are shown for it.
 *
 * @param {PanelState} state
 * @returns {{ target: import("../core/test-tree.js").TargetName, run: Process | null, of: TestsOf | null } | null}
 *   `of`: the run on show once it ended with results, else the target's newest. Null while a command that is no target runs.
 */
export function testsOn(state) {
  const on = subject(state);
  if (on === null || (on.kind !== "test" && (on.run === null || !isTestRun(on.run)))) {
    return null;
  }
  const { name, dir, run } = on;
  const hasOwn = run !== null && run.ended_at !== null && run.stage !== "unbuilt" && (run.tests ?? null) !== null;
  return {
    target: { name, dir },
    run,
    of: hasOwn ? { kind: "run", id: run.id } : run?.kind === "exec" ? null : { kind: "target", name, dir },
  };
}

/**
 * What a press starts.
 *
 * @typedef {{ verb: import("../core/actions.js").Start["verb"], label: string, only: readonly string[] }
 *   & ({ kind: "all" | "marked" } | { kind: "row", row: TestRow })} ToRun
 *   `verb` is "Restart" while the run on show is live and the start would stop a run of the target. `only` is empty for the whole target.
 */

/**
 * What `enter` does in the tests.
 *
 * @typedef {{ kind: "fold", row: TestRow } | { kind: "open", cursor: string | null } | { kind: "errors" } | { kind: "refuse", why: string }} Entering
 *   `open`: the log of the run on show, at `cursor`, where a test failed, or else at its errors. `errors`: those of a run that did not build.
 */

/**
 * What the content shows: the problems of the panel's worktree, or something of the target on show.
 *
 * @typedef {{ kind: "logs" }
 *   | { kind: "tests", run: Process | null, report: import("../core/report.js").Report, lines: readonly TestLine[], picked: TestRow | null,
 *       isOther: boolean, marked: readonly string[], enter: Entering, rerun: ToRun | null }
 *   | { kind: "problems", read: import("../flows/reads.js").FolderReads["problems"], problems: PanelState["problems"],
 *       rebuilding: ReadonlySet<string> }} Content
 *   `isOther`: the lines are of an older run than the one on show. `marked`: what is marked in the target on show. `rerun`: a start of only
 *   `picked`, whatever is marked. `rebuilding`: the targets that are being built, so their problems may be out of date.
 */

/**
 * @param {PanelState} state
 * @returns {Content | null}  Null while there is nothing to show.
 */
export function contentOf(state) {
  const { chosen, prefers, logsOf } = state;
  if (state.problemsFrom !== null) {
    const { problems: read } = state.reads;
    const root = valueOf(read)?.root;
    const live = [...state.processes.values()].filter((run) => run.ended_at === null && run.kind !== "exec" && run.worktree === root);
    return { kind: "problems", read, problems: state.problems, rebuilding: new Set(live.map(({ target }) => target)) };
  }
  const on = testsOn(state);
  if (on !== null && showsReport(chosen, prefers, logsOf)) {
    const picked = testRow(state);
    return {
      kind: "tests",
      run: on.run,
      report: reportOf(on.run, resultsOf(state, on.of)),
      lines: state.tests.lines,
      picked,
      isOther: isOther(on),
      marked: markedIn(state.marks, on.target),
      enter: enteringTests(state, picked),
      rerun: picked && rerunOf(state, picked),
    };
  }
  return chosen === null ? null : { kind: "logs" };
}

/**
 * @param {PanelState} state
 * @param {TestsOf | null} of
 * @returns {import("../core/test-tree.js").Results}
 */
function resultsOf({ results }, of) {
  return (of === null ? undefined : results.get(testsKey(of))) ?? { kind: "idle" };
}

/** @param {NonNullable<ReturnType<typeof testsOn>>} on */
function isOther({ run, of }) {
  return run !== null && of?.kind === "target";
}

/**
 * The failed tests that are listed, also those of an older run. None while the run on show is not over.
 *
 * @param {PanelState} state
 */
export function failuresOf(state) {
  return state.chosen?.ended_at === null ? [] : state.tests.failures;
}

/**
 * The test or group that is chosen, unless it is gone.
 *
 * @param {Pick<PanelState, "tests" | "test">} state
 */
export function testRow({ tests, test }) {
  return test === null ? null : (tests.rows.get(test.key) ?? null);
}

/**
 * Whose tests the panel shows.
 *
 * @param {PanelState} state
 * @returns {TestsOf[]}
 */
export function testsShown(state) {
  const of = testsOn(state)?.of ?? null;
  return of === null ? [] : [of];
}

/**
 * The state with the lines of the tests on show. It stays as it is while the target, its results and the unfolded groups are the same.
 * The line that the person chose stays chosen, wherever it is now. While it is gone, the one in its place is; in place of a failed test,
 * another failed one while there is one.
 *
 * @param {PanelState} state
 * @returns {Step}
 */
function withTests(state) {
  const { tests, unfolded } = state;
  const on = testsOn(state);
  const key = on === null || on.of === null ? null : testsKey(on.of);
  const results = on === null ? null : valueOf(resultsOf(state, on.of));
  if (tests.key === key && tests.results === results && tests.unfolded === unfolded) {
    return { state, effects: [] };
  }
  const lines = on === null || results === null ? [] : testLines(on.target, results, unfolded);
  const rows = lines.flatMap((line) => (line.kind === "section" || line.kind === "slow" ? [] : [line]));
  const next = {
    ...state,
    tests: {
      key,
      results,
      unfolded,
      lines,
      rows: new Map(rows.map((row) => [row.key, row])),
      failures: rows.filter(({ kind }) => kind === "failure"),
    },
  };
  const [first] = rows;
  if (first === undefined) {
    return { state: next, effects: [] };
  }
  const { name, dir } = first.target;
  const before = state.test?.picked.target.name === name && state.test.picked.target.dir === dir ? state.test : null;
  const isNew = tests.key !== key || tests.results === null;
  if (before === null) {
    return { state: { ...next, test: null }, effects: isNew ? [{ kind: "reveal-test", row: 0 }] : [] };
  }
  const { failures } = next.tests;
  const others = before.picked.kind === "failure" && failures.length > 0 ? failures : rows;
  const row =
    next.tests.rows.get(before.picked.key) ??
    others.find((other) => other.key === before.key) ??
    others[Math.min(before.at, others.length - 1)] ??
    first;
  const place = lines.indexOf(row);
  const at = before.picked.kind === "failure" && row.kind !== "failure" ? before.at : rows.indexOf(row);
  const hasMoved = row.key !== before.key || place !== tests.lines.findIndex((line) => "key" in line && line.key === row.key);
  return {
    state: { ...next, test: { ...before, key: row.key, at } },
    effects: isNew || hasMoved ? [{ kind: "reveal-test", row: place }] : [],
  };
}

/**
 * What `r` and the first button start: the marked tests, else the test or group that is chosen while the tests have the keys, else all.
 * While a sheet has the keys, what `r` starts once it is closed.
 *
 * @param {PanelState} state
 * @returns {ToRun | null}  Null when nothing can start.
 */
export function toRun(state) {
  const on = subject(state);
  const only = markedIn(state.marks, on);
  const row = only.length === 0 && blockOf({ ...state, open: null }) === "tests" ? testRow(state) : null;
  if (row !== null) {
    return rerunOf(state, row);
  }
  const start = on === null ? null : starting(on, only, { away: null });
  if (!start?.ok) {
    return null;
  }
  const { verb } = start.value;
  return only.length === 0
    ? { kind: "all", verb, label: verb, only }
    : { kind: "marked", verb, label: `${verb === "Restart" ? "Restart with" : "Run"} ${String(only.length)} marked`, only };
}

/**
 * A start of one test or group.
 *
 * @param {PanelState} state
 * @param {TestRow} row
 * @returns {ToRun | null}  Null when nothing can start.
 */
function rerunOf(state, row) {
  const on = subject(state);
  const start = on === null ? null : starting(on, [row.id], { away: null });
  if (!start?.ok) {
    return null;
  }
  const { verb, only } = start.value;
  return { kind: "row", verb, label: verb === "Restart" ? "Restart with it" : "Rerun it", only, row };
}

/**
 * The state with the rows of the problems that were read. The chosen one stays chosen, wherever it is now.
 *
 * @param {PanelState} state
 * @param {ProblemsView} [view]
 * @returns {PanelState}
 */
function withProblems(state, view = state.problems.view) {
  const { rows: before, at, picked } = state.problems;
  const problems = valueOf(state.reads.problems);
  const shown = view.onlyNew && problems?.new_totals === null ? { ...view, onlyNew: false } : view;
  const rows = problemRows(problems?.items ?? [], shown);
  const kept = rows.findIndex(({ key }) => key === before[at]?.key);
  const place = kept === -1 ? { at: Math.max(0, Math.min(at, rows.length - 1)), picked: null } : { at: kept, picked };
  return { ...state, problems: { view: shown, rows, ...place } };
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
  if (state.focus === "log" || !state.sidebar || (state.lease === null && listedRuns(state.rows).length === 0)) {
    const kind = contentOf(state)?.kind ?? "empty";
    return kind === "logs" ? "log" : kind;
  }
  return state.lease === null ? "runs" : "dibs";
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
    case "pin":
      return `${request.kind} ${request.target.dir} ${request.target.name}`;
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
    return request.kind === "sim" || request.kind === "pin"
      ? say(state, `${request.target.name}'s ${request.kind === "sim" ? "simulator" : "pin"} is already being changed`)
      : { state, effects: [] };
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
  if (simulators === null || valueOf(state.reads.targets) === null) {
    return { rows: [], split: 0, total: 0 };
  }
  if (opened.kind === "runtimes") {
    const { runtimes, physical } = runtimeRows(simulators, sim);
    return { rows: [...runtimes, ...physical], split: runtimes.length, total: runtimes.length + physical.length };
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
 * @param {Pick<Extract<Open, { at: number | null }>, "kind" | "at">} opened
 * @param {string} word
 * @param {number} count  How many rows there are.
 * @returns {number | null}
 */
export function moved({ kind, at }, word, count) {
  const last = Math.max(0, count - 1);
  if (at === null) {
    return word === "up" || word === "shift-tab" ? last : ["down", "tab", "pagedown", "pageup"].includes(word) ? 0 : null;
  }
  const isTypedInto = kind === "targets" || kind === "devices";
  switch (word) {
    case "down":
    case "tab":
      return at >= last ? 0 : at + 1;
    case "up":
    case "shift-tab":
      return at === 0 ? last : at - 1;
    case "j":
      return isTypedInto ? null : kind === "columns" ? (at + 1) % count : Math.min(last, at + 1);
    case "k":
      return isTypedInto ? null : kind === "columns" ? (at + last) % count : Math.max(0, at - 1);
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
        const { start: asked } = opened.question;
        return then(close(state), (closed) =>
          closed.away === null ? start(closed, asked, true) : say(closed, unreachable(asked.name, closed.away)),
        );
      }
      return word === "n" ? close(state) : { state, effects: [] };
    case "help":
      switch (word) {
        case "help":
        case "?":
        case "shift-/":
          return close(state);
        case "down":
        case "j":
          return { state, effects: [{ kind: "scroll-help", by: 1 }] };
        case "up":
        case "k":
          return { state, effects: [{ kind: "scroll-help", by: -1 }] };
        default:
          return { state, effects: [] };
      }
    case "targets": {
      const at = moved(opened, word, opened.rows.length);
      if (at !== null) {
        return { state: { ...state, open: { ...opened, at } }, effects: [] };
      }
      return word === "enter" ? enterTarget(state, opened) : { state, effects: [] };
    }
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
 * Puts a run on show, or none. The chosen test stays chosen in the next run of its target.
 *
 * @param {PanelState} state
 * @param {Process | null} run
 * @param {ChosenBy} chosenBy
 * @returns {Step}
 */
function show(state, run, chosenBy) {
  const chosen = run && { ...run, chosenBy };
  if (run?.id === state.chosen?.id) {
    return { state: { ...state, chosen }, effects: [] };
  }
  const test = run !== null && state.test !== null && isOf(run, state.test.picked.target) ? state.test : null;
  return {
    state: keepLog(state, { ...state, chosen, log: FOLLOWING, view: fresh(state.view, 0), test }),
    effects: [{ kind: "follow", run: run?.id ?? null }],
  };
}

/**
 * Shows the log of the run on show, if its tests or the problems are there now.
 *
 * @param {PanelState} state
 * @returns {PanelState}
 */
function showLog(state) {
  const next = state.problemsFrom === null ? state : { ...state, problemsFrom: null };
  return next.chosen !== null && contentOf(next)?.kind === "tests" ? { ...next, logsOf: next.chosen.id } : next;
}

/**
 * The tests do not take the place of a log whose field or columns are open.
 *
 * @param {PanelState} before
 * @param {PanelState} after
 * @returns {PanelState}
 */
function keepLog(before, after) {
  return isOfLog(before.open) && contentOf(before)?.kind === "logs" ? showLog(after) : after;
}

/** @param {Open | null} open */
function isOfLog(open) {
  return open?.kind === "filter" || open?.kind === "search" || open?.kind === "columns";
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
    effects: next.reads.sims.kind === "idle" && subject(next)?.target?.sim !== undefined ? [{ kind: "want-sims", by: "panel" }] : [],
  }));
}

/**
 * The first live run of the panel's worktree.
 *
 * @param {PanelState} state
 */
function runHere({ rows }) {
  return rows.flatMap((row) => (row.kind === "run" && (row.section === "yours" || row.section === "agents") ? [row.run] : []))[0];
}

/**
 * Keeps the chosen target's newest run on show. With nothing on show, it chooses the first live run of this worktree, else the first target:
 * a pinned one, if there is any. While the list of targets is open, all of this waits.
 *
 * @param {PanelState} state
 * @returns {Step}
 */
function track(state) {
  if (state.open?.kind === "targets") {
    return { state, effects: [] };
  }
  const targets = targetsOf(state);
  const { chosen } = state;
  const here = runHere(state);
  // Not once the person put the keys elsewhere: "s" would stop a run they did not choose.
  if (state.aim === null && chosen === null && here !== undefined && state.focus === "list" && state.lease === null) {
    return choose(state, here, "panel");
  }
  const lost =
    state.aim !== null &&
    state.reads.targets.kind === "ready" &&
    !targets.some(({ name, dir }) => name === state.aim?.name && dir === state.aim.dir);
  const kept = lost ? null : state.aim;
  const [first] = chosen === null && state.settled && here === undefined ? targets : [];
  /** @type {PanelState["aim"]} */
  const aim = kept ?? (first === undefined ? null : { name: first.name, dir: first.dir, chosenBy: "panel" });
  return withSims(
    aim === null
      ? { state: { ...state, aim }, effects: [] }
      : show(
          { ...state, aim },
          newestRun(state.processes.values(), aim) ?? (chosen !== null && isOf(chosen, aim) ? chosen : null),
          aim.chosenBy,
        ),
  );
}

/**
 * After the person chose something in the sidebar: another run that ended with failed tests shows its tests, not the problems, and not
 * the log because a field of the log before was open.
 *
 * @param {PanelState} before
 * @param {Step} step
 * @returns {Step}
 */
function leaveProblems(before, { state, effects }) {
  const { chosen, problemsFrom } = state;
  if (chosen === null || chosen.id === before.chosen?.id) {
    return { state, effects };
  }
  const leaves = problemsFrom !== null && chosen.ended_at !== null && (chosen.tests?.failed ?? 0) > 0;
  const next = leaves ? { ...state, problemsFrom: null, logsOf: null } : { ...state, logsOf: before.logsOf };
  return then({ state: next, effects }, (shown) =>
    contentOf(shown)?.kind !== "logs" && isOfLog(shown.open) ? close(shown) : { state: shown, effects: [] },
  );
}

/**
 * @param {PanelState} state
 * @param {Process} run
 * @param {ChosenBy} chosenBy
 * @returns {Step}
 */
function choose(state, run, chosenBy) {
  return then(leaveProblems(state, withSims(show({ ...state, aim: null, lease: null, focus: "list" }, run, chosenBy))), (next) => ({
    state: next,
    effects: [{ kind: "reveal", run: run.id }],
  }));
}

/**
 * Closes the list of targets and shows one of them.
 *
 * @param {PanelState} state
 * @param {{ name: string, dir: string }} target
 * @returns {Step}
 */
function aimAt(state, { name, dir }) {
  return then(close(state), (closed) =>
    leaveProblems(closed, track({ ...closed, aim: { name, dir, chosenBy: "person" }, lease: null, focus: "log", settled: true })),
  );
}

/**
 * Shows the highlighted target, or says why there is none.
 *
 * @param {PanelState} state
 * @param {Extract<Open, { kind: "targets" }>} opened
 * @returns {Step}
 */
function enterTarget(state, { at, rows, text }) {
  const row = at === null ? undefined : rows[at];
  if (row !== undefined) {
    return aimAt(state, row.target);
  }
  if (rows.length > 0) {
    return say(state, "the highlighted target is gone: move to another first");
  }
  if (state.targets.length > 0) {
    return say(state, `no target matching "${text}"`);
  }
  const { targets: read } = state.reads;
  return read.kind === "failed" || valueOf(read) !== null
    ? say(state, noTargets(state.place.folder, read.kind === "failed" ? read.error : null, state.tuist).title)
    : say(state, "still reading the targets");
}

/**
 * @param {PanelState} state
 * @param {string} text
 */
function targetsWith({ targets }, text) {
  return targets.filter(({ target }) => target.name.toLowerCase().includes(text.toLowerCase()));
}

/**
 * @param {PanelState} state
 * @returns {Step}
 */
function openTargets(state) {
  const current = subject(state)?.target;
  const at = Math.max(
    0,
    state.targets.findIndex(({ target }) => target === current),
  );
  return then(open(state, { kind: "targets", at, text: "", rows: state.targets, next: null }), (next) => ({
    state: next,
    effects: [{ kind: "want", names: ["targets"] }],
  }));
}

/**
 * Keeps the open list of targets on its row when its rows change. Once it closed, the panel makes up for what `track` left out meanwhile.
 *
 * @param {PanelState} before
 * @param {PanelState} state
 * @returns {Step}
 */
function withTargetList(before, state) {
  const { open: opened, targets } = state;
  if (opened?.kind !== "targets") {
    if (before.open?.kind !== "targets") {
      return { state, effects: [] };
    }
    const { next } = before.open;
    return next === null || state.aim !== null
      ? track(state)
      : then(withSims(show(state, state.processes.get(next.id) ?? next, next.chosenBy)), (shown) => ({
          state: shown,
          effects: [{ kind: "reveal", run: next.id }],
        }));
  }
  if (targets === before.targets) {
    return { state, effects: [] };
  }
  const { at, rows: listed, text } = opened;
  const rows = targetsWith(state, text);
  const opensOn = at !== null && text === "" ? subject(state)?.target : undefined;
  const marked = listed.length === 0 ? opensOn : at === null ? undefined : listed[at]?.target;
  const kept = rows.findIndex(({ target }) => target.name === marked?.name && target.dir === marked.dir);
  return { state: { ...state, open: { ...opened, rows, at: kept !== -1 ? kept : listed.length === 0 ? at : null } }, effects: [] };
}

/**
 * The run on show stays.
 *
 * @param {PanelState} state
 * @param {TestRow} row
 * @returns {Step}
 */
function selectTest(state, row) {
  const at = [...state.tests.rows.keys()].indexOf(row.key);
  return {
    state: { ...state, test: { key: row.key, at, picked: row }, focus: "log", settled: true },
    effects: [{ kind: "reveal-test", row: state.tests.lines.indexOf(row) }],
  };
}

/**
 * The state in which the chosen line is the person's own choice, since they used it.
 *
 * @param {PanelState} state
 * @returns {PanelState}
 */
function pickTest(state) {
  const { test } = state;
  const row = testRow(state);
  return test === null || row === null
    ? state
    : { ...state, test: { ...test, at: [...state.tests.rows.keys()].indexOf(row.key), picked: row } };
}

/**
 * Starts what `toRun` says.
 *
 * @param {PanelState} state
 * @returns {Step}
 */
function beginShown(state) {
  const start = toRun(state);
  return begin(start?.kind === "row" ? pickTest(state) : state, start?.only ?? []);
}

/**
 * Folds or unfolds a group of the tree.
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
  return { state: { ...state, unfolded }, effects: [] };
}

/**
 * @param {PanelState} state
 * @param {string} id
 */
function knownRun({ chosen, processes, reads }, id) {
  return processes.get(id) ?? (valueOf(reads.history) ?? []).find((each) => each.id === id) ?? (chosen?.id === id ? chosen : null);
}

/**
 * Shows the log of the run on show, at a failed test or else at its errors.
 *
 * @param {PanelState} state
 * @param {string | null} cursor  Where in the log the test failed.
 * @returns {Step}
 */
function openFailure(state, cursor) {
  const view = fresh(state.view, 0);
  return {
    state: {
      ...state,
      logsOf: state.chosen?.id ?? null,
      problemsFrom: null,
      focus: "log",
      settled: true,
      log: cursor === null ? FOLLOWING : AT_FIRST,
      view: cursor === null ? { ...view, level: "error" } : view,
    },
    effects: [{ kind: "read-from", cursor }],
  };
}

/**
 * What `enter` does with the chosen test or group. After a run that did not build: with its errors, unless the person chose or used that
 * test or group. With none chosen: with the first failure.
 *
 * @param {PanelState} state
 * @param {TestRow | null} picked
 * @returns {Entering}
 */
function enteringTests({ chosen, tests, test }, picked) {
  const isOwn = picked !== null && picked.key === test?.picked.key;
  if (!isOwn && chosen?.stage === "unbuilt" && chosen.ended_at !== null) {
    return { kind: "errors" };
  }
  const row = picked ?? tests.failures[0];
  if (row === undefined) {
    return { kind: "refuse", why: "no failed test to open" };
  }
  if (row.kind === "group") {
    return { kind: "fold", row };
  }
  const { status, process, failure } = row.test;
  if (status !== "failed") {
    return { kind: "refuse", why: "only a failed test opens in the logs" };
  }
  return process === chosen?.id
    ? { kind: "open", cursor: failure?.cursor ?? null }
    : { kind: "refuse", why: "it failed in another run: open that one from the recent runs (3)" };
}

/**
 * @param {PanelState} state
 * @returns {Step}
 */
function enterTests(state) {
  const entering = enteringTests(state, testRow(state));
  switch (entering.kind) {
    case "fold":
      return fold(pickTest(state), entering.row);
    case "open":
      return openFailure(pickTest(state), entering.cursor);
    case "errors":
      return openFailure(state, null);
    case "refuse":
      return say(state, entering.why);
  }
}

/**
 * Shows the problems and gives them the keys.
 *
 * @param {PanelState} state
 * @returns {Step}
 */
function openProblems(state) {
  const { kind } = state.reads.problems;
  return then(close(state), (closed) => ({
    state: { ...closed, problemsFrom: closed.problemsFrom ?? closed.focus, focus: "log", settled: true },
    effects: [
      ...(kind === "idle" || kind === "failed" ? [/** @type {Effect} */ ({ kind: "want", names: ["problems"] })] : []),
      { kind: "reveal-problem", at: closed.problems.at },
    ],
  }));
}

/**
 * Shows the run again. The keys go back to where they were, unless they went elsewhere since, or there is nothing to show any more.
 *
 * @param {PanelState} state
 * @returns {Step}
 */
function closeProblems(state) {
  const { problemsFrom } = state;
  const focus = state.focus === "log" && problemsFrom !== null ? problemsFrom : state.focus;
  const closed = { ...state, problemsFrom: null, focus };
  return { state: focus === "log" && contentOf(closed) === null ? { ...closed, focus: "list" } : closed, effects: [] };
}

/**
 * Moves to a row of the problems. The run on show stays.
 *
 * @param {PanelState} state
 * @param {number} to
 * @returns {Step}
 */
function chooseProblem(state, to) {
  const { problems } = state;
  const at = Math.max(0, Math.min(to, problems.rows.length - 1));
  return {
    state: { ...state, focus: "log", settled: true, problems: { ...problems, at, picked: null } },
    effects: [{ kind: "reveal-problem", at }],
  };
}

/**
 * Chooses a row for the person. A problem that a build found puts that build on show behind the problems, where it wrote the problem.
 *
 * @param {PanelState} state
 * @param {number} to
 * @returns {Step}
 */
function pickProblem(state, to) {
  return then(chooseProblem(state, to), (moved) => {
    const row = moved.problems.rows[moved.problems.at];
    const next = { ...moved, problems: { ...moved.problems, picked: row?.key ?? null } };
    const source = row?.kind === "problem" && row.problem.sources !== "scan" ? row.problem.sources[0] : undefined;
    if (source === undefined) {
      return { state: next, effects: [] };
    }
    const run = knownRun(next, source.process);
    if (run === null) {
      const { history } = next.reads;
      const isUnread = valueOf(history) === null && history.kind !== "failed";
      return isUnread ? { state: next, effects: [] } : say(next, "log no longer kept");
    }
    const { cursor } = source;
    const isShown = run.id === next.chosen?.id;
    const behind = /** @type {const} */ ({ logsOf: run.id, problemsFrom: "log" });
    const { state: shown } = show(isShown ? next : { ...next, aim: null }, run, "person");
    if (isShown && cursor === null) {
      return { state: { ...shown, ...behind }, effects: [] };
    }
    return withSims({
      state: { ...shown, ...behind, log: cursor === null ? FOLLOWING : AT_FIRST, view: fresh(shown.view, 0) },
      effects: [{ kind: "read-record", cursor }],
    });
  });
}

/**
 * Shows only some of the problems, from the first one on.
 *
 * @param {PanelState} state
 * @param {Partial<ProblemsView>} change
 * @returns {Step}
 */
function filterProblems(state, change) {
  return chooseProblem(withProblems(state, { ...state.problems.view, ...change }), 0);
}

/**
 * Opens the file of the chosen problem at its line, or folds or unfolds the chosen file.
 *
 * @param {PanelState} state
 * @returns {Step}
 */
function enterProblem(state) {
  const { view, rows, at } = state.problems;
  const row = rows[at];
  const root = valueOf(state.reads.problems)?.root;
  if (row === undefined || root === undefined) {
    return { state, effects: [] };
  }
  if (row.kind === "file") {
    const flipped = new Set(view.flipped);
    if (!flipped.delete(row.path)) {
      flipped.add(row.path);
    }
    return { state: withProblems(state, { ...view, flipped }), effects: [] };
  }
  const { path, line, resolved } = row.problem;
  if (path === "") {
    return say(state, "no file to open: the build failed without one");
  }
  return resolved ? { state, effects: [{ kind: "edit", root, path, line: line ?? 1 }] } : say(state, `${path} isn't in this worktree`);
}

/**
 * Forwards, unfolds the chosen file. Backwards, folds it, or goes from a problem to its file.
 *
 * @param {PanelState} state
 * @param {1 | -1} by
 * @returns {Step}
 */
function stepFile(state, by) {
  const { rows, at } = state.problems;
  const row = rows[at];
  if (row?.kind === "problem") {
    return by === 1
      ? { state, effects: [] }
      : chooseProblem(
          state,
          rows.slice(0, at).reduce((last, { kind }, index) => (kind === "file" ? index : last), 0),
        );
  }
  return row === undefined || (by === 1) === row.unfolded ? { state, effects: [] } : enterProblem(state);
}

/**
 * @param {PanelState} state
 * @returns {Step}
 */
function rescan(state) {
  return { state, effects: state.reads.problems.kind === "loading" ? [] : [{ kind: "rescan" }] };
}

/**
 * The state with the rows of the running list, the ended runs so under the live ones. While they are open, the run on show stays among them
 * when others end after it.
 *
 * @param {PanelState} state
 * @param {Recent} recent
 * @returns {PanelState}
 */
export function withRecent(state, recent) {
  const { processes, place, repos, past, chosen } = state;
  const upToChosen = past.findIndex(({ run }) => run.id === chosen?.id) + 1;
  /** @type {Recent} */
  const shown =
    recent.kind === "open" && upToChosen <= recent.shown + RECENT_REACH
      ? { kind: "open", shown: Math.max(recent.shown, upToChosen) }
      : recent;
  return { ...state, recent: shown, rows: [...withDibs(runningRows(processes.values(), place, repos), state), ...recentRows(past, shown)] };
}

/**
 * Opens or folds the ended runs. What is on show stays.
 *
 * @param {PanelState} state
 * @returns {Step}
 */
function flipRecent(state) {
  const { past, recent, sidebar } = state;
  const { history } = state.reads;
  if (recent.kind === "open" && sidebar && past.length > 0) {
    return { state: { ...withRecent(state, { kind: "folded" }), settled: true }, effects: [{ kind: "save-recent", recent: "folded" }] };
  }
  /** @type {Step} */
  const asked = { state, effects: [{ kind: "want", names: ["history"] }] };
  const told = history.kind === "failed" ? then(asked, (next) => say(next, `couldn't read the history: ${history.error}`)) : asked;
  if (past.length === 0) {
    return history.kind === "failed"
      ? told
      : then(told, (next) =>
          say(next, valueOf(history) === null ? "still reading the finished runs" : "no finished runs in this repository"),
        );
  }
  return then(
    then(told, (next) => (sidebar ? { state: next, effects: [] } : flipSidebar(next))),
    (next) => {
      const opened = withRecent(next, recent.kind === "open" ? recent : { kind: "open", shown: RECENT_STEP });
      return {
        state: { ...opened, focus: "list", settled: true },
        effects: [
          { kind: "reveal-recent", rows: opened.rows.length - opened.rows.findIndex(({ kind }) => kind === "recent-open") },
          { kind: "save-recent", recent: "open" },
        ],
      };
    },
  );
}

/**
 * Selects a dib in the running list. What is on show stays.
 *
 * @param {PanelState} state
 * @param {number} lease
 * @returns {Step}
 */
function selectDib(state, lease) {
  return { state: { ...state, lease, focus: "list", settled: true }, effects: [{ kind: "reveal-dib", lease }] };
}

/**
 * Selects the next dib below the selected one, or below the run on show, and after the last one the first.
 *
 * @param {PanelState} state
 * @returns {Step}
 */
function nextDib(state) {
  const { rows, chosen } = state;
  const at =
    state.lease === null
      ? rows.findIndex((row) => (row.kind === "run" || row.kind === "recent-run") && row.run.id === chosen?.id)
      : rows.findIndex((row) => "lease" in row && row.lease.id === state.lease);
  const below = [...rows.slice(at + 1), ...rows].flatMap((row) => ("lease" in row ? [row.lease.id] : []));
  const next = below.find((id) => id !== state.lease) ?? below[0];
  if (next === undefined) {
    return say(state, "no dibs");
  }
  return then(state.sidebar ? { state, effects: [] } : flipSidebar(state), (shown) => selectDib(shown, next));
}

/**
 * @param {PanelState} state
 * @param {"release" | "renew"} kind
 * @param {number} id
 * @returns {Step}
 */
function askForDib(state, kind, id) {
  const lease = state.leases.find((each) => each.id === id && id === state.lease);
  if (lease === undefined) {
    return say(state, "that dib is already gone");
  }
  const named = { lease: id, name: dibName(lease) };
  return ask(state, kind === "renew" ? { kind, ...named } : { kind, ...named, also: releaseAlso(lease, state.processes.values()) });
}

/**
 * Gives the keys to the running list, or with nothing in it that can be chosen leaves them. Without a run its first dib is selected.
 *
 * @param {PanelState} state
 * @returns {Step}
 */
function enterList(state) {
  if (state.lease !== null || listedRuns(state.rows).length > 0) {
    return { state: { ...state, focus: "list", settled: true }, effects: [] };
  }
  return state.leases.length > 0 ? nextDib(state) : { state, effects: [] };
}

/**
 * Gives the keys to the content or back to the running list, if there is something in it. What is on show stays.
 *
 * @param {PanelState} state
 * @returns {Step}
 */
function nextBlock(state) {
  if (!state.sidebar) {
    return { state, effects: [] };
  }
  const block = blockOf(state);
  if (block !== "runs" && block !== "dibs") {
    return enterList(state);
  }
  return { state: contentOf(state) === null ? state : { ...state, focus: "log", settled: true }, effects: [] };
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
      const { chosen, recent } = state;
      const runs = listedRuns(state.rows);
      const at = runs.findIndex(isChosen);
      const hasMore = state.rows.some((row) => row.kind === "recent-open" && row.hasMore);
      if (recent.kind === "open" && hasMore && by === 1 && at === runs.length - 1) {
        return step(withRecent(state, { kind: "open", shown: recent.shown + RECENT_STEP }), by);
      }
      const run = at === -1 && (chosen?.ended_at ?? null) !== null ? runs.at(-1) : beside(runs, isChosen, by);
      return run === undefined ? { state, effects: [] } : choose({ ...state, settled: true }, run, "person");
    }
    case "tests": {
      const row = beside([...state.tests.rows.values()], ({ key }) => key === state.test?.key, by);
      return row === undefined ? { state, effects: [] } : selectTest(state, row);
    }
    case "problems":
      return pickProblem(state, state.problems.at + by);
    case "dibs": {
      const at = state.rows.findIndex((row) => "lease" in row && row.lease.id === state.lease);
      const run = by === 1 ? listedRuns(state.rows.slice(at + 1))[0] : listedRuns(state.rows.slice(0, at)).at(-1);
      return run === undefined ? { state, effects: [] } : choose({ ...state, settled: true }, run, "person");
    }
    case "log":
    case "empty":
    case "input":
    case "columns":
    case "targets":
    case "devices":
    case "runtimes":
    case "take":
    case "help":
      return state.chosen === null ? { state, effects: [] } : { state, effects: [{ kind: "move-log", move: by === 1 ? "down" : "up" }] };
  }
}

/**
 * Forwards, unfolds the chosen group. Backwards, folds it, or goes from a line of the tree to the group it is in.
 *
 * @param {PanelState} state
 * @param {1 | -1} by
 * @returns {Step}
 */
function stepFold(state, by) {
  const row = testRow(state);
  if (row === null || row.kind === "failure") {
    return { state, effects: [] };
  }
  const unfolded = row.kind === "group" && row.open;
  if (by === 1 || unfolded) {
    return row.kind === "test" || (by === 1) === unfolded ? { state, effects: [] } : fold(pickTest(state), row);
  }
  const { lines } = state.tests;
  const above = lines
    .slice(0, lines.indexOf(row))
    .reverse()
    .find((line) => line.kind === "group" && line.depth < row.depth);
  return above?.kind === "group" ? selectTest(state, above) : { state, effects: [] };
}

/**
 * The first run of the next section; backwards, of this one, or of the one before from its first run. The open "recent" is one too.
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
  if (block === "problems") {
    return stepFile(state, by);
  }
  if (block !== "runs" && block !== "dibs") {
    return { state, effects: [] };
  }
  const runs = state.rows.flatMap((row) =>
    row.kind === "run" || row.kind === "recent-run" ? [{ run: row.run, section: row.kind === "run" ? row.section : "recent" }] : [],
  );
  const at = runs.findIndex(({ run }) => run.id === state.chosen?.id);
  const firsts = runs.flatMap(({ section }, index) => (section === runs[index - 1]?.section ? [] : [index]));
  const to = by === 1 ? firsts.find((index) => index > at) : firsts.filter((index) => index < at).at(-1);
  const run = to === undefined ? undefined : runs[to]?.run;
  return run === undefined ? { state, effects: [] } : choose({ ...state, settled: true }, run, "person");
}

/**
 * Whether the simulator of what is on show can be chosen.
 *
 * @param {PanelState} state
 * @param {NonNullable<ReturnType<typeof subject>>} chosen
 * @param {Parameters<typeof choosing>[1]} what
 * @returns {ReturnType<typeof choosing> | null}  Null while the targets are not read yet: they say it.
 */
function choosingOf({ reads: { targets } }, chosen, what) {
  if (valueOf(targets) !== null) {
    return choosing(chosen, what);
  }
  return targets.kind === "failed" ? fail(`couldn't read the targets: ${targets.error}`) : null;
}

/** @param {"runtimes" | "devices"} list */
function chosenFrom(list) {
  return list === "runtimes" ? "destination" : "simulator";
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
  const allowed = choosingOf(state, chosen, chosenFrom(what));
  if (allowed?.ok === false) {
    return say(state, allowed.error);
  }
  const { sims } = state.reads;
  /** @type {Effect[]} */
  const again =
    sims.kind === "failed" ? [{ kind: "want", names: ["sims"] }] : sims.kind === "idle" ? [{ kind: "want-sims", by: "person" }] : [];
  const opened = what === "runtimes" ? { kind: what, at: 0 } : { kind: what, at: 0, text: "" };
  // Opened before the targets and the simulators are known too: the letters typed for it would else start or stop something.
  const isEmpty = allowed !== null && valueOf(sims)?.runtimes.length === 0 && simRows(state, chosen, opened).rows.length === 0;
  return then(isEmpty ? say(state, "no iOS runtimes installed") : open(state, atCurrent(state, opened)), (next) => ({
    state: next,
    effects: again,
  }));
}

/**
 * @param {PanelState} state
 * @param {Extract<Open, { kind: "runtimes" | "devices" }>} opened
 */
function atCurrent(state, opened) {
  const { rows } = simRows(state, subject(state), opened);
  return {
    ...opened,
    at: Math.max(
      0,
      rows.findIndex(({ current }) => current),
    ),
  };
}

/**
 * Puts an open simulator list at the current row once its rows are known, or closes it when the targets say that there is nothing to pick.
 *
 * @param {import("../flows/reads.js").FolderReads} before
 * @param {PanelState} state
 * @returns {Step}
 */
function withSimList(before, state) {
  const { open: opened, reads } = state;
  const chosen = subject(state);
  if ((opened?.kind !== "runtimes" && opened?.kind !== "devices") || chosen === null) {
    return { state, effects: [] };
  }
  const allowed = valueOf(before.targets) === null ? choosingOf(state, chosen, chosenFrom(opened.kind)) : null;
  if (allowed?.ok === false) {
    return then(close(state), (closed) => say(closed, allowed.error));
  }
  /** @param {import("../flows/reads.js").FolderReads} read */
  const isKnown = ({ sims, targets }) => valueOf(sims) !== null && valueOf(targets) !== null;
  return { state: !isKnown(before) && isKnown(reads) ? { ...state, open: atCurrent(state, opened) } : state, effects: [] };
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
  const allowed = choosingOf(state, chosen, "simulator");
  if (!allowed?.ok) {
    return say(state, allowed?.error ?? "still reading the targets");
  }
  const { target, sim } = allowed.value;
  if (sim === null) {
    return say(state, "no iOS runtimes installed");
  }
  const params = wanted === "head" ? { head: !sim.head } : { slim: Array.isArray(sim.slim) ? "off" : "on" };
  return ask(state, { kind: "sim", target: { name: target.name, dir: target.dir }, params, change: { wanted } });
}

/**
 * Pins a target, or unpins it. What is on show stays.
 *
 * @param {PanelState} state
 * @param {import("../core/protocol.js").Target | null} target
 * @returns {Step}
 */
function flipPin(state, target) {
  const allowed = pinning(target);
  if (!allowed.ok) {
    return say(state, allowed.error);
  }
  const { name, dir } = allowed.value.target;
  return ask(state, { kind: "pin", target: { name, dir }, pinned: allowed.value.pinned });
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
  const allowed = starting(chosen, only, { away: state.away });
  return allowed.ok ? start(state, allowed.value, false) : say(state, allowed.error);
}

/**
 * @param {PanelState} state
 * @returns {Step}
 */
function beginFailed(state) {
  const run = testsOn(state)?.run ?? null;
  if (run?.ended_at === null && run.kind !== "exec") {
    return say(state, "this run isn't over: F reruns the failed tests once it is");
  }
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
    ? say(state, "no test selected to mark")
    : { state: { ...pickTest(state), marks: marking(state.marks, row) }, effects: [] };
}

/**
 * Shows the tests and gives them the keys, or shows the log: of this target and of those to come.
 *
 * @param {PanelState} state
 * @param {"logs" | "tests"} content
 * @returns {Step}
 */
function prefer(state, content) {
  const hasTests = testsOn(state) !== null;
  const name = subject(state)?.name ?? null;
  const targets = valueOf(state.reads.targets);
  if (content === "logs") {
    return { state: { ...state, ...(hasTests ? { prefers: content, logsOf: null } : {}), problemsFrom: null }, effects: [] };
  }
  return hasTests
    ? { state: { ...state, prefers: content, logsOf: null, problemsFrom: null, focus: "log", settled: true }, effects: [] }
    : say(
        state,
        name === null && (targets === null || targets.length > 0)
          ? "no target on show: choose one with 1"
          : `${name ?? "this worktree"} has no tests`,
      );
}

/**
 * @param {PanelState} state
 * @param {"stop" | "browse" | "jump" | "pin"} what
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
      const allowed = opening(chosen, state.machine);
      return allowed.ok ? { state, effects: [{ kind: "browse", opening: allowed.value }] } : say(state, allowed.error);
    }
    case "jump": {
      const allowed = jumping(chosen, state.machine, state.terminals);
      return allowed.ok ? { state, effects: [{ kind: "focus-terminal", terminal: allowed.value }] } : say(state, allowed.error);
    }
    case "pin": {
      const { targets } = state.reads;
      if (valueOf(targets) === null) {
        return say(state, targets.kind === "failed" ? `couldn't read the targets: ${targets.error}` : "still reading the targets");
      }
      return flipPin(state, chosen.target);
    }
  }
}

/** @param {PanelState["rows"]} rows */
export function listedRuns(rows) {
  return rows.flatMap((row) => (row.kind === "run" || row.kind === "recent-run" ? [row.run] : []));
}

/** What works in the content beside the sidebar when that has the keys. @type {ReadonlySet<string>} */
const IN_CONTENT = new Set([
  "step",
  "section",
  "enter",
  "check",
  "copy",
  "back",
  "only-new",
  "next-kind",
  "rescan",
  "log",
  "fold-all",
  "mark",
  "clear",
  "filter",
  "search",
  "columns",
]);

/**
 * After a key or a click in the content that a running list without a run hands the keys to: they stay there, so that a run which starts
 * later does not take them.
 *
 * @param {PanelState} state
 * @returns {PanelState}
 */
function keepKeys(state) {
  return state.focus === "list" && state.lease === null && listedRuns(state.rows).length === 0 && contentOf(state) !== null
    ? { ...state, focus: "log", settled: true }
    : state;
}

/**
 * What a key does while nothing is open.
 *
 * @param {PanelState} before
 * @param {string} keystroke
 * @returns {Step}
 */
function press(before, keystroke) {
  if (before.lease !== null && (keystroke === "x" || keystroke === "n") && blockOf(before) === "dibs") {
    return askForDib(before, keystroke === "x" ? "release" : "renew", before.lease);
  }
  const action = commandOf(keystroke);
  if (action === null) {
    return { state: before, effects: [] };
  }
  const state = IN_CONTENT.has(action.kind === "open" ? action.what : action.kind) ? keepKeys(before) : before;
  switch (action.kind) {
    case "step":
      return step(state, action.by);
    case "section":
      return stepSection(state, action.by);
    case "block":
      return nextBlock(state);
    case "recent":
      return flipRecent(state);
    case "dibs":
      return nextDib(state);
    case "quit":
      return { state, effects: [{ kind: "quit" }] };
    case "help":
      return open(state, { kind: "help" });
    case "sidebar":
      return flipSidebar(state);
    case "run":
      return beginShown(state);
    case "failed":
      return beginFailed(state);
    case "stop":
    case "browse":
    case "jump":
    case "pin":
      return act(state, action.kind);
    case "tests":
      return prefer(state, "tests");
    case "content":
      return prefer(state, contentOf(state)?.kind === "tests" ? "logs" : "tests");
    case "problems":
      return state.problemsFrom === null ? openProblems(state) : closeProblems(state);
    case "only-new":
      return blockOf(state) === "problems" && (valueOf(state.reads.problems)?.new_totals ?? null) !== null
        ? filterProblems(state, { onlyNew: !state.problems.view.onlyNew })
        : { state, effects: [] };
    case "next-kind": {
      const { kind } = state.problems.view;
      return blockOf(state) === "problems"
        ? filterProblems(state, { kind: PROBLEM_KINDS[kind === null ? 0 : PROBLEM_KINDS.indexOf(kind) + 1] ?? null })
        : { state, effects: [] };
    }
    case "rescan":
      return blockOf(state) === "problems" ? rescan(state) : { state, effects: [] };
    case "head":
      return flipSim(state, "head");
    case "check":
      return blockOf(state) === "tests" ? check(state) : { state, effects: [] };
    case "enter":
      return enter(state);
    case "copy":
      return { state, effects: copying(state) };
    case "open":
      if (action.what === "targets") {
        return openTargets(state);
      }
      if (action.what === "devices" || action.what === "runtimes") {
        return openSims(state, action.what);
      }
      return state.chosen === null ? { state, effects: [] } : openLog(state, action.what);
    case "log":
    case "fold-all":
    case "mark":
    case "clear":
      if (state.problemsFrom !== null && action.kind === "log") {
        const { rows, at } = state.problems;
        /** @type {Partial<Record<import("../core/log-rows.js").LogMove, number>>} */
        const to = { start: 0, end: rows.length - 1, "page-up": at - LIST_PAGE, "page-down": at + LIST_PAGE };
        const row = to[action.move];
        if (row !== undefined) {
          return blockOf(state) === "problems" ? pickProblem(state, row) : { state, effects: [] };
        }
      }
      return state.chosen === null ? { state, effects: [] } : pressInLog(state, action);
    case "back": {
      if (blockOf(state) === "tests" && markedIn(state.marks, subject(state)).length > 0) {
        return { state: { ...state, marks: null }, effects: [] };
      }
      if (blockOf(state) === "dibs") {
        return { state: { ...state, lease: null }, effects: [] };
      }
      return state.focus === "log" && state.sidebar ? enterList(state) : { state, effects: [] };
    }
  }
}

/**
 * Hides the sidebar, or shows it. What is on show has the keys then.
 *
 * @param {PanelState} state
 * @returns {Step}
 */
function flipSidebar(state) {
  const shown = !state.sidebar;
  return {
    state: { ...state, sidebar: shown, focus: !shown && contentOf(state) !== null ? "log" : state.focus },
    effects: [{ kind: "save-sidebar", shown }],
  };
}

/**
 * @param {PanelState} state
 * @returns {Step}
 */
function enter(state) {
  switch (blockOf(state)) {
    case "tests":
      return enterTests(state);
    case "problems":
      return enterProblem(state);
    case "log":
      return { state, effects: state.chosen === null ? [] : [{ kind: "fold" }] };
    case "runs":
    case "dibs":
    case "targets":
    case "empty":
    case "input":
    case "columns":
    case "devices":
    case "runtimes":
    case "take":
    case "help":
      return { state, effects: [] };
  }
}

/**
 * @param {PanelState} state
 * @param {LogField | "columns"} what
 * @returns {Step}
 */
function openLog(state, what) {
  return open(showLog(state), what === "columns" ? { kind: what, at: 0 } : { kind: what });
}

/**
 * @param {PanelState} state
 * @param {import("../core/commands.js").LogAction} action
 * @returns {Step}
 */
function pressInLog(state, action) {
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
  }
}

/**
 * What `cmd-c` copies when nothing is selected by dragging. Which record of a log that is, only its rows can tell.
 *
 * @param {PanelState} state
 * @returns {Effect[]}
 */
function copying(state) {
  const content = state.open === null ? contentOf(state) : null;
  switch (content?.kind) {
    case undefined:
      return [];
    case "logs":
      return [{ kind: "copy" }];
    case "tests": {
      const failure = failedIn(content.picked);
      const { sep } = valueOf(resultsOf(state, testsOn(state)?.of ?? null)) ?? { sep: "" };
      return failure === null ? NOTHING_TO_COPY : [{ kind: "copy-text", text: failureText(failure, sep), said: "copied the failure" }];
    }
    case "problems": {
      const row = state.problems.rows[state.problems.at];
      if (row === undefined) {
        return NOTHING_TO_COPY;
      }
      const problems = row.kind === "file" ? row.problems : [row.problem];
      const count = problems.length === 1 ? "1 problem" : `${String(problems.length)} problems`;
      const text = problems.map(problemText).join("\n");
      return [{ kind: "copy-text", text, said: row.kind === "file" ? `copied ${count}` : "copied the problem" }];
    }
  }
}

/**
 * The state with the rows of what collie now has. The ended runs are sorted anew only when one came or went: a build changes its progress
 * often.
 *
 * @param {PanelState} state
 * @param {ReadonlyMap<string, Process>} processes
 * @param {PanelState["repos"]} repos
 * @param {PanelState["reads"]} reads
 * @returns {PanelState}
 */
function withRows(state, processes, repos, reads) {
  const targets = valueOf(reads.targets);
  const history = valueOf(reads.history);
  const ended = [...processes.values()].filter((run) => run.ended_at !== null);
  const before = [...state.processes.values()].filter((run) => run.ended_at !== null);
  const same =
    reads.history === state.reads.history &&
    repos === state.repos &&
    ended.length === before.length &&
    ended.every((run, index) => run === before[index]);
  return withRecent(
    {
      ...state,
      processes,
      repos,
      targets:
        processes === state.processes && targets === valueOf(state.reads.targets) && history === valueOf(state.reads.history)
          ? state.targets
          : targetRows(targets ?? [], processes, history),
      past: same ? state.past : pastRuns(processes.values(), history ?? [], state.place, repos),
    },
    state.recent,
  );
}

/**
 * @param {PanelState} state
 * @param {readonly Process[]} runs  Those whose section needs the repo of their worktree.
 * @returns {{ repos: PanelState["repos"], effects: Effect[] }}
 */
function withRepos({ place, repos }, runs) {
  const outside = new Set(runs.filter((run) => !run.repo && !isOwn(run, place)).map((run) => run.worktree));
  const missing = [...outside].filter((worktree) => !repos.has(worktree));
  return {
    repos: missing.length === 0 ? repos : new Map([...repos, ...missing.map((worktree) => /** @type {const} */ ([worktree, null]))]),
    effects: missing.map((worktree) => ({ kind: "read-repo", worktree })),
  };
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
      return beginShown(state);
    case "failed":
      return beginFailed(state);
    case "mark":
      return check(keepKeys(state));
    case "unmark":
      return { state: { ...keepKeys(state), marks: null }, effects: [] };
    case "open-errors":
      return openFailure(state, null);
    case "open-failure":
      return enterTests(state);
    case "rerun-failure": {
      const row = testRow(state);
      return row === null ? { state, effects: [] } : begin(pickTest(state), [row.id]);
    }
    case "rescan":
      return rescan({ ...state, focus: "log" });
  }
}

/**
 * @param {PanelState} state
 * @param {Extract<Message, { kind: "started" }>} message
 * @returns {Step}
 */
function started(state, { start, turn, ran, now, left = false }) {
  const { only } = start;
  const { marks } = state;
  const used = ran.kind === "started" && only.length > 0 && String(markedIn(marks, start)) === String(only);
  const after = { ...state, pending: new Set([...state.pending].filter((key) => key !== startKey(start))), marks: used ? null : marks };
  const late = turn !== state.turn;
  switch (ran.kind) {
    case "started": {
      const { run, without } = ran;
      const what = `started ${start.name}${only.length === 0 ? "" : ` (${String(only.length)} of its tests)`}`;
      /** @type {Step} */
      const told =
        without === undefined
          ? say(after, what)
          : { state: after, effects: [{ kind: "say", text: `${what} ${withoutShell(without)}`, isLong: true }] };
      if (late) {
        return without === undefined ? { state: after, effects: [] } : told;
      }
      const { aim, chosen } = state;
      if (run === null || aim !== null || chosen === null || !isOf(chosen, start)) {
        return told;
      }
      const newest = state.processes.get(run.id) ?? run;
      return then(told, (next) =>
        next.open?.kind === "targets"
          ? { state: { ...next, open: { ...next.open, next: { ...newest, chosenBy: chosen.chosenBy } } }, effects: [] }
          : show(next, newest, chosen.chosenBy),
      );
    }
    case "held":
      // Not over something else that is open: a key meant for that could take the target.
      return !late && !left && state.open === null
        ? open(after, { kind: "take", question: takeOver(start, ran.refusal, state.processes.values(), { root: state.place.root, now }) })
        : say(after, `${heldBy(ran.refusal)}: run it again to take it over`);
    case "timeout": {
      if (late && ran.without === undefined) {
        return { state: after, effects: [] };
      }
      return sayWithReason(after, unanswered(start.name, newestRun(state.processes.values(), start)), ran.without);
    }
    case "failed":
      return sayWithReason(after, ran.text, ran.without);
  }
}

/**
 * @param {PanelState} state
 * @param {string} text
 * @param {import("../core/actions.js").SkippedShell | undefined} without
 * @returns {Step}
 */
function sayWithReason(state, text, without) {
  return without === undefined ? say(state, text) : { state, effects: [{ kind: "say", text: withReason(text, without), isLong: true }] };
}

/**
 * @param {PanelState} state
 * @param {Extract<Message, { kind: "answered" }>} message
 * @returns {Step}
 */
function answered(state, { request, result }) {
  const after = { ...state, pending: new Set([...state.pending].filter((key) => key !== requestKey(request))) };
  if (!result.ok) {
    const { code, message } = result.error;
    if (request.kind === "pin") {
      const { name } = request.target;
      return {
        state: after,
        effects: [
          { kind: "want", names: ["targets"] },
          { kind: "say", text: code === "closed" ? `${request.pinned ? "pin" : "unpin"} ${name}: ${message}` : message },
        ],
      };
    }
    if (code !== "closed") {
      return say(after, message);
    }
    return say(after, `${request.kind === "sim" ? "choose simulator" : `${request.kind} ${request.name}`}: ${message}`);
  }
  switch (request.kind) {
    case "stop":
      return say(after, `stopped ${request.name}`);
    case "release": {
      const { stops, deletes } = request.also;
      return say(
        { ...after, lease: after.lease === request.lease ? null : after.lease },
        `released ${request.name}${stops === null ? "" : `, stopped ${stops}`}${deletes === null ? "" : `, deleted the ${deletes}`}`,
      );
    }
    case "renew":
      return say(after, `renewed ${request.name} for 2h`);
    case "sim": {
      const { sim } = /** @type {{ sim: SimChoice }} */ (result.value);
      const { target, change } = request;
      const live = newestRun(state.processes.values(), target)?.ended_at === null;
      const on = subject(state);
      const restarts = state.away === null && on?.name === target.name && on.dir === target.dir && toRun(state)?.verb === "Restart";
      return {
        state: after,
        effects: [
          { kind: "store-sim", target, sim },
          { kind: "say", text: chosenText(change, sim, live, restarts) },
        ],
      };
    }
    case "pin": {
      const { target, pinned } = request;
      return {
        state: after,
        effects: [
          { kind: "store-pin", target, pinned },
          { kind: "say", text: `${pinned ? "pinned" : "unpinned"} ${target.name}` },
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
  return then(
    then(take(state, message), (taken) => withTargetList(state, taken)),
    withTests,
  );
}

/**
 * @param {PanelState} state
 * @param {Message} message
 * @returns {Step}
 */
function take(state, message) {
  switch (message.kind) {
    case "processes": {
      const { processes, leases, queue, builds, terminals } = message;
      const settled = state.settled || message.completeAt >= state.opened;
      const sameDibs = leases === state.leases && queue === state.queue && builds === state.builds;
      if (processes === state.processes && settled === state.settled && sameDibs) {
        return { state: terminals === state.terminals ? state : { ...state, terminals }, effects: [] };
      }
      const live = [...processes.values()].filter((run) => run.ended_at === null);
      const { repos, effects } = withRepos(state, live);
      const now = state.chosen === null ? undefined : processes.get(state.chosen.id);
      const endedBefore = now === undefined || (now.ended_at !== null && now.ended_at < state.opened);
      const dib = state.leases.find(({ id }) => id === state.lease);
      const next = {
        ...withRows({ ...state, leases, queue, builds }, processes, repos, state.reads),
        lease: dib !== undefined && leases.some((each) => isSameDib(each, dib)) ? dib.id : null,
        terminals,
        chosen: now === undefined ? state.chosen : state.chosen && { ...now, chosenBy: state.chosen.chosenBy },
        settled,
      };
      const first = !state.settled && settled && endedBefore && next.aim === null && state.focus === "list" ? runHere(next) : undefined;
      return then({ state: keepLog(state, next), effects }, (listed) =>
        first === undefined
          ? track(listed)
          : listed.open?.kind === "targets"
            ? { state: { ...listed, open: { ...listed.open, next: { ...first, chosenBy: "panel" } } }, effects: [] }
            : choose(listed, first, "panel"),
      );
    }
    case "away":
      return { state: { ...state, away: message.machine }, effects: [] };
    case "reads": {
      const { reads } = message;
      const { repos, effects } =
        reads.history === state.reads.history ? { repos: state.repos, effects: [] } : withRepos(state, valueOf(reads.history) ?? []);
      if (reads.targets !== state.reads.targets && reads.targets.kind === "ready" && reads.targets.value.length === 0) {
        effects.push({ kind: "find-tuist" });
      }
      const next = { ...withRows(state, state.processes, repos, reads), reads };
      const read = valueOf(reads.problems) === valueOf(state.reads.problems) ? next : withProblems(next);
      if (state.problemsFrom !== null && read.problems.at !== state.problems.at) {
        effects.push({ kind: "keep-problem", at: read.problems.at });
      }
      return then(then({ state: read, effects }, track), (next) => withSimList(state.reads, next));
    }
    case "tests":
      return { state: { ...state, results: message.results }, effects: [] };
    case "test-pressed": {
      const row = state.tests.rows.get(message.key);
      if (row === undefined) {
        return { state, effects: [] };
      }
      const again = blockOf(state) === "tests" && state.test?.key === row.key && state.test.picked.key === row.key;
      return then(selectTest(state, row), (next) => (row.kind === "group" || again ? enterTests(next) : { state: next, effects: [] }));
    }
    case "content-pressed":
      return message.content === "problems" ? openProblems(state) : prefer({ ...state, focus: "log", settled: true }, message.content);
    case "problem-pressed": {
      const { rows, picked } = state.problems;
      const pressed = rows.findIndex(({ key }) => key === message.key);
      if (pressed === -1) {
        return { state, effects: [] };
      }
      if (blockOf(state) === "problems" && message.key === picked) {
        return enterProblem(state);
      }
      return then(pickProblem(state, pressed), (next) =>
        rows[pressed]?.kind === "file" ? enterProblem(next) : { state: next, effects: [] },
      );
    }
    case "problem-dragged":
      return { state: { ...state, focus: "log", settled: true }, effects: [] };
    case "only-new-pressed":
      return filterProblems(state, { onlyNew: message.on });
    case "problem-kind-pressed":
      return filterProblems(state, { kind: message.of === state.problems.view.kind ? null : message.of });
    case "button-pressed":
      return pressButton(state, message.does);
    case "tuist":
      return { state: { ...state, tuist: message.file }, effects: [] };
    case "recent-pressed":
      return flipRecent(state);
    case "more-pressed": {
      const { recent, rows } = state;
      if (recent.kind === "folded") {
        return { state, effects: [] };
      }
      const more = withRecent(state, { kind: "open", shown: recent.shown + RECENT_STEP });
      return { state: more, effects: [{ kind: "reveal-recent", rows: more.rows.length - rows.length }] };
    }
    case "lease-pressed":
      return state.leases.some(({ id }) => id === message.lease) ? selectDib(state, message.lease) : { state, effects: [] };
    case "release-pressed":
      return askForDib(state, "release", message.lease);
    case "renew-pressed":
      return askForDib(state, "renew", message.lease);
    case "row-picked":
      return state.open?.kind === "runtimes" || state.open?.kind === "devices"
        ? pick(state, state.open, message.at)
        : { state, effects: [] };
    case "target-picked":
      if (state.open?.kind !== "targets") {
        return { state, effects: [] };
      }
      return state.open.rows.some(({ target }) => target.name === message.name && target.dir === message.dir)
        ? aimAt(state, message)
        : say(state, `${message.name} is gone: choose another`);
    case "star-pressed": {
      const target = targetsOf(state).find(({ name, dir }) => name === message.name && dir === message.dir);
      return target === undefined ? say(state, `${message.name} is gone: choose another`) : flipPin(state, target);
    }
    case "slim-pressed":
      return flipSim(state, "slim");
    case "started":
      return started(state, message);
    case "answered":
      return answered(state, message);
    case "repo": {
      const repos = new Map([...state.repos, [message.worktree, message.repo]]);
      return { state: withRows(state, state.processes, repos, state.reads), effects: [] };
    }
    case "key":
      return state.open === null ? press(state, message.keystroke) : keyIn(state, state.open, message.keystroke);
    case "frame-pressed":
      return press(state, message.does);
    case "run-pressed": {
      const run = listedRuns(state.rows).find(({ id }) => id === message.run);
      return run === undefined ? { state, effects: [] } : choose({ ...state, settled: true }, run, "person");
    }
    case "log-pressed":
      return { state: { ...state, focus: "log", log: message.log, settled: true }, effects: [] };
    case "log-scrolled":
      return { state: message.log === state.log ? state : { ...state, log: message.log, settled: true }, effects: [] };
    case "log-moved":
      return { state: { ...state, log: message.log }, effects: [] };
    case "open":
      return openLog(keepKeys(state), message.what);
    case "close":
      return close(state);
    case "field-focused":
      return { state: { ...showLog(keepKeys(state)), open: { kind: message.field } }, effects: [] };
    case "field-left":
      return { state: state.open?.kind === message.field ? { ...state, open: null } : state, effects: [] };
    case "typed":
      if (message.field === "target") {
        return {
          state:
            state.open?.kind === "targets"
              ? { ...state, open: { ...state.open, at: 0, text: message.text, rows: targetsWith(state, message.text) } }
              : state,
          effects: [],
        };
      }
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
      return { state: viewing(keepKeys(state), { level: message.level === state.view.level ? null : message.level }), effects: [] };
    case "source":
      return {
        state: viewing(keepKeys(state), { source: message.source === state.view.source ? null : message.source }),
        effects: [],
      };
    case "all-pressed":
      return then(close(keepKeys(state)), (closed) => ({
        state: viewing(closed, { filter: "", search: "", level: null, source: null }),
        effects: [{ kind: "empty-fields" }],
      }));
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
