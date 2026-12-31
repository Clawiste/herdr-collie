import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { app, Collie, collieThere, command, globalKey, openPanel, pass, print } from "../support/app.js";
import { drawn } from "../support/kit.js";
import { choice, problem, problems, process, target } from "../support/samples.js";

/** @typedef {Awaited<ReturnType<typeof openPanel>>} Panel */

const QUIET = { more: false, protocol: 1 };
const APP = "/code/app";
const OTHER = "/code/other";
const THIRD = "/code/third";
const RUNS = [
  process("web-1", { since: 3 }),
  process("api-1", { dir: OTHER, worktree: OTHER, since: 2 }),
  process("doc-1", { dir: THIRD, worktree: THIRD, since: 1 }),
];
const HELD = {
  code: 1,
  stderr: '{"error":{"code":"held","message":"web is held by claude:12 (reviewer); pass --take to take it over"}}',
};
const DOCKED = { id: "collie", type: "block", content: { mod: "collie", props: { bare: true } } };

/** @type {Panel[]} */
const panels = [];

/** @param {{ child?: string, hidden?: boolean }} [column] */
function layout({ child = "collie", hidden = false } = {}) {
  return {
    id: "sheet",
    type: "row",
    children: [
      { id: "main", type: "block" },
      {
        id: "panel",
        type: "column",
        hidden,
        children: [
          {
            id: "panel-body",
            type: "stack",
            active: child,
            children: [{ id: "files", type: "block", content: { mod: "files", props: { bare: true } } }, DOCKED],
          },
        ],
      },
    ],
  };
}

/** @param {string} folder  Of the pane that the person goes to. */
function goTo(folder) {
  app.focused = { space: "s-here", pane: "p1", cwd: folder };
  app.panes = [{ mod: null, pane: "p1", tab: "t1", focused: true, cwd: folder }];
}

beforeEach(() => {
  goTo(APP);
  app.given = { bare: true };
  app.layout = layout();
  app.files.set("/state/desktop.json", '{"protocol":1,"port":4000,"token":"t1"}');
  for (const folder of [APP, OTHER, THIRD]) {
    app.files.set(`${folder}/.git/HEAD`, "ref: refs/heads/main\n");
  }
  app.listening = true;
  app.connectTakes = 0;
  app.draws = true;
  app.answers.set("targets", ({ cwd }) => ({ result: { targets: [target(`of-${String(cwd).slice(6)}`, { dir: String(cwd) })] } }));
  app.answers.set("history", () => ({ result: { runs: [] } }));
});
afterEach(async () => {
  app.layout = layout();
  for (const panel of panels) {
    panel.shown = true;
    panel.draw();
  }
  await pass(1500);
  app.peer.say({ ...QUIET, cursor: "end", reset: true });
  await pass(1000);
  for (const panel of [...panels.splice(0), ...app.overlays.splice(0)]) {
    panel.close();
  }
  await pass(10_000);
  for (const kept of [app.answers, app.programs, app.files, app.shared, app.saved, app.printed]) {
    kept.clear();
  }
  for (const list of [app.started, app.messages, app.peers, app.commands, app.panes]) {
    list.length = 0;
  }
  app.layout = {};
  app.focused = { space: "s-far" };
});

async function openLive() {
  const panel = await openPanel();
  panels.push(panel);
  panel.draw();
  await pass(1500);
  app.peer.say({ ...QUIET, cursor: "c1", reset: true, processes: RUNS });
  await pass(1000);
  return panel;
}

/** @param {Panel} panel */
function text(panel) {
  return drawn(panel.tree);
}

/** The runs that the panel lists as those of its own folder. @param {Panel} panel */
function yours(panel) {
  const [, own = ""] = /"yours"([^]*?)"other projects"/.exec(text(panel)) ?? [];
  return own.match(/(?<=")(web|api|doc)(?=")/g) ?? [];
}

/** The folders whose targets collie was asked for, in order. */
function asked() {
  return app.peers
    .flatMap(({ sent }) => sent)
    .filter(({ method }) => method === "targets")
    .map(({ params }) => /** @type {{ cwd: string }} */ (params).cwd);
}

function connections() {
  return app.peers.filter((peer) => !peer.closed).length;
}

/** What the layout does not show any more, once collie has news to draw. @param {Panel} panel @param {Parameters<typeof layout>[0]} column */
async function hide(panel, column) {
  app.layout = layout(column);
  panel.shown = false;
  app.peer.say({ ...QUIET, cursor: "c2", processes: [process("web-1", { since: 3, port: 80 })] });
  await pass(2000);
}

