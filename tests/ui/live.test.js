import { expect, test } from "bun:test";
import { LogRows } from "../../mods/collie/core/log-rows.js";
import { RunLog } from "../../mods/collie/core/records.js";
import { reduce } from "../../mods/collie/state/reducer.js";
import { outOfView } from "../../mods/collie/ui/sidebar.js";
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

/** @param {{ line: string, level?: "error" | "warn" | "info" | "debug" }[]} lines @param {boolean} caughtUp */
function logOf(lines, caughtUp = true) {
  const log = new RunLog();
  lines.forEach((line, ts) => {
    log.append({ process: "web-1", ts, ...line });
  });
  log.caughtUp = caughtUp;
  return new LogRows(log, 20);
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
  return { known, state: reduce(state, { kind: "processes", processes: known.snapshot.processes, completeAt: AT }).state };
}

test("a run that collie lost without an end is not running", () => {
  const { known } = knowing([]);
  const { state } = reduce(knowing([WEB]).state, { kind: "processes", processes: known.snapshot.processes, completeAt: AT });
  const panel = drawPanel({ known, state });
  expect(panel).toContain('"not running"');
  expect(panel).not.toContain("running :8080");
});

test("the title counts the runs, and those out of view once half of one is", () => {
  const { known, state } = knowing(Array.from({ length: 6 }, (_, index) => process(`run-${String(index)}`, { since: index })));
  const panel = drawPanel({ known, state, listView: { offset: 60, height: 92 } });
  expect(panel).toContain('"RUNNING · 6"');
  expect(panel).toContain('"↑ 1  ↓ 3 more"');
  expect(outOfView(state.rows, { offset: 0, height: 0 })).toEqual({ above: 0, below: 0 });
});
