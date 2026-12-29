import { afterEach, beforeEach, expect, test } from "bun:test";
import { app, globalKey, openPanel, pass, print } from "../support/app.js";
import { drawn, textIn } from "../support/kit.js";
import { process, result, target } from "../support/samples.js";

/** @typedef {Awaited<ReturnType<typeof openPanel>>} Panel */
/** @typedef {import("../../mods/collie/core/protocol.js").TestResult} TestResult */
/** @typedef {Partial<import("../../mods/collie/core/protocol.js").Process>} Different */

const QUIET = { more: false, protocol: 1 };
const HELD = '{"error":{"code":"held","message":"unit is held by claude:12 (reviewer); pass --take to take it over"}}';
const TESTS = [
  result("a::one", "failed", { failure: { message: "left is not right", file: "/code/app/a.rs", line: 7, cursor: "at-one" } }),
  result("a::two"),
  result("three", "failed", { failure: { message: "timed out" } }),
];

const UNIT_CHOSEN = { kind: "target-pressed", target: { name: "unit", dir: "/code/app" } };

/** @type {Panel[]} */
let panels = [];
/** @type {TestResult[] | null}  What collie knows of the target `unit`. */
let known = null;

beforeEach(() => {
  app.given = { cwd: "/code/app", machine: null };
  app.focused = { space: "s-here", cwd: "/code/app" };
  app.checked = false;
  app.listening = true;
  app.connectTakes = 0;
  app.readTakes = 0;
  app.unsaved = "";
  app.saved.clear();
  app.saved.set("columns", "[]");
  app.printed.clear();
  app.files.clear();
  app.files.set("/state/desktop.json", '{"protocol":1,"port":4000,"token":"t1"}');
  app.files.set("/code/app/.git/HEAD", "ref: refs/heads/main\n");
  app.peers.length = 0;
  known = TESTS;
  const targets = [target("web"), target("unit", { kind: "test" })];
  app.programs.set("--json targets", () => ({ code: 0, stdout: JSON.stringify({ targets }) }));
  app.answers.set("targets", () => ({ result: { targets } }));
  app.answers.set("history", () => ({ result: { runs: [] } }));
  app.answers.set("tests", answered);
});
afterEach(async () => {
  app.peer.say({ ...QUIET, cursor: "end", reset: true });
  await pass(1000);
  for (const panel of [...panels.splice(0), ...app.overlays.splice(0)]) {
    panel.close();
  }
  await pass(60_000);
  for (const kept of [app.answers, app.programs, app.shared, app.saved]) {
    kept.clear();
  }
  for (const list of [app.started, app.messages]) {
    list.length = 0;
  }
  app.focused = { space: "s-far" };
});

function answered() {
  return known === null ? { error: { code: "not_found", message: "no test results yet" } } : { result: { sep: "::", tests: known } };
}

/** @param {Different} different */
function ended(different = {}) {
  return process("unit-1", {
    kind: "test",
    state: "crashed",
    code: 101,
    ended_at: 90_000,
    tests: { passed: 1, failed: 2, skipped: 0, duration_ms: 24 },
    ...different,
  });
}

/** @param {object[]} processes */
async function live(processes = [ended()]) {
  const panel = await openPanel();
  panels.push(panel);
  panel.draw();
  await pass(1000);
  app.peer.say({ ...QUIET, cursor: "c1", reset: true, processes });
  await pass(1000);
  return panel;
}

/** @param {object} news  What collie says next. */
async function say(news) {
  app.peer.say({ ...QUIET, cursor: "c2", ...news });
  await pass(1000);
}

/** @param {Panel} panel */
function on(panel) {
  return drawn(panel.tree);
}

/** @param {Panel} panel @param {string} id */
async function click(panel, id) {
  await panel.does(id, "on_click", {});
  await pass(600);
}

/** @param {Panel} panel @param {...string} keys */
async function press(panel, ...keys) {
  for (const key of keys) {
    await panel.press(key);
  }
  await pass(600);
}