/** @param {Panel} panel */
function show(panel) {
  app.layout = layout();
  panel.shown = true;
  panel.draw();
}

/** The runs that collie was asked to stop over the port. */
function stops() {
  return app.peers
    .flatMap(({ sent }) => sent)
    .filter(({ method }) => method === "stop")
    .map(({ params }) => /** @type {{ target: string }} */ (params).target);
}

/** What a global key had collie do. */
function deeds() {
  return app.started.flatMap(({ line }) => /--json ((?:run|stop) .*)$/.exec(line)?.[1] ?? []);
}

/** Has `collie run web` go on until the test ends it. */
function slowRun() {
  /** @type {((printout: { code: number, stdout?: string, stderr?: string }) => void)[]} */
  const ends = [];
  app.programs.set("run web", () => new Promise((resolve) => void ends.push(resolve)));
  return ends;
}

test("the docked panel is in the focused pane's folder, and goes along to another pane's over the same connection", async () => {
  const panel = await openLive();
  expect(yours(panel)).toEqual(["web"]);
  const { length } = app.peers;
  goTo(OTHER);
  await pass(1000);
  expect(yours(panel)).toEqual(["api"]);
  await panel.press("1");
  expect(text(panel)).toContain('"of-other"');
  expect(app.peers.length).toBe(length);
});

test("the first drawing in another folder has nothing of the old one under the new name", async () => {
  const panel = await openLive();
  expect(text(panel)).toContain('"web"');
  goTo(OTHER);
  panel.draw();
  expect(text(panel)).toContain('"other"');
  expect(text(panel)).not.toContain('"web"');
  expect(yours(panel)).toEqual([]);
});

test("quick switching asks collie once, for the folder where it ends", async () => {
  const panel = await openLive();
  const before = asked().length;
  for (const folder of [OTHER, THIRD, OTHER, THIRD]) {
    goTo(folder);
    panel.draw();
    await pass(50);
  }
  await pass(2000);
  expect(asked().slice(before)).toEqual([THIRD]);
});

test("an answer that comes after the switch changes nothing in the new folder, and is there on the way back", async () => {
  const panel = await openLive();
  app.answers.set("targets", ({ cwd }) => (cwd === OTHER ? null : { result: { targets: [target("of-third", { dir: THIRD })] } }));
  goTo(OTHER);
  await pass(1000);
  const question = app.peer.sent.filter(({ method }) => method === "targets").at(-1);
  goTo(THIRD);
  await pass(1000);
  app.peer.say({ id: question?.["id"], result: { targets: [target("late", { dir: OTHER })] } });
  await pass(1000);
  await panel.press("1");
  expect(text(panel)).toContain('"of-third"');
  expect(text(panel)).not.toContain('"late"');
  await panel.press("escape");
  goTo(OTHER);
  await pass(1000);
  await panel.press("1");
  expect(text(panel)).toContain('"late"');
});

test("a pin that collie stores after the switch shows its star on the way back, before collie says a word", async () => {
  app.answers.set("targets", ({ cwd }) => ({ result: { targets: [target("web", { dir: String(cwd), pinned: false })] } }));
  app.answers.set("pin.set", () => null);
  const panel = await openLive();
  await panel.press("shift-p");
  await pass(600);
  const question = app.peer.sent.filter(({ method }) => method === "pin.set").at(-1);
  goTo(OTHER);
  await pass(1000);
  app.peer.say({ id: question?.["id"], result: { target: "web", pinned: true } });
  await pass(1000);
  app.answers.set("targets", () => null);
  goTo(APP);
  await pass(1000);
  expect(text(panel)).toMatch(/id\("collie-name"\)[^]*?"\u2605"[^]*?"web"/);
});

test("a pin that collie stores after the switch shows its star in the folder on show, which lists the same target", async () => {
  app.answers.set("targets", () => ({ result: { targets: [target("web", { dir: APP, pinned: false })] } }));
  app.answers.set("pin.set", () => null);
  const panel = await openLive();
  await panel.press("shift-p");
  await pass(600);
  const question = app.peer.sent.filter(({ method }) => method === "pin.set").at(-1);
  goTo(`${APP}/sub`);
  await pass(1000);
  expect(text(panel)).toMatch(/id\("collie-name"\)[^]*?"\u2606"[^]*?"web"/);
  app.peer.say({ id: question?.["id"], result: { target: "web", pinned: true } });
  await pass(1000);
  expect(text(panel)).toMatch(/id\("collie-name"\)[^]*?"\u2605"[^]*?"web"/);
});

