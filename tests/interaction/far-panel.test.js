import { afterEach, beforeEach, expect, test } from "bun:test";
import { app, collieThere, globalKey, openPanel, pass, print, reloadOverlays } from "../support/app.js";
import { drawn } from "../support/kit.js";
import { choice, problem, problems, process, SIMULATORS, target } from "../support/samples.js";

/** @typedef {Awaited<ReturnType<typeof openPanel>>} Panel */

const HELD = '{"error":{"code":"held","message":"web is held by claude:12 (reviewer); pass --take to take it over"}}';
const SIMULATOR = /** @type {const} */ ({ name: "collie-web", udid: "U-1" });
const HOUR = 3_600_000;

/** @type {Panel[]} */
let panels = [];
/** A new machine for each test, since the mod keeps one link for each. */
let machine = "";
let machines = 0;
/** @type {ReturnType<typeof collieThere>} */
let collie;

/** @param {unknown} answer */
const says = (answer) => () => ({ code: 0, stdout: JSON.stringify(answer) });

beforeEach(() => {
  machines += 1;
  machine = `attic${String(machines)}`;
  app.given = { cwd: "/code/app", machine };
  app.spaces = [
    { id: "s-here", machine: null, folder: "/home/here", tabs: [{ id: "t-here" }] },
    { id: "s-there", machine, folder: "/code/app", tabs: [{ id: "t-there" }] },
  ];
  app.focused = { space: "s-there", cwd: "/code/app", tab: "t-there" };
  app.machines = [];
  app.panes = [];
  app.saved.clear();
  app.saved.set("columns", "[]");
  app.files.clear();
  app.files.set(`${machine}:/code/app/.git/HEAD`, "ref: refs/heads/main\n");
  app.listening = false;
  app.peers.length = 0;
  app.started.length = 0;
  collie = collieThere();
  app.programs.set("--json targets", says({ targets: [target("web"), target("ios", { kind: "app", sim: choice() })] }));
  app.programs.set("--json history", says({ runs: [] }));
  app.programs.set("--json problems", says(problems([problem("a.rs", 5)])));
  app.programs.set("--json sims", says(SIMULATORS));
  app.programs.set("printenv EDITOR", () => ({ code: 0, stdout: "vim\n" }));
  app.programs.set("which", () => ({ code: 0, stdout: "/usr/bin/vim\n" }));
});
afterEach(async () => {
  await collie.say({ reset: true });
  for (const panel of [...panels.splice(0), ...app.overlays.splice(0)]) {
    panel.close();
  }
  await pass(60_000);
  expect(app.peers).toEqual([]);
  for (const kept of [app.programs, app.files, app.shared, app.saved, app.printed]) {
    kept.clear();
  }
  for (const list of [app.started, app.opened, app.commands, app.terminals, app.messages]) {
    list.length = 0;
  }
  app.unread = false;
  app.overlayId = null;
  app.panes = [];
  app.machines = [];
  app.spaces = [
    { id: "s-here", machine: null, folder: null, tabs: [] },
    { id: "s-far", machine: "mini", folder: null, tabs: [] },
  ];
  app.focused = { space: "s-far" };
});

/** @param {object[]} [processes] */
async function live(processes = [process("web-1")]) {
  const panel = await openPanel();
  panels.push(panel);
  panel.draw();
  await pass(1000);
  await collie.say({ reset: true, processes });
  await pass(1000);
  return panel;
}

/** @param {Panel} panel */
function on(panel) {
  return drawn(panel.tree);
}

/** @param {Panel} panel @param {...string} keys */
async function press(panel, ...keys) {
  for (const key of keys) {
    await panel.press(key);
  }
  await pass(600);
}

/** What collie was told there, without who asks. @param {string} what */
function told(what) {
  return app.started.flatMap(({ line, on: where }) =>
    where === machine && line.includes(`--json ${what}`) ? [line.split("--json ")[1]] : [],
  );
}