/** Chooses the target `unit` and opens its tests. @param {Panel} panel @param {...string} keys  Pressed after that. */
async function openTests(panel, ...keys) {
  await panel.does("collie-tab-rows-targets", "on_item_click", JSON.stringify(UNIT_CHOSEN));
  await press(panel, "2");
  await press(panel, ...keys);
}

/** A click on a row of the tests. @param {Panel} panel @param {string} key */
async function pick(panel, key) {
  await panel.does("collie-report-rows", "on_item_click", key);
  await pass(600);
}

/** @param {string} id */
function failure(id) {
  return `failed\t/code/app\tunit\t\t${id}\t0`;
}

/** The names in the tree, from the top. @param {Panel} panel */
function tree(panel) {
  const [, rows = ""] = on(panel).split('"ALL TESTS"');
  return [...(rows.split('"SLOWEST"')[0] ?? "").matchAll(/^ *"([a-z]+)"$/gm)].map(([, name]) => name);
}

/** Gives the log its place on screen, so that it draws its lines. @param {Panel} panel */
async function layOut(panel) {
  await panel.layOut(602, 200);
  await pass(600);
}

/** What the panels asked collie's port. @param {string} method @returns {Record<string, unknown>[]} */
function asked(method) {
  return app.peers
    .flatMap(({ sent }) => sent)
    .filter((line) => line["method"] === method)
    .map((line) => Object.fromEntries(Object.entries(line["params"] ?? {}).filter(([name]) => name !== "holder" && name !== "terminal")));
}

/** Every `collie run` so far, without what stands before its own arguments. */
function runs() {
  return app.started.flatMap(({ line }) => (line.includes("--json run ") ? [line.slice(line.indexOf("run "))] : []));
}

/** @param {string} id @param {Different} different */
function printed(id, different = {}) {
  return { code: 0, stdout: JSON.stringify(process(id, { kind: "test", ...different })) };
}

/** The log from a failed test on, as collie reads it from disk. */
function excerpt() {
  return {
    result: {
      cursor: "later",
      records: [
        { ts: 80_000, line: "left is not right" },
        { ts: 80_001, line: "at a.rs:7" },
      ],
    },
  };
}

test("2 and a click on the tab open the tests of the target on show; the count of failures is on the tab before that", async () => {
  const panel = await live([process("unit-1", { kind: "test" })]);
  await press(panel, "t", "t");
  await say({ processes: [ended()] });
  expect(on(panel)).toMatch(/collie-content-tests.*\n +"Tests"\n.*\n +"\u27172"/);
  expect(on(panel)).toContain("collie-log-area");
  await press(panel, "2");
  expect(tree(panel)).toEqual(["a", "three"]);
  await click(panel, "collie-content-logs");
  expect(on(panel)).toContain("collie-log-area");
  await click(panel, "collie-content-tests");
  expect(tree(panel)).toEqual(["a", "three"]);
});

test("a target without tests has no such tab: 2 and t say so and leave the log on show", async () => {
  const panel = await live([process("web-1")]);
  for (const key of ["2", "t"]) {
    await press(panel, key);
    expect(on(panel)).toContain('"web has no tests"');
    expect(on(panel)).toContain("collie-log-area");
    await pass(5000);
  }
  expect(on(panel)).not.toContain("collie-content-tests");
});

test("before collie's first status, 2 asks for a target where there are targets, even if none has tests", async () => {
  app.answers.set("targets", () => ({ result: { targets: [target("web")] } }));
  const panel = await openPanel();
  panels.push(panel);
  panel.draw();
  await pass(5000);
  await press(panel, "2");
  expect(on(panel)).toContain('"no target on show: choose one with 1"');
  expect(on(panel)).not.toContain("this worktree has no tests");
});

