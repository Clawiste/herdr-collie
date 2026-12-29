import { afterEach, beforeEach, expect, test } from "bun:test";
import { problemRows } from "../../mods/collie/core/problems.js";
import { KEPT_RECORDS } from "../../mods/collie/core/records.js";
import { app, command, openPanel, pass, print } from "../support/app.js";
import { drawn } from "../support/kit.js";
import { problem, problems, process, target } from "../support/samples.js";

/** @typedef {Awaited<ReturnType<typeof openPanel>>} Panel */
/** @typedef {import("../../mods/collie/core/protocol.js").Problems} Problems */

const QUIET = { more: false, protocol: 1 };
const KNOWN = problems([
  problem("a.rs", 5, { new: true }),
  problem("a.rs", 8, { kind: "warning", message: "unused variable", new: true }),
  problem("b.rs", 2, { kind: "lint", message: "too many lines" }),
  problem("c.rs", 3, { kind: "todo", tag: "TODO", message: "read the tax rate", new: null }),
]);

/** @type {Panel[]} */
let panels = [];
/** @type {Problems | string | null}  What collie answers: a text is a refusal, null is silence. */
let known = null;
/** How many questions for problems came before the test began. */
let askedBefore = 0;

beforeEach(() => {
  app.given = { cwd: "/code/app", machine: null };
  app.focused = { space: "s-here", cwd: "/code/app" };
  app.checked = false;
  app.listening = true;
  app.saved.clear();
  app.saved.set("columns", "[]");
  app.printed.clear();
  app.files.clear();
  app.files.set("/state/desktop.json", '{"protocol":1,"port":4000,"token":"t1"}');
  app.files.set("/code/app/.git/HEAD", "ref: refs/heads/main\n");
  app.peers.length = 0;
  app.commands.length = 0;
  app.refusal = "";
  app.zoom = 1;
  app.copied = "";
  known = KNOWN;
  askedBefore = 0;
  app.answers.set("targets", () => ({ result: { targets: [target("web")] } }));
  app.answers.set("history", () => ({ result: { runs: [] } }));
  app.answers.set("problems", () =>
    known === null ? null : typeof known === "string" ? { error: { code: "error", message: known } } : { result: known },
  );
  app.programs.set("printenv EDITOR", () => ({ code: 0, stdout: "vim -p\n" }));
  app.programs.set("which", () => ({ code: 0, stdout: "/usr/bin/vim\n" }));
  app.programs.set("open /", () => ({ code: 0, stdout: "" }));
});
afterEach(async () => {
  app.peer.say({ ...QUIET, cursor: "end", reset: true });
  await pass(1000);
  for (const panel of panels.splice(0)) {
    panel.close();
  }
  await pass(60_000);
  for (const kept of [app.answers, app.programs, app.shared, app.saved]) {
    kept.clear();
  }
  for (const list of [app.started, app.messages, app.commands]) {
    list.length = 0;
  }
  app.focused = { space: "s-far" };
});

/** @param {object[]} processes */
async function live(processes = [process("web-1"), process("api-2", { since: 2 })]) {
  const panel = await openPanel();
  panels.push(panel);
  panel.draw();
  await pass(1000);
  app.peer.say({ ...QUIET, cursor: "c1", reset: true, processes });
  await pass(1000);
  askedBefore = asked().length;
  return panel;
}

/** @param {object} news */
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

/** The names of the files on show, and the problems under them. @param {Panel} panel */
function rows(panel) {
  const list = on(panel).split('id("collie-problems-rows")')[1] ?? "";
  return [...list.matchAll(/"([a-z]\.rs|cannot find 'total' in scope|unused variable|too many lines|read the tax rate)"/g)].map(
    ([, text]) => text,
  );
}

/**
 * Clicks a row that the list starts with: a file's, or that of its problem at `line`.
 *
 * @param {Panel} panel
 * @param {string} path
 * @param {number | null} line
 */
