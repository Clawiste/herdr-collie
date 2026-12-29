import { expect, test } from "bun:test";
import {
  comparison,
  elide,
  noProblems,
  placeOf,
  problemCounts,
  problemFacts,
  problemRows,
  problemText,
  wrapWords,
} from "../../mods/collie/core/problems.js";
import { problem, problems } from "../support/samples.js";

/** @typedef {import("../../mods/collie/core/problems.js").ProblemsView} ProblemsView */
/** @typedef {import("../../mods/collie/core/protocol.js").Problem} Problem */

const MINUTE = 60_000;
/** @type {ProblemsView} */
const ALL = { onlyNew: false, kind: null, flipped: new Set() };
const MIXED = [
  problem("b.swift", 9, { kind: "warning" }),
  problem("b.swift", 2, { kind: "warning" }),
  problem("c.swift", 1, { kind: "warning", new: true }),
  problem("a.swift", 5),
  problem("d.swift", 3, { kind: "todo", tag: "TODO" }),
];

/** Each file, and under it each problem's line. @param {readonly Problem[]} items @param {Partial<ProblemsView>} view */
function shown(items, view = {}) {
  return problemRows(items, { ...ALL, ...view }).map((row) => (row.kind === "file" ? row.path : row.problem.line));
}

test("files come by errors, new problems, count and path; those with an error or a new one are unfolded", () => {
  expect(shown(MIXED)).toEqual(["a.swift", 5, "c.swift", 1, "b.swift", "d.swift"]);
  expect(shown([problem("z.rs", 1, { kind: "lint" }), problem("m.rs", 1, { kind: "lint" })])).toEqual(["m.rs", "z.rs"]);
});

test("a flipped file is the other way round, with its problems by line", () => {
  expect(shown(MIXED, { flipped: new Set(["b.swift", "a.swift"]) })).toEqual(["a.swift", "c.swift", 1, "b.swift", 2, 9, "d.swift"]);
});

test("only new ones, only one kind, and both", () => {
  expect(shown(MIXED, { onlyNew: true })).toEqual(["c.swift", 1]);
  expect(shown(MIXED, { kind: "warning" })).toEqual(["c.swift", 1, "b.swift"]);
  expect(shown(MIXED, { onlyNew: true, kind: "error" })).toEqual([]);
});

test("a file counts what is shown of it and names every target that has a problem there", () => {
  const sources = ["app", "core"].map((target) => ({ target, process: `${target}-1`, cursor: null, ended_at: 1 }));
  const [file] = problemRows([problem("a.rs", 1, { sources }), problem("a.rs", 2, { kind: "lint" })], { ...ALL, kind: "lint" });
  expect(file).toMatchObject({ counts: { error: 0, warning: 0, lint: 1, todo: 0 }, targets: ["app", "core"], unfolded: false });
});

test("the same problem twice makes two rows with keys of their own, and a key outlives a new answer", () => {
  const twice = problemRows([problem("a.rs", 1), problem("a.rs", 1)], ALL).map(({ key }) => key);
  expect(new Set(twice).size).toBe(3);
  expect(problemRows([problem("0.rs", 1), problem("a.rs", 1)], ALL).map(({ key }) => key)).toContain(twice[1] ?? "");
});

test("a row's text is one line, whatever the build printed", () => {
  const [, row] = problemRows([problem("a.rs", 1, { message: `k\u016f\u0148 \u6587\u5b57\n\u001b[31m${"x".repeat(9000)}` })], ALL);
  const label = row?.kind === "problem" ? row.label : "";
  expect(label).toStartWith("k\u016f\u0148 \u6587\u5b57 ");
  expect(label).not.toContain("\n");
  expect(label).not.toContain("\u001b");
  expect(label.length).toBeLessThan(600);
});

test("the tab's counts: every error and warning, the new ones, and the worst of those", () => {
  expect(problemCounts(problems(MIXED))).toEqual({ errors: 1, warnings: 3, fresh: 1, worst: "warning" });
  expect(problemCounts(problems(MIXED, { new_totals: null }))).toEqual({ errors: 1, warnings: 3, fresh: 0, worst: "error" });
  expect(problemCounts(problems([problem("a.rs", 1)]))).toMatchObject({ errors: 1, worst: null });
});