test("the arrows fold and unfold a group, and so does a click on it", async () => {
  const panel = await live();
  await openTests(panel, "j", "j", "j", "right");
  expect(tree(panel)).toEqual(["a", "one", "two", "three"]);
  await press(panel, "left");
  expect(tree(panel)).toEqual(["a", "three"]);
  await pick(panel, "/code/app\tunit\ta::");
  expect(tree(panel)).toEqual(["a", "one", "two", "three"]);
});

test("enter on a failed test shows the log from it, on top; t brings the report back, and another run ends it", async () => {
  const panel = await live();
  app.answers.set("logs", excerpt);
  await openTests(panel, "j", "enter");
  await layOut(panel);
  expect(asked("logs")).toEqual([{ since: "at-one" }]);
  expect(on(panel)).toContain('"at a.rs:7"');
  expect(panel.logOffset).toBe(0);
  await press(panel, "t");
  expect(on(panel)).toContain("collie-report-area");
  expect(on(panel)).not.toContain("collie-log-area");
  await say({ processes: [process("web-2", { since: 95_000 })] });
  await click(panel, "collie-run-web-2");
  expect(on(panel)).not.toContain('"at a.rs:7"');
});

test("the first click on a test chooses it, the second opens it", async () => {
  const panel = await live();
  app.answers.set("logs", excerpt);
  await openTests(panel);
  await pick(panel, failure("a::one"));
  expect(asked("logs")).toEqual([]);
  await pick(panel, failure("a::one"));
  expect(asked("logs")).toEqual([{ since: "at-one" }]);
});

test("the excerpt of a failure that comes after the person chose another run changes nothing", async () => {
  const panel = await live();
  await say({ processes: [ended(), process("web-2", { since: 95_000 })] });
  app.answers.set("logs", () => null);
  await openTests(panel, "j", "enter");
  await layOut(panel);
  const { id } = /** @type {{ id: number }} */ (/** @type {unknown} */ (app.peer.sent.filter(({ method }) => method === "logs").at(-1)));
  print([{ process: "web-2", ts: 96_000, line: "listening" }]);
  await click(panel, "collie-run-web-2");
  app.peer.say({ id, ...excerpt() });
  await pass(1000);
  expect(on(panel)).not.toContain('"at a.rs:7"');
  expect(on(panel)).toContain('"listening"');
});

/** The log of `unit-1`, longer than the screen and at its end. */
async function longLog() {
  const panel = await live();
  await openTests(panel, "t");
  print(Array.from({ length: 60 }, (_, at) => ({ process: "unit-1", ts: 70_000 + at, line: `line ${String(at)}` })));
  await layOut(panel);
  expect(panel.logOffset).toBeGreaterThan(0);
  return panel;
}

test("a failure opened while the end of a long log is on show has its line on top, however much follows", async () => {
  const panel = await longLog();
  const after = Array.from({ length: 59 }, (_, at) => ({ ts: 80_001 + at, line: `after ${String(at + 1)}` }));
  const records = [{ ts: 80_000, line: "left is not right" }, ...after];
  app.answers.set("logs", () => ({ result: { cursor: "later", records } }));
  await press(panel, "2", "j", "enter");
  expect(on(panel)).toContain('"left is not right"');
  expect(on(panel)).toContain('"after 59"');
  expect(panel.logOffset).toBe(0);
});

test("a refused excerpt says why and shows the run's own log at its end", async () => {
  const panel = await longLog();
  const end = panel.logOffset;
  app.answers.set("logs", () => ({ error: { code: "not_found", message: "the log is gone" } }));
  await press(panel, "2", "j", "enter");
  expect(on(panel)).toContain('"the log is gone"');
  expect(on(panel)).toContain('"line 59"');
  expect(panel.logOffset).toBe(end);
});

