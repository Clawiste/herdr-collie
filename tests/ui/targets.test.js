import { expect, test } from "bun:test";
import { reduce } from "../../mods/collie/state/reducer.js";
import { textIn } from "../support/kit.js";
import { AT, drawPanel, knowing } from "../support/panel.js";
import { process, target } from "../support/samples.js";

/** @typedef {import("../../mods/collie/state/reducer.js").Message} Message */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const TARGETS = [
  target("gen", { kind: "build" }),
  target("api"),
  target("ios", { kind: "app" }),
  target("site"),
  target("seed", { kind: "task" }),
  target("lint", { kind: "task" }),
  target("unit", { kind: "test" }),
  target("docs", { kind: "build" }),
];

/** @param {string} id @param {number} code @param {number} age @param {Parameters<typeof process>[1]} different */
function ended(id, code, age, different = {}) {
  return process(id, { state: code === 0 ? "exited" : "crashed", code, since: AT - age - MINUTE, ended_at: AT - age, ...different });
}

const RUNS = [
  process("api-1", { port: 8080, since: AT - 12 * MINUTE }),
  process("site-2", { state: "building", since: AT - MINUTE }),
  ended("ios-3", 65, 2 * HOUR, { kind: "app" }),
  ended("lint-4", 0, HOUR, { kind: "task" }),
  ended("unit-5", 1, 4 * MINUTE, { kind: "test", tests: { passed: 5, failed: 2, skipped: 0, duration_ms: 9 } }),
  ended("gen-6", 0, 24 * HOUR, { kind: "build" }),
];
const KNOWN = knowing(RUNS, {}, { targets: TARGETS });

/** @param {ReturnType<typeof knowing>} what @param {Message[]} messages  What the person does with the list open. */
function listed({ known, state }, ...messages) {
  /** @type {Message[]} */
  const all = [{ kind: "key", keystroke: "1" }, ...messages];
  return { known, state: all.reduce((last, message) => reduce(last, message).state, state) };
}

/** @param {string} text @returns {Message} */
function typed(text) {
  return { kind: "typed", field: "target", text };
}

/** The open list, without the panel behind it.  @param {string} drawing */
function sheetIn(drawing) {
  return drawing.slice(drawing.indexOf('id("collie-sheet")'));
}

test("the list of targets: how each stands, build-only last, the one on show marked, all in the box below the name", () => {
  const drawing = drawPanel({ ...listed(KNOWN), width: 1180, height: 760 });
  expect(sheetIn(drawing)).toMatchSnapshot();
  const texts = [
    "running \u00b7 12m",
    "\u2717 65 \u00b7 2h0m",
    "building \u00b7 1m",
    "never run",
    "\u2713 \u00b7 1h0m",
    "\u2717 2 failed \u00b7 4m",
  ];
  for (const text of [...texts, "\u2713 built \u00b7 1d0h", "8 of 8"]) {
    expect(sheetIn(drawing)).toContain(`"${text}"`);
  }
});

test("in a narrow panel the list has the whole width, and what is typed narrows it down", () => {
  const drawing = sheetIn(drawPanel({ ...listed(KNOWN, typed("I")), width: 420, height: 760 }));
  expect(drawing).toContain('"5 of 8"');
  expect(drawing).toMatchSnapshot();
});

test.each([280, 368, 900])("docked at %d, the list opens below the panel's header", (width) => {
  expect(sheetIn(drawPanel({ dock: "/code/app", ...listed(KNOWN), width, height: 800 }))).toMatchSnapshot();
});

test("only targets that share their name say their folder", () => {
  const twins = [target("web"), target("web", { dir: "/code/app/site" }), target("api")];
  const drawing = sheetIn(drawPanel(listed(knowing([], {}, { targets: twins }))));
  expect(drawing).toContain('"app \u00b7 never run"');
  expect(drawing).toContain('"site \u00b7 never run"');
  expect(drawing.match(/"never run"/g)).toHaveLength(1);
});

test("targets that share their name and their last folder say as much of the path as makes them differ", () => {
  const dirs = ["/code/app/a/web", "/code/app/b/web", "/code/app/site"];
  const drawing = sheetIn(drawPanel(listed(knowing([], {}, { targets: dirs.map((dir) => target("dev", { dir })) }))));
  expect(drawing).toContain('"a/web \u00b7 never run"');
  expect(drawing).toContain('"b/web \u00b7 never run"');
  expect(drawing).toContain('"site \u00b7 never run"');
});

test("a target that is only built is marked so also while and after it was built", () => {
  const gen = target("gen", { kind: "build" });
  const building = process("gen-1", { kind: "build", state: "building", since: AT - 2 * MINUTE });
  const built = { ...building, state: /** @type {const} */ ("exited"), code: 0, ended_at: AT - MINUTE };
  expect(sheetIn(drawPanel(listed(knowing([building], {}, { targets: [gen] }))))).toContain('"building \u00b7 2m"');
  expect(sheetIn(drawPanel(listed(knowing([built], {}, { targets: [gen], history: [built] }))))).toContain('"\u2713 built \u00b7 1m"');
});

test("the header names the target on a button that opens the list, also with nothing to name", () => {
  expect(drawPanel(KNOWN)).toMatch(/id\("collie-name"\).*tooltip\("Choose a target \(1\)"\)/);
  const none = drawPanel(knowing([process("web-7", { worktree: "/code/other", dir: "/code/other" })]));
  expect(none).toContain('"choose a target"');
});

test("a collie with pins has a star in each row and before the header's name, and the pinned targets first; one without has none", () => {
  const pins = ["ios", "docs"];
  const targets = TARGETS.map((each) => ({ ...each, pinned: pins.includes(each.name) }));
  const drawing = drawPanel({ ...listed(knowing(RUNS, {}, { targets })), width: 1180, height: 760 });
  const rows = sheetIn(drawing).split('id("collie-pick-').slice(1);
  expect(rows.map((row) => [row.slice(0, row.indexOf('"')), row.includes('"\u2605"')])).toEqual([
    ["list", false],
    ["/code/app/ios", true],
    ["/code/app/docs", true],
    ...["api", "site", "seed", "lint", "unit", "gen"].map((name) => [`/code/app/${name}`, false]),
  ]);
  expect(rows[1]).toMatchSnapshot();
  expect(rows[3]).toMatchSnapshot();
  const name = (/** @type {string} */ all) => all.slice(all.indexOf('id("collie-name")'), all.indexOf('"\u25be"'));
  expect(name(drawing)).toMatchSnapshot();
  expect(name(drawPanel(knowing(RUNS, {}, { targets: targets.map((each) => ({ ...each, pinned: true })) })))).toContain('"\u2605"');
  expect(drawPanel({ ...listed(KNOWN), width: 1180, height: 760 })).not.toMatch(/\u2605|\u2606/);
});

test("a list with no row says why", () => {
  expect(textIn(sheetIn(drawPanel(listed(KNOWN, typed("zz")))))).toContain('no target matching "zz"');
  const empty = knowing(RUNS);
  expect(sheetIn(drawPanel(listed(empty)))).toContain('"No targets found in /code/app"');
  expect(textIn(sheetIn(drawPanel(listed(empty, { kind: "tuist", file: "Project.swift" }))))).toContain("tuist generate");
  /** @type {Message} */
  const loading = { kind: "reads", reads: { ...empty.state.reads, targets: { kind: "loading", last: null } } };
  expect(textIn(sheetIn(drawPanel(listed(empty, loading))))).toContain("loading\u2026");
});

test("over a panel with nothing else to show, the list opens too", () => {
  expect(drawPanel(listed(knowing([])))).toContain("collie-target-input");
});