async function pick(panel, path, line = null) {
  const items = known === null || typeof known === "string" ? [] : known.items;
  const row = problemRows(items, { onlyNew: false, kind: null, flipped: new Set() }).find((each) =>
    each.kind === "file" ? line === null && each.path === path : each.problem.path === path && each.problem.line === line,
  );
  await panel.does("collie-problems-rows", "on_item_click", row?.key);
  await pass(600);
}

/** What the panels asked for problems since `live`. */
function asked() {
  return app.peers
    .flatMap(({ sent }) => sent)
    .filter((line) => line["method"] === "problems")
    .slice(askedBefore)
    .map((line) => {
      const { cwd, rescan } = /** @type {{ cwd: string, rescan?: boolean }} */ (line["params"]);
      return rescan === undefined ? cwd : `${cwd} rescan`;
    });
}

const EVERY = ["a.rs", "cannot find 'total' in scope", "unused variable", "b.rs", "c.rs"];

test("the tab counts before anyone opens it; p and a click open it and go back, esc does not, and the run on show stays", async () => {
  const panel = await live();
  await press(panel, "j");
  expect(askedBefore).toBeGreaterThan(0);
  expect(on(panel)).toContain('"\u27171 \u26a01 (+2)"');
  const before = on(panel);
  for (const inside of [[], ["escape"]]) {
    await press(panel, "p", ...inside);
    expect(rows(panel)).toEqual(EVERY);
    await press(panel, "p");
    expect(on(panel)).toBe(before);
  }
  await click(panel, "collie-content-problems");
  expect(rows(panel)).toEqual(EVERY);
  await click(panel, "collie-content-logs");
  expect(rows(panel)).toEqual([]);
  expect(asked()).toEqual([]);
});

test("j, k, arrows and g G move without leaving the list, and ask for the chosen row", async () => {
  const panel = await live();
  await press(panel, "p");
  const wanted = () => panel.scrollOf("problems").wanted;
  /** @type {[string, number][]} */
  const moves = [
    ["k", 0],
    ["j", 1],
    ["down", 2],
    ["up", 1],
    ["shift-g", 4],
    ["j", 4],
    ["g", 0],
    ["pagedown", 4],
    ["pageup", 0],
  ];
  for (const [key, at] of moves) {
    await press(panel, key);
    expect([key, wanted()]).toEqual([key, at]);
  }
});

test("b and its chips show the new ones; w and the kinds' chips go through the kinds", async () => {
  const panel = await live();
  await press(panel, "p", "b");
  expect(rows(panel)).toEqual(EVERY.slice(0, 3));
  await click(panel, "collie-problems-all");
  expect(rows(panel)).toEqual(EVERY);
  await click(panel, "collie-problems-new");
  expect(rows(panel)).toEqual(EVERY.slice(0, 3));
  await press(panel, "b", "w");
  expect(rows(panel)).toEqual(EVERY.slice(0, 2));
  await press(panel, "w");
  expect(rows(panel)).toEqual(["a.rs", "unused variable"]);
  await click(panel, "collie-problems-todo");
  expect(rows(panel)).toEqual(["c.rs"]);
  await click(panel, "collie-problems-todo");
  expect(rows(panel)).toEqual(EVERY);
});

test("b does nothing where new ones cannot be told", async () => {
  known = { ...KNOWN, new_totals: null };
  const panel = await live();
  await press(panel, "p", "b");
  expect(rows(panel)).toEqual(EVERY);
  expect(on(panel)).not.toContain("collie-problems-new");
});

test("left, right, enter and a click fold and unfold a file", async () => {
  const panel = await live();
  await press(panel, "p", "j", "left");
  expect(panel.scrollOf("problems").wanted).toBe(0);
  await press(panel, "left");
  expect(rows(panel)).toEqual(["a.rs", "b.rs", "c.rs"]);
  await press(panel, "right");
  expect(rows(panel)).toEqual(EVERY);
  await press(panel, "enter");
  expect(rows(panel)).toEqual(["a.rs", "b.rs", "c.rs"]);
  await pick(panel, "b.rs");
  expect(rows(panel)).toEqual(["a.rs", "b.rs", "too many lines", "c.rs"]);
});