test("moving, folding and marking in the tests keep an older run of the target on show, so s stops nothing", async () => {
  app.answers.set("history", () => ({ result: { runs: [ended()] } }));
  app.answers.set("stop", () => ({ result: {} }));
  const newer = { state: /** @type {const} */ ("running"), code: null, ended_at: null, tests: null, since: 95_000 };
  const panel = await live([ended(), ended({ id: "unit-2", ...newer })]);
  await press(panel, "3");
  await panel.does("collie-tab-rows-history", "on_item_click", JSON.stringify({ kind: "past-pressed", run: "unit-1" }));
  await press(panel, "2");
  await press(panel, "j", "j", "j", "right", "j", "space");
  expect(tree(panel)).toEqual(["a", "one", "two", "three"]);
  await press(panel, "s");
  expect(asked("stop")).toEqual([]);
  expect(on(panel)).toContain("collie-report-area");
});

/** Where the chosen row of the tests is, in points from the list's top. @param {Panel} panel */
function chosenRow(panel) {
  const lines = on(panel).split("\n");
  const from = lines.findIndex((line) => line.includes("v_virtual_list([") && line.includes('id("collie-report-rows")'));
  const [list = "", ...after] = lines.slice(from);
  const indent = " ".repeat(list.search(/\S/) + 2);
  const rows = after
    .slice(
      0,
      after.findIndex((line) => !line.startsWith(indent)),
    )
    .filter((line) => line.search(/\S/) === indent.length);
  const heights = (/\[(.*?)\]/.exec(list)?.[1] ?? "").split(" ").map(Number);
  const row = rows.findIndex((line) => line.includes(`bg("#selected")`));
  const top = heights.slice(0, row).reduce((sum, height) => sum + height, 0);
  return { top, bottom: top + (heights[row] ?? NaN) };
}

test("the chosen row of long results stays in view, down and up again", async () => {
  known = Array.from({ length: 40 }, (_, at) => result(`t${String(at)}`, "failed"));
  const panel = await live();
  const scroll = panel.scrollOf("report");
  scroll.height = 205;
  await openTests(panel);
  const seen = new Set();
  for (const key of ["j", "k"]) {
    for (let step = 0; step < 35; step += 1) {
      await press(panel, key);
      const { top, bottom } = chosenRow(panel);
      expect(top).toBeGreaterThanOrEqual(scroll.y);
      expect(bottom).toBeLessThanOrEqual(scroll.y + scroll.height);
      seen.add(top);
    }
  }
  expect(seen.size).toBeGreaterThan(30);
});

test("the report of another run starts at its top; new results of the same run leave it where it is", async () => {
  known = Array.from({ length: 40 }, (_, at) => result(`t${String(at)}`, "failed"));
  const panel = await live();
  await openTests(panel);
  expect(on(panel)).toContain("collie-report-area");
  panel.wheelReport(900);
  await say({ processes: [ended({ tests: { passed: 2, failed: 40, skipped: 0, duration_ms: 24 } })] });
  expect(panel.revealedInReport).toBeNull();
  await say({ processes: [ended({ id: "unit-2", since: 95_000, ended_at: 96_000 })] });
  expect(on(panel)).toContain("collie-report-area");
  expect(panel.revealedInReport).toBe(0);
});

test("when a rerun has fewer tests, one near the chosen one is chosen and in view, also after a build that failed", async () => {
  known = Array.from({ length: 40 }, (_, at) => result(`t${String(at)}`, "failed"));
  const panel = await live();
  const scroll = panel.scrollOf("report");
  scroll.height = 100;
  await openTests(panel);
  await pick(panel, failure("t30"));
  await press(panel, "enter");
  expect(on(panel)).toContain("collie-log-area");
  await say({ processes: [process("unit-2", { kind: "test", since: 95_000 })] });
  await pick(panel, failure("t31"));
  expect(scroll.y).toBeGreaterThan(1000);
  known = TESTS;
  const few = ended({ id: "unit-2", since: 95_000, ended_at: 96_000 });
  await say({ processes: [few] });
  const unbuilt = ended({ id: "unit-3", since: 97_000, ended_at: 98_000, stage: "unbuilt", tests: null });
  for (const processes of [[few], [few, unbuilt]]) {
    await say({ processes });
    const { top, bottom } = chosenRow(panel);
    expect(top).toBeGreaterThanOrEqual(scroll.y);
    expect(bottom).toBeLessThanOrEqual(scroll.y + scroll.height);
    expect(scroll.y + scroll.height).toBeLessThanOrEqual(scroll.content);
  }
});

