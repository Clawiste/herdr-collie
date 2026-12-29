import { took } from "./age.js";

/** @typedef {import("./protocol.js").TestResult} TestResult */
/** @typedef {import("./protocol.js").TestResults} TestResults */
/** @typedef {{ name: string, dir: string }} TargetName */
/** @typedef {import("./loaded.js").Loaded<TestResults | null>} Results  Null for a target whose tests never ran. */

/**
 * @typedef {{ kind: "test", test: TestResult, label: string }
 *   | { kind: "group", id: string, name: string, label: string, failed: number, total: number, items: TestNode[] }} TestNode
 */

/**
 * One line that can be selected: a failed test, or one of the tree.
 *
 * @typedef {{ key: string, target: TargetName, id: string, name: string }
 *   & ({ kind: "failure", test: TestResult }
 *     | { kind: "group", depth: number, open: boolean, label: string, failed: number, total: number }
 *     | { kind: "test", depth: number, label: string, test: TestResult })} TestRow
 *   `key` is its own, also when tests share an id. `id` is what `collie run --only` takes for it. `name` starts with the groups it is in.
 */

/** @typedef {TestRow | { kind: "section", text: string } | { kind: "slow", name: string, test: TestResult }} TestLine */

/**
 * The tests and groups that the next run is of. They are all of one target.
 *
 * @typedef {{ target: TargetName, ids: ReadonlySet<string> }} Marks
 */

const SLOWEST = 5;

/** @param {TargetName} target */
export function targetKey({ name, dir }) {
  return `${dir}\t${name}`;
}

/** @param {TestRow | null} row */
export function failedIn(row) {
  return row === null || row.kind === "group" || row.test.status !== "failed" ? null : row.test;
}

/** @param {string} text */
export function oneLine(text) {
  return text.replaceAll("\ufe0f", "").replaceAll(/\s+/g, " ");
}

/**
 * @param {TestResult} test
 * @param {string} sep
 */
function fullName({ path, name }, sep) {
  const groups = path
    .slice(0, -1)
    .map((group) => `${group}${sep}`)
    .join("");
  return oneLine(name.startsWith(groups) ? name : `${groups}${name}`);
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
      const path = first.path.slice(0, end + 1).join(sep);
      nodes.push({
        kind: "group",
        id: `${path}${sep}`,
        name: oneLine(path),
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
 * What the Tests tab lists: the failed tests, the tree with what is folded left out, and the slowest tests.
 *
 * @param {TargetName} target
 * @param {TestResults} results
 * @param {ReadonlySet<string>} open  The keys of the unfolded groups.
 * @returns {TestLine[]}
 */
export function testLines(target, results, open) {
  const key = targetKey(target);
  if (results.tests.length === 0) {
    return [];
  }
  const { sep } = results;
  /** @type {Map<string, number>} */
  const seen = new Map();
  /** @type {Map<TestResult, string>} */
  const keys = new Map();
  for (const test of results.tests) {
    const nth = seen.get(test.id) ?? 0;
    seen.set(test.id, nth + 1);
    keys.set(test, `${key}\t\t${test.id}\t${String(nth)}`);
  }
  /** @param {TestResult} test */
  const rowOf = (test) => ({ key: keys.get(test) ?? key, target, id: test.id, name: fullName(test, sep), test });
  /** @type {TestLine[]} */
  const lines = results.tests
    .filter(({ status }) => status === "failed")
    .map(rowOf)
    .map((row) => ({ ...row, kind: "failure", key: `failed\t${row.key}` }));
  /**
   * @param {readonly TestNode[]} nodes
   * @param {number} depth
   */
  const add = (nodes, depth) => {
    for (const node of nodes) {
      if (node.kind === "test") {
        lines.push({ ...rowOf(node.test), kind: "test", depth, label: node.label });
      } else {
        const { id, name, label, failed, total } = node;
        const own = `${key}\t${id}`;
        lines.push({ kind: "group", key: own, depth, target, open: open.has(own), id, name, label, failed, total });
        if (open.has(own)) {
          add(node.items, depth + 1);
        }
      }
    }
  };
  lines.push({ kind: "section", text: "ALL TESTS" });
  add(treeOf(results), 0);
  const slowest = results.tests
    .filter(({ duration_ms: ms }) => typeof ms === "number")
    .sort((a, b) => (b.duration_ms ?? 0) - (a.duration_ms ?? 0))
    .slice(0, SLOWEST);
  if (slowest.length > 0) {
    lines.push({ kind: "section", text: "SLOWEST" });
  }
  lines.push(...slowest.map((test) => /** @type {const} */ ({ kind: "slow", name: fullName(test, sep), test })));
  return lines;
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
 * How a line of the tree went: a test's sign before its name, and what stands at the right.
 *
 * @param {Extract<TestRow, { kind: "group" | "test" }>} row
 * @returns {{ icon: string | null, text: string, tone: "good" | "bad" | "none" }}
 */
export function statusOf(row) {
  if (row.kind === "test") {
    const { status, duration_ms: ms } = row.test;
    return { ...OUTCOMES[status], text: typeof ms === "number" ? took(ms) : "" };
  }
  return { icon: null, ...share(row.failed, row.total) };
}

/**
 * The marks after a press on a row's. Marks of another target are gone then.
 *
 * @param {Marks | null} marks
 * @param {TestRow} row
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