test("a simulator choice that collie stores after the switch shows in the folder on show and on the way back", async () => {
  app.answers.set("targets", () => ({ result: { targets: [target("web", { dir: APP, sim: choice() })] } }));
  app.answers.set("sim.set", () => null);
  const panel = await openLive();
  await panel.press("h");
  await pass(600);
  const question = app.peer.sent.filter(({ method }) => method === "sim.set").at(-1);
  goTo(`${APP}/sub`);
  await pass(1000);
  expect(text(panel)).toContain('"Head off"');
  app.peer.say({ id: question?.["id"], result: { target: "web", sim: choice({ head: true }) } });
  await pass(1000);
  expect(text(panel)).toContain('"Head on"');
  app.answers.set("targets", () => null);
  goTo(APP);
  await pass(1000);
  expect(text(panel)).toContain('"Head on"');
});

test("each folder has its own search, and a return shows it and the last answers before collie says a word", async () => {
  const panel = await openLive();
  await panel.press("/");
  await panel.type("cart");
  await panel.press("enter");
  goTo(OTHER);
  await pass(1500);
  expect(panel.input("search").value()).toBe("");
  app.answers.set("targets", () => null);
  goTo(APP);
  await pass(1000);
  expect(panel.input("search").value()).toBe("cart");
  await panel.press("1");
  expect(text(panel)).toContain('"of-app"');
});

test("the open list of targets stays on its folder, and enter shows a target of that one", async () => {
  const panel = await openLive();
  await panel.press("1");
  await panel.type("of");
  goTo(OTHER);
  await pass(1000);
  expect(text(panel)).toContain('"1 of 1"');
  expect(text(panel)).toContain('"of-app"');
  await panel.press("enter");
  await pass(1000);
  expect(yours(panel)).toEqual(["api"]);
  expect(text(panel)).not.toContain('"of-app"');
  goTo(APP);
  await pass(1000);
  expect(text(panel)).toMatch(/id\("collie-name"\)[^]*?"of-app"/);
});

test("back in a folder, the target chosen there last goes before a pin; a folder seen for the first time shows its first pin", async () => {
  app.answers.set("targets", ({ cwd }) => {
    const dir = String(cwd);
    return { result: { targets: [target("first", { dir, pinned: false }), target("star", { dir, pinned: true })] } };
  });
  const panel = await openLive();
  await panel.press("1");
  await panel.type("first");
  await panel.press("enter");
  goTo(THIRD);
  app.peer.say({
    ...QUIET,
    cursor: "c3",
    processes: [process("doc-1", { dir: THIRD, worktree: THIRD, state: "exited", code: 0, ended_at: 9 })],
  });
  await pass(1500);
  expect(text(panel)).toMatch(/id\("collie-name"\)[^]*?"\u2605"[^]*?"star"/);
  goTo(APP);
  await pass(1500);
  expect(text(panel)).toMatch(/id\("collie-name"\)[^]*?"\u2606"[^]*?"first"/);
});

test("a shell that moves takes no search away that is being typed", async () => {
  const panel = await openLive();
  await panel.press("/");
  await panel.type("ca");
  goTo(OTHER);
  await pass(1000);
  await panel.type("cart");
  expect(panel.input("search").value()).toBe("cart");
  expect(yours(panel)).toEqual(["web"]);
  await panel.press("enter");
  await pass(1000);
  expect(yours(panel)).toEqual(["api"]);
});

test("a key pressed right after the way to another folder waits for that folder, and is forgotten on the way to the next one", async () => {
  const panel = await openLive();
  goTo(OTHER);
  panel.draw();
  await panel.press("v");
  goTo(THIRD);
  panel.draw();
  await pass(1500);
  expect(yours(panel)).toEqual(["doc"]);
  expect(text(panel)).not.toContain('"Metadata"');
  goTo(OTHER);
  panel.draw();
  await panel.press("v");
  await pass(1500);
  expect(yours(panel)).toEqual(["api"]);
  expect(text(panel)).toContain('"Metadata"');
});

test("a search that waits for collie's first answer is forgotten on the way to another folder", async () => {
  const panel = await openPanel();
  panels.push(panel);
  panel.draw();
  await pass(1500);
  await panel.press("/");
  await panel.press("r");
  goTo(OTHER);
  panel.draw();
  await pass(1500);
  app.peer.say({ ...QUIET, cursor: "c1", reset: true, processes: RUNS });
  await pass(1000);
  expect(yours(panel)).toEqual(["api"]);
  expect(panel.input("search").focused).toBe(false);
  expect(panel.input("search").value()).toBe("");
  await panel.press("v");
  expect(text(panel)).toContain('"Metadata"');
});