test("a run there is on show with its log, and the header names the machine", async () => {
  const panel = await live();
  await panel.layOut(602, 200);
  print([{ process: "web-1", ts: 1, line: "\u017elu\u0165ou\u010dk\u00fd \u72ac" }]);
  await pass(1000);
  expect(on(panel)).toContain(`"${machine}"`);
  expect(on(panel)).toContain('"\u017elu\u0165ou\u010dk\u00fd \u72ac"');
  expect(app.started.filter(({ on: where, line }) => where !== machine && !line.startsWith("hc "))).toEqual([]);
});

test("the list of targets there opens with what is known, reads it again there, and starts nothing", async () => {
  const panel = await live();
  const before = told("targets").length;
  await press(panel, "1");
  expect(on(panel)).toContain('"2 of 2"');
  expect(told("targets")).toHaveLength(before + 1);
  await panel.type("io");
  await press(panel, "enter");
  expect(on(panel)).toMatch(/id\("collie-name"\)[^]*?"ios"/);
  expect([...told("run"), ...told("stop")]).toEqual([]);
});

test("a key pressed right after the first drawing is done while the machine has not answered yet, and not again once it has", async () => {
  const panel = await openPanel();
  panels.push(panel);
  panel.draw();
  await panel.press("?");
  await pass(300);
  expect(on(panel)).toContain("collie-help-sheet");
  await press(panel, "?");
  await collie.say({ reset: true, processes: [process("web-1")] });
  await pass(1000);
  expect(on(panel)).toContain('"web"');
  expect(on(panel)).not.toContain("collie-help-sheet");
});

test.each([0, 300])("/run typed %i ms after the first drawing waits for the machine's answer and starts nothing there", async (after) => {
  const panel = await openPanel();
  panels.push(panel);
  panel.draw();
  await pass(after);
  for (const key of ["/", "r", "u", "n"]) {
    await panel.press(key);
  }
  await collie.say({ reset: true, processes: [process("web-1")] });
  await pass(1000);
  expect(told("run")).toEqual([]);
  expect(panel.input("search").focused).toBe(true);
  expect(panel.input("search").value()).toBe("run");
});

test("o opens the port under the host that Herdr knows, else under the machine's own name", async () => {
  const panel = await live([process("web-1", { port: 8080 })]);
  await press(panel, "o");
  expect(app.opened).toEqual([`http://${machine}:8080`]);
  app.machines = [{ name: machine, state: "connected", host: "attic.example" }];
  await press(panel, "o");
  expect(app.opened.at(-1)).toBe("http://attic.example:8080");
  expect(on(panel)).toContain('"opened http://attic.example:8080"');
});

test("a simulator there cannot be opened from here: the button and the key say so", async () => {
  const panel = await live([process("ios-1", { simulator: SIMULATOR })]);
  expect(on(panel)).toContain(`"\u2197 Simulator is on ${machine}"`);
  await press(panel, "o");
  expect(on(panel)).toContain(`"collie-web is on ${machine}: it can't be opened from here"`);
  await panel.does("collie-open", "on_click", {});
  expect(app.started.filter(({ line }) => line.startsWith("open "))).toEqual([]);
});

test("while the machine cannot be reached nothing starts there: the button and the key say so, until it is back", async () => {
  const panel = await live();
  const events = app.programs.get("--json events") ?? (() => ({ code: 1 }));
  const button = () =>
    on(panel)
      .split("\n")
      .find((line) => line.includes('id("collie-run-target")'));
  expect(button()).toContain("opacity(1)");
  app.machines = [{ name: machine, state: "unreachable" }];
  app.programs.set("--json events", () => {
    throw new Error("timed out");
  });
  await pass(25_000);
  expect(button()).toContain("opacity(0.5)");
  await press(panel, "r");
  expect(on(panel)).toContain(`"can't start web: ${machine} can't be reached"`);
  await panel.does("collie-run-target", "on_click", {});
  expect(told("run")).toEqual([]);
  app.programs.set("--json events", events);
  await pass(35_000);
  expect(button()).toContain("opacity(1)");
  await press(panel, "r");
  expect(told("run")).toEqual(["run web"]);
});

