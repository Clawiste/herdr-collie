import { isOf, newestRun } from "./actions.js";
import { took } from "./age.js";
import { valueOf } from "./loaded.js";
import { ending } from "./targets.js";

/** @typedef {import("./protocol.js").Process} Process */
/** @typedef {import("./protocol.js").Target} Target */
/** @typedef {import("./protocol.js").TestResult} TestResult */
/** @typedef {import("./protocol.js").TestResults} TestResults */
/** @typedef {{ name: string, dir: string }} TargetName */
/** @typedef {import("./loaded.js").Loaded<TestResults | null>} Results  Null for a target whose tests never ran. */

/**
 * @typedef {{ kind: "test", test: TestResult, label: string }
 *   | { kind: "group", id: string, label: string, failed: number, total: number, items: TestNode[] }} TestNode
 */

/**
 * How a target's tests stand.
 *
 * @typedef {{ kind: "loading" | "running" | "never" | "unread" }
 *   | { kind: "ended", text: string, tone: "good" | "bad" | "none" }
 *   | { kind: "results", failed: number, total: number, stale: boolean }} Standing
 *   `unread`: collie could not say. `ended`: the last run left no results. `stale`: it did not build, so the results are of an older one.
 */

/** @typedef {{ target: TargetName, standing: Standing, results: TestResults | null, error: string | null }} Suite  A target with its tests. */

/**
 * One line of the tree. `dim`: what it says is of an older run than the target's newest.
 *
 * @typedef {{ key: string, depth: number, target: TargetName, dim: boolean }
 *   & ({ kind: "target", open: boolean, standing: Standing }
 *     | { kind: "group", open: boolean, id: string, label: string, failed: number, total: number }
 *     | { kind: "test", id: string, label: string, test: TestResult })} TestRow
 *   `id` is what `collie run --only` takes for it.
 */

/**
 * The tests and groups that the next run is of. They are all of one target.
 *
 * @typedef {{ target: TargetName, ids: ReadonlySet<string> }} Marks
 */

/** @param {TargetName} target */
export function targetKey({ name, dir }) {
  return `${dir}\t${name}`;
}

/** @param {string} text */
export function oneLine(text) {
  return text.replaceAll("\ufe0f", "").replaceAll(/\s+/g, " ");
}

/**
 * The tests that share their path up to `at`, in the order collie gives them. Groups that hold nothing but one group are one with it.
 *
 * @param {readonly TestResult[]} tests
 * @param {number} at
 * @param {string} sep
 * @returns {TestNode[]}
 */
function level(tests, at, sep) {
  /** @type {Map<string, { leaves: TestResult[], deeper: TestResult[] }>} */
  const named = new Map();
  for (const test of tests) {
    const name = test.path[at];
    if (name !== undefined) {
      const entry = named.get(name) ?? { leaves: [], deeper: [] };
      named.set(name, entry);
      (test.path.length === at + 1 ? entry.leaves : entry.deeper).push(test);
    }
  }
  return [...named.values()].flatMap(({ leaves, deeper }) => {
    /** @type {TestNode[]} */
    const nodes = leaves.map((test) => ({ kind: "test", test, label: oneLine(test.name) }));
    const [first] = deeper;
    if (first !== undefined) {
      let end = at;
      while (deeper.every(({ path }) => path.length > end + 2 && path[end + 1] === first.path[end + 1])) {
        end += 1;
      }
      nodes.push({
        kind: "group",
        id: `${first.path.slice(0, end + 1).join(sep)}${sep}`,
        label: oneLine(first.path.slice(at, end + 1).join(sep)),
        failed: deeper.filter(({ status }) => status === "failed").length,
        total: deeper.length,
        items: level(deeper, end + 1, sep),
      });
    }
    return nodes;
  });
}

/** @type {WeakMap<TestResults, TestNode[]>} */
const grown = new WeakMap();

/** @param {TestResults} results */
function treeOf(results) {
  const made = grown.get(results) ?? level(results.tests, 0, results.sep);
  grown.set(results, made);
  return made;
}

/**
 * @param {Process | null} live
 * @param {Process | null} ended
 * @param {Results} read
 * @returns {Standing}
 */
function standing(live, ended, read) {
  if (live !== null) {
    return { kind: "running" };
  }
  const results = valueOf(read);
  if (results !== null && results.tests.length > 0) {
    return {
      kind: "results",
      failed: results.tests.filter(({ status }) => status === "failed").length,
      total: results.tests.length,
      stale: ended?.stage === "unbuilt",
    };
  }
  if (ended !== null) {
    return { kind: "ended", ...ending(ended) };
  }
  return { kind: read.kind === "ready" ? "never" : read.kind === "failed" ? "unread" : "loading" };
}

/**
 * The folder's test targets with their results.
 *
 * @param {readonly Target[]} targets
 * @param {Iterable<Process>} runs
 * @param {(target: Target) => Results} resultsOf
 * @param {readonly Suite[]} before  Those that did not change stay the same objects, and the whole list if none did.
 * @returns {readonly Suite[]}
 */
