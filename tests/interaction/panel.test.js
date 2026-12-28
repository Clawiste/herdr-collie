import { afterEach, beforeEach, expect, test } from "bun:test";
import { app, command, openPanel, pass, print } from "../support/app.js";
import { drawn } from "../support/kit.js";
import { process } from "../support/samples.js";

/** @typedef {Awaited<ReturnType<typeof openPanel>>} Panel */

const QUIET = { more: false, protocol: 1 };
const LINE = 20;

/** @type {Panel[]} */
let panels = [];

beforeEach(() => {
  app.given = { cwd: "/code/app", machine: null };
  app.checked = false;
  app.listening = true;
  app.connectTakes = 0;
  app.readTakes = 0;
  app.printed.clear();
  app.saved.clear();
  app.saved.set("columns", "[]");
  app.unsaved = "";
  app.peers.length = 0;
  app.files.clear();
  app.files.set("/state/desktop.json", '{"protocol":1,"port":4000,"token":"t1"}');
  app.files.set("/code/app/.git/HEAD", "ref: refs/heads/main\n");
});
afterEach(async () => {
  app.peer.say({ ...QUIET, cursor: "end", reset: true });
  await pass(1000);
  for (const panel of panels.splice(0)) {
    panel.close();
  }
  await pass(60_000);
});

/** @param {number} count @param {number} first @param {string} run */
function lines(count, first = 0, run = "web-1") {
  return Array.from({ length: count }, (_, index) => ({
    process: run,
    ts: first + index,
    line: `line ${String(first + index)}`,
  }));
}

/** Opens a panel whose log shows ten lines of 80 characters. */
async function open() {
  const panel = await openPanel();
  panels.push(panel);
  panel.draw();
  await pass(1000);
  return panel;
}

/** @param {Panel} panel */
async function layOut(panel) {
  await panel.layOut(602, 10 * LINE);
  await pass(500);
}

/** @param {object[]} processes @param {Parameters<typeof print>[0]} records */
async function live(processes, records = []) {
  const panel = await open();
  app.peer.say({ ...QUIET, cursor: "c1", reset: true, processes });
  await pass(1000);
  app.peer.say({ ...QUIET, cursor: "c2" });
  print(records);
  await pass(1000);
  await layOut(panel);
  return panel;
}

/** @param {Panel} panel @returns {string[]}  The log's lines that are in view. */
function inView(panel) {
  const all = [...drawn(panel.tree).matchAll(/^ *"(line \d+)"$/gm)].map(([, text = ""]) => text);
  const top = Math.round(panel.logOffset / LINE);
  return all.slice(top, top + 10);
}

/** @param {number} first */
function ten(first) {
  return Array.from({ length: 10 }, (_, index) => `line ${String(first + index)}`);
}

/** The runs that collie was last asked to send the lines of. */
function followed() {
  const asked = app.peer.sent.filter(({ method }) => method === "follow").at(-1);
  return /** @type {{ params?: { logs?: string[] } } | undefined} */ (asked)?.params?.logs;
}

test("the oldest of the panel's own runs is chosen, and its log follows the end", async () => {
  const panel = await live([process("api-2", { since: 2 }), process("web-1", { since: 1 })], lines(30));
  expect(followed()).toEqual(["web-1"]);
  expect(inView(panel)).toEqual(ten(20));
  app.peer.say({ ...QUIET, cursor: "c3", records: lines(5, 30) });
  await pass(1000);
  expect(inView(panel)).toEqual(ten(25));
});

test("a run is chosen by key and by a click, and only its log is followed", async () => {
  const panel = await live([process("web-1", { since: 1 }), process("api-2", { since: 2 })], lines(3));
  await panel.press("j");
  await pass(1000);
  expect(followed()).toEqual(["api-2"]);
  expect(drawn(panel.tree)).not.toContain('"line 2"');
  await panel.does("collie-run-web-1", "on_click", {});
  await pass(1000);
  expect(followed()).toEqual(["web-1"]);
});

test("scrolled up by the wheel, the log stays while lines come and counts them; at the end it follows again", async () => {
  const panel = await live([process("web-1")], lines(30));
  await panel.wheelTo(5 * LINE);
  expect(inView(panel)).toEqual(ten(5));
  expect(drawn(panel.tree)).toContain("↑15 (G to follow)");
  app.peer.say({ ...QUIET, cursor: "c3", records: lines(4, 30) });
  await pass(1000);
  expect(inView(panel)).toEqual(ten(5));
  expect(drawn(panel.tree)).toContain("↑19 (G to follow)");
  await panel.wheelTo(24 * LINE);
  expect(drawn(panel.tree)).not.toContain("G to follow");
  app.peer.say({ ...QUIET, cursor: "c4", records: lines(4, 34) });
  await pass(1000);
  expect(inView(panel)).toEqual(ten(28));
});

