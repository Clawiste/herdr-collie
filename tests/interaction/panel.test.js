import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { app, Collie, command, openPanel, pass, print } from "../support/app.js";
import { drawn } from "../support/kit.js";
import { problem, problems, process, target } from "../support/samples.js";

/** @typedef {Awaited<ReturnType<typeof openPanel>>} Panel */

const QUIET = { more: false, protocol: 1 };
const LINE = 20;

/** @type {Panel[]} */
let panels = [];
/** @type {(() => void)[]} */
const restores = [];

beforeEach(() => {
  app.given = { cwd: "/code/app", machine: null };
  app.checked = false;
  app.listening = true;
  app.connectTakes = 0;
  app.readTakes = 0;
  app.zoom = 1;
  app.copied = "";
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
  for (const restore of restores.splice(0)) {
    restore();
  }
  app.peer.say({ ...QUIET, cursor: "end", reset: true });
  await pass(1000);
  for (const panel of panels.splice(0)) {
    panel.close();
  }
  await pass(60_000);
  app.answers.delete("problems");
  app.panes = [];
  app.focused = { space: "s-far" };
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

test("a click on a line chooses it, and from then on the keys move the choice", async () => {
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
  return / bg\("#selected"\).*\n(?: *div .*\n)? *"(line \d+)"/.exec(drawn(panel.tree).split("v_virtual_list")[1] ?? "")?.[1];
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

/** A panel that has just had its first drawing, while another one has had collie's runs for a while. @param {number} slow  How much longer it takes to find its folder's repo. */
async function openSecond(slow = 0) {
  await live([process("web-1", { since: 1 }), process("api-2", { since: 2 })], lines(60));
  const real = Reflect.get(Collie.prototype, "begin");
  const begin = spyOn(Collie.prototype, "begin").mockImplementation(
    /** @this {Collie} @param {Parameters<typeof real>} args */
    async function (...args) {
      await args[0].sleep(slow);
      await real.apply(this, args);
    },
  );
  restores.push(() => {
    begin.mockRestore();
  });
  app.started.length = 0;
  const panel = await openPanel();
  panels.push(panel);
  panel.draw();
  return panel;
}

/** What a panel started or stopped. */
function ordered() {
  return [
    ...app.started.filter(({ line }) => / (run|stop|failed) /.test(line)),
    ...app.peer.sent.filter(({ method }) => method === "stop" || method === "stop_target"),
  ];
}

test.each([
  [0, 0],
  [50, 0],
  [99, 0],
  [0, 400],
  [300, 400],
  [480, 400],
])("v pressed %i ms after the first drawing opens the metadata, also when the folder takes %i ms longer", async (after, slow) => {
  const panel = await openSecond(slow);
  await pass(after);
  await panel.press("v");
  expect(panel.passed).toBe(false);
  await pass(1000);
  expect(drawn(panel.tree)).toContain('"Metadata"');
  await panel.press("v");
  expect(drawn(panel.tree)).not.toContain('"Metadata"');
});

test("keys pressed before the panel has anything to show are done in order, each once", async () => {
  const panel = await openSecond();
  const keys = ["3", "4", "z", "z", "v", "j"];
  for (const key of keys) {
    await panel.press(key);
  }
  await pass(1000);
  const later = await openPanel();
  panels.push(later);
  later.draw();
  await pass(1000);
  expect(drawn(later.tree)).not.toBe(drawn(panel.tree));
  for (const key of keys) {
    await later.press(key);
  }
  await pass(1000);
  expect(drawn(later.tree)).toBe(drawn(panel.tree));
});

test("a key that starts or stops something does nothing before the panel has anything to show, and goes on to the app", async () => {
  const panel = await openSecond();
  for (const key of ["r", "shift-r", "shift-f", "s", "m", "c", "u", "enter", "q", "escape"]) {
    await panel.press(key);
    expect([key, panel.passed]).toEqual([key, true]);
  }
  await panel.press("z");
  await pass(5000);
  expect(ordered()).toEqual([]);
  expect(drawn(panel.tree)).not.toContain('id("collie-running-block")');
});

test("/run typed at once opens the search with the text and runs no command", async () => {
  const panel = await openSecond();
  const typed = ["r", "u", "n", "z"];
  for (const key of ["/", ...typed]) {
    await panel.press(key);
  }
  await pass(5000);
  expect(ordered()).toEqual([]);
  expect(panel.input("search").focused).toBe(true);
  expect(panel.input("search").value()).toBe(typed.join(""));
  expect(drawn(panel.tree)).toContain('id("collie-running-block")');
});

/** The first panel, which has had its first drawing. Its folder has the target "web". */
async function openFirst() {
  app.answers.set("targets", () => ({ result: { targets: [target("web")] } }));
  app.answers.set("history", () => ({ result: { runs: [] } }));
  restores.push(() => {
    app.answers.delete("targets");
    app.answers.delete("history");
  });
  const panel = await openPanel();
  panels.push(panel);
  panel.draw();
  app.started.length = 0;
  return panel;
}

/** Collie's first answer. @param {object[]} processes */
function answer(processes) {
  app.peer.say({ ...QUIET, cursor: "c1", reset: true, processes });
}

/** @param {Panel} panel @param {string[]} keys */
async function pressAll(panel, keys) {
  for (const key of keys) {
    await panel.press(key);
  }
}

const ENDED = process("web-1", { state: "exited", code: 0, ended_at: 2 });

for (const [when, run] of /** @type {const} */ ([
  ["a live run", process("web-1")],
  ["an ended run", ENDED],
])) {
  for (const [key, field] of /** @type {const} */ ([
    ["/", "search"],
    ["f", "filter"],
  ])) {
    test.each([
      [0, 0],
      [150, 0],
      [150, 1],
      [300, 0],
      [300, 2],
      [300, 3],
      [2000, 1],
    ])(
      `${key} pressed %i ms after the first drawing and %i letters before collie answers with ${when}: "run" is in the field`,
      async (after, before) => {
        const panel = await openFirst();
        await pass(after);
        await panel.press(key);
        await pressAll(panel, ["r", "u", "n"].slice(0, before));
        await pass(1000);
        answer([run]);
        await pressAll(panel, ["r", "u", "n"].slice(before));
        await pass(1000);
        expect(ordered()).toEqual([]);
        expect(panel.input(field).focused).toBe(true);
        expect(panel.input(field).value()).toBe("run");
      },
    );
  }
}

test.each([
  [150, "a live run", process("web-1")],
  [300, "a live run", process("web-1")],
  [150, "an ended run", ENDED],
  [300, "an ended run", ENDED],
])("/ pressed %i ms after the first drawing, and r once %s is on show: nothing starts", async (after, _, run) => {
  const panel = await openFirst();
  await pass(after);
  await panel.press("/");
  await pass(300);
  answer([run]);
  await pass(500);
  await panel.press("r");
  await pass(1000);
  expect(ordered()).toEqual([]);
  expect(panel.input("search").focused).toBe(true);
});

test("/ pressed after collie's runs came, but not its targets yet, waits for the target on show", async () => {
  const panel = await openFirst();
  await pass(300);
  answer([ENDED]);
  await pass(20);
  await pressAll(panel, ["/", "r"]);
  await pass(1000);
  expect(ordered()).toEqual([]);
  expect(panel.input("search").value()).toBe("r");
});

test("/ and f open at once while a run is on show, also when the connection is lost", async () => {
  const panel = await live([process("web-1")], lines(3));
  app.connectTakes = 5000;
  app.peer.drop();
  await pass(500);
  await panel.press("/");
  expect(panel.input("search").focused).toBe(true);
  await panel.press("escape");
  await panel.press("f");
  expect(panel.input("filter").focused).toBe(true);
  app.connectTakes = 0;
  await pass(10_000);
});

test("esc forgets a waiting search with its letters, and later keys work", async () => {
  const panel = await openFirst();
  await pass(300);
  await pressAll(panel, ["/", "r", "escape"]);
  await pass(100);
  answer([process("web-1")]);
  await pass(1000);
  expect(panel.input("search").focused).toBe(false);
  expect(panel.input("search").value()).toBe("");
  expect(ordered()).toEqual([]);
  await panel.press("v");
  expect(drawn(panel.tree)).toContain('"Metadata"');
});

test("enter behind a waiting search ends its text: the search is on, and what follows is no text and no command", async () => {
  const panel = await openFirst();
  await pass(300);
  await pressAll(panel, ["/", "q", "enter", "r", "enter"]);
  await pass(100);
  answer([process("web-1")]);
  await pass(1000);
  expect(ordered()).toEqual([]);
  expect(panel.input("search").focused).toBe(false);
  expect(panel.input("search").value()).toBe("q");
  await panel.press("v");
  expect(drawn(panel.tree)).toContain('"Metadata"');
});

test("a waiting search is given up when the connection fails, and nothing of it is done once collie is back", async () => {
  const panel = await openFirst();
  await pass(300);
  await pressAll(panel, ["/", "r", "enter"]);
  app.listening = false;
  app.peer.drop();
  await pass(30_000);
  app.listening = true;
  await pass(60_000);
  answer([process("web-1")]);
  await pass(1000);
  expect(drawn(panel.tree)).toContain('"web"');
  expect(ordered()).toEqual([]);
  expect(panel.input("search").focused).toBe(false);
  expect(panel.input("search").value()).toBe("");
});

test("without any run there is nothing to search: the letters that waited behind / do nothing", async () => {
  const panel = await openFirst();
  await pass(300);
  await pressAll(panel, ["/", "r", "enter"]);
  answer([]);
  await pass(1000);
  expect(drawn(panel.tree)).toContain('"web"');
  expect(ordered()).toEqual([]);
  expect(panel.input("search").focused).toBe(false);
});

test("letters behind an early 1 narrow the list of targets, and an early enter chooses none", async () => {
  const panel = await openFirst();
  app.answers.set("targets", () => ({ result: { targets: [target("web"), target("api")] } }));
  await pass(300);
  await pressAll(panel, ["1", "a", "p", "enter"]);
  answer([process("web-1")]);
  await pass(1000);
  expect(ordered()).toEqual([]);
  expect(panel.input("target").focused).toBe(true);
  expect(panel.input("target").value()).toBe("ap");
  expect(panel.input("search").value()).toBe("");
  expect(drawn(panel.tree)).toContain('"1 of 2"');
  await panel.press("enter");
  expect(drawn(panel.tree)).toMatch(/id\("collie-name"\)[^]*?"api"/);
});

test("a chord behind a waiting search is no text", async () => {
  const panel = await openFirst();
  await pass(300);
  await pressAll(panel, ["/", "cmd-c", "tab", "r"]);
  answer([process("web-1")]);
  await pass(1000);
  expect(panel.input("search").value()).toBe("r");
});

test("backspace behind a waiting search takes back its last letter", async () => {
  const panel = await openFirst();
  await pass(300);
  await pressAll(panel, ["/", "r", "x", "backspace", "u", "n"]);
  answer([process("web-1")]);
  await pass(1000);
  expect(panel.input("search").value()).toBe("run");
  expect(panel.input("search").focused).toBe(true);
  expect(ordered()).toEqual([]);
});

test("backspace takes back neither the / of a waiting search nor the key before it", async () => {
  const panel = await openFirst();
  await pressAll(panel, ["z", "/", "r", "backspace", "backspace", "backspace", "u"]);
  await pass(300);
  answer([process("web-1")]);
  await pass(1000);
  expect(panel.input("search").focused).toBe(true);
  expect(panel.input("search").value()).toBe("u");
  expect(drawn(panel.tree)).not.toContain('id("collie-running-block")');
  await panel.press("escape");
  await panel.press("z");
  expect(drawn(panel.tree)).toContain('id("collie-running-block")');
});

test("backspace behind the enter that ends a waiting search changes nothing", async () => {
  const panel = await openFirst();
  await pass(300);
  await pressAll(panel, ["/", "r", "enter", "backspace"]);
  answer([process("web-1")]);
  await pass(1000);
  expect(panel.input("search").value()).toBe("r");
  expect(panel.input("search").focused).toBe(false);
  expect(ordered()).toEqual([]);
});

test("/run typed at once in the first panel waits for collie's runs, and runs no command", async () => {
  const panel = await openPanel();
  panels.push(panel);
  panel.draw();
  app.started.length = 0;
  for (const key of ["/", "r", "u"]) {
    await panel.press(key);
    await pass(300);
  }
  await pass(1000);
  app.peer.say({ ...QUIET, cursor: "c1", reset: true, processes: [process("web-1")] });
  await pass(50);
  await panel.press("r");
  await pass(1000);
  expect(ordered()).toEqual([]);
  expect(panel.input("search").focused).toBe(true);
});

test("esc forgets a search asked for before the panel has anything to show, and later keys work", async () => {
  const panel = await openSecond(400);
  await panel.press("/");
  await panel.press("escape");
  await pass(1000);
  expect(panel.input("search").focused).toBe(false);
  await panel.press("v");
  expect(drawn(panel.tree)).toContain('"Metadata"');
});

test("esc forgets a search that waits for collie's runs, and later keys work", async () => {
  const panel = await openPanel();
  panels.push(panel);
  panel.draw();
  await panel.press("/");
  await pass(1000);
  await panel.press("escape");
  app.peer.say({ ...QUIET, cursor: "c1", reset: true, processes: [process("web-1")] });
  await pass(1000);
  expect(panel.input("search").focused).toBe(false);
  await panel.press("v");
  expect(drawn(panel.tree)).toContain('"Metadata"');
});

test("keys pressed too early do nothing once the person works in another panel", async () => {
  const panel = await openSecond(400);
  const [first] = panels;
  await panel.press("/");
  await first?.press("f");
  await pass(1000);
  expect(first?.input("filter").focused).toBe(true);
  expect(panel.input("search").focused).toBe(false);
});

test("a key pressed too early does not make its panel the one used last again", async () => {
  const panel = await openSecond(400);
  const [first] = panels;
  await panel.press("j");
  await first?.press("3");
  await pass(1000);
  await command("help");
  await pass(1000);
  expect(drawn(first?.tree)).toContain("collie-help-sheet");
  expect(drawn(panel.tree)).not.toContain("collie-help-sheet");
});

test("a panel that is hidden before it has anything to show forgets its keys", async () => {
  const panel = await openSecond(20_000);
  await panel.press("v");
  panel.shown = false;
  await pass(12_000);
  panel.shown = true;
  panel.draw();
  await pass(12_000);
  expect(drawn(panel.tree)).toContain('"web"');
  expect(drawn(panel.tree)).not.toContain('"Metadata"');
});

test("a panel that closes before it has anything to show forgets its keys", async () => {
  const panel = await openSecond(400);
  await panel.press("v");
  await pass(200);
  const act = spyOn(Collie.prototype, "act");
  restores.push(() => {
    act.mockRestore();
  });
  await panel.closeLate();
  await pass(1000);
  expect(act).not.toHaveBeenCalled();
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

test("a click unfolds a record and folds it again; enter does it for the chosen one, e for all", async () => {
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

/** @param {Panel} panel @param {number | null} y  In the window's pixels, from the top of the log's area; null when the pointer leaves it. */
async function pointAt(panel, y) {
  await (y === null
    ? panel.does("collie-log-area", "on_hover", false)
    : panel.does("collie-log-area", "on_mouse_move", { local_position: { x: 50, y } }));
  await pass(0);
}

/** @param {Panel} panel @returns {string[]}  The texts of the rows that the panel itself lights up. */
function litIn(panel) {
  const list = drawn(panel.tree).split("v_virtual_list")[1]?.split("Scrollbar(")[0] ?? "";
  return [...list.matchAll(/ bg\("#hover"\).*\n(?: +div .*\n(?: +"[\u25b8\u25be]"\n)?)* *"(.*)"$/gm)].map(([, text = ""]) => text);
}

const UNFOLDED = ["crash", "at cart.js:41", "at shop.js:7"];

/** A log whose rows 3 to 5 are one record, at 60 to 120 points. */
async function withStack() {
  const panel = await live([process("web-1")], [...lines(3), { process: "web-1", ts: 3, line: STACK }, ...lines(14, 4)]);
  await panel.press("e");
  await panel.press("g");
  await panel.press("escape");
  await pass(1000);
  return panel;
}

test.each([65, 85, 119])("the pointer on any row of a record lights up all of them: at %d points", async (y) => {
  const panel = await withStack();
  expect(litIn(panel)).toEqual([]);
  await pointAt(panel, y);
  expect(litIn(panel)).toEqual(UNFOLDED);
  await pointAt(panel, null);
  expect(litIn(panel)).toEqual([]);
});

test("a wrapped line lights up whole, a folded record on its one line", async () => {
  const wrapped = "x".repeat(200);
  const panel = await live(
    [process("web-1")],
    [{ process: "web-1", ts: 0, line: wrapped }, { process: "web-1", ts: 1, line: STACK }, ...lines(8, 2)],
  );
  await panel.press("g");
  await pointAt(panel, 25);
  expect(litIn(panel).join("")).toBe(wrapped);
  expect(litIn(panel).length).toBeGreaterThan(1);
  await pointAt(panel, 20 * litIn(panel).length + 5);
  expect(litIn(panel)).toEqual(["crash"]);
});

test("the pointer asks for a drawing only when another record is to light up", async () => {
  const panel = await withStack();
  /** @param {number} y */
  const askedAt = async (y) => {
    const before = panel.asked;
    await pointAt(panel, y);
    return panel.asked - before;
  };
  expect(await askedAt(65)).toBe(1);
  expect([await askedAt(70), await askedAt(85), await askedAt(119)]).toEqual([0, 0, 0]);
  expect(await askedAt(125)).toBe(1);
  expect(litIn(panel)).toEqual(["line 4"]);
  expect([await askedAt(130), await askedAt(139)]).toEqual([0, 0]);
  expect(await askedAt(145)).toBe(1);
  expect(litIn(panel)).toEqual(["line 5"]);
});

test("a mark lights up under the pointer, and an empty place below the last line lights up nothing", async () => {
  const panel = await live([process("web-1")], lines(3));
  await panel.press("m");
  await pointAt(panel, 65);
  expect(drawn(panel.tree).split("v_virtual_list")[1]).toMatch(/ bg\("#hover"\).*\n(?: +.*\n)*? +"\u2691 /);
  await pointAt(panel, 85);
  expect(drawn(panel.tree).split("v_virtual_list")[1]?.split("Scrollbar(")[0]).not.toContain(' bg("#hover")');
});

test("a turn of the wheel lights up at once what is under the pointer, also when nothing was", async () => {
  const panel = await withStack();
  expect(litIn(panel)).toEqual([]);
  await panel.does("collie-log-area", "on_scroll_wheel", { local_position: { x: 50, y: 85 } });
  await pass(0);
  expect(litIn(panel)).toEqual(UNFOLDED);
});

test("the wheel and a drag of the scroll bar ask for a drawing even on the same record, since the list may move after them", async () => {
  const panel = await withStack();
  await pointAt(panel, 85);
  let before = panel.asked;
  await panel.does("collie-log-area", "on_scroll_wheel", { local_position: { x: 50, y: 85 } });
  expect(panel.asked - before).toBe(1);
  await pass(1000);
  before = panel.asked;
  await panel.does("collie-log-area", "on_mouse_move", { local_position: { x: 50, y: 85 }, pressed_button: "left" });
  expect(panel.asked - before).toBe(1);
});

test("the chosen record keeps its own colour under the pointer", async () => {
  const panel = await live([process("web-1")], [...lines(3), { process: "web-1", ts: 3, line: STACK }, ...lines(14, 4)]);
  await panel.press("g");
  await panel.does("collie-log", "on_item_click", "3:0");
  await pointAt(panel, 85);
  expect(litIn(panel)).toEqual([]);
  expect(drawn(panel.tree).split(' bg("#selected")').length - 1).toBeGreaterThanOrEqual(3);
});

test("under a pointer that stands still, the record that new lines or the wheel bring there lights up", async () => {
  const panel = await live([process("web-1")], lines(20));
  await panel.press("e");
  await pointAt(panel, 185);
  expect(litIn(panel)).toEqual(["line 19"]);
  app.peer.say({ ...QUIET, cursor: "c3", records: [{ process: "web-1", ts: 20, line: STACK }] });
  await pass(1000);
  expect(litIn(panel)).toEqual(UNFOLDED);
  app.peer.say({ ...QUIET, cursor: "c4", records: lines(3, 21) });
  await pass(1000);
  expect(litIn(panel)).toEqual(["line 23"]);
  await panel.wheelTo(13 * LINE);
  expect(litIn(panel)).toEqual(UNFOLDED);
  await panel.wheelTo(5 * LINE);
  expect(litIn(panel)).toEqual(["line 14"]);
});

test("at another zoom, and in an area with a part of a line above the log, the pointer lights up what is under it", async () => {
  const panel = await withStack();
  app.zoom = 1.5;
  await panel.layOut(602 * 1.5, 207 * 1.5);
  await pass(1000);
  await panel.press("g");
  await pointAt(panel, 5 * 1.5);
  expect(litIn(panel)).toEqual([]);
  await pointAt(panel, 66 * 1.5);
  expect(litIn(panel)).toEqual(["line 2"]);
  await pointAt(panel, 68 * 1.5);
  expect(litIn(panel)).toEqual(UNFOLDED);
  await pointAt(panel, 126 * 1.5);
  expect(litIn(panel)).toEqual(UNFOLDED);
  await pointAt(panel, 128 * 1.5);
  expect(litIn(panel)).toEqual(["line 4"]);
});

test.each([
  ["a taller area", 1, 400],
  ["a lower area, as under a banner", 1, 160],
  ["another zoom", 1.5, 200],
])("with %s, nothing lights up under a pointer that stands still until it moves", async (_, zoom, height) => {
  const panel = await withStack();
  await pointAt(panel, 85);
  expect(litIn(panel)).toEqual(UNFOLDED);
  app.zoom = zoom;
  await panel.layOut(602 * zoom, height * zoom);
  await pass(1000);
  expect(litIn(panel)).toEqual([]);
  await panel.press("g");
  await pointAt(panel, 85 * zoom);
  expect(litIn(panel)).toEqual(UNFOLDED);
});

test("in a filtered log that only loses lines, the same record stays lit under the pointer", async () => {
  const errors = [
    { process: "web-1", ts: 0, line: "old\nx1\nx2" },
    ...lines(29, 1),
    { process: "web-1", ts: 30, line: STACK },
    ...lines(3, 31),
  ];
  const panel = await live(
    [process("web-1")],
    [...errors.map((record) => ({ ...record, level: /** @type {const} */ ("error") })), ...lines(4966, 34)],
  );
  await panel.press("e");
  await panel.press("f");
  await panel.type("level=error");
  await panel.press("enter");
  await panel.press("shift-g");
  await pass(1000);
  await pointAt(panel, 85);
  expect(litIn(panel)).toEqual(UNFOLDED);
  app.peer.say({ ...QUIET, cursor: "c3", records: lines(1, 5000) });
  await pass(1000);
  expect(rowsIn(panel)).not.toContain("old");
  expect(litIn(panel)).toEqual(UNFOLDED);
});

test("no record lights up behind a sheet, but one does beside the filter's field", async () => {
  const panel = await withStack();
  await pointAt(panel, 85);
  await panel.press("?");
  expect(drawn(panel.tree)).toContain("collie-help-sheet");
  expect(rowsIn(panel)).toContain("crash");
  expect(litIn(panel)).toEqual([]);
  await panel.press("escape");
  expect(litIn(panel)).toEqual(UNFOLDED);
  await panel.press("f");
  expect(litIn(panel)).toEqual(UNFOLDED);
});

/** @param {Panel} panel @param {string} name @param {unknown} what @returns {Promise<number>}  How many drawings the pointer asks for. */
async function askedBy(panel, name, what) {
  await pass(1000);
  const before = panel.asked;
  await panel.does(null, name, what);
  return panel.asked - before;
}

test("over the problems, each move of the pointer asks for one drawing", async () => {
  app.answers.set("problems", () => ({ result: problems([problem("a.js", 5), problem("b.js", 6)]) }));
  const panel = await withStack();
  await pointAt(panel, 85);
  await panel.press("p");
  await pass(1000);
  expect(drawn(panel.tree)).toContain("collie-problems-rows");
  expect([await askedBy(panel, "on_mouse_move", {}), await askedBy(panel, "on_mouse_move", {})]).toEqual([1, 1]);
});

test("over the problems, a turn of the wheel asks for a drawing at once, and for one more after the last turn has moved the list", async () => {
  app.answers.set("problems", () => ({ result: problems([problem("a.js", 5), problem("b.js", 6)]) }));
  const panel = await withStack();
  await panel.press("p");
  await pass(1000);
  const start = panel.asked;
  await panel.does(null, "on_scroll_wheel", {});
  expect(panel.asked).toBe(start + 1);
  await pass(59);
  await panel.does(null, "on_scroll_wheel", {});
  expect(panel.asked).toBe(start + 2);
  await pass(1);
  expect(panel.asked).toBe(start + 3);
  await pass(59);
  expect(panel.asked).toBe(start + 3);
  await pass(1);
  expect(panel.asked).toBe(start + 4);
  await pass(300);
  expect(panel.asked).toBe(start + 4);
});

test("the record under a still pointer lights up also when the last turn of the wheel came just before a look and moved the log after it", async () => {
  const panel = await live([process("web-1")], lines(100));
  await panel.wheelTo(5 * LINE);
  await pointAt(panel, 85);
  await pass(1000);
  const before = litIn(panel);
  expect(before).toHaveLength(1);
  const turn = async () => {
    await panel.does("collie-log-area", "on_scroll_wheel", { local_position: { x: 50, y: 85 } });
    await panel.does(null, "on_scroll_wheel", {});
  };
  await turn();
  await pass(59);
  await turn();
  await pass(1);
  panel.moveLog(8 * LINE);
  await pass(60);
  expect(litIn(panel)).toHaveLength(1);
  expect(litIn(panel)).not.toEqual(before);
});

test("over a lit log record, a turn of the wheel asks for one drawing at once and one after it", async () => {
  const panel = await withStack();
  await pointAt(panel, 85);
  await pass(1000);
  const { asked } = panel;
  await panel.does("collie-log-area", "on_scroll_wheel", { local_position: { x: 50, y: 85 } });
  await panel.does(null, "on_scroll_wheel", {});
  expect(panel.asked).toBe(asked + 1);
  await pass(300);
  expect(panel.asked).toBe(asked + 2);
});

test("over a sheet that covers a log record, a move of the pointer asks for one drawing", async () => {
  const panel = await withStack();
  await pointAt(panel, 85);
  await panel.press("?");
  expect(drawn(panel.tree)).toContain("collie-help-sheet");
  expect(await askedBy(panel, "on_mouse_move", {})).toBe(1);
  expect(await askedBy(panel, "on_scroll_wheel", {})).toBe(1);
});

test("outside the log, a move of the pointer asks for one drawing, and so does its leaving the panel", async () => {
  const panel = await withStack();
  await pointAt(panel, 85);
  await pointAt(panel, null);
  expect(await askedBy(panel, "on_mouse_move", {})).toBe(1);
  expect(await askedBy(panel, "on_hover", false)).toBe(1);
});

test.each([
  ["without a panel", "t2"],
  ["with another panel", "t3"],
])("back from a tab %s, no record is lit and a move of the pointer asks for one drawing", async (_, other) => {
  app.panes = [
    { mod: "collie", pane: "p1", tab: "t1", focused: true },
    { mod: "collie", pane: "p3", tab: "t3", focused: false },
  ];
  app.focused = { space: "s-far", tab: "t1" };
  const panel = await withStack();
  await pointAt(panel, 85);
  await pass(1000);
  expect(litIn(panel)).toEqual(UNFOLDED);
  app.focused = { space: "s-far", tab: other };
  panel.shown = false;
  await pass(600);
  app.focused = { space: "s-far", tab: "t1" };
  panel.shown = true;
  panel.draw();
  expect(litIn(panel)).toEqual([]);
  expect(await askedBy(panel, "on_mouse_move", {})).toBe(1);
});

test.each([
  ["a move of the pointer", "on_mouse_move", {}],
  ["a turn of the wheel", "on_scroll_wheel", {}],
  ["the pointer's leaving", "on_hover", false],
])("before the panel has anything to show, %s asks for one drawing, and a key that waits is done once", async (_, name, what) => {
  const panel = await openSecond(400);
  await panel.press("v");
  const { asked } = panel;
  await panel.does(null, name, what);
  expect(panel.asked).toBe(asked + 1);
  await pass(1000);
  expect(drawn(panel.tree)).toContain('"Metadata"');
  await panel.press("v");
  expect(drawn(panel.tree)).not.toContain('"Metadata"');
});

test("while a log record is lit, a move of the pointer over the panel asks for no drawing of its own", async () => {
  const panel = await withStack();
  await pointAt(panel, 85);
  expect(litIn(panel)).toEqual(UNFOLDED);
  expect(await askedBy(panel, "on_mouse_move", {})).toBe(0);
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

test("cmd-c copies the whole chosen record", async () => {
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

test("a clicked record stays chosen however far the wheel goes, and cmd-c copies it", async () => {
  const panel = await live([process("web-1")], lines(200));
  await panel.wheelTo(100 * LINE);
  await panel.does("collie-log", "on_item_click", "105:0");
  for (const top of [10, 160]) {
    await panel.wheelTo(top * LINE);
    expect(inView(panel)).toEqual(ten(top));
    expect(cursorOf(panel)).toBe("line 105");
    app.copied = "";
    await panel.press("cmd-c");
    expect(app.copied).toBe("line 105");
  }
  await panel.wheelTo(100 * LINE);
  expect(inView(panel)).toContain("line 105");
  expect(cursorOf(panel)).toBe("line 105");
});

test("in a fresh log nothing is chosen: cmd-c copies nothing and says so, also over a record under the pointer, and enter does nothing", async () => {
  const panel = await live([process("web-1")], [...lines(3), { process: "web-1", ts: 3, line: STACK }]);
  app.copied = "what was there";
  await panel.press("tab");
  await pointAt(panel, 5);
  const before = rowsIn(panel);
  await panel.press("enter");
  await panel.press("cmd-c");
  expect(rowsIn(panel)).toEqual(before);
  expect(drawn(panel.tree).split("v_virtual_list")[1]).not.toContain('bg("#selected")');
  expect(app.copied).toBe("what was there");
  expect(drawn(panel.tree)).toContain('"nothing to copy"');
});

test("new lines do not move the choice while the log follows", async () => {
  const panel = await live([process("web-1")], lines(30));
  await panel.press("tab");
  await panel.press("k");
  expect(cursorOf(panel)).toBe("line 29");
  app.peer.say({ ...QUIET, cursor: "c3", records: lines(30, 30) });
  await pass(1000);
  expect(inView(panel)).toEqual(ten(50));
  expect(cursorOf(panel)).toBe("line 29");
});

test("a chosen record that a filter hides is not lit nor copied, and is chosen again without the filter", async () => {
  const panel = await live([process("web-1")], lines(60));
  await panel.wheelTo(20 * LINE);
  await panel.does("collie-log", "on_item_click", "24:0");
  await panel.press("f");
  await panel.type("line 5");
  await panel.press("enter");
  expect(cursorOf(panel)).toBeUndefined();
  await panel.press("cmd-c");
  expect(app.copied).toBe("");
  expect(drawn(panel.tree)).toContain('"nothing to copy"');
  await panel.press("f");
  await panel.type("");
  await panel.press("enter");
  expect(cursorOf(panel)).toBe("line 24");
  await panel.press("cmd-c");
  expect(app.copied).toBe("line 24");
});

test("the choice outlives the problems and a move to the lists, and cmd-c copies it from there", async () => {
  const panel = await live([process("web-1")], lines(30));
  await panel.does("collie-log", "on_item_click", "24:0");
  await panel.press("p");
  await panel.press("cmd-c");
  expect(app.copied).toBe("");
  await panel.press("p");
  await panel.press("escape");
  expect(cursorOf(panel)).toBe("line 24");
  await panel.press("cmd-c");
  expect(app.copied).toBe("line 24");
});

test("enter folds a chosen record that is out of view, and brings it there", async () => {
  const panel = await live([process("web-1")], [...lines(3), { process: "web-1", ts: 3, line: STACK }, ...lines(60, 4)]);
  await panel.press("g");
  await panel.does("collie-log", "on_item_click", "3:0");
  expect(rowsIn(panel)).toContain("at shop.js:7");
  await panel.wheelTo(40 * LINE);
  await panel.press("enter");
  expect(rowsIn(panel)).not.toContain("at shop.js:7");
  expect(panel.logOffset).toBe(3 * LINE);
});

/** The gap before a character of a row in view, in the log's area. @param {number} row @param {number} column */
function gap(row, column) {
  return { x: 28 + column * 7, y: row * LINE + LINE / 2 };
}

/** @param {Panel} panel @param {{ x: number, y: number }} at */
async function pressAt(panel, at) {
  await panel.does("collie-log-area", "on_mouse_down", { button: "left", local_position: at });
}

/** @param {Panel} panel @param {{ x: number, y: number }} at @param {string} [button]  "" once it was let go outside the window. */
async function dragTo(panel, at, button = "left") {
  await panel.does("collie-log-area", "on_window_mouse_move", { local_position: at, pressed_button: button });
  await pass(0);
}

/** @param {Panel} panel */
async function letGo(panel) {
  await panel.does("collie-log-area", "on_window_mouse_up", { button: "left" });
  await pass(0);
}

/** @param {Panel} panel @param {{ x: number, y: number }} from @param {{ x: number, y: number }} to */
async function drag(panel, from, to) {
  await pressAt(panel, from);
  await dragTo(panel, to);
  await letGo(panel);
}

/** What `cmd-c` puts on the clipboard, "" for nothing. @param {Panel} panel */
async function copiedFrom(panel) {
  app.copied = "";
  await panel.press("cmd-c");
  return app.copied;
}

/** How many rows of the log show a selection. @param {Panel} panel */
function markedIn(panel) {
  return drawn(panel.tree).split("opacity(0.35)").length - 1;
}

test("dragging in the log selects text: letting go copies nothing, cmd-c does, and the wheel, new lines and cmd-c keep it", async () => {
  const panel = await live([process("web-1")], lines(30));
  await panel.press("tab");
  await panel.press("escape");
  await pressAt(panel, gap(2, 5));
  await dragTo(panel, gap(3, 4));
  expect(markedIn(panel)).toBe(2);
  await letGo(panel);
  expect(app.copied).toBe("");
  expect(await copiedFrom(panel)).toBe("22\nline");
  expect(drawn(panel.tree)).toContain('"copied the selection"');
  await panel.wheelTo(0);
  app.peer.say({ ...QUIET, cursor: "c3", records: lines(5, 30) });
  await pass(1000);
  expect(await copiedFrom(panel)).toBe("22\nline");
});

test("a drag at the end of the log holds its place, and G follows again and ends the selection", async () => {
  const panel = await live([process("web-1")], lines(30));
  await pressAt(panel, gap(9, 0));
  await dragTo(panel, gap(9, 4));
  app.peer.say({ ...QUIET, cursor: "c3", records: lines(5, 30) });
  await pass(1000);
  expect(inView(panel)).toEqual(ten(20));
  await letGo(panel);
  expect(await copiedFrom(panel)).toBe("line");
  await panel.press("shift-g");
  expect(inView(panel)).toEqual(ten(25));
  expect(markedIn(panel)).toBe(0);
  expect(await copiedFrom(panel)).toBe("");
});

test("a drag takes the choice off, and the next click ends the selection and chooses again", async () => {
  const panel = await live([process("web-1")], lines(30));
  await panel.does("collie-log", "on_item_click", "24:0");
  expect(cursorOf(panel)).toBe("line 24");
  await drag(panel, gap(1, 0), gap(1, 4));
  await panel.does("collie-log", "on_item_click", "21:0");
  expect(cursorOf(panel)).toBeUndefined();
  expect(await copiedFrom(panel)).toBe("line");
  await pressAt(panel, gap(3, 2));
  await letGo(panel);
  expect(markedIn(panel)).toBe(0);
  await panel.does("collie-log", "on_item_click", "23:0");
  expect(cursorOf(panel)).toBe("line 23");
  expect(await copiedFrom(panel)).toBe("line 23");
});

test.each(["the release", "the click"])("a drag inside a long record does not fold it when %s comes first, a click does", async (first) => {
  const panel = await withStack();
  await panel.press("e");
  await panel.does("collie-log", "on_item_click", "3:0");
  await pressAt(panel, gap(3, 1));
  await dragTo(panel, gap(4, 2));
  if (first === "the release") {
    await letGo(panel);
  }
  await panel.does("collie-log", "on_item_click", "3:0");
  await letGo(panel);
  expect(rowsIn(panel)).toContain("at shop.js:7");
  expect(await copiedFrom(panel)).toBe("rash\nat");
  await pressAt(panel, gap(3, 1));
  await dragTo(panel, { x: gap(3, 1).x + 2, y: gap(3, 1).y });
  await letGo(panel);
  await panel.does("collie-log", "on_item_click", "3:0");
  expect(rowsIn(panel)).not.toContain("at shop.js:7");
});

test("a selection in the log ends with a filter, another width and a fold", async () => {
  const panel = await withStack();
  /** @type {(() => Promise<void>)[]} */
  const changes = [
    async () => {
      await panel.press("f");
      await panel.type("line");
      await panel.press("escape");
    },
    () => panel.layOut(400, 200),
    () => panel.press("e"),
  ];
  for (const change of changes) {
    await panel.press("g");
    await drag(panel, gap(0, 0), gap(0, 4));
    expect(await copiedFrom(panel)).toBe("line");
    await change();
    await pass(1000);
    expect(markedIn(panel)).toBe(0);
    expect(await copiedFrom(panel)).toBe("");
  }
});

test("with a zoom, a drag selects the same text", async () => {
  const panel = await live([process("web-1")], lines(30));
  app.zoom = 1.5;
  await panel.layOut(602 * 1.5, 200 * 1.5);
  await panel.does("collie-log-sample", "on_size_change", { width: 700 * 1.5, height: 18 * 1.5 });
  await pass(1000);
  const [from, to] = [gap(2, 5), gap(3, 4)].map(({ x, y }) => ({ x: x * 1.5, y: y * 1.5 }));
  await drag(panel, from ?? gap(0, 0), to ?? gap(0, 0));
  expect(await copiedFrom(panel)).toBe("22\nline");
});

test("a press beside the text, where the scroll bar is, starts no selection and keeps the one there is", async () => {
  const panel = await live([process("web-1")], lines(30));
  await drag(panel, { x: 590, y: 50 }, gap(3, 4));
  expect(markedIn(panel)).toBe(0);
  await drag(panel, gap(2, 0), gap(2, 4));
  await drag(panel, { x: 590, y: 50 }, { x: 590, y: 90 });
  expect(await copiedFrom(panel)).toBe("line");
});

test("past the edge the log scrolls on while the button is down, and stops with a release outside the window", async () => {
  const panel = await live([process("web-1")], lines(200));
  await panel.wheelTo(100 * LINE);
  await pressAt(panel, gap(5, 0));
  await dragTo(panel, { x: 28, y: -30 });
  await pass(1000);
  const top = panel.logOffset;
  expect(top).toBeLessThan(95 * LINE);
  await dragTo(panel, gap(5, 0));
  await pass(200);
  const back = panel.logOffset;
  await pass(1000);
  expect(panel.logOffset).toBe(back);
  await dragTo(panel, { x: 28, y: 230 });
  await pass(500);
  expect(panel.logOffset).toBeGreaterThan(back);
  await dragTo(panel, gap(0, 0), "");
  const end = panel.logOffset;
  const { asked } = panel;
  await pass(1000);
  expect([panel.logOffset, panel.asked]).toEqual([end, asked]);
  await dragTo(panel, gap(0, 0));
  expect(await copiedFrom(panel)).toStartWith(`line ${String(end / LINE + 9)}\n`);
});

test("a panel that closes while its log scrolls past the edge asks for no more drawings", async () => {
  const panel = await live([process("web-1")], lines(200));
  await pressAt(panel, gap(5, 0));
  await dragTo(panel, { x: 28, y: -30 });
  await pass(200);
  await panel.closeLate();
  const { asked } = panel;
  await pass(1000);
  expect(panel.asked).toBe(asked);
});

test("while text is dragged no record lights up under the pointer", async () => {
  const panel = await withStack();
  await pressAt(panel, gap(3, 1));
  await dragTo(panel, gap(4, 2));
  await pointAt(panel, 85);
  expect(litIn(panel)).toEqual([]);
  await letGo(panel);
  expect(litIn(panel)).toEqual(UNFOLDED);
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
  expect(cursorOf(panel)).toBe("line 4995");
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

test("a chosen record stays chosen after a reconnect that numbers the records anew, and cmd-c copies that one", async () => {
  const panel = await live([process("web-1")], lines(6000));
  await panel.press("tab");
  await panel.press("k");
  expect(cursorOf(panel)).toBe("line 5999");
  panel.shown = false;
  print(lines(3, 6000));
  await pass(6000);
  expect(followed()).toEqual([]);
  app.peer.drop();
  await pass(2000);
  panel.shown = true;
  panel.draw();
  await pass(2000);
  expect(app.peers.length).toBe(2);
  app.peer.say({ ...QUIET, cursor: "c3", reset: true, processes: [process("web-1")] });
  await pass(1000);
  expect(inView(panel)).toEqual(ten(5993));
  expect(cursorOf(panel)).toBe("line 5999");
  await panel.press("cmd-c");
  expect(app.copied).toBe("line 5999");
});
