import { expect, test } from "bun:test";
import { failureOf, failureText, isTestRun, reportOf, showsReport } from "../../mods/collie/core/report.js";
import { process, result } from "../support/samples.js";

/** @typedef {Partial<import("../../mods/collie/core/protocol.js").Process>} Different */

const TOTALS = { passed: 2, failed: 1, skipped: 0, duration_ms: 1500 };

/** @param {Different} different */
function run(different = {}) {
  return process("unit-1", { kind: "test", state: "crashed", code: 101, ended_at: 70_000, tests: TOTALS, ...different });
}

const LIVE = run({ state: "running", code: null, ended_at: null });
const PASSED = run({ tests: { ...TOTALS, failed: 0 } });

/** @type {[string, ReturnType<typeof run> | null, "logs" | "tests" | null, string | null, boolean][]} */
const SHOWN = [
  ["ended with a failure", run(), null, null, true],
  ["is a task that had tests and a failure", run({ kind: "task" }), null, null, true],
  ["passed", PASSED, null, null, false],
  ["still runs, with a failure so far", LIVE, null, null, false],
  ["passed, after the person chose the tests", PASSED, "tests", null, true],
  ["still runs, after the person chose the tests", LIVE, "tests", null, true],
  ["ended with a failure, after the person chose the logs", run(), "logs", null, false],
  ["had its log opened from the tests", run(), "tests", "unit-1", false],
  ["is another one than whose log was opened", run(), "tests", "unit-0", true],
  ["is not there", null, null, null, false],
  ["is not there, after the person chose the tests", null, "tests", null, true],
];

test.each(SHOWN)("the content of a run that %s", (_what, shown, preferred, logsOf, expected) => {
  expect(showsReport(shown, preferred, logsOf)).toBe(expected);
});

test("a test target's run is one of tests before it has any, and so is any other with some", () => {
  expect(isTestRun(process("unit-1", { kind: "test" }))).toBe(true);
  expect(isTestRun(process("check-1", { kind: "task", tests: TOTALS }))).toBe(true);
  expect(isTestRun(process("check-1", { kind: "task", tests: null }))).toBe(false);
});

const READ = { sep: "::", tests: [result("a", "failed"), result("b"), result("c"), result("d", "skipped")] };

test("a running test run counts from the live feed, and needs no read", () => {
  expect(reportOf(LIVE, { kind: "idle" })).toEqual({ kind: "running", done: 3, failed: 1, since: 60_000 });
  expect(reportOf(process("unit-1", { kind: "test" }), { kind: "idle" })).toMatchObject({ done: 0, failed: 0 });
});

test("a run that did not build, and one without results, say so whatever was read", () => {
  expect(reportOf(run({ stage: "unbuilt", tests: null }), { kind: "ready", value: READ })).toEqual({ kind: "unbuilt" });
  expect(reportOf(run({ tests: null }), { kind: "ready", value: null })).toEqual({ kind: "none" });
});

test("an ended run has its own totals and its end", () => {
  expect(reportOf(run(), { kind: "ready", value: READ })).toEqual({ kind: "results", totals: TOTALS, ended: 70_000, read: "ready" });
});

test("the totals are there before the rest is read, and a failed read says so also beside what there was", () => {
  expect(reportOf(run(), { kind: "loading", last: null })).toMatchObject({ totals: TOTALS, read: "loading" });
  expect(reportOf(run(), { kind: "failed", last: null, error: "locked" })).toMatchObject({ totals: TOTALS, read: { error: "locked" } });
  expect(reportOf(run(), { kind: "failed", last: READ, error: "locked" })).toMatchObject({ read: { error: "locked" } });
  expect(reportOf(run(), { kind: "loading", last: READ })).toMatchObject({ read: "ready" });
});

/** @type {[string, import("../../mods/collie/core/test-tree.js").Results, import("../../mods/collie/core/report.js").Report][]} */
const WITHOUT_RUN = [
  ["counts its newest results", { kind: "ready", value: READ }, counted("ready")],
  ["keeps them beside a failed read", { kind: "failed", last: READ, error: "locked" }, counted({ error: "locked" })],
  ["never ran", { kind: "ready", value: null }, { kind: "never" }],
  ["never ran, since its results are empty", { kind: "ready", value: { sep: "::", tests: [] } }, { kind: "never" }],
  ["is not read yet", { kind: "loading", last: null }, { kind: "loading" }],
  ["could not be read", { kind: "failed", last: null, error: "locked" }, { kind: "unread", error: "locked" }],
];

/** @param {import("../../mods/collie/core/report.js").ReadState} read @returns {import("../../mods/collie/core/report.js").Report} */
function counted(read) {
  return { kind: "results", totals: { passed: 2, failed: 1, skipped: 1, duration_ms: null }, ended: null, read };
}

test.each(WITHOUT_RUN)("a target without a run on show %s", (_what, read, expected) => {
  expect(reportOf(null, read)).toEqual(expected);
});

test("a failure is its file with its folder, its line and its message on one line", () => {
  const failure = { message: "left \n   right\ufe0f", file: "/code/app/src/lib.rs", line: 12 };
  expect(failureOf(result("a", "failed", { failure }), "/code/app")).toEqual({ place: "src/lib.rs:12", message: "left right" });
  const placeIn = (/** @type {string} */ file) => failureOf(result("a", "failed", { failure: { message: "no", file } }), "/code/app").place;
  expect(placeIn("tests/ledger.rs")).toBe("tests/ledger.rs");
  expect(placeIn("/code/app-two/src/lib.rs")).toBe("lib.rs");
  expect(failureOf(result("a", "failed"), "/code/app")).toEqual({ place: null, message: "" });
});

test("a failure's text to copy has the whole name, the whole path and the whole message, and leaves out what is missing", () => {
  const failure = { message: "left\nright", file: "/code/app/src/lib.rs", line: 12 };
  expect(failureText(result("cart::sums", "failed", { failure }), " > ")).toBe("cart > sums\n/code/app/src/lib.rs:12\nleft\nright");
  expect(failureText(result("a", "failed", { failure: { message: "no" } }), "::")).toBe("a\nno");
  expect(failureText(result("a", "failed"), "::")).toBe("a");
});
