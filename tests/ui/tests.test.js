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

/** @type {Message[]} */
const UNIT_CHOSEN = [key("1"), { kind: "typed", field: "target", text: "unit" }, key("enter")];

/**
 * The panel with the target `unit` and its tests on show.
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
      [testsKey({ kind: "run", id: "unit-1" }), read],
    ]),
  };
  return { known, state: [results, ...UNIT_CHOSEN, key("2"), ...messages].reduce((last, message) => reduce(last, message).state, state) };
}

/** @type {Results} */
const READY = { kind: "ready", value: UNIT };
/** @type {Results} */
const NONE = { kind: "ready", value: null };

test("the totals, the failures, the folded tree and the slowest tests", () => {
  const drawing = drawPanel(tested([ran("unit-1")], READY));
  expect(drawing).toContain('"ALL TESTS"');
  expect(drawing).toContain('"SLOWEST"');
  expect(drawing).toContain("parser::numbers::reads \u017elu\u0165ou\u010dk\u00fd k\u016f\u0148");
  expect(drawing).toContain("src/parser.rs:42");
  expect(drawing).not.toContain('"numbers"');
  expect(drawing).not.toContain("collie-open-failure");
  expect(drawing).not.toContain('"Unmark all"');
  expect(drawing).toMatchSnapshot();
});

test("a chosen failure has its buttons, and the first button and the key r name it", () => {
  const drawing = drawPanel(tested([ran("unit-1")], READY, key("j")));
  const name = "parser::numbers::reads \u017elu\u0165ou\u010dk\u00fd k\u016f\u0148";
  expect(drawing).toContain(`Open ${name} in the logs (enter)`);
  expect(drawing).toContain(`Run only ${name} again`);
  expect(drawing).toContain(`Mark ${name} for the next run (space)`);
  expect(drawing).toContain("Rerun it");
  expect(drawing).toMatchSnapshot();
});

test("an unfolded group shows what is in it", () => {
  const drawing = drawPanel(tested([ran("unit-1")], READY, key("j"), key("j"), key("j"), key("right")));
  expect(drawing).toContain('"numbers"');
  expect(drawing).not.toContain("collie-open-failure");
  expect(drawing).toMatchSnapshot();
});

test("marked tests change the buttons", () => {
  const drawing = drawPanel(tested([ran("unit-1")], READY, key("j"), key("space")));
  expect(drawing).toContain("Run 1 marked");
  expect(drawing).toContain('"Unmark all"');
  expect(drawing).toMatchSnapshot();
});

test("the buttons beside the totals go to the next line together", () => {
  /** What holds each button that is shown. @param {...string} keystrokes */
  const holders = (...keystrokes) => {
    const lines = drawPanel(tested([ran("unit-1")], READY, ...keystrokes.map(key))).split("\n");
    return ["collie-open-failure", "collie-rerun-failure", "collie-mark-test", "collie-unmark-tests"].flatMap((id) => {
      const at = lines.findIndex((line) => line.includes(`id("${id}")`));
      const depth = lines[at]?.search(/\S/) ?? 0;
      return at < 0
        ? []
        : [
            lines
              .slice(0, at)
              .filter((line) => line.search(/\S/) < depth)
              .at(-1)
              ?.trim(),
          ];
    });
  };
  const group = "h_flex flex_wrap items_center gap(10)";
  expect(holders("j", "space")).toEqual([group, group, group, group]);
  expect(holders("j", "j", "j")).toEqual([group, group]);
  expect(holders()).toEqual([]);
});

test("an ended run offers no start of its target while a newer run is live", () => {
  /** @param {Process[]} newer */
  const drawing = (...newer) => {
    const history = /** @type {Message[]} */ ([{ kind: "recent-pressed" }, { kind: "run-pressed", run: "unit-1" }, key("2"), key("j")]);
    return drawPanel(tested([ran("unit-1"), ...newer], READY, ...history));
  };
  const offers = ["collie-run-target", "collie-run-failed", "collie-rerun-failure", '"rerun it"'];
  const alone = drawing();
  const beside = drawing(process("unit-2", { kind: "test", since: AT - MINUTE }));
  for (const offer of offers) {
    expect(alone).toContain(offer);
    expect(beside).not.toContain(offer);
  }
  expect(beside).toContain("collie-open-failure");
});

test("while tests run, their count is over the dim results of the run before", () => {
  const live = process("unit-2", {
    kind: "test",
    since: AT - MINUTE,
    tests: { passed: 11, failed: 1, skipped: 0, duration_ms: null },
  });
  const drawing = drawPanel(tested([ran("unit-1"), live], READY));
  expect(drawing).toContain("12 done \u00b7 1 failed so far");
  expect(drawing).toContain('"from another run:"');
  expect(drawing).toMatchSnapshot();
  const picked = drawPanel(tested([ran("unit-1"), live], READY, key("j")));
  expect(picked).not.toContain("collie-open-failure");
  expect(picked).toContain('"\u21bb Restart with it"');
});

test("a run that did not build leads to the errors, over the results of the run before", () => {
  const unbuilt = ran("unit-2", { since: AT - 2 * MINUTE, ended_at: AT - MINUTE, stage: "unbuilt", tests: null });
  const drawing = drawPanel(tested([ran("unit-1"), unbuilt], READY));
  expect(drawing).toContain("build failed \u2014 enter for its errors");
  expect(drawing).toContain('"from another run:"');
  expect(drawing).toContain("collie-run-failed");
  expect(drawing).toMatchSnapshot();
  const picked = drawPanel(tested([ran("unit-1"), unbuilt], READY, key("j")));
  expect(picked).toContain("build failed: see the logs (t)");
  expect(picked).not.toContain("collie-open-failure");
});

test("a failed read keeps the results and says why", () => {
  const drawing = drawPanel(tested([ran("unit-1")], { kind: "failed", last: UNIT, error: "the database is locked" }));
  expect(drawing).toContain("couldn't read the results: the database is locked");
  expect(drawing).toContain('"ALL TESTS"');
  expect(drawing).toMatchSnapshot();
});

/** @type {[string, Process[], Results, string][]} */
const WITHOUT_ROWS = [
  ["a run whose tests are not read yet, but its totals", [ran("unit-1")], { kind: "loading", last: null }, '"\u2717 2"'],
  ["a run that left no results", [ran("unit-1", { tests: null })], NONE, "no test results: see the logs (t)"],
  ["a target that never ran", [], NONE, "not run \u00b7 r to run all"],
  ["a target whose results are being read", [], { kind: "loading", last: null }, '"loading\u2026"'],
  [
    "a target whose results can't be read",
    [],
    { kind: "failed", last: null, error: "the database is locked" },
    "couldn't read the results: the database is locked",
  ],
];

test.each(WITHOUT_ROWS)("%s", (_what, runs, read, said) => {
  const drawing = drawPanel(tested(runs, read));
  expect(drawing).toContain(said);
  expect(drawing).not.toContain("collie-report-rows");
  expect(drawing).toMatchSnapshot();
});

test("a target without tests has no such tab", () => {
  const { known, state } = knowing([process("web-1")], {}, { targets: [target("web")] });
  const drawing = drawPanel({ known, state: reduce(state, key("2")).state });
  expect(drawing).toContain("collie-content-problems");
  expect(drawing).not.toContain("collie-content-tests");
});
