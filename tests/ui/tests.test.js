import { expect, test } from "bun:test";
import { testsKey } from "../../mods/collie/flows/test-reads.js";
import { reduce } from "../../mods/collie/state/reducer.js";
import { AT, drawPanel, knowing } from "../support/panel.js";
import { process, result, target } from "../support/samples.js";

/** @typedef {import("../../mods/collie/state/reducer.js").Message} Message */
/** @typedef {import("../../mods/collie/core/protocol.js").Process} Process */
/** @typedef {import("../../mods/collie/core/test-tree.js").Results} Results */

const MINUTE = 60_000;
const TARGETS = [target("web"), target("unit", { kind: "test" }), target("e2e", { kind: "test" })];
const FAILURE = {
  message: "assertion `left == right` failed\n  left: 3\n right: 4",
  file: "/code/app/src/parser.rs",
  line: 42,
  cursor: "c-1",
};
const UNIT = {
  sep: "::",
  tests: [
    result("parser::numbers::reads zero"),
    result("parser::numbers::reads \u017elu\u0165ou\u010dk\u00fd k\u016f\u0148", "failed", { duration_ms: 1500, failure: FAILURE }),
    result("parser::empty", "skipped", { duration_ms: null }),
    result("lexer::inner::\u6587\u5b57", "passed", { duration_ms: 240 }),
    result("smoke", "failed", { failure: { message: "timed out" } }),
  ],
};

/** @param {string} id @param {Partial<Process>} different */
function ran(id, different = {}) {
  return process(id, {
    kind: "test",
    since: AT - 5 * MINUTE,
    state: "crashed",
    code: 101,
    ended_at: AT - 4 * MINUTE,
    tests: { passed: 2, failed: 2, skipped: 1, duration_ms: 1800 },
    ...different,
  });
}

/** @param {string} keystroke @returns {Message} */
function key(keystroke) {
  return { kind: "key", keystroke };
}

/**
 * The panel with the target's newest run on show.
 *
 * @param {Process[]} runs
 * @param {Results} read  Of the target `unit` and of the run `unit-1`.
 * @param {Message[]} messages
 */
function tested(runs, read, ...messages) {
  const { known, state } = knowing(runs, {}, { targets: TARGETS });
  /** @type {Message} */
  const results = {
    kind: "tests",
    results: new Map([
      [testsKey({ kind: "target", name: "unit", dir: "/code/app" }), read],
      [testsKey({ kind: "target", name: "e2e", dir: "/code/app" }), { kind: "ready", value: null }],
      [testsKey({ kind: "run", id: "unit-1" }), read],
    ]),
  };
  return { known, state: [results, key("2"), ...messages].reduce((last, message) => reduce(last, message).state, state) };
}

/** @type {Results} */
const READY = { kind: "ready", value: UNIT };
/** @type {Results} */
const REFUSED = { kind: "failed", last: UNIT, error: "the database is locked" };

test("the tree, open where a test failed, with the target that never ran", () => {
  const drawing = drawPanel(tested([ran("unit-1")], READY, key("j")));
  expect(drawing).toContain('"not run \u00b7 r to run all"');
  expect(drawing).toMatchSnapshot();
});

test("the tree with a folded group", () => {
  const drawing = drawPanel(tested([ran("unit-1")], READY, key("j"), key("j"), key("left")));
  expect(drawing).not.toContain('"numbers"');
  expect(drawing).toMatchSnapshot();
});

test("marked tests change the buttons", () => {
  const drawing = drawPanel(tested([ran("unit-1")], READY, key("j"), key("j"), key("space")));
  expect(drawing).toContain("Run 1 marked");
  expect(drawing).toContain('"Unmark all"');
  const lines = drawing.split("\n");
  const button = lines.findIndex((line) => line.includes("collie-mark-test"));
  const row = lines.slice(0, button).filter((line) => line.includes("px(12)"));
  expect(row.at(-1)).toContain("py(6)");
  expect(drawing).toMatchSnapshot();
});

test("while tests run, the old results are dim and the report counts", () => {
  const live = process("unit-2", {
    kind: "test",
    since: AT - MINUTE,
    tests: { passed: 11, failed: 1, skipped: 0, duration_ms: null },
  });
  const drawing = drawPanel(tested([ran("unit-1"), live], READY, key("j"), { kind: "content-pressed", content: "report" }));
  expect(drawing).toContain("12 done");
  expect(drawing).toContain("1 failed so far");
  expect(drawing).toMatchSnapshot();
});

test("results from before a run that did not build are stale, and its report leads to the errors", () => {
  const unbuilt = ran("unit-2", { since: AT - 2 * MINUTE, ended_at: AT - MINUTE, stage: "unbuilt", tests: null });
  const drawing = drawPanel(tested([ran("unit-1"), unbuilt], READY, key("j"), { kind: "content-pressed", content: "report" }));
  expect(drawing).toContain("(stale)");
  expect(drawing).toContain("build failed \u2014 enter for its errors");
  expect(drawing).toMatchSnapshot();
});

test("a failed read keeps the tree and the report, and says why in both", () => {
  const drawing = drawPanel(tested([ran("unit-1")], REFUSED, key("j")));
  expect(drawing).toContain("couldn't read the tests of unit");
  expect(drawing).toContain("couldn't read the results: the database is locked");
  expect(drawing).toMatchSnapshot();
});

test("the report before its tests are read has the totals already", () => {
  const drawing = drawPanel(tested([ran("unit-1")], { kind: "loading", last: null }, key("j")));
  expect(drawing).toContain('"loading\u2026"');
  expect(drawing).toContain('"\u2717 2"');
});

test("a run that left no results says so", () => {
  const none = ran("unit-1", { tests: null });
  const drawing = drawPanel(tested([none], { kind: "ready", value: null }, key("j"), { kind: "content-pressed", content: "report" }));
  expect(drawing).toContain("no test results: see the logs (t)");
  expect(drawing).toMatchSnapshot();
});

test("without test targets the tab says so", () => {
  const { known, state } = knowing([process("web-1")], {}, { targets: [target("web")] });
  const drawing = drawPanel({ known, state: reduce(state, key("2")).state });
  expect(drawing).toContain('"no test targets here"');
});