test("the keys move the log: to the top, by a page, and back to the end", async () => {
  const panel = await live([process("web-1")], lines(50));
  await panel.press("g");
  expect(inView(panel)).toEqual(ten(0));
  await panel.press("pagedown");
  expect(inView(panel)).toEqual(ten(10));
  await panel.press("pageup");
  expect(inView(panel)).toEqual(ten(0));
  await panel.press("shift-g");
  expect(inView(panel)).toEqual(ten(40));
});

test("the cursor takes the view along, a line at a time, down and up again", async () => {
  const panel = await live([process("web-1")], lines(50));
  await panel.press("g");
  await panel.does("collie-log", "on_item_click", "8:0");
  await panel.press("j");
  expect(inView(panel)).toEqual(ten(0));
  await panel.press("j");
  await panel.press("j");
  expect(inView(panel)).toEqual(ten(2));
  for (let step = 0; step < 10; step += 1) {
    await panel.press("k");
  }
  expect(inView(panel)).toEqual(ten(1));
});

test("a page down from a place between two lines puts a whole line on top", async () => {
  const panel = await live([process("web-1")], lines(50));
  await panel.press("g");
  await panel.wheelTo(2 * LINE + 7);
  await panel.press("pagedown");
  expect(inView(panel)).toEqual(ten(13));
});

test("a click on a line puts the cursor there, and from then on the keys move it", async () => {
  const panel = await live([process("web-1")], lines(30));
  await panel.wheelTo(5 * LINE);
  const marked = () => cursorOf(panel);
  expect(marked()).toBeUndefined();
  await panel.does("collie-log", "on_item_click", "8:0");
  expect(marked()).toBe("line 8");
  await panel.press("j");
  expect(marked()).toBe("line 9");
  expect(inView(panel)).toEqual(ten(5));
});

test("a view that was scrolled up stays on its lines while the log drops its oldest ones", async () => {
  const panel = await live([process("web-1")], lines(5000));
  await panel.wheelTo(3000 * LINE);
  expect(inView(panel)).toEqual(ten(3000));
  app.peer.say({ ...QUIET, cursor: "c3", records: lines(1000, 5000) });
  await pass(1000);
  expect(inView(panel)).toEqual(ten(3000));
});

test.each([
  [239.5, 12],
  [100, 5],
  [333, 16],
])("following stays through a resize to a height of %d, which shows %d whole lines", async (height, page) => {
  const panel = await live([process("web-1")], lines(50));
  await panel.layOut(602, height);
  await pass(1000);
  expect(drawn(panel.tree)).not.toContain("G to follow");
  app.peer.say({ ...QUIET, cursor: "c3", records: lines(1, 50) });
  await pass(1000);
  expect(drawn(panel.tree)).not.toContain("G to follow");
  expect(panel.logOffset).toBe((51 - page) * LINE);
});

test("only a log that is known to be empty says that there is no output yet", async () => {
  const panel = await open();
  app.peer.say({ ...QUIET, cursor: "c1", reset: true, processes: [process("new-1", { output_at: 5 })] });
  await pass(0);
  await panel.layOut(602, 10 * LINE);
  expect(drawn(panel.tree)).not.toContain("no output yet");
  await pass(1000);
  app.peer.say({ ...QUIET, cursor: "c2" });
  await pass(1000);
  expect(drawn(panel.tree)).toContain("no output yet");
  app.peer.say({ ...QUIET, cursor: "c3", records: lines(1, 0, "new-1") });
  await pass(1000);
  expect(drawn(panel.tree)).not.toContain("no output yet");
});

test("the panel that keeps the link up closes: the other one's log goes on, on one new connection", async () => {
  const first = await live([process("web-1")], lines(30));
  const second = await open();
  await layOut(second);
  expect(app.peers.length).toBe(1);
  first.close();
  await pass(2000);
  expect(app.peers.map(({ closed }) => closed)).toEqual([true, false]);
  app.peer.say({ ...QUIET, cursor: "c3", records: lines(5, 30) });
  await pass(1000);
  expect(inView(second)).toEqual(ten(25));
});