test("builds are compared with the base branch's, summed over targets, without todos", () => {
  const base = {
    ref: "origin/main",
    builds: {
      app: { ended_at: 5, added: { error: 1, todo: 4 }, fixed: { warning: 2 } },
      core: { ended_at: 9, added: { error: 1 }, fixed: {} },
      docs: null,
    },
  };
  expect(comparison(problems([], { base }))).toEqual({
    base: "main",
    parts: [
      { sign: "+", kind: "error", count: 2 },
      { sign: "\u2212", kind: "warning", count: 2 },
    ],
    builtAt: 9,
    missing: ["docs"],
  });
  expect(comparison(problems([], { base: { ref: "main", builds: { app: null } } }))).toMatchObject({ builtAt: null, missing: ["app"] });
  expect(comparison(problems([], { base: { ref: null, builds: { app: null } } }))).toBeNull();
});

test("an empty list says why", () => {
  const never = problems([], { base: { ref: "origin/main", builds: {} } });
  expect(noProblems(never, false)).toBe("no builds in this worktree yet \u00b7 u to scan TODOs");
  expect(noProblems(null, false)).toBe("no builds in this worktree yet \u00b7 u to scan TODOs");
  expect(noProblems(problems([]), false)).toBe("no problems");
  expect(noProblems(problems(MIXED), true)).toBe("nothing new on this branch");
});

test("a chosen problem says where it is, how old it is and whether it is new", () => {
  expect(problemFacts(problem("a.rs", 7, { new: true }), null, 3 * MINUTE)).toBe(
    "a.rs:7 \u00b7 app build 2m ago \u00b7 new on this branch",
  );
  expect(problemFacts(problem("a.rs", 7, { resolved: false }), null, 3 * MINUTE)).toBe(
    "a.rs:7 (not found in this worktree) \u00b7 app build 2m ago",
  );
  expect(problemFacts(problem("a.rs", 7, { kind: "todo" }), MINUTE, 3 * MINUTE)).toBe("a.rs:7 \u00b7 scan 2m ago");
  expect(problemFacts(problem("", null), null, 3 * MINUTE)).toBe("app build 2m ago");
  expect(placeOf("a.rs", null)).toBe("a.rs");
});

test("text wraps at spaces, and a word that is too long is cut", () => {
  expect(wrapWords("the cart was never mutated", 10)).toEqual(["the cart", "was never", "mutated"]);
  expect(wrapWords("111112222233 44", 5)).toEqual(["11111", "22222", "33 44"]);
  expect(wrapWords("\u6587\u5b57\u6587\u5b57", 4)).toEqual(["\u6587\u5b57", "\u6587\u5b57"]);
  expect(wrapWords("", 10)).toEqual([""]);
  expect(wrapWords("  aaaaaaaaaa b", 6)).toEqual(["  aaaa", "aaaaaa", "b"]);
});

test("wrapping loses nothing but the spaces it breaks at", () => {
  const text = `${"\u6587\u5b57 ".repeat(200)}${"k\u016f\u0148".repeat(90)} \ud83d\udc68\u200d\ud83d\udc69\u200d\ud83d\udc67`;
  for (const columns of [8, 13, 80]) {
    expect(wrapWords(text, columns).join("").replaceAll(" ", "")).toBe(text.replaceAll(" ", ""));
  }
});

test("a path that is too long loses its middle and keeps its end", () => {
  expect(elide("src/cart.rs", 11)).toBe("src/cart.rs");
  expect(elide("Sources/Features/Cart/CartView.swift", 20)).toBe("Source\u2026artView.swift");
  expect(elide("\u6587\u5b57\u6587\u5b57\u6587\u5b57.rs", 9)).toMatch(/^\u6587\u2026.*\.rs$/);
});

/** @type {[string, Problem, string][]} */
const COPIED = [
  [
    "an error with all its parts",
    problem("src/api.ts", 42, { col: 7, message: "Type 'string'\nis no number", rule: "ts2322" }),
    "src/api.ts:42:7: error: Type 'string'\nis no number (ts2322)",
  ],
  [
    "a todo",
    problem("src/api.ts", 90, { kind: "todo", tag: "FIXME", message: "retry on 503", new: null }),
    "src/api.ts:90: FIXME: retry on 503",
  ],
  ["a warning without a line", problem("a.rs", null, { kind: "warning", message: "unused" }), "a.rs: warning: unused"],
  ["a build that named no file", problem("", null, { message: "linker failed" }), "error: linker failed"],
];

test.each(COPIED)("the text to copy: %s", (_what, copied, text) => {
  expect(problemText(copied)).toBe(text);
});

test("a folded file's row still has all its shown problems, by line", () => {
  const [file] = problemRows(MIXED, { ...ALL, kind: "warning", flipped: new Set(["c.swift"]) }).slice(-1);
  expect(file).toMatchObject({ path: "b.swift", unfolded: false, problems: [{ line: 2 }, { line: 9 }] });
});
