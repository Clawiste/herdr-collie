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

/** @type {[string, ReturnType<typeof run>, "logs" | "report" | null, string | null, boolean][]} */
const SHOWN = [
  ["ended with a failure", run(), null, null, true],
  ["is a task that had tests and a failure", run({ kind: "task" }), null, null, true],
  ["passed", PASSED, null, null, false],
  ["still runs, with a failure so far", LIVE, null, null, false],
  ["passed, after the person chose the report", PASSED, "report", null, true],
  ["still runs, after the person chose the report", LIVE, "report", null, true],
  ["ended with a failure, after the person chose the logs", run(), "logs", null, false],
  ["had its log opened from the report", run(), "report", "unit-1", false],
  ["is another one than whose log was opened", run(), "report", "unit-0", true],
  ["has no tests at all, whatever the person chose", process("web-1"), "report", null, false],
];

test.each(SHOWN)("the content of a run that %s", (_what, shown, preferred, logsOf, expected) => {
  expect(showsReport(shown, preferred, logsOf)).toBe(expected);
});

test("a test target's run is one of tests before it has any, and so is any other with some", () => {
  expect(isTestRun(process("unit-1", { kind: "test" }))).toBe(true);
  expect(isTestRun(process("check-1", { kind: "task", tests: TOTALS }))).toBe(true);
  expect(isTestRun(process("check-1", { kind: "task", tests: null }))).toBe(false);
});

const READ = {
  sep: "::",
  tests: [
    result("a", "failed", { duration_ms: 5 }),
    result("b", "passed", { duration_ms: 900 }),
    result("c", "passed", { duration_ms: null }),
    result("d", "skipped", { duration_ms: 1 }),
    result("e", "passed", { duration_ms: 30 }),
    result("f", "passed", { duration_ms: 20 }),
    result("g", "passed", { duration_ms: 10 }),
  ],
};

test("a running test run counts from the live feed, and needs no read", () => {
  expect(reportOf(LIVE, { kind: "idle" })).toEqual({ kind: "running", done: 3, failed: 1, since: 60_000 });
  expect(reportOf(process("unit-1", { kind: "test" }), { kind: "idle" })).toMatchObject({ done: 0, failed: 0 });
});

test("a run that did not build, and one without results, say so whatever was read", () => {
  expect(reportOf(run({ stage: "unbuilt", tests: null }), { kind: "ready", value: READ })).toEqual({ kind: "unbuilt" });
  expect(reportOf(run({ tests: null }), { kind: "ready", value: null })).toEqual({ kind: "none" });
});

test("the report has the failures in their order and the five slowest tests that have a time", () => {
  const report = reportOf(run(), { kind: "ready", value: READ });
  expect(report).toMatchObject({ kind: "results", totals: TOTALS, ended: 70_000, read: "ready" });
  if (report.kind === "results") {
    expect(report.failures.map(({ id }) => id)).toEqual(["a"]);
    expect(report.slowest.map(({ id }) => id)).toEqual(["b", "e", "f", "g", "a"]);
    expect(READ.tests[0]?.id).toBe("a");
    const again = reportOf(run(), { kind: "ready", value: READ });
    expect(again.kind === "results" && again.failures).toBe(report.failures);
  }
});

test("the totals are there before the rest is read, and a failed read keeps what there was", () => {
  expect(reportOf(run(), { kind: "loading", last: null })).toMatchObject({ totals: TOTALS, failures: [], read: "loading" });
  expect(reportOf(run(), { kind: "failed", last: null, error: "locked" })).toMatchObject({ failures: [], read: { error: "locked" } });
  expect(reportOf(run(), { kind: "failed", last: READ, error: "locked" })).toMatchObject({
    failures: [{ id: "a" }],
    read: { error: "locked" },
  });
  expect(reportOf(run(), { kind: "loading", last: READ })).toMatchObject({ failures: [{ id: "a" }], read: "ready" });
});

test("a failure is its file's name, its line and its message on one line", () => {
  const failure = { message: "left \n   right\ufe0f", file: "/code/app/src/lib.rs", line: 12 };
  expect(failureOf(result("a", "failed", { failure }))).toEqual({ place: "lib.rs:12", message: "left right" });
  expect(failureOf(result("a", "failed", { failure: { message: "no", file: "lib.rs" } })).place).toBe("lib.rs");
  expect(failureOf(result("a", "failed"))).toEqual({ place: null, message: "" });
});

test("a failure's text to copy has the whole name, the whole path and the whole message, and leaves out what is missing", () => {
  const failure = { message: "left\nright", file: "/code/app/src/lib.rs", line: 12 };
  expect(failureText(result("cart::sums", "failed", { failure }), " > ")).toBe("cart > sums\n/code/app/src/lib.rs:12\nleft\nright");
  expect(failureText(result("a", "failed", { failure: { message: "no" } }), "::")).toBe("a\nno");
  expect(failureText(result("a", "failed"), "::")).toBe("a");
});