test("a scrolled-up log stays where it is when collie starts anew, on the open connection and on a new one", async () => {
  const panel = await live([process("web-1")], lines(30));
  await panel.wheelTo(5 * LINE);
  app.peer.say({ ...QUIET, cursor: "c3", reset: true, processes: [process("web-1")] });
  print(lines(4, 30));
  await pass(1000);
  expect(inView(panel)).toEqual(ten(5));
  expect(drawn(panel.tree)).toContain("↑19 (G to follow)");
  app.peer.drop();
  await pass(2000);
  expect(app.peers.length).toBe(2);
  app.peer.say({ ...QUIET, cursor: "c4", reset: true, processes: [process("web-1")] });
  print(lines(2, 34));
  await pass(1000);
  expect(inView(panel)).toEqual(ten(5));
  expect(drawn(panel.tree)).toContain("↑21 (G to follow)");
});

test("a reopened panel whose run has ended meanwhile chooses the first live one", async () => {
  const first = await live([process("web-1", { since: 1 }), process("api-2", { since: 2 })]);
  first.close();
  const ended_at = app.now;
  await pass(1000);
  const panel = await open();
  expect(followed()).toEqual(["web-1"]);
  app.peer.say({ ...QUIET, cursor: "c3", processes: [process("web-1", { since: 1, state: "exited", code: 0, ended_at })] });
  await pass(1000);
  expect(followed()).toEqual(["api-2"]);
  app.peer.say({ ...QUIET, cursor: "c4", processes: [process("api-2", { since: 2, state: "exited", code: 0, ended_at: app.now })] });
  await pass(1000);
  expect(followed()).toEqual(["api-2"]);
  expect(drawn(panel.tree)).toContain("exited (0)");
});

test("a reopened panel chooses anew when the end of collie's first answer holds only lines", async () => {
  const first = await live([process("web-1", { since: 1 }), process("api-2", { since: 2 })]);
  first.close();
  const ended = process("web-1", { since: 1, state: "exited", code: 0, ended_at: app.now });
  await pass(1000);
  await open();
  app.peer.say({ protocol: 1, more: true, cursor: "c3", processes: [ended], records: lines(2) });
  await pass(1000);
  expect(followed()).toEqual(["web-1"]);
  app.peer.say({ ...QUIET, cursor: "c4", records: lines(1, 2) });
  await pass(1000);
  expect(followed()).toEqual(["api-2"]);
});

test("a reopened panel stays on its ended run once the person scrolled in its log", async () => {
  const first = await live([process("web-1", { since: 1 }), process("api-2", { since: 2 })]);
  first.close();
  const ended = process("web-1", { since: 1, state: "exited", code: 0, ended_at: app.now });
  await pass(1000);
  const panel = await open();
  app.peer.say({ protocol: 1, more: true, cursor: "c3", processes: [ended], records: lines(30) });
  await pass(1000);
  await layOut(panel);
  await panel.wheelTo(5 * LINE);
  app.peer.say({ ...QUIET, cursor: "c4" });
  await pass(1000);
  expect(followed()).toEqual(["web-1"]);
  expect(inView(panel)).toEqual(ten(5));
});

test("a second panel stays on its run when collie forgets it", async () => {
  await live([process("web-1", { since: 1 }), process("api-2", { since: 2 })], lines(3));
  await open();
  app.peer.say({ ...QUIET, cursor: "c3", gone: ["web-1"] });
  await pass(1000);
  expect(followed()).toEqual(["web-1"]);
});

test("the chosen run comes into view, and the first of a section with the section's name", async () => {
  const yours = [process("web-1", { since: 1 }), process("api-2", { since: 2 })];
  const panel = await live(yours);
  await panel.press("j");
  expect(panel.revealed).toBe(1);
  app.peer.say({ ...QUIET, cursor: "c3", processes: [process("fix-3", { dir: "/other/x", worktree: "/other/x" })] });
  await pass(1000);
  await panel.press("k");
  expect(panel.revealed).toBe(0);
});

test("a repo is still read when the panel that keeps the link up closes meanwhile", async () => {
  const first = await live([process("web-1")]);
  const second = await open();
  app.files.set("/code/app.fix/.git", "gitdir: /code/app/.git/worktrees/fix\n");
  app.readTakes = 2000;
  app.peer.say({ ...QUIET, cursor: "c3", processes: [process("fix-2", { dir: "/code/app.fix", worktree: "/code/app.fix" })] });
  await pass(1000);
  expect(drawn(second.tree)).toContain("other projects");
  first.close();
  app.readTakes = 0;
  await pass(5000);
  expect(drawn(second.tree)).toContain("other worktrees");
});