test("after a build that failed, enter opens its errors when the chosen test was not the person's own choice", async () => {
  known = ["t0", "t1", "t2"].map((id) => result(id, "failed"));
  const panel = await live([process("unit-1", { kind: "test" })]);
  await panel.layOut(700, 300);
  await say({ processes: [ended()] });
  await openTests(panel);
  await pick(panel, failure("t2"));
  known = TESTS;
  const few = ended({ id: "unit-2", since: 95_000, ended_at: 96_000 });
  await say({ processes: [few] });
  const unbuilt = ended({ id: "unit-3", since: 97_000, ended_at: 98_000, stage: "unbuilt", tests: null });
  const line = /** @type {const} */ ({ process: "unit-3", source: "build", ts: 1, level: "error", line: "no such crate" });
  await say({ processes: [few, unbuilt] });
  await say({ records: [line] });
  await click(panel, "collie-content-tests");
  expect(chosenRow(panel).top).toBeGreaterThanOrEqual(0);
  expect(on(panel)).toContain("enter for its errors");
  await press(panel, "enter");
  expect(on(panel)).toContain("collie-log-area");
  expect(on(panel)).toContain('"no such crate"');
  await click(panel, "collie-content-tests");
  expect(on(panel)).toContain("enter for its errors");
  await pick(panel, failure("three"));
  expect(on(panel)).toContain("build failed: see the logs (t)");
  await press(panel, "enter");
  expect(on(panel)).toContain("collie-report-area");
});

test("in the right-hand panel, the chosen test stays chosen through the older results that it shows first", async () => {
  app.given = { bare: true };
  app.programs.set("run unit", () => printed("unit-3"));
  known = ["t0", "t1", "t2"].map((id) => result(id, "failed"));
  const panel = await live([process("unit-1", { kind: "test" })]);
  await openTests(panel);
  known = ["t0", "t1", "t2", "t3"].map((id) => result(id, "failed"));
  await say({ processes: [ended()] });
  await pick(panel, failure("t3"));
  await say({ processes: [process("unit-2", { kind: "test", since: 95_000 })] });
  await say({ processes: [ended({ id: "unit-2", since: 95_000, ended_at: 96_000 })] });
  await press(panel, "r");
  expect(runs()).toEqual(["run unit --only=t3"]);
});

test("in the right-hand panel, a chosen test that moved in newer results is in view", async () => {
  app.given = { bare: true };
  known = Array.from({ length: 40 }, (_, at) => result(`t${String(at)}`, "failed"));
  const panel = await live([process("unit-1", { kind: "test" })]);
  const scroll = panel.scrollOf("report");
  scroll.height = 100;
  await openTests(panel);
  await pick(panel, failure("t30"));
  known = ["t30", "t1", "t2", "t3", "t4", "t5"].map((id) => result(id, "failed"));
  await say({ processes: [ended()] });
  await say({ processes: [process("unit-2", { kind: "test", since: 95_000 })] });
  const { top, bottom } = chosenRow(panel);
  expect(top).toBeGreaterThanOrEqual(scroll.y);
  expect(bottom).toBeLessThanOrEqual(scroll.y + scroll.height);
});

test("without a chosen test, the results of a run that ended start at their top", async () => {
  known = Array.from({ length: 40 }, (_, at) => result(`t${String(at)}`, "failed"));
  const panel = await live([process("unit-1", { kind: "test" })]);
  const scroll = panel.scrollOf("report");
  scroll.height = 100;
  await openTests(panel);
  panel.wheelReport(900);
  known = TESTS;
  await say({ processes: [ended()] });
  expect(on(panel)).toContain("collie-report-area");
  expect(scroll.y).toBe(0);
});