test("a problem's file opens in the editor there, in a split of the machine's space", async () => {
  const panel = await live();
  await press(panel, "p", "j", "enter");
  expect(app.commands).toEqual(['terminal.open {"argv":["vim","+5","a.rs"],"folder":"/code/app","place":"right"}']);
  expect(app.started.find(({ line }) => line === "printenv EDITOR")).toEqual({ line: "printenv EDITOR", on: machine });
});

test("while another machine's space is focused, no file is opened there, and the panel says why", async () => {
  const panel = await live();
  await press(panel, "p", "j");
  app.focused = { space: "s-here", cwd: "/home/here", tab: "t-here" };
  await press(panel, "enter");
  expect(app.commands).toEqual([]);
  expect(on(panel)).toContain(`"can't open a.rs: focus a space on ${machine} first"`);
});

test("a person who goes to another space while the editor is looked for gets no terminal there", async () => {
  /** @type {(printout: { code: number, stdout: string }) => void} */
  let answer = () => undefined;
  app.programs.set("printenv EDITOR", () => new Promise((resolve) => (answer = resolve)));
  const panel = await live();
  await press(panel, "p", "j", "enter");
  app.focused = { space: "s-here", cwd: "/home/here", tab: "t-here" };
  answer({ code: 0, stdout: "vim\n" });
  await pass(600);
  expect(app.commands).toEqual([]);
  expect(on(panel)).toContain(`"can't open a.rs: focus a space on ${machine} first"`);
});

test("without an editor there the panel says so, and macOS opens nothing on a screen nobody sees", async () => {
  app.programs.set("printenv", () => ({ code: 1 }));
  app.programs.delete("printenv EDITOR");
  const panel = await live();
  await press(panel, "p", "j", "enter");
  expect(on(panel)).toContain(`"can't open a.rs from here: $EDITOR is not set on ${machine}"`);
  expect(app.commands).toEqual([]);
  expect(app.started.filter(({ line }) => line.startsWith("open "))).toEqual([]);
});

test("a goes to the machine's terminal, and says why not when collie does not know it", async () => {
  app.terminals.push("t7", `${machine}/t7`);
  const panel = await live([process("web-1", { terminal: "t7" })]);
  await press(panel, "a");
  expect(app.commands).toEqual([`pane.focus {"terminal":"${machine}/t7"}`]);
  app.terminals.pop();
  await collie.say({ processes: [process("web-1", { terminal: "t7", output_at: app.now })] });
  await press(panel, "a");
  expect(on(panel)).toContain('"the terminal that started web is gone"');
  await collie.say({ processes: [process("web-1", { terminal: null, output_at: app.now })] });
  await press(panel, "a");
  expect(on(panel)).toContain('"collie does not know which terminal started web"');
  expect(app.commands).toHaveLength(1);
});

test("the repo of another worktree is read there, not in the same path on this computer", async () => {
  app.files.set("/code/fix/.git", "gitdir: /elsewhere/.git/worktrees/fix\n");
  app.files.set(`${machine}:/code/fix/.git`, "gitdir: /code/app/.git/worktrees/fix\n");
  const panel = await live([process("web-1"), process("api-2", { dir: "/code/fix", worktree: "/code/fix" })]);
  const there = on(panel);
  app.files.set(`${machine}:/code/odd/.git`, "gitdir: /elsewhere/.git/worktrees/odd\n");
  await collie.say({ reset: true, processes: [process("web-1"), process("api-2", { dir: "/code/odd", worktree: "/code/odd" })] });
  expect(there).toContain("other worktrees");
  expect(on(panel)).toContain("other projects");
});

test("a repo that cannot be read while the machine is out of reach is read again once it is back", async () => {
  app.files.set(`${machine}:/code/fix/.git`, "gitdir: /code/app/.git/worktrees/fix\n");
  const panel = await live();
  app.unread = true;
  await collie.say({ processes: [process("api-2", { dir: "/code/fix", worktree: "/code/fix" })] });
  await pass(3000);
  expect(on(panel)).not.toContain("other worktrees");
  app.unread = false;
  await pass(2000);
  expect(on(panel)).toContain("other worktrees");
});