test("a build that a reload replaces while it connects closes that connection", async () => {
  app.connectTakes = 5000;
  const panel = await open();
  expect(app.peers.length).toBe(0);
  Object.assign(globalThis, { collieSockets: new Set() });
  await pass(10_000);
  panel.close();
  app.connectTakes = 0;
  await open();
  expect(app.peers.map(({ closed }) => closed)).toEqual([true, false]);
});

test("a build that a reload has replaced does not connect again", async () => {
  const panel = await live([process("web-1")]);
  Object.assign(globalThis, { collieSockets: new Set() });
  app.peer.drop();
  await pass(60_000);
  expect(app.peers.length).toBe(1);
  panel.close();
  await open();
  expect(app.peers.length).toBe(2);
});

test("an idle panel is redrawn once a minute, for its ages", async () => {
  const panel = await live([process("web-1", { since: app.now - 600_000 })], lines(3));
  const before = panel.drawings;
  await pass(20_000);
  expect(panel.drawings).toBe(before);
  // Collie says something within every 20 s, else the connection counts as dead.
  for (let turn = 0; turn < 10; turn += 1) {
    app.peer.say({ ...QUIET, cursor: "c3" });
    await pass(19_000);
  }
  expect(panel.drawings - before).toBeGreaterThanOrEqual(3);
  expect(panel.drawings - before).toBeLessThanOrEqual(4);
});

test("a hidden panel follows no log and asks for no redraw; shown again, it catches up", async () => {
  const panel = await live([process("web-1")], lines(30));
  panel.shown = false;
  print(lines(1, 30));
  await pass(6000);
  expect(followed()).toEqual([]);
  const { asked } = panel;
  app.peer.say({ ...QUIET, cursor: "c4", processes: [process("web-1", { port: 8080 })] });
  print(lines(5, 31));
  await pass(3000);
  expect(panel.asked).toBe(asked);
  panel.shown = true;
  panel.draw();
  await pass(1000);
  expect(followed()).toEqual(["web-1"]);
  expect(drawn(panel.tree)).toContain("running :8080");
  expect(inView(panel)).toEqual(ten(26));
});

test("a command that reaches a hidden panel only chooses; shown again, the panel follows that run", async () => {
  const panel = await live([process("web-1", { since: 1 }), process("api-2", { since: 2 })], lines(30));
  panel.shown = false;
  print([...lines(1, 30), ...lines(3, 0, "api-2")]);
  await pass(6000);
  const { asked } = panel;
  await command("j");
  await pass(3000);
  expect(followed()).toEqual([]);
  expect(panel.asked).toBe(asked);
  panel.shown = true;
  panel.draw();
  await pass(1000);
  expect(followed()).toEqual(["api-2"]);
  expect(inView(panel)).toEqual(["line 0", "line 1", "line 2"]);
});

test("live updates start no program", async () => {
  await live([process("web-1")], lines(30));
  const before = app.started.length;
  for (let turn = 0; turn < 40; turn += 1) {
    app.peer.say({
      ...QUIET,
      cursor: `t${String(turn)}`,
      processes: [process(`run-${String(turn)}`, { dir: "/other/x", worktree: `/other/${String(turn)}` })],
      records: lines(20, 30 + 20 * turn),
    });
    await pass(500);
  }
  expect(app.started.length).toBe(before);
});

const STACK = "crash\nat cart.js:41\nat shop.js:7";

/** @param {Panel} panel @returns {string[]}  The texts of every row of the log. */
function rowsIn(panel) {
  const list = drawn(panel.tree).split("v_virtual_list")[1]?.split("Scrollbar(")[0] ?? "";
  return [...list.matchAll(/^ *"(.*)"$/gm)].map(([, text = ""]) => text);
}

/** @param {Panel} panel */
function cursorOf(panel) {
  return / bg\("#selected"\).*\n *"(line \d+)"/.exec(drawn(panel.tree).split("v_virtual_list")[1] ?? "")?.[1];
}