test("a search that waits for collie's first answer is forgotten on the way to the same folder on another machine", async () => {
  const { spaces } = app;
  app.spaces = [...spaces, { id: "s-loft", machine: "loft", folder: APP, tabs: [] }];
  app.files.set(`loft:${APP}/.git/HEAD`, "ref: refs/heads/main\n");
  const there = collieThere();
  await there.say({ reset: true, processes: RUNS });
  app.programs.set("--json targets", () => ({ code: 0, stdout: JSON.stringify({ targets: [target("web")] }) }));
  app.programs.set("--json history", () => ({ code: 0, stdout: '{"runs":[]}' }));
  app.programs.set("--json problems", () => ({ code: 0, stdout: JSON.stringify(problems([])) }));
  const panel = await openPanel();
  panels.push(panel);
  panel.draw();
  await pass(1500);
  await panel.press("/");
  await panel.press("r");
  app.focused = { ...app.focused, space: "s-loft" };
  panel.draw();
  await pass(2500);
  expect(text(panel)).toContain('"loft · app"');
  expect(yours(panel)).toEqual(["web"]);
  expect(panel.input("search").focused).toBe(false);
  expect(panel.input("search").value()).toBe("");
  expect(app.started.filter(({ line }) => line.includes("--json run"))).toEqual([]);
  await panel.press("v");
  expect(text(panel)).toContain('"Metadata"');
  await there.say({ reset: true });
  app.spaces = spaces;
});

test.each([0, 3000])("a docked panel that goes off screen before it has anything to show forgets its keys (%i ms)", async (slow) => {
  const panel = await openLive();
  const real = Reflect.get(Collie.prototype, "begin");
  const begin = spyOn(Collie.prototype, "begin").mockImplementation(
    /** @this {Collie} @param {Parameters<typeof real>} args */
    async function (...args) {
      await args[0].sleep(slow);
      await real.apply(this, args);
    },
  );
  goTo(OTHER);
  panel.draw();
  await panel.press("v");
  await hide(panel, { child: "files" });
  show(panel);
  await pass(5000);
  begin.mockRestore();
  expect(yours(panel)).toEqual(["api"]);
  expect(text(panel)).not.toContain('"Metadata"');
});

test("a tab without a folder keeps the last one", async () => {
  const panel = await openLive();
  app.focused = { space: "s-here", pane: "p2", cwd: null };
  app.panes = [];
  await pass(1000);
  expect(yours(panel)).toEqual(["web"]);
});

for (const [name, column] of /** @type {const} */ ([
  ["Files in its place", { child: "files" }],
  ["the column closed", { hidden: true }],
])) {
  test(`with ${name} the docked panel has no connection and asks for no drawing, and shown again it goes on where the person is`, async () => {
    const panel = await openLive();
    expect(connections()).toBe(1);
    await hide(panel, column);
    expect(connections()).toBe(0);
    const { asked: drawings } = panel;
    const { length } = app.peers;
    goTo(OTHER);
    await pass(130_000);
    expect(panel.asked).toBe(drawings);
    expect(app.peers.length).toBe(length);
    show(panel);
    await pass(1500);
    expect(connections()).toBe(1);
    app.peer.say({ ...QUIET, cursor: "c3", reset: true, processes: RUNS });
    await pass(1000);
    expect(yours(panel)).toEqual(["api"]);
  });
}

test("a target chosen just before the panel goes off screen is still saved", async () => {
  const panel = await openLive();
  app.layout = layout({ child: "files" });
  panel.shown = false;
  app.peer.say({ ...QUIET, cursor: "c2", processes: [process("web-1", { since: 3, port: 80 })] });
  await pass(900);
  await panel.press("1");
  await panel.press("enter");
  await pass(8000);
  expect(connections()).toBe(0);
  expect(app.shared.get("collie.targets")).toMatchObject([{ folder: APP, target: { name: "of-app" } }]);
});