test("u and its button scan again, but not while an answer is on its way", async () => {
  const panel = await live();
  await press(panel, "p", "u");
  expect(asked()).toEqual(["/code/app rescan"]);
  known = null;
  await click(panel, "collie-rescan");
  expect(on(panel)).toContain('"Todo \u2026"');
  await click(panel, "collie-rescan");
  await press(panel, "u");
  expect(asked()).toHaveLength(2);
});

test("the end of runs here reads once more for all of them; one that is elsewhere or no target does not", async () => {
  const panel = await live([process("web-1"), process("api-2", { since: 2 })]);
  await press(panel, "p");
  const done = { state: /** @type {const} */ ("exited"), code: 0, ended_at: 90_000 };
  await say({ processes: [process("web-1", done), process("api-2", { since: 2, ...done })] });
  expect(asked()).toEqual(["/code/app rescan"]);
  await say({
    processes: [
      process("x-3", { ...done, worktree: "/code/fix", dir: "/code/fix" }),
      process("x-4", { ...done, kind: /** @type {const} */ ("exec") }),
    ],
  });
  expect(asked()).toHaveLength(1);
});

test("enter, and a second click, open the editor in the worktree, each value its own argument", async () => {
  known = problems([problem("a b;c.rs", 5), problem("-x.rs", null)]);
  const panel = await live();
  await press(panel, "p", "j", "enter");
  const split = (/** @type {string[]} */ ...argv) => `terminal.open ${JSON.stringify({ argv, folder: "/code/app", place: "right" })}`;
  expect(app.commands).toEqual([split("vim", "-p", "+1", "./-x.rs")]);
  await pick(panel, "a b;c.rs", 5);
  expect(app.commands).toHaveLength(1);
  await pick(panel, "a b;c.rs", 5);
  expect(app.commands.at(-1)).toBe(split("vim", "-p", "+5", "a b;c.rs"));
});

/** Of the list, in points: 20 characters fit beside an error's number. */
const NARROW = 28 + 76 + 20 * 7;
/** Its second line begins with "five" at 20 characters. */
const LONG = `one two three four five ${"x".repeat(24)}\nlast`;

/** @param {Panel} panel @param {number} width  Of the list, in points. */
async function layOut(panel, width = NARROW) {
  await panel.does("collie-problems-sample", "on_size_change", { width: 700 * app.zoom, height: 18 * app.zoom });
  await panel.does("collie-problems-area", "on_size_change", { width: width * app.zoom, height: 400 * app.zoom });
  await pass(100);
}

/**
 * The gap before a character of the chosen problem's message, in the list's area.
 *
 * @param {number} row  How many rows are above it.
 * @param {number} line
 * @param {number} column
 * @param {{ inset?: number, top?: number }} [look]
 */
function gap(row, line, column, { inset = 90, top = 5 } = {}) {
  return { x: (inset + column * 7) * app.zoom, y: (row * 28 + top + line * 18 + 9) * app.zoom };
}

/** @typedef {{ x: number, y: number }} Place */

/** @param {Panel} panel @param {Place} from @param {Place} to */
async function dragOn(panel, from, to) {
  await panel.does("collie-problems-area", "on_mouse_down", { button: "left", local_position: from });
  await panel.does("collie-problems-area", "on_window_mouse_move", { local_position: to, pressed_button: "left" });
}

/** @param {Panel} panel */
async function letGo(panel) {
  await panel.does("collie-problems-area", "on_window_mouse_up", { button: "left" });
  await pass(100);
}

/** @param {Panel} panel @param {Place} from @param {Place} to */
async function drag(panel, from, to) {
  await dragOn(panel, from, to);
  await letGo(panel);
}

/** What `cmd-c` puts on the clipboard. @param {Panel} panel */
async function copiedFrom(panel) {
  app.copied = "";
  await panel.press("cmd-c");
  return app.copied;
}

/** The problems on show, with the first file's problem chosen by a key. @param {Problems["items"]} items */
async function chosen(items) {
  known = problems(items);
  const panel = await live();
  await press(panel, "p", "j");
  await layOut(panel);
  return panel;
}

