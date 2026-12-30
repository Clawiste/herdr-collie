import { expect, test } from "bun:test";
import { LogRows } from "../../mods/collie/core/log-rows.js";
import { RunLog } from "../../mods/collie/core/records.js";
import { reduce } from "../../mods/collie/state/reducer.js";
import { outOfView, rowOfRun } from "../../mods/collie/ui/sidebar.js";
import { AT, drawPanel, knowing } from "../support/panel.js";
import { process } from "../support/samples.js";

const MINUTE = 60_000;

const WEB = process("web-1", { port: 8080, since: AT - 12 * MINUTE, output_at: AT });
const RUNS = [
  WEB,
  process("cargo test-2", { kind: "exec", agent: "reviewer", holder: "claude:12", since: AT - 9 * MINUTE, output_at: AT - 6 * MINUTE }),
  process("api-3", {
    dir: "/code/fix",
    worktree: "/code/fix",
    state: "building",
    scope: "build-only",
    since: AT - 40_000,
    progress: { done: 31, total: 124, unit: "crates" },
  }),
];

/** @type {import("../../mods/collie/core/log-view.js").LogView} */
const VIEW = knowing([WEB]).state.view;

/** @param {Partial<import("../../mods/collie/core/protocol.js").LogRecord>[]} lines @param {boolean} caughtUp @param {Partial<typeof VIEW>} view */
function logOf(lines, caughtUp = true, view = { columns: [] }) {
  const log = new RunLog();
  lines.forEach((line, ts) => {
    log.append({ process: "web-1", ts, line: "", ...line });
  });
  log.caughtUp = caughtUp;
  return new LogRows(log, 20, { ...VIEW, ...view }, 48213);
}

const LOG = logOf([
  { line: "listening on 8080" },
  { line: "GET /a/very/long/path 200", level: "debug" },
  { line: "slow query", level: "warn" },
  { line: "\u017elu\u0165ou\u010dk\u00fd \u72ac \u{1f415}", level: "error" },
]);

test("the runs in their sections, the chosen one with its header and its log", () => {
  expect(drawPanel({ ...knowing(RUNS), log: LOG })).toMatchSnapshot();
});

test("scrolled up, with the log focused: the cursor's record is marked, and how far the end is", () => {
  const { known, state } = knowing([WEB]);
  const pressed = reduce(state, { kind: "log-pressed", log: { kind: "held", cursor: 1, top: { record: 0, part: 0 } } }).state;
  expect(drawPanel({ known, state: pressed, log: LOG, below: 3 })).toMatchSnapshot();
});

test("the chosen record is lit on all its rows, with an edge only while the log has the keys", () => {
  const { known, state } = knowing([WEB]);
  const pressed = reduce(state, { kind: "log-pressed", log: { kind: "held", cursor: 1, top: { record: 0, part: 0 } } }).state;
  const left = reduce(pressed, { kind: "key", keystroke: "escape" }).state;
  /** @param {typeof state} shown */
  const drawnLog = (shown) => drawPanel({ known, state: shown, log: LOG }).split("v_virtual_list")[1] ?? "";
  const lit = / bg\("#selected"\)/g;
  const edge = /^ *div absolute top\(0\) left\(0\) w\(2\)/gm;
  expect(drawnLog(state)).not.toMatch(lit);
  expect(drawnLog(pressed).match(lit)).toHaveLength(2);
  expect(drawnLog(pressed).match(edge)).toHaveLength(2);
  expect(drawnLog(left).match(lit)).toHaveLength(2);
  expect(drawnLog(left)).not.toMatch(edge);
});

test("no run at all", () => {
  expect(drawPanel(knowing([]))).toMatchSnapshot();
});

test("over old data, everything but the banner is dim", () => {
  const stale = drawPanel({ ...knowing([WEB]), log: LOG, connection: { kind: "gone", lastTryAt: AT } });
  expect(stale.match(/opacity\(0\.62\)/g)?.length).toBe(1);
  expect(stale.indexOf("last update 14:02:11")).toBeLessThan(stale.indexOf("opacity(0.62)"));
  expect(stale).toContain('"listening on 8080"');
});

