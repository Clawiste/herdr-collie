import { expect, test } from "bun:test";
import { markedIn, marking, statusOf, testLines } from "../../mods/collie/core/test-tree.js";
import { result, target } from "../support/samples.js";

/** @typedef {import("../../mods/collie/core/protocol.js").TestResult} TestResult */
/** @typedef {import("../../mods/collie/core/test-tree.js").TestLine} TestLine */

const UNIT = target("unit", { kind: "test" });
const KEY = "/code/app\tunit";

/** @param {TestResult[]} tests @param {string[]} open  Without the target's part of the key. */
function linesOf(tests, ...open) {
  return testLines(UNIT, { sep: "::", tests }, new Set(open.map((id) => `${KEY}\t${id}`)));
}

/** @param {TestLine} line */
function drawn(line) {
  switch (line.kind) {
    case "section":
      return line.text;
    case "slow":
      return `slow ${line.name}`;
    case "failure":
      return `failed ${line.name}`;
    case "group":
    case "test": {
      const { icon, text } = statusOf(line);
      return `${"  ".repeat(line.depth)}${String(line.kind === "test" ? icon : line.open ? "\u25be" : "\u25b8")} ${line.label}  ${text}`;
    }
  }
}

/** The lines between the two headings.  @param {TestLine[]} lines */
function treeOf(lines) {
  const drawings = lines.map(drawn);
  return drawings.slice(drawings.indexOf("ALL TESTS") + 1, drawings.includes("SLOWEST") ? drawings.indexOf("SLOWEST") : undefined);
}

const NESTED = [
  result("parser::numbers::reads zero"),
  result("parser::numbers::reads \u017elu\u0165ou\u010dk\u00fd k\u016f\u0148", "failed", { duration_ms: 1500 }),
  result("parser::empty", "skipped", { duration_ms: null }),
  result("lexer::inner::deep::\u6587\u5b57"),
  result("smoke"),
];

test("the failed tests are first, then the tree with every group folded, then the slowest", () => {
  expect(linesOf(NESTED).map(drawn)).toEqual([
    "failed parser::numbers::reads \u017elu\u0165ou\u010dk\u00fd k\u016f\u0148",
    "ALL TESTS",
    "\u25b8 parser  \u2717 1/3",
    "\u25b8 lexer::inner::deep  \u2713 1",
    "\u2713 smoke  12ms",
    "SLOWEST",
    "slow parser::numbers::reads \u017elu\u0165ou\u010dk\u00fd k\u016f\u0148",
    "slow parser::numbers::reads zero",
    "slow lexer::inner::deep::\u6587\u5b57",
    "slow smoke",
  ]);
});

test("the failures keep their order, and the slowest are the five that took longest of those with a time", () => {
  const tests = [
    result("a", "failed", { duration_ms: 5 }),
    result("b", "passed", { duration_ms: 900 }),
    result("c", "passed", { duration_ms: null }),
    result("d", "skipped", { duration_ms: 1 }),
    result("e", "failed", { duration_ms: 30 }),
    result("f", "passed", { duration_ms: 20 }),
    result("g", "passed", { duration_ms: 10 }),
  ];
  const all = linesOf(tests).map(drawn);
  expect(all.slice(0, 2)).toEqual(["failed a", "failed e"]);
  expect(all.slice(-6)).toEqual(["SLOWEST", "slow b", "slow e", "slow f", "slow g", "slow a"]);
  expect(tests[0]?.id).toBe("a");
});

test("without a test there is no line, and without a time no slowest", () => {
  expect(linesOf([])).toEqual([]);
  expect(linesOf([result("a", "passed", { duration_ms: null })]).map(drawn)).toEqual(["ALL TESTS", "\u2713 a  "]);
});

test("a group in a group unfolds on its own, in any language; groups that hold one group are one line", () => {
  expect(treeOf(linesOf(NESTED, "parser::", "parser::numbers::", "lexer::inner::deep::"))).toEqual([
    "\u25be parser  \u2717 1/3",
    "  \u25be numbers  \u2717 1/2",
    "    \u2713 reads zero  12ms",
    "    \u2717 reads \u017elu\u0165ou\u010dk\u00fd k\u016f\u0148  1.5s",
    "  \u2298 empty  ",
    "\u25be lexer::inner::deep  \u2713 1",
    "  \u2713 \u6587\u5b57  12ms",
    "\u2713 smoke  12ms",
  ]);
  expect(treeOf(linesOf(NESTED, "parser::numbers::"))).toHaveLength(3);
});

test("a name of many lines is one line, and no two lines that can be selected share a key", () => {
  const tests = [result("a", "failed", { name: "says\n  \t hello" }), result("a::b")];
  expect(treeOf(linesOf(tests))).toEqual(["\u2717 says hello  12ms", "\u25b8 a  \u2713 1"]);
  const keys = linesOf(tests, "a::").flatMap((line) => ("key" in line ? [line.key] : []));
  expect(keys).toHaveLength(4);
  expect(new Set(keys).size).toBe(4);
});

test("tests that share an id each have a key, the same one whatever is unfolded", () => {
  const tests = [result("a::dup", "failed"), result("a::dup"), result("other"), result("a::dup", "failed")];
  const keysOf = (/** @type {TestLine[]} */ lines) => lines.flatMap((line) => ("key" in line ? [line.key] : []));
  const folded = keysOf(linesOf(tests));
  const open = keysOf(linesOf(tests, "a::"));
  expect(folded).toHaveLength(4);
  expect(open).toHaveLength(7);
  expect(new Set(open).size).toBe(7);
  expect(folded.filter((key) => !open.includes(key))).toEqual([]);
});

test("a test is named after its groups once", () => {
  const nameOf = (/** @type {string[]} */ path, /** @type {string} */ name) => {
    const [line] = linesOf([result(path.join("::"), "failed", { path, name })]);
    return line?.kind === "failure" ? line.name : null;
  };
  expect(nameOf(["cart", "adds"], "adds")).toBe("cart::adds");
  expect(nameOf(["cart", "adds"], "cart::adds")).toBe("cart::adds");
  expect(nameOf(["top"], "top")).toBe("top");
});

test("marks: a second press takes one away, and those of another target go", () => {
  const [group, leaf] = linesOf(NESTED)
    .flatMap((line) => (line.kind === "group" || line.kind === "test" ? [line] : []))
    .filter(({ id }) => id !== "lexer::inner::deep::");
  if (group === undefined || leaf === undefined) {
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
  expect(treeOf(linesOf(tests, ...tests.map(({ path }) => `${String(path[0])}::`)))).toHaveLength(5100);
});