const WHOLE = `a.rs:5: error: ${LONG}`;

test("dragging in the chosen problem's message selects words as they are shown, and only cmd-c copies them", async () => {
  const panel = await chosen([problem("a.rs", 5, { message: LONG })]);
  await drag(panel, gap(1, 0, 4), gap(1, 0, 7));
  expect(app.copied).toBe("");
  expect(await copiedFrom(panel)).toBe("two");
  expect(on(panel)).toContain('"copied the selection"');
  /** @type {[string, Place, Place][]} */
  const parts = [
    ["four five", gap(1, 0, 14), gap(1, 1, 4)],
    ["one", gap(1, 0, 3), gap(1, 0, 0)],
    [LONG, gap(1, 0, 0), gap(1, 9, 0)],
    [LONG, gap(1, 0, 0), { x: 0, y: 399 }],
  ];
  for (const [text, from, to] of parts) {
    await drag(panel, from, to);
    expect(await copiedFrom(panel)).toBe(text);
  }
});

test("a selection across a long word that was broken adds nothing, and one across a real newline has it", async () => {
  const panel = await chosen([problem("a.rs", 5, { message: `${"x".repeat(20)}yz\nlast` })]);
  await drag(panel, gap(1, 0, 18), gap(1, 1, 1));
  expect(await copiedFrom(panel)).toBe("xxy");
  await drag(panel, gap(1, 1, 1), gap(1, 2, 2));
  expect(await copiedFrom(panel)).toBe("z\nla");
});

test("tabs are copied as spaces and wide characters whole, also in a todo", async () => {
  const panel = await chosen([problem("a.rs", 5, { kind: "todo", tag: "TODO", message: "a\tb \u72ac\u72acc", new: null })]);
  await press(panel, "right", "j");
  const todo = { inset: 116 };
  await drag(panel, gap(1, 0, 0, todo), gap(1, 0, 6, todo));
  expect(await copiedFrom(panel)).toBe("a    b");
  await drag(panel, gap(1, 0, 9, todo), gap(1, 0, 12, todo));
  expect(await copiedFrom(panel)).toBe("\u72acc");
});

test("the rule and the facts are not selected: over them the selection ends with the message", async () => {
  const panel = await chosen([problem("a.rs", 5, { message: "short", rule: "E1" })]);
  await drag(panel, gap(1, 0, 1), gap(1, 0, 9));
  expect(await copiedFrom(panel)).toBe("hort");
  await drag(panel, gap(1, 0, 1), gap(1, 1, 0));
  expect(await copiedFrom(panel)).toBe("hort");
  await drag(panel, gap(1, 1, 0), gap(1, 0, 0));
  expect(await copiedFrom(panel)).toBe("a.rs:5: error: short (E1)");
});

test("in a scrolled list and with a zoom a drag finds the same words", async () => {
  app.zoom = 1.5;
  const panel = await chosen([problem("0.rs", 1), problem("a.rs", 5, { message: LONG })]);
  await press(panel, "j", "j");
  await drag(panel, gap(3, 0, 4), gap(3, 0, 7));
  expect(await copiedFrom(panel)).toBe("two");
  Object.assign(panel.scrollOf("problems"), { y: 40 });
  const [from, to] = [gap(3, 1, 0), gap(3, 1, 4)].map(({ x, y }) => ({ x, y: y - 40 * 1.5 }));
  await drag(panel, from ?? gap(0, 0, 0), to ?? gap(0, 0, 0));
  expect(await copiedFrom(panel)).toBe("five");
});

test("only the chosen problem's message can be selected; a click on another one chooses it and ends the selection", async () => {
  const panel = await chosen([problem("a.rs", 5), problem("a.rs", 8, { message: "unused variable" })]);
  await layOut(panel, 700);
  await dragOn(panel, gap(0, 0, 0), gap(0, 0, 5));
  await letGo(panel);
  expect(on(panel)).not.toContain("opacity(0.35)");
  await drag(panel, gap(1, 0, 0), gap(1, 0, 6));
  expect(await copiedFrom(panel)).toBe("cannot");
  await panel.does("collie-problems-area", "on_mouse_down", { button: "left", local_position: gap(2, 1, 0) });
  await letGo(panel);
  await pick(panel, "a.rs", 8);
  expect(await copiedFrom(panel)).toBe("a.rs:8: error: unused variable");
  expect(app.commands).toEqual([]);
});

