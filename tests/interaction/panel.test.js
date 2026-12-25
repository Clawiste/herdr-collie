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

test("a click on a line puts the cursor there, and from then on the keys move it", async () => {
  const panel = await live([process("web-1")], lines(30));
  await panel.wheelTo(5 * LINE);
  const marked = () => / bg\("#selected"\)\n *"(line \d+)"/.exec(drawn(panel.tree))?.[1];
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

test.each([239.5, 100, 333])("following stays through a resize to a height of %d", async (height) => {
  const panel = await live([process("web-1")], lines(50));
  await panel.layOut(602, height);
  await pass(1000);
  expect(drawn(panel.tree)).not.toContain("G to follow");
  app.peer.say({ ...QUIET, cursor: "c3", records: lines(1, 50) });
  await pass(1000);
  expect(drawn(panel.tree)).not.toContain("G to follow");
  expect(panel.logOffset).toBe(51 * LINE - height);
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