test("a panel that was off screen while its log was quiet comes back with no record lit up", async () => {
  app.saved.set("columns", "[]");
  const panel = await openLive();
  await panel.layOut(602, 200);
  print([{ process: "web-1", ts: 0, line: "crash\nat cart.js:41\nat shop.js:7" }]);
  await pass(1000);
  await panel.press("e");
  const lit = () => text(panel).split(' bg("#hover")').length - 1;
  const before = lit();
  await panel.does("collie-log-area", "on_mouse_move", { local_position: { x: 50, y: 25 } });
  await pass(0);
  expect(lit()).toBe(before + 3);
  app.layout = layout({ hidden: true });
  panel.shown = false;
  await pass(600);
  show(panel);
  expect(lit()).toBe(before);
});

test("off screen, the docked panel asks for no drawing when the pointer moves or leaves or the wheel turns", async () => {
  const panel = await openLive();
  await hide(panel, { hidden: true });
  const { asked: drawings } = panel;
  await panel.does(null, "on_mouse_move", {});
  await panel.does(null, "on_hover", false);
  await panel.does(null, "on_scroll_wheel", {});
  await pass(100);
  expect(panel.asked).toBe(drawings);
  show(panel);
  await pass(1500);
  const { asked: before } = panel;
  await panel.does(null, "on_mouse_move", {});
  expect(panel.asked).toBe(before + 1);
});

test("on the way to another folder with the pointer over the log, a waiting key is done once and its sheet leaves no record lit", async () => {
  app.saved.set("columns", "[]");
  const panel = await openLive();
  await panel.layOut(602, 200);
  print(["web-1", "api-1"].map((run) => ({ process: run, ts: 0, line: "crash\nat cart.js:41\nat shop.js:7" })));
  await pass(1000);
  await panel.press("e");
  const lit = () => text(panel).split(' bg("#hover")').length - 1;
  const point = () => panel.does("collie-log-area", "on_mouse_move", { local_position: { x: 50, y: 25 } });
  const before = lit();
  await point();
  await pass(0);
  expect(lit()).toBe(before + 3);
  goTo(OTHER);
  panel.draw();
  await panel.press("v");
  for (let move = 0; move < 10; move += 1) {
    await panel.does(null, "on_mouse_move", {});
    await pass(50);
  }
  await pass(1500);
  expect(yours(panel)).toEqual(["api"]);
  expect(text(panel)).toContain('"Metadata"');
  expect(lit()).toBe(before);
  await panel.press("v");
  expect(text(panel)).not.toContain('"Metadata"');
});

test("a stop pressed before the panel is connected again is sent once it is", async () => {
  const panel = await openLive();
  app.answers.set("stop", () => ({ result: {} }));
  await hide(panel, { child: "files" });
  show(panel);
  await panel.press("s");
  expect(stops()).toEqual([]);
  await pass(1500);
  expect(stops()).toEqual(["web-1"]);
  expect(text(panel)).toContain('"stopped web"');
  await panel.press("s");
  await pass(1000);
  expect(stops()).toEqual(["web-1", "web-1"]);
});

test("a stop pressed while the panel is connecting is sent once collie has answered", async () => {
  const panel = await openLive();
  app.answers.set("stop", () => ({ result: {} }));
  await hide(panel, { child: "files" });
  app.connectTakes = 4000;
  show(panel);
  await pass(1500);
  await panel.press("s");
  await pass(500);
  expect(stops()).toEqual([]);
  await pass(4000);
  expect(stops()).toEqual(["web-1"]);
  expect(text(panel)).toContain('"stopped web"');
});

test("a dib is not released while the panel is connecting, nor afterwards, since its number can be another dib's by then", async () => {
  const panel = await openLive();
  app.peer.say({
    ...QUIET,
    cursor: "c1b",
    leases: [{ id: 5, resource: "port", port: 8080, holder: "herdr-collie", agent: null, acquired_at: 0 }],
  });
  await pass(1000);
  await panel.press("4");
  await hide(panel, { child: "files" });
  app.connectTakes = 4000;
  show(panel);
  await pass(1500);
  await panel.press("x");
  await pass(500);
  expect(text(panel)).toContain("release port 8080");
  await pass(10_000);
  expect(app.peers.flatMap(({ sent }) => sent).filter(({ method }) => method === "lease.release")).toEqual([]);
});

test("a stop that is not sent before the panel goes off screen again says so, and is not sent later", async () => {
  const panel = await openLive();
  app.answers.set("stop", () => ({ result: {} }));
  await hide(panel, { child: "files" });
  app.connectTakes = 4000;
  show(panel);
  await panel.press("s");
  app.layout = layout({ child: "files" });
  panel.shown = false;
  await pass(2000);
  expect(app.messages.map(({ title }) => title)).toEqual(["stop web: There is no connection to collie."]);
  show(panel);
  await pass(6000);
  expect(stops()).toEqual([]);
  await panel.press("s");
  await pass(1000);
  expect(stops()).toEqual(["web-1"]);
});