test("f opens the filter and what is typed narrows the log at once; enter leaves the input and keeps the text", async () => {
  const panel = await live([process("web-1")], lines(60));
  expect(drawn(panel.tree)).not.toContain("collie-filter");
  await panel.press("f");
  expect(panel.input("filter").focused).toBe(true);
  expect(panel.passed).toBe(false);
  await panel.type("line 5");
  expect(inView(panel)).toEqual(ten(50));
  expect(rowsIn(panel).slice(0, 2)).toEqual(["line 5", "line 50"]);
  await panel.press("enter");
  expect(panel.input("filter").focused).toBe(false);
  expect(rowsIn(panel).length).toBe(11);
  expect(drawn(panel.tree)).toContain("collie-filter");
  app.peer.say({ ...QUIET, cursor: "c3", records: [...lines(1, 60), { process: "web-1", ts: 61, line: "line 5x" }] });
  await pass(1000);
  expect(rowsIn(panel).at(-1)).toBe("line 5x");
  expect(rowsIn(panel).length).toBe(12);
});

test("keys typed into an input run no command, and go on to the input", async () => {
  const panel = await live([process("web-1", { since: 1 }), process("api-2", { since: 2 })], lines(60));
  await panel.press("/");
  const before = drawn(panel.tree);
  for (const key of ["j", "g", "c", "m", "e", "v", "f", "space", "shift-n", "[", "cmd-c", "pageup"]) {
    await panel.press(key);
    expect([key, panel.passed]).toEqual([key, true]);
  }
  expect(drawn(panel.tree)).toBe(before);
  expect(panel.input("search").focused).toBe(true);
  expect(followed()).toEqual(["web-1"]);
});

test("while the person types, the rows are made once, for the newest text", async () => {
  const panel = await live([process("web-1")], lines(60));
  await panel.press("f");
  const { drawings } = panel;
  await panel.type("line 5", 60);
  expect(panel.drawings).toBeGreaterThan(drawings);
  expect(rowsIn(panel).length).toBe(60);
  await panel.type("line 50", 39);
  expect(rowsIn(panel).length).toBe(60);
  await pass(1);
  expect(rowsIn(panel)).toEqual(["line 50"]);
});

test("enter and n right after typing act on the rows of the newest text", async () => {
  const panel = await live([process("web-1")], lines(60));
  await panel.press("f");
  await panel.type("line", 0);
  await panel.type("line 5", 0);
  await panel.press("enter");
  expect(rowsIn(panel).length).toBe(11);
  await panel.press("f");
  await panel.type("", 0);
  await panel.press("escape");
  expect(rowsIn(panel).length).toBe(60);
  await panel.press("/");
  await panel.type("line 4", 0);
  await panel.type("line 3", 0);
  await panel.press("enter");
  await panel.press("n");
  expect(panel.logOffset).toBe(39 * LINE);
  await panel.press("shift-n");
  expect(drawn(panel.tree)).toContain('"no further match"');
});

test("a panel that closes right after typing does nothing more, and the other one goes on", async () => {
  const panel = await live([process("web-1")], lines(60));
  const other = await open();
  await layOut(other);
  await panel.press("f");
  await panel.type("line 5", 0);
  const { asked } = panel;
  panel.close();
  await pass(2000);
  expect(panel.asked).toBe(asked);
  app.peer.say({ ...QUIET, cursor: "c3", records: lines(1, 60) });
  await pass(1000);
  expect(rowsIn(other).length).toBe(61);
});

test("a filter that nothing matches says so, and without it the log is back where it was", async () => {
  const panel = await live([process("web-1")], lines(60));
  await panel.wheelTo(20 * LINE);
  await panel.does("collie-open-filter", "on_click", {});
  await panel.type("k\u016f\u0148 \u72ac");
  expect(drawn(panel.tree)).toContain("nothing matches the filter");
  await panel.type("");
  expect(inView(panel)).toEqual(ten(20));
  await panel.press("escape");
  expect(drawn(panel.tree)).toContain("collie-open-filter");
});

test("a filter that leaves nothing but a mark says so too, and a mark alone after a clear is shown", async () => {
  const panel = await live([process("web-1")], lines(60));
  await panel.press("m");
  await panel.wheelTo(20 * LINE);
  await panel.press("f");
  await panel.type("nowhere");
  expect(drawn(panel.tree)).toContain("nothing matches the filter");
  await panel.type("");
  expect(inView(panel)).toEqual(ten(20));
  await panel.press("enter");
  await panel.press("c");
  await panel.press("m");
  expect(drawn(panel.tree)).not.toContain("no output since you cleared");
  expect(rowsIn(panel).join()).toMatch(/\d\d:\d\d/);
});