/** @type {[string, (panel: Panel) => Promise<void> | void][]} */
const SEARCHES = [
  ["a key", (panel) => press(panel, "/")],
  [
    "a click",
    (panel) => {
      panel.input("search").focus();
    },
  ],
];

test.each(SEARCHES)("a search opened by %s stays, with its log, when the run or a newer one ends with failures", async (_by, open) => {
  const panel = await live([process("unit-1", { kind: "test" })]);
  await press(panel, "2", "j");
  await open(panel);
  await panel.type("rig");
  await say({ processes: [ended()] });
  expect(on(panel)).toContain("collie-log-area");
  await say({ processes: [ended({ id: "unit-2", since: 95_000, ended_at: 96_000 })] });
  expect(on(panel)).toContain("collie-log-area");
  expect(panel.input("search").focused).toBe(true);
  await panel.type("right");
  await press(panel, "escape");
  expect(panel.input("search").focused).toBe(false);
  expect(on(panel)).toContain("collie-log-area");
});

test("space, and the button for the mouse, mark; r runs the marked, and the marks go once it started", async () => {
  const panel = await live();
  app.programs.set("run unit", () => printed("unit-2"));
  await openTests(panel, "j", "j", "j", "space");
  expect(on(panel)).toContain('"\u25b6 Run 1 marked"');
  await pick(panel, failure("three"));
  await click(panel, "collie-mark-test");
  expect(on(panel)).toContain('"\u25b6 Run 2 marked"');
  await press(panel, "r");
  expect(runs()).toEqual(["run unit --only=a:: --only=three"]);
  expect(on(panel)).toContain('"started unit (2 of its tests)"');
  expect(on(panel)).not.toContain("marked");
});

test("escape and the button take all marks away", async () => {
  const panel = await live();
  await openTests(panel, "j", "space", "escape");
  expect(on(panel)).not.toContain("collie-unmark-tests");
  await press(panel, "space");
  expect(on(panel)).toContain('"\u25b6 Run 1 marked"');
  await click(panel, "collie-unmark-tests");
  expect(on(panel)).not.toContain("collie-unmark-tests");
  expect(on(panel)).toContain('"\u21bb Rerun it"');
});

test("r runs the selected failure while the tests have the keys, else the whole target", async () => {
  const panel = await live();
  app.programs.set("run unit", () => ({ code: 1, stderr: '{"error":{"code":"error","message":"no"}}', stdout: "" }));
  await openTests(panel, "j", "r");
  await press(panel, "1");
  expect(on(panel)).toContain('"\u25b6 Run"');
  await press(panel, "r");
  expect(runs()).toEqual(["run unit --only=a::one", "run unit"]);
});

test("F and its button rerun what failed; two presses in a row start one run", async () => {
  const panel = await live();
  /** @type {(value: { code: number, stdout?: string }) => void} */
  let end = () => undefined;
  app.programs.set(
    "run unit",
    () =>
      new Promise((resolve) => {
        end = resolve;
      }),
  );
  await openTests(panel);
  await press(panel, "shift-f");
  await click(panel, "collie-run-failed");
  expect(runs()).toEqual(["run unit --only=a::one --only=three"]);
  expect(on(panel)).toContain('"unit is already starting"');
  end(printed("unit-2"));
  await pass(600);
  await say({ processes: [ended(), process("unit-2", { kind: "test", since: 95_000 })] });
  expect(on(panel)).not.toContain("collie-run-failed");
});

test("of two panels, one starts the failed tests and the other says so", async () => {
  const [first, second] = [await live(), await live()];
  app.programs.set("run unit", () => new Promise(() => undefined));
  await openTests(first);
  await openTests(second);
  await press(first, "shift-f");
  await press(second, "shift-f");
  expect(runs()).toHaveLength(1);
  expect(on(second)).toContain('"unit is already starting"');
});