test.each(["the release", "the click"])("a drag on a picked problem opens no editor when %s comes first", async (first) => {
  const panel = await chosen([problem("a.rs", 5, { message: LONG })]);
  await dragOn(panel, gap(1, 0, 0), gap(1, 0, 3));
  await panel.does("collie-problems-area", "on_window_mouse_move", { local_position: gap(1, 0, 0), pressed_button: "left" });
  if (first === "the release") {
    await letGo(panel);
  }
  await pick(panel, "a.rs", 5);
  await letGo(panel);
  expect(app.commands).toEqual([]);
});

test.each([
  ["on its message", 100],
  ["beside the scroll bar", NARROW - 5],
])("a click on the chosen problem first only takes the selection away; the next one opens the editor: %s", async (_where, x) => {
  const panel = await chosen([problem("a.rs", 5, { message: LONG })]);
  await drag(panel, gap(1, 0, 0), gap(1, 0, 3));
  const clicked = async () => {
    await panel.does("collie-problems-area", "on_mouse_down", { button: "left", local_position: { ...gap(1, 0, 1), x } });
    await letGo(panel);
    await pick(panel, "a.rs", 5);
  };
  await clicked();
  expect(app.commands).toEqual([]);
  expect(await copiedFrom(panel)).toBe(WHOLE);
  await clicked();
  expect(app.commands).toHaveLength(1);
});

test("a selection outlives age and a new answer with that problem, and ends with another width, another choice and the problem", async () => {
  const items = [problem("a.rs", 5, { message: LONG }), problem("b.rs", 2)];
  const panel = await chosen(items);
  const select = async () => {
    await drag(panel, gap(1, 0, 4), gap(1, 0, 7));
    expect(await copiedFrom(panel)).toBe("two");
  };
  await select();
  await pass(120_000);
  known = problems([...items, problem("c.rs", 3)]);
  await press(panel, "u");
  expect(await copiedFrom(panel)).toBe("two");
  await layOut(panel, NARROW + 35);
  expect(await copiedFrom(panel)).toBe(WHOLE);
  await layOut(panel);
  await select();
  await press(panel, "j", "k");
  expect(await copiedFrom(panel)).toBe(WHOLE);
  await select();
  await press(panel, "p", "p");
  expect(await copiedFrom(panel)).toBe(WHOLE);
  await select();
  known = problems(items.slice(1));
  await press(panel, "u");
  expect(await copiedFrom(panel)).not.toBe("two");
});

test("cmd-c after a drag that began while the lists had the keys, and without any run", async () => {
  known = problems([problem("a.rs", 5, { message: LONG })]);
  const panel = await live([]);
  await press(panel, "p", "j", "escape");
  await layOut(panel);
  await drag(panel, gap(1, 0, 4), gap(1, 0, 7));
  expect(await copiedFrom(panel)).toBe("two");
  await press(panel, "k");
  expect(await copiedFrom(panel)).toBe(WHOLE);
  expect(on(panel)).toContain("copied 1 problem");
});

test("without an editor the file is opened by the system, and the place is said", async () => {
  app.programs.set("printenv EDITOR", () => ({ code: 1 }));
  app.programs.set("printenv SHELL", () => ({ code: 0, stdout: "/bin/zsh\n" }));
  app.programs.set("/bin/zsh -l -i -c", () => ({ code: 0, stdout: "hello\n<collie-editor></collie-editor>\n" }));
  app.programs.set("test -x", () => ({ code: 1 }));
  const panel = await live();
  await press(panel, "p", "j", "enter");
  expect(app.started.map(({ line }) => line)).toContain("open /code/app/a.rs");
  expect(app.commands).toEqual([]);
  expect(on(panel)).toContain('"a.rs:5"');
});