test("/ searches as the person types; n and N go to the hits and say when there is no further one", async () => {
  const panel = await live(
    [process("web-1")],
    [...lines(30), { process: "web-1", ts: 30, line: "\u017dlu\u0165ou\u010dk\u00fd k\u016f\u0148" }, ...lines(60, 31)],
  );
  await panel.press("/");
  await panel.type("K\u016e\u0147");
  expect(drawn(panel.tree).match(/opacity\(0\.3\)/g)?.length).toBe(1);
  await panel.press("escape");
  await panel.press("n");
  expect(panel.logOffset).toBe(30 * LINE);
  await panel.press("n");
  expect(drawn(panel.tree)).toContain('"no further match"');
  expect(panel.logOffset).toBe(30 * LINE);
  await pass(5000);
  expect(drawn(panel.tree)).not.toContain('"no further match"');
  await panel.press("g");
  await panel.press("shift-n");
  expect(panel.logOffset).toBe(30 * LINE);
});

test("the chips narrow by level and source, and count what the log has", async () => {
  const levels = /** @type {const} */ (["error", "warn", "info", "debug"]);
  const records = lines(8).map((line, index) => ({
    ...line,
    level: levels[index % 4] ?? "info",
    source: index < 4 ? /** @type {const} */ ("build") : /** @type {const} */ ("stderr"),
  }));
  const panel = await live([process("web-1")], records);
  expect(drawn(panel.tree)).toContain('"Err 2"');
  expect(drawn(panel.tree)).toContain('"Warn 2"');
  await panel.does("collie-level-warn", "on_click", {});
  expect(rowsIn(panel)).toEqual(["line 0", "line 1", "line 4", "line 5"]);
  await panel.does("collie-source-stderr", "on_click", {});
  expect(rowsIn(panel)).toEqual(["line 4", "line 5"]);
  expect(drawn(panel.tree)).toContain('"Err 2"');
  await panel.does("collie-source-stderr", "on_click", {});
  expect(rowsIn(panel)).toEqual(["line 0", "line 1", "line 4", "line 5"]);
  await panel.does("collie-source-stderr", "on_click", {});
  await panel.does("collie-level-warn", "on_click", {});
  expect(rowsIn(panel)).toEqual(["line 4", "line 5", "line 6", "line 7"]);
  await panel.does("collie-level-warn", "on_click", {});
  await panel.does("collie-all", "on_click", {});
  expect(rowsIn(panel).length).toBe(8);
});

test("each chip shows its source, or its level and worse", async () => {
  const kinds = /** @type {const} */ ([
    ["error", "build"],
    ["warn", "stdout"],
    ["info", "stderr"],
    ["debug", "stdout"],
  ]);
  const panel = await live(
    [process("web-1")],
    kinds.map(([level, source], ts) => ({ process: "web-1", ts, line: `line ${String(ts)}`, level, source })),
  );
  for (const label of ["Err 1", "Warn 1", "Info 1"]) {
    expect(drawn(panel.tree)).toContain(`"${label}"`);
  }
  await panel.does("collie-level-error", "on_click", {});
  expect(rowsIn(panel)).toEqual(["line 0"]);
  await panel.does("collie-level-info", "on_click", {});
  expect(rowsIn(panel)).toEqual(["line 0", "line 1", "line 2"]);
  await panel.does("collie-all", "on_click", {});
  await panel.does("collie-source-build", "on_click", {});
  expect(rowsIn(panel)).toEqual(["line 0"]);
  await panel.does("collie-source-stdout", "on_click", {});
  expect(rowsIn(panel)).toEqual(["line 1", "line 3"]);
});

test("a click unfolds a record and folds it again; enter does it at the cursor, e for all", async () => {
  const panel = await live([process("web-1")], [...lines(3), { process: "web-1", ts: 3, line: STACK }, ...lines(2, 4)]);
  const folded = ["line 0", "line 1", "line 2", "\u25b8", "crash", " +2 lines", "line 4", "line 5"];
  const open = ["line 0", "line 1", "line 2", "\u25be", "crash", "at cart.js:41", "at shop.js:7", "line 4", "line 5"];
  expect(rowsIn(panel)).toEqual(folded);
  await panel.does("collie-log", "on_item_click", "3:0");
  expect(rowsIn(panel)).toEqual(open);
  await panel.press("enter");
  expect(rowsIn(panel)).toEqual(folded);
  await panel.press("j");
  await panel.press("enter");
  expect(rowsIn(panel)).toEqual(folded);
  await panel.press("escape");
  await panel.press("e");
  expect(rowsIn(panel)).toEqual(open);
  await panel.press("e");
  expect(rowsIn(panel)).toEqual(folded);
});