test("a folder that cannot be looked up while the machine is out of reach is not taken for one without a repo", async () => {
  app.unread = true;
  app.given = { cwd: "/code/app/src", machine };
  const panel = await live([process("web-1")]);
  app.unread = false;
  await pass(2000);
  expect(on(panel)).toContain('"web"');
  expect(on(panel)).not.toContain("other projects");
});

test("a Tuist file is looked for there, not on this computer", async () => {
  app.programs.set("--json targets", says({ targets: [] }));
  app.files.set("/code/app/Project.swift", "this computer's");
  app.files.set(`${machine}:/code/app/Workspace.swift`, "");
  const panel = await live([]);
  expect(on(panel)).toContain("tuist generate");
  expect(on(panel)).toContain("Workspace.swift");
  expect(on(panel)).not.toContain("Project.swift");
});

test("a Tuist file that could not be looked for is looked for again", async () => {
  /** @type {(printout: { code: number, stdout: string }) => void} */
  let answer = () => undefined;
  app.programs.set("--json targets", () => new Promise((resolve) => (answer = resolve)));
  app.files.set(`${machine}:/code/app/Project.swift`, "");
  const panel = await live([]);
  app.unread = true;
  answer({ code: 0, stdout: '{"targets":[]}' });
  await pass(3000);
  expect(on(panel)).toContain("No targets found in /code/app");
  expect(on(panel)).not.toContain("tuist generate");
  app.unread = false;
  await pass(2000);
  expect(on(panel)).toContain("tuist generate");
  expect(on(panel)).toContain("Project.swift");
});

test("a Tuist file that is not there is not looked for again", async () => {
  app.programs.set("--json targets", says({ targets: [] }));
  const panel = await live([]);
  await pass(3000);
  app.files.set(`${machine}:/code/app/Project.swift`, "");
  await pass(5000);
  expect(on(panel)).toContain("No targets found in /code/app");
  expect(on(panel)).not.toContain("tuist generate");
});

test("run, stop and take-over act there, in the target's folder", async () => {
  const panel = await live([process("web-1", { holder: "claude:12" })]);
  app.programs.set("run web", () => ({ code: 1, stderr: HELD }));
  app.programs.set("run --take web", says(process("web-2")));
  await press(panel, "r");
  expect(on(panel)).toContain('"Take over web?"');
  await press(panel, "y");
  expect(told("run")).toEqual(["run web", "run --take web"]);
  await collie.say({ processes: [process("web-2", { since: 2 })], removed: ["web-1"] });
  app.programs.set("--json stop", says({ stopped: ["web-2"] }));
  await press(panel, "s");
  expect(told("stop")).toHaveLength(1);
});

test.each([
  ["refuses an agent's dib without --take", true],
  ["does not know --take", false],
])("n and x renew and release there with a collie that %s, and say the same", async (_collie, knowsTake) => {
  const panel = await live();
  await collie.say({ leases: [{ id: 5, resource: "port", port: 8080, holder: "claude:12", agent: "reviewer", acquired_at: 0 }] });
  const unknown = { code: 2, stderr: "error: unexpected argument '--take' found\n\nUsage: collie dibs release <ID>\n" };
  const refused = { code: 1, stderr: '{"error":{"code":"held","message":"port 8080 is held by claude:12"}}' };
  app.programs.set("--json dibs", (args) =>
    args.includes("--take") === knowsTake ? { code: 0, stdout: "{}" } : knowsTake ? refused : unknown,
  );
  await press(panel, "4", "n");
  expect(on(panel)).toContain('"renewed port 8080 for 2h"');
  await press(panel, "x");
  expect(on(panel)).toContain('"released port 8080"');
  expect(told("dibs")).toEqual(["dibs renew 5", "dibs release 5"].flatMap((line) => [`${line} --take`, ...(knowsTake ? [] : [line])]));
});

