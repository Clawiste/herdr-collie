import { expect, test } from "bun:test";
import { failedIn, markedIn, marking, statusOf, suitesOf, testRows, unfolding } from "../../mods/collie/core/test-tree.js";
import { process, result, target } from "../support/samples.js";

/** @typedef {import("../../mods/collie/core/protocol.js").Process} Process */
/** @typedef {import("../../mods/collie/core/protocol.js").TestResult} TestResult */
/** @typedef {import("../../mods/collie/core/test-tree.js").Results} Results */

const UNIT = target("unit", { kind: "test" });
const KEY = "/code/app\tunit";
/** @type {Results} */
const IDLE = { kind: "idle" };

/** @param {TestResult[]} tests @returns {Results} */
function ready(...tests) {
  return { kind: "ready", value: { sep: "::", tests } };
}

/** @param {Results} read @param {Process[]} runs */
function suites(read, ...runs) {
  return suitesOf([UNIT], runs, () => read, []);
}

/** @param {string} id @param {Partial<Process>} different */
function ended(id, different = {}) {
  return process(id, { kind: "test", state: "crashed", code: 101, ended_at: 70_000, ...different });
}

/** @param {Results} read @param {string[]} open  Without the target's part of the key. */
function lines(read, ...open) {
  return testRows(suites(read, ended("unit-1")), new Set([KEY, ...open.map((id) => `${KEY}\t${id}`)])).map((row) => {
    const { icon, text } = statusOf(row);
    const label = row.kind === "target" ? row.target.name : row.label;
    const fold = row.kind === "test" ? icon : row.open ? "\u25be" : "\u25b8";
    return `${"  ".repeat(row.depth)}${String(fold)} ${label}  ${text}`;
  });
}

const NESTED = ready(
  result("parser::numbers::reads zero"),
  result("parser::numbers::reads \u017elu\u0165ou\u010dk\u00fd k\u016f\u0148", "failed", { duration_ms: 1500 }),
  result("parser::empty", "skipped", { duration_ms: null }),
  result("lexer::inner::deep::\u6587\u5b57"),
  result("smoke"),
);

test("a folded target is one line; unfolded, its groups show how many failed", () => {
  expect(testRows(suites(NESTED, ended("unit-1")), new Set()).map(({ key }) => key)).toEqual([KEY]);
  expect(lines(NESTED)).toEqual([
    "\u25be unit  \u2717 1/5",
    "  \u25b8 parser  \u2717 1/3",
    "  \u25b8 lexer::inner::deep  \u2713 1",
    "  \u2713 smoke  12ms",
  ]);
});

test("a group in a group unfolds on its own, in any language; groups that hold one group are one line", () => {
  expect(lines(NESTED, "parser::", "parser::numbers::", "lexer::inner::deep::")).toEqual([
    "\u25be unit  \u2717 1/5",
    "  \u25be parser  \u2717 1/3",
    "    \u25be numbers  \u2717 1/2",
    "      \u2713 reads zero  12ms",
    "      \u2717 reads \u017elu\u0165ou\u010dk\u00fd k\u016f\u0148  1.5s",
    "    \u2298 empty  ",
    "  \u25be lexer::inner::deep  \u2713 1",
    "    \u2713 \u6587\u5b57  12ms",
    "  \u2713 smoke  12ms",
  ]);
  expect(lines(NESTED, "parser::numbers::")).toHaveLength(4);
});

test("a name of many lines is one line, and a test that shares its name with a group stays beside it", () => {
  const read = ready(result("a", "passed", { name: "says\n  \t hello" }), result("a::b"));
  expect(lines(read)).toEqual(["\u25be unit  \u2713 2", "  \u2713 says hello  12ms", "  \u25b8 a  \u2713 1"]);
  const rows = testRows(suites(read), new Set([KEY, `${KEY}\ta::`]));
  expect(new Set(rows.map(({ key }) => key)).size).toBe(rows.length);
});

/** @type {[string, Results, Process[], string, boolean][]}  What, what was read, the runs, the text, and whether the tests are dim. */
const STANDINGS = [
  ["not read yet", { kind: "loading", last: null }, [], "\u2026", false],
  ["never run", { kind: "ready", value: null }, [], "not run \u00b7 r to run all", false],
  ["not known, since its first read failed,", { kind: "failed", last: null, error: "no" }, [], "", true],
  ["running", NESTED, [ended("unit-1"), process("unit-2", { kind: "test", since: 90_000 })], "\u27f3", false],
  ["ended without results", { kind: "ready", value: null }, [ended("unit-1")], "\u2717 101", false],
  ["passed", ready(result("a")), [ended("unit-1")], "\u2713 1", false],
  [
    "not built the last time",
    NESTED,
    [ended("unit-1"), ended("unit-2", { since: 90_000, ended_at: 95_000, stage: "unbuilt" })],
    "\u2717 1/5 (stale)",
    false,
  ],
];