test("a view that was scrolled up stays when a record above it is unfolded, while more drop out", async () => {
  const panel = await live([process("web-1")], [{ process: "web-1", ts: 0, line: STACK }, ...lines(4999, 1)]);
  await panel.wheelTo(3000 * LINE);
  await panel.press("e");
  expect(panel.logOffset).toBe(3002 * LINE);
  app.peer.say({ ...QUIET, cursor: "c3", records: lines(500, 5000) });
  await pass(1000);
  expect(inView(panel)).toEqual(ten(3000));
});

test("a mark stands after the newest line, and [ and ] go to it", async () => {
  const panel = await live([process("web-1")], lines(30));
  await panel.press("m");
  await panel.does("collie-mark", "on_click", {});
  expect(rowsIn(panel).filter((text) => text.startsWith("\u2691")).length).toBe(2);
  app.peer.say({ ...QUIET, cursor: "c3", records: lines(30, 30) });
  await pass(1000);
  expect(rowsIn(panel).findIndex((text) => text.startsWith("\u2691"))).toBe(30);
  await panel.press("[");
  expect(panel.logOffset).toBe(31 * LINE);
  await panel.press("[");
  expect(panel.logOffset).toBe(30 * LINE);
  await panel.press("]");
  expect(panel.logOffset).toBe(31 * LINE);
  await panel.press("]");
  expect(drawn(panel.tree)).toContain('"no further match"');
});

test("clear hides the lines in this panel only; new ones show, with the filter still on", async () => {
  const panel = await live([process("web-1")], lines(30));
  const other = await open();
  await layOut(other);
  await panel.press("f");
  await panel.type("line 3");
  await panel.press("enter");
  await panel.press("m");
  await panel.press("c");
  expect(rowsIn(panel)).toEqual([]);
  expect(drawn(panel.tree)).toContain("no output since you cleared");
  expect(rowsIn(other).length).toBe(30);
  app.peer.say({ ...QUIET, cursor: "c3", records: lines(20, 25) });
  await pass(1000);
  expect(rowsIn(panel)).toEqual(ten(30));
  expect(rowsIn(other).length).toBe(50);
  await panel.does("collie-clear", "on_click", {});
  expect(rowsIn(panel)).toEqual([]);
});

test("v opens the metadata list; a choice shows at once and holds for the next panel", async () => {
  const panel = await live([process("web-1", { pid: 48213 })], lines(2));
  await panel.press("v");
  await panel.press("k");
  await panel.press("space");
  expect(rowsIn(panel)).toEqual(["line 0", "line 1", "pid 48213"]);
  await panel.does("collie-column-level", "on_click", {});
  await panel.press("escape");
  expect(drawn(panel.tree)).not.toContain("collie-sheet");
  expect(rowsIn(panel)).toEqual(["line 0", "line 1", "I \u00b7 pid 48213"]);
  const next = await open();
  await layOut(next);
  expect(rowsIn(next)).toEqual(["line 0", "line 1", "I \u00b7 pid 48213"]);
  await panel.does("collie-metadata", "on_click", {});
  panel.passed = true;
  await panel.does("collie-sheet", "on_click", {});
  expect(drawn(panel.tree)).not.toContain("collie-sheet");
  expect(panel.passed).toBe(false);
});

test("a choice of metadata that cannot be saved still holds, and the panel says why", async () => {
  const panel = await live([process("web-1", { pid: 7 })], lines(1));
  app.unsaved = "disk full";
  await panel.press("v");
  await panel.does("collie-column-pid", "on_click", {});
  expect(rowsIn(panel)).toEqual(["line 0", "pid 7"]);
  expect(drawn(panel.tree)).toContain("couldn't save the metadata choice: disk full");
});

test("cmd-c copies the whole record under the cursor", async () => {
  const panel = await live([process("web-1")], [...lines(3), { process: "web-1", ts: 3, line: STACK }]);
  await panel.does("collie-log", "on_item_click", "1:0");
  await panel.press("cmd-c");
  expect(app.copied).toBe("line 1");
  await panel.press("j");
  await panel.press("j");
  await panel.press("cmd-c");
  expect(app.copied).toBe(STACK);
  expect(drawn(panel.tree)).toContain('"copied the record"');
});