/** @type {[string, Partial<import("../../mods/collie/core/protocol.js").Process>, import("../../mods/collie/core/log-rows.js").LogRows | null, boolean][]} */
const EMPTY = [
  ["a run that printed nothing", {}, null, true],
  ["one whose empty log is all there is, whatever collie says", { output_at: AT }, logOf([]), true],
  ["one whose lines are on their way", { output_at: AT }, logOf([], false), false],
  ["one with lines", { output_at: AT }, LOG, false],
];

test.each(EMPTY)("no output yet: %s", (_name, different, log, said) => {
  expect(drawPanel({ ...knowing([process("web-1", different)]), log }).includes("no output yet")).toBe(said);
});

/** @type {[string, import("../../mods/collie/core/protocol.js").Process, string[]][]} */
const HEADERS = [
  ["one that ended", { ...WEB, state: "exited", code: 0, ended_at: AT - 2 * MINUTE }, ['"exited (0) :8080"', '"you · took 10m"']],
  ["one from elsewhere", { ...WEB, dir: "/code/shop", worktree: "/code/shop" }, ['"/code/shop"']],
  ["one that waits", { ...WEB, state: "queued", port: null, awaits_slot: true }, ['"queued"', '"queued for a build slot"']],
  [
    "a build that is a quarter done",
    { ...WEB, state: "building", port: null, scope: "build-only", progress: { done: 31, total: 124, unit: "crates" } },
    ['"31/124 crates"', "w(72)", "w(18)", '"build only \u00b7 you \u00b7 up 12m"'],
  ],
  ["a build that prints nothing", { ...WEB, state: "building", port: null, output_at: AT - 6 * MINUTE }, ['"quiet 6m"']],
];

test.each(HEADERS)("the header of %s", (_name, run, texts) => {
  const panel = drawPanel({ ...knowing([WEB]), ...chosenAs(run) });
  for (const text of texts) {
    expect(panel).toContain(text);
  }
});

/** @param {import("../../mods/collie/core/protocol.js").Process} run  Chosen while it was live. */
function chosenAs(run) {
  const { state } = knowing([WEB]);
  const { known } = knowing([run]);
  return { known, state: reduce(state, { ...known.snapshot, kind: "processes", terminals: new Set(), completeAt: AT }).state };
}

test("a run that collie lost without an end is not running", () => {
  const { known } = knowing([]);
  const { state } = reduce(knowing([WEB]).state, { ...known.snapshot, kind: "processes", terminals: new Set(), completeAt: AT });
  const panel = drawPanel({ known, state });
  expect(panel).toContain('"not running"');
  expect(panel).not.toContain("running :8080");
});

test("the title counts the runs, and those out of view once half of one is", () => {
  const { known, state } = knowing(Array.from({ length: 6 }, (_, index) => process(`run-${String(index)}`, { since: index })));
  const panel = drawPanel({ known, state, listView: { offset: 60, height: 92 } });
  expect(panel).toContain('"RUNNING · 6"');
  expect(panel).toContain('"↑ 1  ↓ 3 more"');
  expect(outOfView(state.rows, true, { offset: 0, height: 0 })).toEqual({ above: 0, below: 0 });
});

test("ended runs count neither as running nor as out of view", () => {
  const history = Array.from({ length: 6 }, (_, at) => process(`old-${String(at)}`, { state: "exited", code: 0, ended_at: at }));
  const { known, state } = knowing([WEB], {}, { history });
  const opened = reduce(state, { kind: "key", keystroke: "3" }).state;
  expect(drawPanel({ known, state: opened, listView: { offset: 0, height: 60 } })).toContain('"RUNNING \u00b7 1"');
  expect(outOfView(opened.rows, true, { offset: 0, height: 60 })).toEqual({ above: 0, below: 0 });
  expect(outOfView(opened.rows, true, { offset: 60, height: 60 })).toEqual({ above: 1, below: 0 });
});