test("what ends right after the panel goes off screen is one of Herdr's small messages", async () => {
  const panel = await openLive();
  app.answers.set("stop", () => null);
  await panel.press("s");
  await pass(100);
  app.layout = layout({ hidden: true });
  panel.shown = false;
  const id = app.peer.sent.find((line) => line["method"] === "stop")?.["id"];
  app.peer.say({ id, result: {} });
  await pass(100);
  expect(app.messages.map(({ title }) => title)).toEqual(["stopped web"]);
});

test("a simulator that does not open right after the panel goes off screen is one of Herdr's small messages", async () => {
  const panel = await openLive();
  app.peer.say({
    ...QUIET,
    cursor: "c2",
    processes: [process("web-1", { since: 3, simulator: { name: "collie-web", udid: "U-1" } })],
  });
  await pass(1000);
  /** @type {((printout: { code: number, stderr: string }) => void)[]} */
  const ends = [];
  app.programs.set("open devices:", () => new Promise((resolve) => void ends.push(resolve)));
  await panel.press("o");
  await pass(100);
  app.layout = layout({ hidden: true });
  panel.shown = false;
  ends[0]?.({ code: 1, stderr: "no such device" });
  await pass(100);
  expect(app.messages.map(({ title }) => title)).toEqual(["couldn't open collie-web: no such device"]);
});

test("a run refused while the panel is off screen asks nothing when it is back, and says who holds the target", async () => {
  const panel = await openLive();
  const ends = slowRun();
  await panel.press("r");
  app.layout = layout({ hidden: true });
  panel.shown = false;
  ends[0]?.(HELD);
  await pass(100);
  expect(app.messages.map(({ title }) => title)).toEqual(["web is held by claude:12 (reviewer): run it again to take it over"]);
  show(panel);
  await pass(1000);
  expect(text(panel)).not.toContain('"Take over web?"');
});

test("a run refused after the panel went along asks nothing on the way back, and says who holds the target", async () => {
  const panel = await openLive();
  const ends = slowRun();
  await panel.press("r");
  goTo(OTHER);
  await pass(1000);
  ends[0]?.(HELD);
  await pass(1000);
  expect(app.messages.map(({ title }) => title)).toEqual(["web is held by claude:12 (reviewer): run it again to take it over"]);
  goTo(APP);
  await pass(1000);
  expect(yours(panel)).toEqual(["web"]);
  expect(text(panel)).not.toContain('"Take over web?"');
});

test("an open question keeps the panel in its folder until it is answered", async () => {
  const panel = await openLive();
  app.programs.set("run web", () => HELD);
  await panel.press("r");
  await pass(1000);
  goTo(OTHER);
  await pass(1000);
  expect(text(panel)).toContain('"Take over web?"');
  expect(yours(panel)).toEqual(["web"]);
  await panel.press("n");
  await pass(1000);
  expect(yours(panel)).toEqual(["api"]);
});

test("how a run started is said even when more than five folders were visited since", async () => {
  const panel = await openLive();
  const ends = slowRun();
  await panel.press("r");
  for (const name of ["a", "b", "c", "d", "e", "f", "g"]) {
    goTo(`/code/${name}`);
    await pass(1000);
  }
  ends[0]?.({ code: 0, stdout: JSON.stringify(process("web-2")) });
  await pass(1000);
  expect(app.messages.map(({ title }) => title)).toEqual(["started web"]);
  goTo(APP);
  await pass(1000);
  expect(yours(panel)).toEqual(["web"]);
});

test("the docked panel leaves the keyboard in the terminal until the focus command", async () => {
  const panel = await openLive();
  expect(panel.hasKeyboard).toBe(false);
  const before = asked().length;
  await command("focus");
  expect(panel.hasKeyboard).toBe(true);
  await pass(1000);
  expect(asked().length).toBe(before + 1);
});

test("q hides the docked panel's column and closes no Collie pane of the tab", async () => {
  const panel = await openLive();
  app.panes = [...app.panes, { mod: "collie", pane: "p9", tab: "t1", focused: false, cwd: APP }];
  await panel.press("q");
  expect(app.commands).toEqual(['layout.hide {"id":"panel"}']);
});

test("in a layout that names no column q says so and closes nothing", async () => {
  const panel = await openLive();
  app.layout = { type: "stack", active: "collie", children: [DOCKED] };
  await panel.press("q");
  await pass(100);
  expect(app.commands).toEqual([]);
  expect(text(panel)).toContain("this layout gives the panel no column to hide");
});