test("a run there ends as its daemon is stopped: the panel says that it is gone, and reads nothing that would start it again", async () => {
  const panel = await live();
  await pass(3000);
  app.started.length = 0;
  app.programs.set("--json events", () => ({ code: 1, stderr: '{"error":{"code":"unavailable","message":"the daemon is gone"}}' }));
  await collie.say({ processes: [process("web-1", { state: "exited", ended_at: 9 })] });
  await pass(10_000);
  expect(on(panel)).toContain(`Collie's daemon on ${machine} is gone`);
  expect(told("").filter((line) => !line?.startsWith("events"))).toEqual([]);
});

test("a machine whose clock is an hour ahead makes no age wrong", async () => {
  app.programs.set("date +%s", () => ({ code: 0, stdout: `${String(Math.floor((app.now + HOUR) / 1000))}\n` }));
  const panel = await live([process("web-1", { since: app.now + HOUR - 5 * 60_000 })]);
  expect(on(panel)).toContain("5m");
  await collie.say({ processes: [process("web-1", { since: app.now + 2 * HOUR })] });
  expect(on(panel)).not.toMatch(/-\d+[smh]/);
});

test("the global keys act on the focused space's machine", async () => {
  app.programs.set("--json status", says({ processes: [process("web-1")] }));
  app.programs.set("--json run ", says(process("web-2")));
  app.programs.set("--json stop ", says({ stopped: ["web-1"] }));
  app.shared.set("collie.targets", [{ machine, folder: "/code/app", target: { name: "web", dir: "/code/app" } }]);
  await globalKey("collie-run");
  await pass(3000);
  expect(told("run")).toEqual(["run web"]);
  await globalKey("collie-stop");
  await pass(3000);
  expect(told("stop")).toEqual(["stop -- web-1"]);
  expect(app.started.filter(({ on: where, line }) => where !== machine && !line.startsWith("hc "))).toEqual([]);
});

test("a global key starts nothing while the folder there cannot be looked into", async () => {
  app.unread = true;
  await globalKey("collie-run");
  await pass(3000);
  expect(app.messages).toEqual([{ title: "couldn't look into /code/app", body: `${machine} did not answer.`, level: "error" }]);
  expect(told("run")).toEqual([]);
});

/** Which machines a program was started on since the test last looked. */
function machinesAsked() {
  return [...new Set(app.started.splice(0).flatMap(({ line, on: where }) => (line.startsWith("hc ") ? [] : [where])))];
}

test("a panel over the window stays on its machine after a reload, wherever the person is by then", async () => {
  await globalKey("collie");
  await pass(1000);
  expect(machinesAsked()).toEqual([machine]);
  app.focused = { space: "s-here", cwd: "/home/here", tab: "t-here" };
  const old = await reloadOverlays();
  await pass(1000);
  for (const each of old) {
    each.close();
  }
  app.programs.set("--json targets", says({ targets: [target("web")] }));
  await collie.say({ reset: true, processes: [process("web-1")] });
  await pass(3000);
  expect(on(/** @type {Panel} */ (app.overlays[0]))).toContain(`"${machine}"`);
  expect(machinesAsked()).toEqual([machine]);
});

test("a panel that gets the id of one that closed is where the person opened it", async () => {
  app.overlayId = "o-again";
  await globalKey("collie");
  await pass(1000);
  app.overlays.pop()?.close();
  await pass(1000);
  machine = `${machine}b`;
  app.spaces = [{ id: "s-there", machine, folder: "/code/shop", tabs: [{ id: "t-there" }] }];
  app.focused = { space: "s-there", cwd: "/code/shop", tab: "t-there" };
  collie = collieThere();
  app.started.length = 0;
  await globalKey("collie");
  await pass(1000);
  expect(machinesAsked()).toEqual([machine]);
});

test("a panel in a pane, told nothing after a reload, takes the machine of the space it is in, not of the focused one", async () => {
  app.given = null;
  app.panes = [{ mod: "collie", pane: "p1", tab: "t-there", focused: false }];
  app.focused = { space: "s-here", cwd: "/home/here", tab: "t-here" };
  const panel = await live();
  expect(on(panel)).toContain(`"${machine}"`);
  expect(machinesAsked()).toEqual([machine]);
});