test("a held target's failed tests run only after y, and still only those", async () => {
  const panel = await live();
  app.programs.set("run unit", () => ({ code: 1, stderr: HELD, stdout: "" }));
  app.programs.set("run --take unit", () => printed("unit-2"));
  await openTests(panel);
  await press(panel, "shift-f");
  expect(on(panel)).toContain('"Take over unit?"');
  await press(panel, "y");
  expect(runs().at(-1)).toBe("run --take unit --only=a::one --only=three");
});

test("an exec run with failed tests shows its report, but none of them can be run again", async () => {
  const panel = await live([ended({ id: "cargo test-1", target: "cargo test", kind: "exec", ended_at: null, state: "running" })]);
  await say({ processes: [ended({ id: "cargo test-1", target: "cargo test", kind: "exec" })] });
  expect(on(panel)).toContain("collie-report-area");
  await press(panel, "shift-f");
  expect(runs()).toEqual([]);
  expect(on(panel)).toContain("An exec run cannot be run again");
});

test("a run that ends with failures shows its report by itself; its tests are read then, not before", async () => {
  const running = process("unit-1", { kind: "test", tests: { passed: 1, failed: 1, skipped: 0, duration_ms: null } });
  known = null;
  const panel = await live([running]);
  expect(on(panel)).toContain("collie-log-area");
  const before = asked("tests").length;
  await say({ processes: [{ ...running, tests: { passed: 2, failed: 2, skipped: 0, duration_ms: null } }] });
  expect(asked("tests")).toHaveLength(before);
  known = TESTS;
  await say({ processes: [ended()] });
  expect(asked("tests").slice(before)).toEqual([{ process: "unit-1" }]);
  expect(on(panel)).toContain('"left is not right"');
});

test("t and the two tabs switch a running test between its log and its progress, and the choice holds once it ended", async () => {
  const panel = await live([process("unit-1", { kind: "test", tests: { passed: 1, failed: 1, skipped: 0, duration_ms: null } })]);
  await press(panel, "t");
  expect(on(panel)).toContain("2 done \u00b7 1 failed so far");
  await click(panel, "collie-content-logs");
  expect(on(panel)).toContain("collie-log-area");
  await click(panel, "collie-content-tests");
  expect(on(panel)).toContain("2 done \u00b7 1 failed so far");
  await press(panel, "t");
  await say({ processes: [ended()] });
  expect(on(panel)).toContain("collie-log-area");
});

test("a run that ends without failures stays on its log", async () => {
  const panel = await live([process("unit-1", { kind: "test" })]);
  await say({ processes: [ended({ state: "exited", code: 0, tests: { passed: 3, failed: 0, skipped: 0, duration_ms: 9 } })] });
  expect(on(panel)).toContain("collie-log-area");
  await click(panel, "collie-content-tests");
  expect(on(panel)).toContain('"\u2713 3"');
});

test("in the report, j and k choose a failure, enter and the buttons act on it", async () => {
  const panel = await live();
  app.answers.set("logs", excerpt);
  app.programs.set("run unit", () => printed("unit-2"));
  await openTests(panel, "j", "j");
  await click(panel, "collie-rerun-failure");
  expect(runs()).toEqual(["run unit --only=three"]);
  await press(panel, "k");
  await click(panel, "collie-open-failure");
  await layOut(panel);
  expect(asked("logs")).toEqual([{ since: "at-one" }]);
  expect(on(panel)).toContain('"at a.rs:7"');
});

test("a failure in the report is chosen by a click and opened by the next one; one without a place opens the errors", async () => {
  const panel = await live();
  await openTests(panel);
  await pick(panel, failure("three"));
  expect(on(panel)).toContain("collie-report-area");
  await pick(panel, failure("three"));
  expect(on(panel)).toContain("collie-log-area");
  expect(asked("logs")).toEqual([]);
});