test("a click on the count of lines below goes to the end", async () => {
  const panel = await live([process("web-1")], lines(30));
  await panel.wheelTo(5 * LINE);
  await panel.does("collie-log-end", "on_click", {});
  expect(inView(panel)).toEqual(ten(20));
  expect(drawn(panel.tree)).not.toContain("G to follow");
});

test("a scrolled-up place holds through a filter, a fold and records that drop out", async () => {
  const panel = await live([process("web-1")], lines(5000));
  await panel.does("collie-log", "on_item_click", "4995:0");
  await panel.wheelTo(3000 * LINE);
  await panel.press("f");
  await panel.type("line 30");
  expect(inView(panel)[0]).toBe("line 3000");
  app.peer.say({ ...QUIET, cursor: "c3", records: lines(1000, 5000) });
  await pass(1000);
  expect(inView(panel)[0]).toBe("line 3000");
  await panel.type("");
  expect(inView(panel)).toEqual(ten(3000));
  expect(cursorOf(panel)).toBe("line 3009");
});

/**
 * Hides the panel until it follows no log and shows it again: collie sends the log anew, with the line printed meanwhile.
 *
 * @param {Panel} panel
 * @param {number} next  The number of that line.
 * @param {"at-once" | "by-the-test"} sent  Whether the log comes by itself, or the test says it piece by piece.
 */
async function hideAndShow(panel, next, sent = "at-once") {
  panel.shown = false;
  print(lines(1, next));
  if (sent === "by-the-test") {
    app.printed.clear();
  }
  await pass(6000);
  expect(followed()).toEqual([]);
  panel.shown = true;
  panel.draw();
  await pass(1000);
  expect(followed()).toEqual(["web-1"]);
}

/** @param {Panel} panel @returns {number[]}  How many lines are above the first mark, between two, and below the last one. */
function betweenMarks(panel) {
  return rowsIn(panel)
    .join("\n")
    .split("\u2691")
    .map((part) => part.match(/^line \d+$/gm)?.length ?? 0);
}

test("collie sends the log anew: a mark stays after its line when everything is unfolded and nothing cleared", async () => {
  const panel = await live([process("web-1")], lines(6000));
  await panel.press("e");
  await panel.press("m");
  print(lines(10, 6000));
  await pass(1000);
  expect(betweenMarks(panel)).toEqual([4990, 10]);
  await hideAndShow(panel, 6010);
  expect(betweenMarks(panel)).toEqual([4989, 11]);
});

test("c and m count from the log on screen while one that collie sends anew still catches up", async () => {
  const panel = await live([process("web-1")], lines(30));
  await panel.press("m");
  await hideAndShow(panel, 30, "by-the-test");
  app.peer.say({ protocol: 1, more: true, cursor: "c5", records: lines(10) });
  await pass(1000);
  expect(betweenMarks(panel)).toEqual([30, 1]);
  await panel.press("m");
  expect(betweenMarks(panel)).toEqual([30, 1, 0]);
  app.peer.say({ ...QUIET, cursor: "c6", records: lines(23, 10) });
  await pass(1000);
  expect(betweenMarks(panel)).toEqual([30, 1, 2]);
  await hideAndShow(panel, 33, "by-the-test");
  app.peer.say({ protocol: 1, more: true, cursor: "c7", records: lines(10) });
  await pass(1000);
  await panel.press("c");
  expect(rowsIn(panel)).toEqual([]);
  app.peer.say({ ...QUIET, cursor: "c8", records: lines(26, 10) });
  await pass(1000);
  expect(rowsIn(panel)).toEqual(["line 34", "line 35"]);
});

test("collie sends the log anew: the clear, the mark and the fold are still there", async () => {
  const panel = await live([process("web-1")], [...lines(10), { process: "web-1", ts: 10, line: STACK }, ...lines(3, 11)]);
  await panel.press("c");
  print([{ process: "web-1", ts: 14, line: STACK }, ...lines(2, 15)]);
  await pass(1000);
  await panel.press("m");
  await panel.does("collie-log", "on_item_click", "14:0");
  print(lines(1, 17));
  await pass(1000);
  const before = rowsIn(panel);
  expect(before.length).toBe(8);
  await panel.press("escape");
  await command("j");
  expect(rowsIn(panel)).toEqual(before);
  await hideAndShow(panel, 18);
  expect(rowsIn(panel)).toEqual([...before, "line 18"]);
});