test("an editor that only the person's shell knows opens the file", async () => {
  app.programs.set("printenv EDITOR", () => ({ code: 1 }));
  app.programs.set("printenv SHELL", () => ({ code: 0, stdout: "/bin/zsh\n" }));
  app.programs.set("/bin/zsh -l -i -c", () => ({ code: 0, stdout: "hello\n<collie-editor>code</collie-editor>\n" }));
  const panel = await live();
  await press(panel, "p", "j", "enter");
  expect(app.commands).toEqual([
    `terminal.open ${JSON.stringify({ argv: ["code", "--goto", "a.rs:5"], folder: "/code/app", place: "right" })}`,
  ]);
});

test("while the editor is looked for the panel says so, and not once it is open", async () => {
  /** @type {(printout: { code: number, stdout: string }) => void} */
  let answer = () => undefined;
  const answered = new Promise((/** @type {typeof answer} */ settle) => {
    answer = settle;
  });
  app.programs.set("printenv EDITOR", () => answered);
  const panel = await live();
  await press(panel, "p", "j", "enter");
  expect(on(panel)).toContain('"opening\u2026"');
  answer({ code: 0, stdout: "vim\n" });
  await pass(600);
  expect(app.commands).toHaveLength(1);
  expect(on(panel)).not.toContain("opening\u2026");
  expect(on(panel)).toContain('"new only"');
});

test("a split that the app refuses says so, and enter works again", async () => {
  const panel = await live();
  app.refusal = "no space is open";
  await press(panel, "p", "j", "enter");
  expect(on(panel)).toContain("couldn't open a.rs: no space is open");
  app.refusal = "";
  await press(panel, "enter");
  expect(app.commands).toHaveLength(1);
});

test("an editor that cannot start says so, and so does a problem without a file", async () => {
  app.programs.set("which", () => ({ code: 1 }));
  known = problems([problem("", null), problem("gone.rs", 1, { resolved: false }), problem("a.rs", 5)]);
  const panel = await live();
  await press(panel, "p", "j", "enter");
  expect(on(panel)).toContain("no file to open: the build failed without one");
  await press(panel, "j", "j", "enter");
  expect(on(panel)).toContain("vim: no such program");
  await press(panel, "j", "j", "enter");
  expect(on(panel)).toContain("gone.rs isn't in this worktree");
  expect(app.commands).toEqual([]);
});

/** The parameters of what the panels sent, by method. @param {string} method */
function sent(method) {
  return app.peers
    .flatMap((peer) => peer.sent)
    .filter((line) => line["method"] === method)
    .map((line) => line["params"]);
}

/** @param {string} id */
function built(id) {
  return process(id, { state: "crashed", code: 1, ended_at: 60_000 });
}

test("a problem that the person moves to is on show in the log of its run", async () => {
  app.answers.set("logs", () => ({ result: { cursor: "later", records: [{ ts: 1, line: "error: total" }] } }));
  const panel = await live([process("web-1"), built("app-1")]);
  await panel.layOut(602, 200);
  await press(panel, "p", "j");
  expect(rows(panel)).not.toEqual([]);
  expect(sent("logs")).toMatchObject([{ since: "at-1" }]);
  await press(panel, "p");
  expect(rows(panel)).toEqual([]);
  expect(on(panel)).toContain('"error: total"');
});

test("while down is held, collie is asked only for the last problem", async () => {
  known = problems(
    [1, 2, 3].map((line) =>
      problem("a.rs", line, {
        sources: [{ target: "app", process: `app-${String(line)}`, cursor: `at-${String(line)}`, ended_at: 60_000 }],
      }),
    ),
  );
  app.answers.set("logs", () => ({ result: { cursor: "later", records: [] } }));
  const panel = await live([process("web-1"), built("app-1"), built("app-2"), built("app-3")]);
  await press(panel, "p");
  const before = sent("follow").length;
  for (let row = 0; row < 3; row += 1) {
    await panel.press("down");
    await pass(50);
  }
  await pass(1000);
  expect(sent("follow").slice(before)).toMatchObject([{ logs: ["app-3"] }]);
  expect(sent("logs")).toMatchObject([{ since: "at-3" }]);
});

