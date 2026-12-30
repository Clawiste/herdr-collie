import { afterEach, beforeEach, expect, test } from "bun:test";
import { HELP } from "../../mods/collie/core/commands.js";
import { app, command, globalKey, openPanel, pass, print } from "../support/app.js";
import { drawn } from "../support/kit.js";
import { process, target } from "../support/samples.js";

/** @typedef {Awaited<ReturnType<typeof openPanel>>} Panel */

const QUIET = { more: false, protocol: 1 };
const LINE = 20;

/** @type {Panel[]} */
let panels = [];

beforeEach(() => {
  app.given = { cwd: "/code/app", machine: null };
  app.focused = { space: "s-here", cwd: "/code/app", tab: "tab-1" };
  app.checked = false;
  app.listening = true;
  app.connectTakes = 0;
  app.readTakes = 0;
  app.unsaved = "";
  app.zoom = 1;
  app.panes = [];
  app.saved.clear();
  app.saved.set("columns", "[]");
  app.printed.clear();
  app.files.clear();
  app.files.set("/state/desktop.json", '{"protocol":1,"port":4000,"token":"t1"}');
  app.files.set("/code/app/.git/HEAD", "ref: refs/heads/main\n");
  app.peers.length = 0;
  app.commands.length = 0;
  app.answers.set("targets", () => ({ result: { targets: [target("web"), target("unit", { kind: "test" })] } }));
  app.answers.set("history", () => ({ result: { runs: [] } }));
});
afterEach(async () => {
  if (app.peers.length > 0) {
    app.peer.say({ ...QUIET, cursor: "end", reset: true });
    await pass(1000);
  }
  for (const panel of [...panels.splice(0), ...app.overlays.splice(0)]) {
    panel.close();
  }
  await pass(60_000);
  app.answers.clear();
  app.saved.clear();
  app.shared.clear();
  app.started.length = 0;
  app.zoom = 1;
  app.panes = [];
  app.bindings = [];
  app.focused = { space: "s-far" };
});

/** @param {Panel} panel */
async function feed(panel) {
  panel.draw();
  await pass(1000);
  app.peer.say({ ...QUIET, cursor: "c1", reset: true, processes: [process("web-1", { since: 1 }), process("api-2", { since: 2 })] });
  await pass(1000);
  app.peer.say({ ...QUIET, cursor: "c2" });
  print(Array.from({ length: 50 }, (_, ts) => ({ process: "web-1", ts, line: `line ${String(ts)}` })));
  await pass(1000);
  await panel.layOut(602, 10 * LINE);
  await pass(500);
  return panel;
}