export function suitesOf(targets, runs, resultsOf, before) {
  const all = [...runs];
  const suites = targets
    .filter(({ kind }) => kind === "test")
    .map((target, index) => {
      const own = all.filter((run) => run.kind !== "exec" && isOf(run, target));
      const read = resultsOf(target);
      const suite = {
        target: { name: target.name, dir: target.dir },
        standing: standing(
          newestRun(
            own.filter((run) => run.ended_at === null),
            target,
          ),
          newestRun(
            own.filter((run) => run.ended_at !== null),
            target,
          ),
          read,
        ),
        results: valueOf(read),
        error: read.kind === "failed" ? read.error : null,
      };
      const last = before[index];
      const same =
        last?.results === suite.results &&
        JSON.stringify([last.target, last.standing, last.error]) === JSON.stringify([suite.target, suite.standing, suite.error]);
      return same ? last : suite;
    });
  return suites.length === before.length && suites.every((suite, index) => suite === before[index]) ? before : suites;
}

/**
 * The lines of the tree, with what is folded left out.
 *
 * @param {readonly Suite[]} suites
 * @param {ReadonlySet<string>} open  The keys of the unfolded lines.
 * @returns {TestRow[]}
 */
export function testRows(suites, open) {
  /** @type {TestRow[]} */
  const rows = [];
  for (const { target, standing, results, error } of suites) {
    const key = targetKey(target);
    const dim = error !== null || standing.kind === "running" || (standing.kind === "results" && standing.stale);
    /**
     * @param {readonly TestNode[]} nodes
     * @param {number} depth
     */
    const add = (nodes, depth) => {
      for (const node of nodes) {
        if (node.kind === "test") {
          const { test, label } = node;
          rows.push({ kind: "test", key: `${key}\t\t${test.id}`, depth, target, dim, id: test.id, label, test });
        } else {
          const { id, label, failed, total } = node;
          const own = `${key}\t${id}`;
          rows.push({ kind: "group", key: own, depth, target, dim, open: open.has(own), id, label, failed, total });
          if (open.has(own)) {
            add(node.items, depth + 1);
          }
        }
      }
    };
    rows.push({ kind: "target", key, depth: 0, target, dim: error !== null, open: open.has(key), standing });
    if (results !== null && open.has(key)) {
      add(treeOf(results), 1);
    }
  }
  return rows;
}

/**
 * The lines to unfold so that every new failure shows: one that an earlier answer already had may have been folded on purpose.
 *
 * @param {TargetName} target
 * @param {TestResults} results
 * @param {TestResults | null} before
 * @returns {string[]}
 */
export function unfolding(target, results, before) {
  const known = new Set((before?.tests ?? []).flatMap(({ id, status, process }) => (status === "failed" ? [`${process}\t${id}`] : [])));
  const failed = results.tests.filter(({ id, status, process }) => status === "failed" && !known.has(`${process}\t${id}`));
  const key = targetKey(target);
  const groups = failed.flatMap(({ path }) =>
    path.slice(0, -1).map((_name, index) => `${key}\t${path.slice(0, index + 1).join(results.sep)}${results.sep}`),
  );
  return failed.length === 0 ? [] : [...new Set([key, ...groups])];
}

const OUTCOMES = /** @type {const} */ ({
  passed: { icon: "\u2713", tone: "good" },
  failed: { icon: "\u2717", tone: "bad" },
  skipped: { icon: "\u2298", tone: "none" },
});

/**
 * @param {number} failed
 * @param {number} total
 */
function share(failed, total) {
  return failed > 0
    ? { text: `\u2717 ${String(failed)}/${String(total)}`, tone: /** @type {const} */ ("bad") }
    : { text: `\u2713 ${String(total)}`, tone: /** @type {const} */ ("good") };
}

/**
 * How a line went: a test's sign before its name, and what stands at the right.
 *
 * @param {TestRow} row
 * @returns {{ icon: string | null, text: string, tone: "good" | "busy" | "bad" | "none" }}
 */
export function statusOf(row) {
  if (row.kind === "test") {
    const { status, duration_ms: ms } = row.test;
    return { ...OUTCOMES[status], text: typeof ms === "number" ? took(ms) : "" };
  }
  if (row.kind === "group") {
    return { icon: null, ...share(row.failed, row.total) };
  }
  const { standing } = row;
  switch (standing.kind) {
    case "loading":
      return { icon: null, text: "\u2026", tone: "none" };
    case "running":
      return { icon: null, text: "\u27f3", tone: "busy" };
    case "never":
      return { icon: null, text: "not run \u00b7 r to run all", tone: "none" };
    case "unread":
      return { icon: null, text: "", tone: "none" };
    case "ended":
      return { icon: null, text: standing.text, tone: standing.tone };
    case "results": {
      const { text, tone } = share(standing.failed, standing.total);
      return { icon: null, text: standing.stale ? `${text} (stale)` : text, tone };
    }
  }
}

/** @param {readonly Suite[]} suites */
export function failedIn(suites) {
  return suites.reduce((sum, { results }) => sum + (results?.tests.filter(({ status }) => status === "failed").length ?? 0), 0);
}

/**
 * The marks after a press on a row's. Marks of another target are gone then.
 *
 * @param {Marks | null} marks
 * @param {Exclude<TestRow, { kind: "target" }>} row
 * @returns {Marks | null}  Null when none is left.
 */
export function marking(marks, { target, id }) {
  const ids = new Set(marks !== null && targetKey(marks.target) === targetKey(target) ? marks.ids : []);
  if (!ids.delete(id)) {
    ids.add(id);
  }
  return ids.size === 0 ? null : { target, ids };
}

/**
 * @param {Marks | null} marks
 * @param {TargetName | null} target
 * @returns {string[]}  What is marked in that target.
 */
export function markedIn(marks, target) {
  return marks !== null && target !== null && targetKey(marks.target) === targetKey(target) ? [...marks.ids] : [];
}