test("a run comes into view with what it holds, and by its own row where there is no room for all of it", () => {
  const lease = { id: 1, resource: "port", port: 8080, holder: "you", agent: null, acquired_at: 0 };
  const runs = [process("api-1", { since: 1 }), process("web-2", { since: 2, leases: [1] })];
  const { rows } = knowing(runs, { leases: [lease] }).state;
  expect(rows.map(({ kind }) => kind)).toEqual(["run", "run", "dib"]);
  expect(rowOfRun(rows, true, "web-2", { offset: 0, height: 100 })).toBe(2);
  expect(rowOfRun(rows, true, "web-2", { offset: 0, height: 60 })).toBe(1);
  expect(rowOfRun(rows, true, "web-2", { offset: 60, height: 100 })).toBe(1);
  expect(rowOfRun(rows, true, "api-1", { offset: 0, height: 100 })).toBe(0);
  expect(rowOfRun(rows, true, "gone-3", { offset: 0, height: 100 })).toBe(-1);
});

/** @type {[string, Partial<typeof VIEW>][]} */
const VIEWS = [
  ["a search", { columns: [], search: "k\u016f\u0148" }],
  ["a filter, chips and metadata", { filter: "k\u016f\u0148", level: "warn", source: "stderr", columns: ["level", "source", "pid"] }],
  [
    "a mark, one record unfolded and one folded",
    { columns: [], marks: [{ place: 0.5, ts: AT }], expanded: { kind: "some", records: new Set([2]) } },
  ],
];

const WAREHOUSE = [
  { line: "\u017elu\u0165ou\u010dk\u00fd k\u016f\u0148", level: /** @type {const} */ ("error"), source: /** @type {const} */ ("stderr") },
  { line: "stack trace\nat cart.js:41\nat shop.js:7" },
  { line: "GET /cart\nHost: shop" },
];

test.each(VIEWS)("the log with %s", (_name, view) => {
  const { known, state } = knowing([WEB]);
  const log = logOf(WAREHOUSE, true, view);
  expect(drawPanel({ known, state: { ...state, view: { ...VIEW, ...view } }, log })).toMatchSnapshot();
});

test("a filter that nothing matches says so, as does a log that was cleared", () => {
  const { known, state } = knowing([WEB]);
  /** @param {Partial<typeof VIEW>} view */
  const panel = (view) => drawPanel({ known, state: { ...state, view: { ...VIEW, ...view } }, log: logOf(WAREHOUSE, true, view) });
  expect(panel({ filter: "nowhere" })).toContain('"nothing matches the filter"');
  expect(panel({ level: "error" })).not.toContain("nothing matches the filter");
  expect(panel({ cleared: 3 })).toContain('"no output since you cleared"');
  expect(panel({ cleared: 3, filter: "nowhere" })).not.toContain("nothing matches the filter");
});

test("the metadata list lies over the panel, and the bottom line names its keys", () => {
  const { known, state } = knowing([WEB]);
  expect(drawPanel({ known, state: { ...state, open: { kind: "columns", at: 1 } }, log: LOG })).toMatchSnapshot();
});

test("the bottom line follows the focus, and gives way to what the panel has to say", () => {
  const { known, state } = knowing([WEB]);
  /** @param {Partial<typeof state>} different */
  const panel = (different) => drawPanel({ known, state: { ...state, ...different }, log: LOG });
  expect(panel({})).not.toContain('"copy"');
  expect(panel({ focus: "log" })).toContain('"copy"');
  const typing = panel({ open: { kind: "search" } });
  expect(typing).toContain('"done"');
  expect(typing).not.toContain('"section"');
  const said = panel({ message: { text: "no further match", until: AT + 1 } });
  expect(said).toContain('"no further match"');
  expect(said).not.toContain('"section"');
  expect(panel({ message: { text: "no further match", until: AT } })).toContain('"section"');
});

test("the bottom line leaves out the keys that a narrow panel has no room for", () => {
  const { known, state } = knowing([WEB]);
  const narrow = drawPanel({ known, state, log: LOG, width: 250 });
  expect(narrow).toContain('"move"');
  expect(narrow).not.toContain('"section"');
  expect(drawPanel({ known, state, log: LOG, width: 1600 })).toContain('"section"');
});