async function live() {
  const panel = await openPanel();
  panels.push(panel);
  return feed(panel);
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

/** @param {string} method */
function asked(method) {
  return app.peer.sent.filter((each) => each["method"] === method).map(({ params }) => params);
}

/** What only the sidebar beside the content has: its own width. */
const SIDE = " w(290) ";
/** What only the running list below the content has: a line on which a click folds it. */
const BELOW = '"\u25be RUNNING \u00b7 2"';

test("the widths at which the layout changes, and one point below each", async () => {
  const panel = await live();
  app.peer.say({
    ...QUIET,
    cursor: "c3",
    processes: [process("web-1", { since: 1 }), process("api-2", { since: 2, leases: [5] })],
    leases: [{ id: 5, resource: "port", port: 8080, holder: "claude:12", agent: null, acquired_at: 0 }],
  });
  await pass(1000);
  for (const [width, side, below, held] of /** @type {const} */ ([
    [860, true, false, 1],
    [859, false, true, 1],
    [520, false, true, 1],
    [519, false, true, 0],
  ])) {
    await panel.size(width, 700);
    const drawing = on(panel);
    expect({
      width,
      side: drawing.includes(SIDE),
      below: drawing.includes(BELOW),
      held: drawing.split('"port 8080"').length - 1,
    }).toEqual({ width, side, below, held });
  }
});

test("the panel's own zoom counts: 1290 pixels are 860 points at zoom 1.5", async () => {
  const panel = await live();
  app.zoom = 1.5;
  await panel.size(1290, 1050);
  expect(on(panel)).toContain(SIDE);
  await panel.size(1288, 1050);
  expect(on(panel)).not.toContain(SIDE);
});

test("a new zoom without a new size changes the layout at the next drawing", async () => {
  const panel = await live();
  await panel.size(1000, 700);
  expect(on(panel)).toContain(SIDE);
  app.zoom = 1.5;
  panel.draw();
  expect(on(panel)).not.toContain(SIDE);
});

test("a change of size keeps the chosen run, the tab, the place in the log and an open sheet", async () => {
  const panel = await live();
  await panel.size(1200, 700);
  await press(panel, "4");
  await panel.wheelTo(5 * LINE);
  for (const [width, height] of /** @type {const} */ ([
    [600, 700],
    [280, 420],
    [280, 240],
    [1200, 700],
  ])) {
    await panel.size(width, height);
    expect(panel.logOffset).toBe(5 * LINE);
    expect(on(panel)).toContain('"line 5"');
  }
  await press(panel, "v");
  await panel.size(280, 420);
  expect(on(panel)).toContain('id("collie-columns")');
  await press(panel, "escape");
  expect(on(panel)).not.toContain('id("collie-columns")');
  await press(panel, "s");
  expect(asked("stop")).toEqual([expect.objectContaining({ target: "web-1" })]);
});

test("a filter that is being typed stays open with its text while the size changes, also where the tools have no room", async () => {
  const panel = await live();
  await panel.size(1200, 700);
  await press(panel, "f");
  await panel.type("line 7");
  await panel.size(280, 240);
  expect(on(panel)).toContain("Input(");
  expect(panel.input("filter").focused).toBe(true);
  await press(panel, "enter");
  await panel.size(1200, 700);
  expect(on(panel)).toContain('"line 7"');
  expect(on(panel)).not.toContain('"line 8"');
});

test("z hides the sidebar and shows it, a click does the same, and a new panel opens as the last one was left", async () => {
  const panel = await live();
  await panel.size(1200, 700);
  await press(panel, "z");
  expect(on(panel)).not.toContain(SIDE);
  expect(app.saved.get("sidebar")).toBe("hidden");
  await click(panel, "collie-running");
  expect(on(panel)).toContain(SIDE);
  expect(app.saved.get("sidebar")).toBe("shown");
  await press(panel, "z");
  expect(on(panel)).not.toContain(SIDE);

  const next = await openPanel();
  panels.push(next);
  next.draw();
  await pass(1000);
  await next.size(1200, 700);
  expect(on(next)).not.toContain(SIDE);
});

test("below the content, z or a click on its line folds the running list to that line and unfolds it", async () => {
  const panel = await live();
  await panel.size(600, 700);
  expect(on(panel)).toContain('id("collie-run-api-2")');
  await press(panel, "z");
  expect(on(panel)).toContain('"\u25b8 RUNNING \u00b7 2"');
  expect(on(panel)).not.toContain('id("collie-run-api-2")');
  await click(panel, "collie-running-line");
  expect(on(panel)).toContain('id("collie-run-api-2")');
  await click(panel, "collie-running-line");
  expect(on(panel)).not.toContain('id("collie-run-api-2")');
  expect(app.saved.get("sidebar")).toBe("hidden");
});

test("a new panel opens the recent runs as the last one left them, and folded when what is saved is another word", async () => {
  app.answers.set("history", () => ({ result: { runs: [process("old-1", { state: "exited", code: 0, ended_at: 5 })] } }));
  const panel = await live();
  await panel.size(1200, 700);
  expect(on(panel)).not.toContain("collie-run-old-1");
  await press(panel, "3");
  expect(on(panel)).toContain("collie-run-old-1");
  expect(app.saved.get("recent")).toBe("open");
  for (const [saved, isOpen] of /** @type {const} */ ([
    ["open", true],
    ["history", false],
  ])) {
    app.saved.set("recent", saved);
    const next = await openPanel();
    panels.push(next);
    next.draw();
    await pass(1000);
    await next.size(1200, 700);
    expect(on(next)).toContain("collie-recent");
    expect(on(next).includes("collie-run-old-1")).toBe(isOpen);
  }
  await press(panel, "3");
  expect(app.saved.get("recent")).toBe("folded");
});

test("? opens the help and closes it, and so do the clicks; its keys move only the help", async () => {
  const panel = await live();
  await panel.size(600, 400);
  await press(panel, "?");
  for (const { place } of HELP) {
    expect(on(panel)).toContain(place.toUpperCase());
  }
  // The first 300 of 900 points are in view: the next line is the one from 300 to 318.
  Object.assign(panel.helpScroll, { y: 0, height: 300, content: 900 });
  await press(panel, "j");
  expect(on(panel)).toContain("absolute top(300)");
  expect(panel.helpScroll.wanted).toBe(0);
  Object.assign(panel.helpScroll, { y: 36 });
  await press(panel, "k");
  expect(on(panel)).toContain("absolute top(18)");
  await press(panel, "s", "r");
  expect(asked("stop")).toEqual([]);
  expect(app.started.filter(({ line }) => line.includes(" run "))).toEqual([]);
  expect(on(panel)).toContain('id("collie-help-list")');
  await press(panel, "?");
  expect(on(panel)).not.toContain('id("collie-help-list")');
  await click(panel, "collie-help");
  expect(on(panel)).toContain('id("collie-help-list")');
  await click(panel, "collie-sheet");
  expect(on(panel)).not.toContain('id("collie-help-list")');
  await click(panel, "collie-help");
  await click(panel, "collie-help-close");
  expect(on(panel)).not.toContain('id("collie-help-list")');
});

test("a click on a key in the help closes it and does what the key does, also for a key with no other button", async () => {
  const panel = await live();
  await panel.size(280, 420);
  expect(on(panel)).not.toMatch(/\d\d:\d\d/);
  await press(panel, "?");
  await click(panel, "collie-help-logs, from anywhere-m");
  expect(on(panel)).not.toContain('id("collie-help-list")');
  expect(on(panel)).toMatch(/\d\d:\d\d/);
  await press(panel, "?");
  await click(panel, "collie-help-anywhere-v");
  expect(on(panel)).toContain('id("collie-columns")');
});

test("of two panels the help command opens the help in the one used last, and there it closes again", async () => {
  const other = await live();
  const used = await openPanel();
  panels.push(used);
  used.draw();
  await pass(1000);
  await press(used, "down");
  const sheets = () => [other, used].map((panel) => on(panel).includes('id("collie-help-sheet")'));
  await command("help");
  await pass(600);
  expect(sheets()).toEqual([false, true]);
  await command("escape");
  await pass(600);
  expect(sheets()).toEqual([false, false]);
});

test("q and \u00d7 close the tab's one Collie pane, with a marked terminal before or after it, and stop nothing", async () => {
  const panel = await live();
  const elsewhere = { mod: "collie", pane: "p-elsewhere", tab: "tab-2", focused: false };
  const shell = { mod: null, pane: "p-shell", tab: "tab-1", focused: true };
  const own = { mod: "collie", pane: "p-own", tab: "tab-1", focused: false };
  for (const panes of [
    [elsewhere, shell, own],
    [elsewhere, own, shell],
  ]) {
    app.panes = panes;
    app.commands.length = 0;
    await press(panel, "q");
    expect(app.commands).toEqual(['pane.close {"pane":"p-own"}']);
    await click(panel, "collie-quit");
    expect(app.commands).toEqual(['pane.close {"pane":"p-own"}', 'pane.close {"pane":"p-own"}']);
  }
  expect(app.peer.sent.filter(({ method }) => method === "stop")).toEqual([]);
});

test("of two Collie panes in a tab, q and \u00d7 close none, move no focus, and name the person's own key for it", async () => {
  const left = await live();
  const right = await openPanel();
  panels.push(right);
  right.draw();
  await pass(1000);
  for (const panel of [left, right]) {
    await panel.size(1200, 700);
  }
  for (const [keys, advice] of /** @type {const} */ ([
    ["cmd-shift-w", "cmd-shift-w closes Herdr's focused pane"],
    ["ctrl-x", "ctrl-x closes Herdr's focused pane"],
    [null, "Close pane in the palette closes Herdr's focused pane"],
  ])) {
    app.bindings = [
      { section: "global", keys: "cmd-w", action: "tab.close" },
      { section: "mod:other", keys: "x", action: "pane.close" },
      ...(keys === null ? [] : [{ section: "global", keys, action: "pane.close" }]),
    ];
    for (const marked of ["p-left", "p-shell", "p-right"]) {
      app.panes = ["p-left", "p-shell", "p-right"].map((pane) => ({
        mod: pane === "p-shell" ? null : "collie",
        pane,
        tab: "tab-1",
        focused: pane === marked,
      }));
      for (const panel of [left, right]) {
        for (const way of ["q", "\u00d7"]) {
          await (way === "q" ? press(panel, "q") : click(panel, "collie-quit"));
          expect(on(panel)).toContain(`${advice}: can't tell the Collie panes apart`);
          expect(app.commands).toEqual([]);
          expect([left.hasKeyboard, right.hasKeyboard]).toEqual([false, false]);
          await pass(5000);
          expect(on(panel)).not.toContain(advice);
        }
      }
    }
  }
});

test("while a filter is typed, a click folds the running list or opens the help, and the text stays", async () => {
  const panel = await live();
  await panel.size(800, 700);
  await press(panel, "f");
  await panel.type("line 7");
  await click(panel, "collie-running-line");
  expect(on(panel)).not.toContain('id("collie-run-api-2")');
  expect(panel.input("filter").focused).toBe(true);
  await click(panel, "collie-help");
  expect(on(panel)).toContain('id("collie-help-list")');
  await press(panel, "escape");
  expect(on(panel)).not.toContain('id("collie-help-list")');
  expect(panel.input("filter").text).toBe("line 7");
  expect(on(panel)).toContain('"line 7"');
  expect(on(panel)).not.toContain('"line 8"');
});

test("while a search is typed, a click folds the running list or opens the help, and the text stays", async () => {
  const panel = await live();
  await panel.size(800, 700);
  await press(panel, "/");
  await panel.type("line 7");
  await click(panel, "collie-running-line");
  expect(on(panel)).not.toContain('id("collie-run-api-2")');
  expect(panel.input("search").focused).toBe(true);
  expect(panel.input("search").text).toBe("line 7");
  await press(panel, "s");
  expect(panel.passed).toBe(true);
  expect(asked("stop")).toEqual([]);
  await click(panel, "collie-help");
  expect(on(panel)).toContain('id("collie-help-list")');
  expect(panel.input("search").focused).toBe(false);
  await press(panel, "escape");
  expect(on(panel)).not.toContain('id("collie-help-list")');
  expect(panel.input("search").text).toBe("line 7");
  await press(panel, "n");
  expect(panel.logOffset).toBe(7 * LINE);
});

test.each(
  /** @type {const} */ ([
    ["filter", "f"],
    ["search", "/"],
  ]),
)("while a %s is typed, a click on \u00d7 closes the tab's one Collie pane, and stops nothing", async (_field, key) => {
  const panel = await live();
  await panel.size(1200, 700);
  app.panes = [{ mod: "collie", pane: "p-own", tab: "tab-1", focused: true }];
  await press(panel, key);
  await panel.type("line 7");
  await click(panel, "collie-quit");
  expect(app.commands).toEqual(['pane.close {"pane":"p-own"}']);
  expect(asked("stop")).toEqual([]);
});

test.each(
  /** @type {const} */ ([
    ["filter", "f"],
    ["search", "/"],
  ]),
)("while a %s is typed beside another Collie pane, a click on \u00d7 closes none, and the typing goes on", async (field, key) => {
  const panel = await live();
  await panel.size(1200, 700);
  app.panes = ["p-left", "p-right"].map((pane) => ({ mod: "collie", pane, tab: "tab-1", focused: pane === "p-left" }));
  await press(panel, key);
  await panel.type("line 7");
  await click(panel, "collie-quit");
  expect(on(panel)).toContain("can't tell the Collie panes apart");
  expect(app.commands).toEqual([]);
  expect(panel.input(field).focused).toBe(true);
  expect(panel.input(field).text).toBe("line 7");
  await press(panel, "q");
  expect(panel.passed).toBe(true);
  expect(app.commands).toEqual([]);
});

test("of two panels the metadata command changes only the one used last", async () => {
  const other = await live();
  const used = await openPanel();
  panels.push(used);
  used.draw();
  await pass(1000);
  await press(used, "down");
  await command("v");
  await pass(600);
  expect([other, used].map((panel) => on(panel).includes('id("collie-columns")'))).toEqual([false, true]);
});

/** @param {Panel} panel */
async function helpAndWayOut(panel) {
  app.panes = [{ mod: "collie", pane: "p-own", tab: "tab-1", focused: true }];
  for (const [width, height] of /** @type {const} */ ([
    [600, 700],
    [280, 40],
  ])) {
    await panel.size(width, height);
    await press(panel, "?");
    expect(on(panel)).toContain('id("collie-help-list")');
    await press(panel, "escape");
    expect(on(panel)).not.toContain('id("collie-help-list")');
    await click(panel, "collie-help");
    expect(on(panel)).toContain('id("collie-help-list")');
    await click(panel, "collie-sheet");
    expect(on(panel)).not.toContain('id("collie-help-list")');
    app.commands.length = 0;
    await press(panel, "q");
    await click(panel, "collie-quit");
    expect(app.commands).toEqual(['pane.close {"pane":"p-own"}', 'pane.close {"pane":"p-own"}']);
  }
}

test("a folder without targets still has the help and the way out, by key and by click, however low the panel is", async () => {
  app.answers.set("targets", () => ({ result: { targets: [] } }));
  const panel = await openPanel();
  panels.push(panel);
  panel.draw();
  await pass(1000);
  app.peer.say({ ...QUIET, cursor: "c1", reset: true, processes: [] });
  await pass(1000);
  expect(on(panel)).toContain('id("collie-empty-look-again")');
  await helpAndWayOut(panel);
});

test("without a word from collie the panel still has the help and the way out, however low it is", async () => {
  app.given = { cwd: "/code/app", machine: "never-heard" };
  app.programs.set("--json daemon", () => new Promise(() => undefined));
  const panel = await openPanel();
  panels.push(panel);
  panel.draw();
  await pass(1000);
  expect(on(panel)).not.toContain('id("collie-running-block")');
  await helpAndWayOut(panel);
});

test("a low panel says what narrows its log, and one click takes all of it off", async () => {
  const panel = await live();
  await panel.size(1200, 700);
  await click(panel, "collie-source-stdout");
  await press(panel, "f");
  await panel.type("line 7");
  await press(panel, "enter");
  await panel.size(368, 400);
  expect(on(panel)).not.toContain('id("collie-source-stdout")');
  expect(on(panel)).toContain('"Out \u00b7 filter line 7 \u00d7"');
  await panel.size(280, 400);
  expect(on(panel)).toContain('"Out +1 \u00d7"');
  expect(on(panel)).toContain("On in this log: Out \u00b7 filter line 7.");
  await click(panel, "collie-show-all");
  expect(on(panel)).not.toContain('id("collie-show-all")');
  expect(on(panel)).toContain('"line 8"');
  expect(panel.input("filter").text).toBe("");
});

test("over the window the panel takes the keyboard, esc closes only what is open in it, and q closes it", async () => {
  await globalKey("collie");
  const panel = app.overlays[0];
  if (panel === undefined) {
    throw new Error("No overlay is open.");
  }
  expect(panel.hasKeyboard).toBe(true);
  await feed(panel);
  await panel.size(1200, 700);
  await press(panel, "v");
  expect(on(panel)).toContain('id("collie-columns")');
  await press(panel, "escape");
  expect(app.overlays).toHaveLength(1);
  expect(on(panel)).not.toContain('id("collie-columns")');
  panel.passed = true;
  await panel.does("collie-panel", "on_mouse_down", {});
  expect(panel.passed).toBe(false);
  await press(panel, "q");
  expect(app.overlays).toHaveLength(0);
});

test("while a search asked for too early waits for a collie that says nothing, q is text for it, and esc then q closes the panel", async () => {
  await globalKey("collie");
  const panel = app.overlays[0];
  if (panel === undefined) {
    throw new Error("No overlay is open.");
  }
  panel.draw();
  await press(panel, "/");
  await press(panel, "?");
  expect(on(panel)).not.toContain('id("collie-help-sheet")');
  expect(app.overlays).toHaveLength(1);
  await press(panel, "q");
  expect(app.overlays).toHaveLength(1);
  await press(panel, "escape");
  expect(app.overlays).toHaveLength(1);
  await press(panel, "q");
  expect(app.overlays).toHaveLength(0);
});

test("a panel in a pane leaves the keyboard where it is", async () => {
  const panel = await live();
  expect(panel.hasKeyboard).toBe(false);
});

test("the wheel moves the log and the running list, and the chosen run stays", async () => {
  const panel = await live();
  await panel.size(1200, 700);
  await panel.wheelTo(3 * LINE);
  await panel.does("collie-running", "on_scroll_wheel", {});
  await pass(600);
  expect(panel.logOffset).toBe(3 * LINE);
  await press(panel, "s");
  expect(asked("stop")).toEqual([expect.objectContaining({ target: "web-1" })]);
});

test("the commands of the palette do what the keys do", async () => {
  const panel = await live();
  await panel.size(1200, 700);
  await command("z");
  await pass(600);
  expect(on(panel)).not.toContain(SIDE);
  await command("?");
  await pass(600);
  expect(on(panel)).toContain('id("collie-help-list")');
});
