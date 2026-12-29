import { valueOf } from "./loaded.js";
import { placeOf } from "./problems.js";
import { oneLine } from "./test-tree.js";

/** @typedef {import("./protocol.js").Process} Process */
/** @typedef {import("./protocol.js").TestResult} TestResult */
/** @typedef {import("./protocol.js").TestResults} TestResults */
/** @typedef {import("./protocol.js").TestTotals} TestTotals */

/** @typedef {"loading" | "ready" | { error: string }} ReadState */

/**
 * What the Tests tab says above its list.
 *
 * @typedef {{ kind: "running", done: number, failed: number, since: number }
 *   | { kind: "unbuilt" | "none" | "never" | "loading" }
 *   | { kind: "unread", error: string }
 *   | { kind: "results", totals: TestTotals, ended: number | null, read: ReadState }} Report
 *   `none`: collie has no results of the run on show. The rest but `results` is of a target without a run on show: `never` means that its
 *   tests never ran. `ended` is null there too, since collie does not say when they did.
 */

/** @param {Process} run */
export function isTestRun(run) {
  return run.kind === "test" || (run.tests ?? null) !== null;
}

/**
 * Whether the tests of a target that has some are on show, not the log.
 *
 * @param {Process | null} run  The run on show.
 * @param {"logs" | "tests" | null} preferred  What the person switched to last, for any target.
 * @param {string | null} logsOf  The run whose log stays on show, whatever else holds.
 */
export function showsReport(run, preferred, logsOf) {
  if (run === null) {
    return preferred === "tests";
  }
  return logsOf !== run.id && (preferred === null ? run.ended_at !== null && (run.tests?.failed ?? 0) > 0 : preferred === "tests");
}

/** @type {WeakMap<TestResults, TestTotals>} */
const counted = new WeakMap();

/** @param {TestResults} results */
function totalsOf(results) {
  const totals = counted.get(results) ?? { passed: 0, failed: 0, skipped: 0, duration_ms: null };
  if (!counted.has(results)) {
    for (const { status } of results.tests) {
      totals[status] += 1;
    }
    counted.set(results, totals);
  }
  return totals;
}

/**
 * @param {Process | null} run  Null for a target without a run on show.
 * @param {import("./test-tree.js").Results} read
 * @returns {Report}
 */
export function reportOf(run, read) {
  const results = valueOf(read);
  /** @type {ReadState} */
  const state = read.kind === "failed" ? { error: read.error } : results === null && read.kind !== "ready" ? "loading" : "ready";
  if (run === null) {
    return results !== null && results.tests.length > 0
      ? { kind: "results", totals: totalsOf(results), ended: null, read: state }
      : state === "ready"
        ? { kind: "never" }
        : state === "loading"
          ? { kind: "loading" }
          : { kind: "unread", error: state.error };
  }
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
  return { kind: "results", totals, ended: run.ended_at, read: state };
}

/**
 * Where a test failed and why, on one line.
 *
 * @param {TestResult} test
 * @param {string} dir  Its target's. A file outside it is only named.
 * @returns {{ place: string | null, message: string }}
 */
export function failureOf({ failure }, dir) {
  const file = failure?.file ?? null;
  const shown = file?.startsWith(`${dir}/`) === true ? file.slice(dir.length + 1) : file?.replace(/^\/.*\//, "");
  return {
    place: shown === undefined ? null : placeOf(shown, failure?.line ?? null),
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