test("a run or a record that collie no longer has says so", async () => {
  app.answers.set("logs", () => ({ error: { code: "error", message: "no such record" } }));
  const panel = await live([process("web-1"), built("app-1")]);
  await press(panel, "p", "j");
  expect(sent("logs")).toHaveLength(1);
  expect(on(panel)).toContain("log no longer kept");
  const other = await live();
  expect(on(other)).not.toContain("log no longer kept");
  await press(other, "p", "j");
  expect(on(other)).toContain("log no longer kept");
  expect(sent("logs")).toHaveLength(1);
});

test("a build under way dims the problems of its target, and of no other", async () => {
  const panel = await live([process("web-1"), process("app-2", { since: 2 })]);
  const list = () => on(panel).split('id("collie-problems-rows")')[1] ?? "";
  await press(panel, "p");
  expect(list().match(/opacity\(0\.8\)/g)).toHaveLength(2);
  await say({ processes: [process("app-2", { since: 2, state: "exited", code: 0, ended_at: 90_000 })] });
  expect(rows(panel)).toEqual(EVERY);
  expect(list()).not.toContain("opacity(0.8)");
});

/** A panel whose log shows ten of the thirty lines that were printed. */
async function printed() {
  const panel = await live([process("web-1")]);
  print(Array.from({ length: 30 }, (_, index) => ({ process: "web-1", ts: index, line: `line ${String(index)}` })));
  await pass(1000);
  await panel.layOut(602, 200);
  await pass(500);
  return panel;
}

/** What the run prints while the problems cover its log. @param {Panel} panel */
async function covered(panel) {
  await press(panel, "p");
  for (const first of [30, 34]) {
    print(Array.from({ length: 4 }, (_, index) => ({ process: "web-1", ts: first + index, line: `line ${String(first + index)}` })));
    await pass(1000);
  }
  await press(panel, "p");
}

test("a log that follows is at its end after the problems covered it", async () => {
  const panel = await printed();
  const before = panel.logOffset;
  await covered(panel);
  expect(panel.logOffset).toBe(before + 160);
  expect(on(panel)).not.toContain("G to follow");
});

test("a held log is at its place after the problems covered it", async () => {
  const panel = await printed();
  await panel.wheelTo(100);
  await covered(panel);
  expect(panel.logOffset).toBe(100);
  expect(on(panel)).toContain("G to follow");
});

test("a held log stays at its record when the oldest ones are dropped while the problems cover it", async () => {
  const lines = (/** @type {number} */ from, /** @type {number} */ count) => {
    print(Array.from({ length: count }, (_, index) => ({ process: "web-1", ts: from + index, line: `line ${String(from + index)}` })));
  };
  const panel = await live([process("web-1")]);
  lines(0, KEPT_RECORDS);
  await pass(1000);
  await panel.layOut(602, 200);
  await pass(500);
  await panel.wheelTo(2000);
  await press(panel, "p");
  for (const from of [KEPT_RECORDS, KEPT_RECORDS + 10, KEPT_RECORDS + 20]) {
    lines(from, 10);
    await pass(1000);
  }
  await press(panel, "p");
  expect(panel.logOffset).toBe(2000 - 30 * 20);
});

test("opening the view and scanning at one moment ask once, with the scan", async () => {
  known = "the database is locked";
  const panel = await live();
  known = KNOWN;
  await Promise.all([panel.press("p"), panel.press("u")]);
  await pass(1000);
  expect(asked()).toEqual(["/code/app rescan"]);
  expect(rows(panel)).toEqual(EVERY);
});

test("a refused read keeps the rows and says why, and the next one can work", async () => {
  const panel = await live();
  await press(panel, "p");
  known = "the database is locked";
  await press(panel, "u");
  expect(rows(panel)).toEqual(EVERY);
  expect(on(panel)).toContain("couldn't read the problems: the database is locked");
  known = problems([problem("b.rs", 1)]);
  await press(panel, "u");
  expect(rows(panel)).toEqual(["b.rs", "cannot find 'total' in scope"]);
  expect(on(panel)).not.toContain("database is locked");
});