test("a key that works anywhere acts on what the docked panel shows, in the folder it went to", async () => {
  app.programs.set("--json targets", () => ({ code: 0, stdout: JSON.stringify({ targets: [target("api", { dir: OTHER })] }) }));
  app.programs.set("--json status", () => ({ code: 0, stdout: JSON.stringify({ processes: RUNS }) }));
  app.programs.set("--json stop ", () => ({ code: 0, stdout: '{"stopped":["api-1"]}' }));
  const panel = await openLive();
  await panel.press("j");
  goTo(OTHER);
  await pass(1000);
  await globalKey("collie-stop");
  await pass(3000);
  expect(deeds()).toEqual(["stop -- api-1"]);
});

test("a key that works anywhere obeys a run of a folder beside it only once the person has chosen it", async () => {
  const lone = "/code/lone/shop";
  const beside = process("api-1", { dir: "/code/lone/api", worktree: "/code/lone" });
  app.files.set("/code/lone/.git/HEAD", "ref: refs/heads/main\n");
  app.programs.set("--json targets", () => ({ code: 0, stdout: JSON.stringify({ targets: [target("shop", { dir: lone })] }) }));
  app.programs.set("--json status", () => ({ code: 0, stdout: JSON.stringify({ processes: [beside] }) }));
  app.programs.set("--json history", () => ({ code: 0, stdout: '{"runs":[]}' }));
  app.programs.set("--json run ", () => ({ code: 0, stdout: JSON.stringify(process("shop-1", { dir: lone })) }));
  app.programs.set("--json stop ", () => ({ code: 0, stdout: '{"stopped":["api-1"]}' }));
  app.shared.set("collie.targets", [{ machine: null, folder: lone, target: { name: "shop", dir: lone } }]);
  goTo(lone);
  const panel = await openPanel();
  panels.push(panel);
  panel.draw();
  await pass(1500);
  app.peer.say({ ...QUIET, cursor: "c1", reset: true, processes: [beside] });
  await pass(1000);
  expect(text(panel)).toMatch(/id\("collie-name"\)[^]*?"api"/);
  await panel.press("3");
  await globalKey("collie-run");
  await pass(3000);
  expect(deeds()).toEqual(["run shop"]);
  await panel.does("collie-run-api-1", "on_click", {});
  await globalKey("collie-stop");
  await pass(3000);
  expect(deeds()).toEqual(["run shop", "stop -- api-1"]);
});

/** The docked panel on a folder whose first target, a test, has ended while its server still runs. @param {{ elsewhere: typeof RUNS, chosen?: (panel: Panel) => Promise<void> }} given */
async function endedBesideServer({ elsewhere, chosen = () => Promise.resolve() }) {
  const server = process("server-2", { since: 5 });
  const unit = process("unit-1", { kind: "test", since: 6 });
  const ended = { ...unit, state: /** @type {const} */ ("exited"), code: 0, ended_at: 200_000 };
  app.answers.set("targets", () => ({ result: { targets: [target("unit", { dir: APP, kind: "test" }), target("server", { dir: APP })] } }));
  app.programs.set("--json status", () => ({ code: 0, stdout: JSON.stringify({ processes: [...elsewhere, server, ended] }) }));
  app.programs.set("--json stop ", () => ({ code: 0, stdout: '{"stopped":["server-2"]}' }));
  const panel = await openPanel();
  panels.push(panel);
  panel.draw();
  await pass(1500);
  app.peer.say({ ...QUIET, cursor: "c1", reset: true, processes: elsewhere });
  await pass(1000);
  app.peer.say({ ...QUIET, cursor: "c2", reset: true, processes: [...elsewhere, server, unit] });
  await pass(1000);
  await chosen(panel);
  app.peer.say({ ...QUIET, cursor: "c3", reset: true, processes: [...elsewhere, server, ended] });
  await pass(1000);
  expect(text(panel)).toMatch(/id\("collie-name"\)[^]*?"unit"/);
  await globalKey("collie-stop");
  await pass(3000);
}

test.each([
  ["other projects have runs", RUNS.slice(1)],
  ["nothing runs elsewhere", []],
])("cmd-. passes over an ended target that the panel shows by itself, when %s", async (_, elsewhere) => {
  await endedBesideServer({ elsewhere });
  expect(deeds()).toEqual(["stop -- server-2"]);
});