test.each(STANDINGS)("a target that is %s says so", (_what, read, runs, text, dim) => {
  const [row] = testRows(suites(read, ...runs), new Set());
  expect(row && statusOf(row).text).toBe(text);
  expect(row?.dim).toBe(dim);
});

test("tests of an older run than the newest are dim: while it runs, when it did not build and when the read failed", () => {
  /** @param {Results} read @param {Process[]} runs */
  const dims = (read, ...runs) => testRows(suites(read, ...runs), new Set([KEY])).map(({ dim }) => dim);
  expect(dims(ready(result("a")), ended("unit-1"))).toEqual([false, false]);
  expect(dims(ready(result("a")), process("unit-2", { kind: "test" }))).toEqual([false, true]);
  expect(dims(ready(result("a")), ended("unit-1", { stage: "unbuilt" }))).toEqual([false, true]);
  expect(dims({ kind: "failed", last: { sep: "::", tests: [result("a")] }, error: "no" }, ended("unit-1"))).toEqual([true, true]);
});

test("only test targets have a line, and only what changed is another object", () => {
  const other = target("e2e", { kind: "test" });
  const targets = [target("web"), UNIT, other];
  const before = suitesOf(targets, [ended("unit-1")], () => IDLE, []);
  expect(before.map((suite) => suite.target.name)).toEqual(["unit", "e2e"]);
  expect(suitesOf(targets, [ended("unit-1", { output_at: 9 })], () => IDLE, before)).toBe(before);
  const after = suitesOf(targets, [ended("unit-1")], ({ name }) => (name === "unit" ? NESTED : IDLE), before);
  expect(after).not.toBe(before);
  expect(after[0]).not.toBe(before[0]);
  expect(after[1]).toBe(before[1]);
  expect(failedIn(after)).toBe(1);
});

test("a new failure unfolds the groups it is in; one that was there before stays as the person folded it", () => {
  const first = { sep: "::", tests: [result("a::b::one", "failed"), result("c::two")] };
  expect(unfolding(UNIT, first, null)).toEqual([KEY, `${KEY}\ta::`, `${KEY}\ta::b::`]);
  expect(unfolding(UNIT, { ...first }, first)).toEqual([]);
  const more = { sep: "::", tests: [...first.tests, result("c::three", "failed")] };
  expect(unfolding(UNIT, more, first)).toEqual([KEY, `${KEY}\tc::`]);
  const again = { sep: "::", tests: [result("a::b::one", "failed", { process: "unit-2" })] };
  expect(unfolding(UNIT, again, first)).toEqual([KEY, `${KEY}\ta::`, `${KEY}\ta::b::`]);
});

test("marks: a second press takes one away, and those of another target go", () => {
  const rows = testRows(suites(NESTED), new Set([KEY]));
  const [, group, , leaf] = rows;
  if (group === undefined || group.kind === "target" || leaf === undefined || leaf.kind === "target") {
    throw new Error("The tree has other rows.");
  }
  const one = marking(null, group);
  const two = marking(one, leaf);
  expect(markedIn(two, UNIT)).toEqual(["parser::", "smoke"]);
  expect(markedIn(two, target("e2e"))).toEqual([]);
  expect(markedIn(marking(two, group), UNIT)).toEqual(["smoke"]);
  expect(marking(one, group)).toBeNull();
  const elsewhere = { ...leaf, target: { name: "e2e", dir: "/code/app" } };
  expect(marking(two, elsewhere)).toEqual({ target: elsewhere.target, ids: new Set(["smoke"]) });
});

test("5,000 tests in 100 groups each have their line", () => {
  const tests = Array.from({ length: 5000 }, (_each, index) => result(`g${String(index % 100)}::t${String(index)}`));
  const read = ready(...tests);
  const open = new Set([KEY, ...tests.map(({ path }) => `${KEY}\t${String(path[0])}::`)]);
  const [suite] = suites(read);
  expect(testRows(suite === undefined ? [] : [suite], open)).toHaveLength(5101);
});