test("a connection lost during a read asks again, the scan too", async () => {
  const panel = await live();
  await press(panel, "p");
  known = null;
  await press(panel, "u");
  known = problems([problem("b.rs", 1)]);
  expect(asked()).toEqual(["/code/app rescan"]);
  app.peer.drop();
  await pass(5000);
  await say({ reset: true, processes: [process("web-1")] });
  expect(asked()[1]).toBe("/code/app rescan");
  expect(rows(panel)).toEqual(["b.rs", "cannot find 'total' in scope"]);
});

test("the chosen problem stays chosen when a new answer moves it", async () => {
  const panel = await live();
  await press(panel, "p", "j", "j");
  known = problems([problem("a.rs", 1, { new: true }), ...KNOWN.items]);
  await press(panel, "u");
  expect(panel.scrollOf("problems").wanted).toBe(3);
});

test("a list that the person scrolled is not moved by a new answer, but by the next key", async () => {
  const panel = await live();
  await press(panel, "p", "j", "j");
  const scroll = panel.scrollOf("problems");
  Object.assign(scroll, { height: 20 });
  panel.draw();
  Object.assign(scroll, { y: 1000 });
  panel.draw();
  const end = scroll.y;
  for (const line of [1, 2]) {
    known = problems([...KNOWN.items, ...Array.from({ length: line }, (_, index) => problem("a.rs", index + 1, { new: true }))]);
    await press(panel, "u");
    expect(rows(panel)).toHaveLength(EVERY.length + line);
    expect(scroll.y).toBe(end);
  }
  await press(panel, "k");
  expect(scroll.y).toBeLessThan(end);
});

test("a chosen problem in view stays in view when a new answer moves it", async () => {
  const panel = await live();
  await press(panel, "p", "j", "j");
  const scroll = panel.scrollOf("problems");
  Object.assign(scroll, { height: 40 });
  await press(panel, "k", "j");
  const before = scroll.y;
  known = problems([problem("a.rs", 1, { new: true }), problem("a.rs", 2, { new: true }), ...KNOWN.items]);
  await press(panel, "u");
  expect(scroll.y).toBeGreaterThan(before);
});

test("an answer for a folder that the panel left changes nothing", async () => {
  known = problems([problem("b.rs", 1)]);
  app.given = { cwd: "/code/fix", machine: null };
  app.files.set("/code/fix/.git", "gitdir: /code/app/.git/worktrees/fix\n");
  const panel = await live();
  await press(panel, "p");
  known = null;
  app.given = { cwd: "/code/app", machine: null };
  const left = await openPanel();
  left.draw();
  await pass(2000);
  const request = app.peer.sent.find(
    (line) => line["method"] === "problems" && /** @type {{ cwd: string }} */ (line["params"]).cwd === "/code/app",
  );
  expect(request).toBeDefined();
  left.close();
  await pass(1000);
  app.peer.say({ id: request?.["id"], result: problems([problem("a.rs", 1)]) });
  await pass(1000);
  expect(app.peers).toHaveLength(1);
  expect(rows(panel)).toEqual(["b.rs", "cannot find 'total' in scope"]);
});

test("the search field stays while someone types, whatever else opens with keys", async () => {
  const panel = await live();
  await press(panel, "/");
  await panel.type("p");
  await press(panel, "p", "b", "u");
  expect(rows(panel)).toEqual([]);
  expect(panel.input("search").focused).toBe(true);
  expect(panel.input("search").text).toBe("p");
});

test("a command moves the view in every panel, but opens the editor in one", async () => {
  const one = await live();
  const two = await openPanel();
  panels.push(two);
  two.draw();
  await pass(1000);
  await command("problems");
  await pass(600);
  expect([rows(one), rows(two)]).toEqual([EVERY, EVERY]);
  await press(one, "j");
  await press(two, "j");
  await command("enter");
  await pass(1000);
  expect(app.commands).toHaveLength(1);
});