test.each([
  [
    "target",
    async (/** @type {Panel} */ panel) => {
      await panel.press("1");
      await panel.press("enter");
    },
  ],
  ["run", (/** @type {Panel} */ panel) => panel.does("collie-run-unit-1", "on_click", {})],
])("cmd-. obeys an ended %s that the person chose, and stops nothing else", async (_, chosen) => {
  await endedBesideServer({ elsewhere: RUNS.slice(1), chosen });
  expect(deeds()).toEqual([]);
  expect(app.messages.map(({ title }) => title)).toEqual(["this run of unit has ended"]);
});

test.each([
  ["cmd-r runs it", "collie-run", ["server", "unit", "e2e", "lint"], "run server"],
  ["cmd-u runs it when it is a test", "collie-test", ["unit", "e2e", "server", "lint"], "run unit"],
  ["cmd-u runs the folder's last test when it is none", "collie-test", ["server", "unit", "e2e", "lint"], "run e2e"],
])("other projects have runs and the panel shows the folder's first target by itself: %s", async (_, key, names, deed) => {
  const targets = names.map((name) => target(name, { dir: APP, kind: name === "unit" || name === "e2e" ? "test" : "dev-server" }));
  const ended = { state: /** @type {const} */ ("exited"), code: 0, ended_at: 200_000 };
  const past = [process("e2e-1", { kind: "test", since: 6, ...ended }), process("unit-1", { kind: "test", since: 5, ...ended })];
  app.answers.set("targets", () => ({ result: { targets } }));
  app.answers.set("history", () => ({ result: { runs: past } }));
  app.programs.set("--json targets", () => ({ code: 0, stdout: JSON.stringify({ targets }) }));
  app.programs.set("--json status", () => ({ code: 0, stdout: JSON.stringify({ processes: RUNS.slice(1) }) }));
  app.programs.set("--json history", () => ({ code: 0, stdout: JSON.stringify({ runs: past }) }));
  app.programs.set("--json run ", () => ({ code: 0, stdout: JSON.stringify(process("server-1")) }));
  app.shared.set("collie.targets", [{ machine: null, folder: APP, target: { name: "lint", dir: APP } }]);
  const panel = await openPanel();
  panels.push(panel);
  panel.draw();
  await pass(1500);
  app.peer.say({ ...QUIET, cursor: "c1", reset: true, processes: RUNS.slice(1) });
  await pass(1000);
  expect(text(panel)).toMatch(new RegExp(`id\\("collie-name"\\)[^]*?"${String(names[0])}"`));
  await globalKey(key);
  await pass(3000);
  expect(deeds()).toEqual([deed]);
});

test("a panel in a split keeps its folder while the docked one goes along and hides, and both use one connection", async () => {
  const docked = await openLive();
  app.given = { cwd: APP, machine: null };
  const split = await openPanel();
  panels.push(split);
  split.draw();
  await pass(1000);
  goTo(OTHER);
  await pass(1000);
  expect(yours(docked)).toEqual(["api"]);
  expect(yours(split)).toEqual(["web"]);
  expect(connections()).toBe(1);
  await hide(docked, { child: "files" });
  expect(connections()).toBe(1);
  expect(yours(split)).toEqual(["web"]);
});

test("a drag in the chosen problem of a docked panel starts one point higher than in a pane", async () => {
  app.answers.set("problems", () => ({ result: problems([problem("a.rs", 5, { message: "one\ntwo" })]) }));
  app.copied = "";
  const panel = await openLive();
  await panel.press("p");
  await panel.press("j");
  await panel.does("collie-problems-sample", "on_size_change", { width: 700, height: 18 });
  await panel.does("collie-problems-area", "on_size_change", { width: 400, height: 400 });
  await pass(600);
  const second = 28 + 4 + 18;
  await panel.does("collie-problems-area", "on_mouse_down", { button: "left", local_position: { x: 90, y: second } });
  await panel.does("collie-problems-area", "on_window_mouse_move", {
    local_position: { x: 90 + 2 * 7, y: second },
    pressed_button: "left",
  });
  await panel.does("collie-problems-area", "on_window_mouse_up", { button: "left" });
  await panel.press("cmd-c");
  expect(app.copied).toBe("tw");
});

test("a docked panel that closes just before it would connect leaves the connection to the next one", async () => {
  const closing = await openPanel();
  closing.draw();
  await pass(200);
  expect(app.peers.length).toBe(0);
  await closing.closeLate();
  expect(connections()).toBe(0);
  await openLive();
  expect(connections()).toBe(1);
});
