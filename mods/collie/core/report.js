import { valueOf } from "./loaded.js";
import { placeOf } from "./problems.js";
import { oneLine } from "./test-tree.js";

/** @typedef {import("./protocol.js").Process} Process */
/** @typedef {import("./protocol.js").TestResult} TestResult */
/** @typedef {import("./protocol.js").TestResults} TestResults */
/** @typedef {import("./protocol.js").TestTotals} TestTotals */

const SLOWEST = 5;

/**
 * What a test run's report says.
 *
 * @typedef {{ kind: "running", done: number, failed: number, since: number }
 *   | { kind: "unbuilt" | "none" }
 *   | { kind: "results", totals: TestTotals, ended: number, failures: readonly TestResult[], slowest: readonly TestResult[],
 *       read: "loading" | "ready" | { error: string } }} Report
 *   `none`: collie has no results of the run. `totals` come with the run, `failures` and `slowest` once they are read.
 */

/** @param {Process} run */
export function isTestRun(run) {
  return run.kind === "test" || (run.tests ?? null) !== null;
}

/**
 * Whether a run's report is on show, not its log.
 *
 * @param {Process} run
 * @param {"logs" | "report" | null} preferred  What the person switched to last, for any run.
 * @param {string | null} logsOf  The run whose log stays on show, whatever else holds.
 */
export function showsReport(run, preferred, logsOf) {
  return (
    isTestRun(run) &&
    logsOf !== run.id &&
    (preferred === null ? run.ended_at !== null && (run.tests?.failed ?? 0) > 0 : preferred === "report")
  );
}

/** @type {WeakMap<TestResults, { failures: TestResult[], slowest: TestResult[] }>} */
const summaries = new WeakMap();

/** @param {TestResults} results */
function summary(results) {
  const made = summaries.get(results) ?? {
    failures: results.tests.filter(({ status }) => status === "failed"),
    slowest: results.tests
      .filter(({ duration_ms: took }) => typeof took === "number")
      .sort((a, b) => (b.duration_ms ?? 0) - (a.duration_ms ?? 0))
      .slice(0, SLOWEST),
  };
  summaries.set(results, made);
  return made;
}

/**
 * @param {Process} run
 * @param {import("./loaded.js").Loaded<TestResults | null>} read
 * @returns {Report}
 */
export function reportOf(run, read) {
  const totals = run.tests ?? null;
  if (run.ended_at === null) {
    return { kind: "running", done: (totals?.passed ?? 0) + (totals?.failed ?? 0), failed: totals?.failed ?? 0, since: run.since };
  }
  if (run.stage === "unbuilt") {
    return { kind: "unbuilt" };
  }
  if (totals === null) {
    return { kind: "none" };
  }
  const results = valueOf(read);
  return {
    kind: "results",
    totals,
    ended: run.ended_at,
    ...(results === null ? { failures: [], slowest: [] } : summary(results)),
    read: read.kind === "failed" ? { error: read.error } : results === null && read.kind !== "ready" ? "loading" : "ready",
  };
}

/**
 * Where a test failed and why, on one line.
 *
 * @param {TestResult} test
 * @returns {{ place: string | null, message: string }}
 */
export function failureOf({ failure }) {
  const file = failure?.file?.split("/").at(-1);
  return {
    place: file === undefined ? null : placeOf(file, failure?.line ?? null),
    message: oneLine(failure?.message ?? "").trim(),
  };
}

/**
 * A failure as text to copy: the test with its groups, the place and the whole message, each on lines of its own.
 *
 * @param {TestResult} test
 * @param {string} sep  What stands between the parts of its path.
 */
export function failureText({ path, failure }, sep) {
  const file = failure?.file ?? null;
  return [path.join(sep), file === null ? "" : placeOf(file, failure?.line ?? null), failure?.message ?? ""]
    .filter((part) => part !== "")
    .join("\n");
}