test("a build that failed leads from its report to the errors", async () => {
  const panel = await live([process("unit-1", { kind: "test" })]);
  await panel.layOut(700, 300);
  const line = /** @type {const} */ ({ process: "unit-1", source: "build" });
  const records = [
    { ...line, ts: 1, level: "info", line: "Compiling app" },
    { ...line, ts: 2, level: "error", line: "no such crate" },
  ];
  await say({ processes: [ended({ stage: "unbuilt", tests: null })], records });
  expect(on(panel)).toContain('"Compiling app"');
  for (const open of [() => click(panel, "collie-report-errors"), () => press(panel, "enter")]) {
    await click(panel, "collie-content-tests");
    expect(on(panel)).toContain("build failed");
    await open();
    expect(on(panel)).toContain("collie-log-area");
    expect(on(panel)).toContain('"no such crate"');
    expect(on(panel)).not.toContain('"Compiling app"');
  }
});

test("a connection lost in the middle of a read: the old tree stays, and the next connection reads again", async () => {
  const panel = await live([]);
  await openTests(panel);
  app.answers.set("tests", () => null);
  await say({ reset: true, processes: [] });
  expect(on(panel)).toContain('"three"');
  known = [result("a::two"), result("four")];
  app.answers.set("tests", answered);
  const before = asked("tests").length;
  app.peer.drop();
  await pass(3000);
  await say({ reset: true, processes: [] });
  expect(asked("tests").length).toBeGreaterThan(before);
  expect(on(panel)).toContain('"four"');
});

test("a refused read keeps the tree and says why", async () => {
  const panel = await live([]);
  await openTests(panel);
  app.answers.set("tests", () => ({ error: { code: "internal", message: "the database is locked" } }));
  await say({ reset: true, processes: [] });
  expect(on(panel)).toContain('"three"');
  expect(textIn(on(panel))).toContain("the database is locked");
});

test("results are read at a run's end only: no timer and no line of a live run asks, and no program starts", async () => {
  await live([ended(), process("unit-2", { kind: "test", since: 95_000 })]);
  const [reads, started] = [asked("tests").length, app.started.length];
  for (let passed = 1; passed <= 20; passed += 1) {
    await say({
      processes: [process("unit-2", { kind: "test", since: 95_000, tests: { passed, failed: 1, skipped: 0, duration_ms: null } })],
    });
  }
  await pass(20_000);
  expect(asked("tests")).toHaveLength(reads);
  expect(app.started).toHaveLength(started);
});

test("cmd-c in the tests copies the whole failure, with its file only where collie names one", async () => {
  const panel = await live();
  app.copied = "";
  await openTests(panel, "cmd-c");
  expect(app.copied).toBe("");
  await press(panel, "j", "cmd-c");
  expect(app.copied).toBe("a::one\n/code/app/a.rs:7\nleft is not right");
  expect(on(panel)).toContain('"copied the failure"');
  await press(panel, "j", "cmd-c");
  expect(app.copied).toBe("three\ntimed out");
  app.copied = "";
  await press(panel, "j", "cmd-c");
  expect(app.copied).toBe("");
  expect(on(panel)).toContain('"nothing to copy"');
});

test("cmd-u: the run it starts is on show, and ends in its report like any other", async () => {
  const panel = await live([]);
  app.programs.set("run unit", () => printed("unit-1"));
  await panel.does("collie-tab-rows-targets", "on_item_click", JSON.stringify(UNIT_CHOSEN));
  await globalKey("collie-test");
  await pass(3000);
  expect(runs()).toEqual(["run unit"]);
  await say({ processes: [process("unit-1", { kind: "test" })] });
  expect(on(panel)).toContain("collie-log-area");
  await say({ processes: [ended()] });
  expect(on(panel)).toContain("collie-report-area");
  expect(on(panel)).toContain('"left is not right"');
});
