import { afterEach, beforeEach, expect, test } from "bun:test";
import { sharedLink } from "../../mods/collie/flows/link.js";
import { app, openPanel, pass } from "../support/app.js";
import { drawn } from "../support/kit.js";
import { choice, process, SIMULATORS, target } from "../support/samples.js";

/** @typedef {Awaited<ReturnType<typeof openPanel>>} Panel */
/** @typedef {{ code: number, stdout?: string, stderr?: string }} Printout */

const QUIET = { more: false, protocol: 1 };
const HELD = '{"error":{"code":"held","message":"web is held by claude:12 (reviewer); pass --take to take it over"}}';
const LATER = " \u2014 applies on next run (r to restart)";

/** @type {Panel[]} */
let panels = [];
/** @type {import("../../mods/collie/core/protocol.js").Target[]} */
let targets = [];
/** @type {import("../../mods/collie/core/protocol.js").Process[]} */
let past = [];

beforeEach(() => {
  app.given = { cwd: "/code/app", machine: null };
  app.checked = false;
  app.visible = true;
  app.listening = true;
  app.connectTakes = 0;
  app.readTakes = 0;
  app.unsaved = "";
  app.built = undefined;
  app.saved.clear();
  app.files.clear();
  app.files.set("/state/desktop.json", '{"protocol":1,"port":4000,"token":"t1"}');
  app.files.set("/code/app/.git/HEAD", "ref: refs/heads/main\n");
  app.peers.length = 0;
  targets = [target("web"), target("ios", { kind: "app", sim: choice() }), target("gen", { kind: "build" })];
  past = [];
  app.answers.set("targets", () => ({ result: { targets } }));
  app.answers.set("history", () => ({ result: { runs: past } }));
  app.answers.set("sims", () => ({ result: SIMULATORS }));
});
afterEach(async () => {
  app.peer.say({ ...QUIET, cursor: "end", reset: true });
  await pass(1000);
  for (const panel of panels.splice(0)) {
    panel.close();
  }
  await pass(60_000);
  for (const kept of [app.answers, app.programs, app.links]) {
    kept.clear();
  }
  for (const list of [app.started, app.opened, app.commands, app.terminals, app.messages]) {
    list.length = 0;
  }
});

/** @param {object[]} processes @param {object} others */
async function live(processes = [], others = {}) {
  const panel = await openPanel();
  panels.push(panel);
  panel.draw();
  await pass(1000);
  app.peer.say({ ...QUIET, cursor: "c1", reset: true, processes, ...others });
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

async function simulatorsRead() {
  for (let looks = 0; sharedLink(null).reads("/code/app").sims.kind !== "ready"; looks += 1) {
    expect(looks).toBeLessThan(100);
    await pass(10);
  }
}

/** Every `collie run` so far, without what stands before its own arguments. */
function runs() {
  return app.started.flatMap(({ line }) => (line.includes("--json run ") ? [line.slice(line.indexOf("run "))] : []));
}

/** What the panels asked collie's port, without who asks. @param {string} method */
function asked(method) {
  return app.peers
    .flatMap(({ sent }) => sent)
    .filter((line) => line["method"] === method)
    .map((line) => Object.fromEntries(Object.entries(line["params"] ?? {}).filter(([name]) => name !== "holder" && name !== "terminal")));
}

/** @param {string} id @param {Parameters<typeof process>[1]} different */
function printed(id, different = {}) {
  return { code: 0, stdout: JSON.stringify(process(id, different)) };
}

/** A program that goes on until the test ends it. @param {string} part */
function slow(part) {
  /** @type {((printout: Printout) => void)[]} */
  const ends = [];
  app.programs.set(
    part,
    () =>
      new Promise((resolve) => {
        ends.push(resolve);
      }),
  );
  return {
    /** @param {Printout} printout */
    end: async (printout) => {
      ends.shift()?.(printout);
      await pass(600);
    },
  };
}

test("r runs the chosen target; the new run is on show, and the message goes after 4 s", async () => {
  const panel = await live();
  expect(on(panel)).toContain('"\u25b6 Run"');
  app.programs.set("run web", () => printed("web-1"));
  await press(panel, "r");
  expect(runs()).toEqual(["run web"]);
  expect(on(panel)).toContain('"started web"');
  await say({ processes: [process("web-1", { port: 8080 })] });
  expect(on(panel)).toContain('"running :8080"');
  await pass(4000);
  expect(on(panel)).not.toContain('"started web"');
});

const HUNG = { code: 1, stderr: "\n<collie-shell 137>\n" };

/** The person has zsh, and it hangs in its files. @param {() => Printout | Promise<Printout>} start  What a start without it gives. */
function hungShell(start = () => printed("web-1")) {
  app.programs.set("printenv SHELL", () => ({ code: 0, stdout: "/bin/zsh\n" }));
  app.programs.set("run web", (/** @type {string[]} */ args) => (args[0] === "-c" ? HUNG : start()));
}

test("a start goes through the person's shell, and takes over the same way", async () => {
  const panel = await live();
  app.programs.set("printenv SHELL", () => ({ code: 0, stdout: "/bin/zsh\n" }));
  app.programs.set("run web", () => ({ code: 1, stderr: HELD }));
  app.programs.set("run --take web", () => printed("web-2"));
  await press(panel, "r");
  await press(panel, "y");
  const starts = app.started.filter(({ line }) => line.includes("--json run "));
  expect(starts).toHaveLength(2);
  expect(starts.every(({ line }) => line.startsWith("/bin/sh -c ") && line.includes(" /bin/zsh "))).toBeTrue();
  expect(on(panel)).toContain('"started web"');
});

test("a start without the shell's variables says which are missing and why, for 20 s", async () => {
  const panel = await live();
  hungShell();
  await press(panel, "r");
  expect(runs()).toEqual(["run web", "run web"]);
  const text = "started web without the variables from your shell's startup files: zsh did not finish them in 10 s";
  expect(on(panel)).toContain(text);
  await pass(15_000);
  expect(on(panel)).toContain(text);
  await pass(6000);
  expect(on(panel)).not.toContain(text);
});

test("a start that fails without the shell's variables says both reasons", async () => {
  const panel = await live();
  hungShell(() => ({ code: 1, stderr: '{"error":{"code":"error","message":"PORT is not set"}}' }));
  await press(panel, "r");
  expect(on(panel)).toContain("PORT is not set (without the variables from your shell's startup files: zsh did not finish them in 10 s)");
});

test("nothing but a start goes through the person's shell", async () => {
  const panel = await live([process("web-1", { port: 80 })]);
  hungShell();
  await press(panel, "2", "3", "4", "1", "escape", "s");
  await pass(60_000);
  expect(app.started.filter(({ line }) => line.includes("SHELL") || line.startsWith("/bin/sh"))).toEqual([]);
});

test("R does the same as r", async () => {
  const panel = await live();
  app.programs.set("run web", () => printed("web-1"));
  await press(panel, "shift-r");
  expect(runs()).toEqual(["run web"]);
  expect(on(panel)).toContain('"started web"');
});

test("a second press while the run is under way starts nothing; after it, r restarts", async () => {
  const panel = await live();
  const run = slow("run web");
  await press(panel, "r");
  await click(panel, "collie-run-target");
  expect(runs()).toHaveLength(1);
  expect(on(panel)).toContain('"web is already starting"');
  await run.end(printed("web-1"));
  await say({ processes: [process("web-1")] });
  expect(on(panel)).toContain('"\u21bb Restart');
  await press(panel, "r");
  expect(runs()).toHaveLength(2);
});

test("r on a finished run starts nothing while a newer one is live, and runs it again once that has ended", async () => {
  const old = process("web-1", { since: 1, state: "crashed", code: 1, ended_at: 2 });
  const panel = await live([old, process("web-2", { since: 3 })]);
  app.programs.set("run web", () => printed("web-3", { since: 5 }));
  await click(panel, "collie-recent");
  await click(panel, "collie-run-web-1");
  expect(on(panel)).not.toContain("collie-run-target");
  await press(panel, "r");
  expect(runs()).toEqual([]);
  expect(on(panel)).toContain('"this run of web has ended: a newer one is live"');
  await say({ processes: [old, process("web-2", { since: 3, state: "exited", code: 0, ended_at: 4 })] });
  expect(on(panel)).toContain('"\u25b6 Run"');
  await press(panel, "r");
  expect(runs()).toEqual(["run web"]);
});

test("beside a live build-only run r runs the target, and says so; with a full run live as well it restarts that one", async () => {
  const build = process("web-1", { since: 1, scope: "build-only", state: "building" });
  const panel = await live([build]);
  app.programs.set("run web", () => printed("web-2", { since: 2 }));
  expect(on(panel)).toContain('"\u25b6 Run"');
  expect(on(panel)).not.toContain("Restart");
  await press(panel, "r");
  expect(runs()).toEqual(["run web"]);
  await say({ processes: [build, process("web-2", { since: 2 })] });
  await click(panel, "collie-run-web-1");
  expect(on(panel)).toContain('"\u21bb Restart"');
  await press(panel, "r");
  expect(runs()).toEqual(["run web", "run web"]);
});

test("a held target is taken only after y", async () => {
  const held = process("web-1", { holder: "claude:12", agent: "reviewer", since: app.now - 60_000 });
  const panel = await live([held]);
  app.programs.set("run web", () => ({ code: 1, stderr: HELD, stdout: "" }));
  app.programs.set("run --take web", () => printed("web-2"));
  await press(panel, "r");
  expect(on(panel)).toContain('"Take over web?"');
  expect(on(panel)).toContain("claude:12 (reviewer) has been running it for a minute");
  await press(panel, "r", "enter", "space");
  expect(runs()).toEqual(["run web"]);
  await press(panel, "y");
  expect(runs()).toEqual(["run web", "run --take web"]);
  expect(on(panel)).not.toContain('"Take over web?"');
});

/** @type {[string, (panel: Panel) => Promise<void>][]} */
const NOES = [
  ["n", (panel) => press(panel, "n")],
  ["esc", (panel) => press(panel, "escape")],
  ["its button", (panel) => click(panel, "collie-answer-n")],
  ["a click outside", (panel) => click(panel, "collie-sheet")],
  [
    "the panel that closes",
    async (panel) => {
      panel.close();
      await pass(1000);
    },
  ],
];

test.each(NOES)("a held target stays with its holder after %s", async (_what, no) => {
  const panel = await live([process("web-1", { holder: "claude:12" })]);
  app.programs.set("run web", () => ({ code: 1, stderr: HELD, stdout: "" }));
  await press(panel, "r");
  expect(on(panel)).toContain('"Take over web?"');
  await no(panel);
  expect(runs()).toEqual(["run web"]);
});

test("the button of the question takes over, and a refusal while something else is open only says so", async () => {
  const panel = await live([process("web-1", { holder: "claude:12" })]);
  const run = slow("run web");
  await press(panel, "r", "v");
  await run.end({ code: 1, stderr: HELD, stdout: "" });
  expect(on(panel)).not.toContain('"Take over web?"');
  expect(on(panel)).toContain('"web is held by claude:12 (reviewer): run it again to take it over"');
  await press(panel, "escape", "r");
  await run.end({ code: 1, stderr: HELD, stdout: "" });
  await click(panel, "collie-answer-y");
  expect(runs().at(-1)).toBe("run --take web");
});

test("a failed run says collie's error, and one that timed out is still starting when collie lists it", async () => {
  const panel = await live();
  app.programs.set("run web", () => ({ code: 1, stderr: '{"error":{"code":"config","message":"no such target: web"}}', stdout: "" }));
  await press(panel, "r");
  expect(on(panel)).toContain('"no such target: web"');
  /** What the app does with a program that takes longer than it may. */
  const outlast = async () => {
    /** @type {(reason: Error) => void} */
    let end = () => undefined;
    app.programs.set(
      "run web",
      () =>
        new Promise((_resolve, reject) => {
          end = reject;
        }),
    );
    await press(panel, "r");
    await pass(600_000);
    end(new Error("timed out"));
    await pass(600);
  };
  await outlast();
  expect(on(panel)).toContain('"collie did not start web in time"');
  await say({ processes: [process("web-1", { state: "building" })] });
  await outlast();
  expect(on(panel)).toContain('"still starting web"');
});

test("an exec run cannot be run again, and has no button for it", async () => {
  const panel = await live([process("cargo test-2", { kind: "exec" })]);
  expect(on(panel)).not.toContain("collie-run-target");
  await press(panel, "r");
  expect(on(panel)).toContain("An exec run cannot be run again: cargo test has no target.");
  expect(runs()).toEqual([]);
});

test("the answer to an earlier press changes nothing after a newer one", async () => {
  const panel = await live();
  const web = slow("run web");
  app.programs.set("run ios", () => printed("ios-2", { target: "ios" }));
  await press(panel, "r", "1", "down", "enter", "r");
  expect(on(panel)).toContain('"started ios"');
  await web.end({ code: 1, stderr: HELD, stdout: "" });
  expect(on(panel)).not.toContain('"Take over web?"');
  expect(on(panel)).toContain('"web is held by claude:12 (reviewer): run it again to take it over"');
  expect(on(panel)).toContain('"iPhone 17 Pro \u25be"');
});

test("a run that is gone after collie began anew can only be run: nothing to stop or to open", async () => {
  const panel = await live([process("web-1", { port: 8080 })]);
  expect(on(panel)).toContain("collie-stop");
  await say({ reset: true });
  expect(on(panel)).toContain('"\u25b6 Run"');
  expect(on(panel)).not.toContain("collie-stop");
  await press(panel, "s", "o");
  expect(asked("stop")).toEqual([]);
  expect(app.opened).toEqual([]);
});

test("a panel that closes while its run starts changes nothing in the other one", async () => {
  const panel = await live();
  const other = await live();
  const run = slow("run web");
  await press(panel, "r");
  panel.close();
  await run.end({ code: 1, stderr: HELD, stdout: "" });
  expect(on(other)).not.toContain('"Take over web?"');
  await press(other, "1", "down", "enter");
  expect(on(other)).toContain('"iPhone 17 Pro \u25be"');
});

test("s stops no run that appeared by itself while a dib was selected", async () => {
  targets = [];
  const panel = await live([], { leases: [LEASE] });
  await press(panel, "4");
  expect(on(panel)).toContain("collie-release");
  await say({ processes: [process("api-1", { holder: "claude:12" })] });
  await press(panel, "s");
  expect(asked("stop")).toEqual([]);
});

test("s stops the run on show by its id; once it has ended, s says so", async () => {
  const panel = await live([process("web-7")]);
  app.answers.set("stop", () => ({ result: {} }));
  await click(panel, "collie-stop");
  expect(asked("stop")).toEqual([{ cwd: "/code/app", target: "web-7" }]);
  expect(on(panel)).toContain('"stopped web"');
  await say({ processes: [process("web-7", { state: "stopped", ended_at: app.now })] });
  await press(panel, "s");
  expect(asked("stop")).toHaveLength(1);
  expect(on(panel)).toContain('"this run of web has ended"');
  expect(on(panel)).not.toContain("collie-stop");
});

test("a stop that collie refuses says why, and a second press waits for the first", async () => {
  const panel = await live([process("web-7")]);
  app.answers.set("stop", () => null);
  await press(panel, "s", "s");
  expect(asked("stop")).toHaveLength(1);
  const id = app.peer.sent.find((line) => line["method"] === "stop")?.["id"];
  app.peer.say({ id, error: { code: "held", message: "web is held by claude:12" } });
  await pass(600);
  expect(on(panel)).toContain('"web is held by claude:12"');
  await press(panel, "s");
  expect(asked("stop")).toHaveLength(2);
});

test("a stop pressed before the link is back is not sent when the window was hidden again first", async () => {
  const panel = await live([process("web-7")]);
  app.answers.set("stop", () => ({ result: {} }));
  app.visible = false;
  panel.shown = false;
  await pass(10_000);
  panel.shown = true;
  panel.draw();
  await panel.press("s");
  panel.shown = false;
  await pass(10_000);
  expect(app.messages).toEqual([]);
  app.visible = true;
  panel.shown = true;
  panel.draw();
  await pass(3000);
  expect(app.messages.map(({ title }) => title)).toEqual([
    "The window was hidden before Collie had a connection: what you asked for was not sent.",
  ]);
  expect(asked("stop")).toEqual([]);
  await press(panel, "s");
  expect(asked("stop")).toHaveLength(1);
});

test("a stop that waits for the connection when its panel closes says that it was not sent", async () => {
  const panel = await live([process("web-7")]);
  app.connectTakes = 5000;
  app.peer.drop();
  await pass(1000);
  await press(panel, "s");
  panel.close();
  expect(app.messages.map(({ title }) => title)).toEqual([
    "Collie's panel closed before it had a connection: what you asked for was not sent.",
  ]);
});

test("a stop dropped while the window was hidden is told when the panel closes before the window is back", async () => {
  const panel = await live([process("web-7")]);
  app.visible = false;
  panel.shown = false;
  await pass(10_000);
  panel.shown = true;
  panel.draw();
  await panel.press("s");
  panel.shown = false;
  await pass(10_000);
  expect(app.messages).toEqual([]);
  panel.close();
  expect(app.messages.map(({ title }) => title)).toEqual([
    "Collie's panel closed before it had a connection: what you asked for was not sent.",
  ]);
});

test("o opens the port in the browser, or the simulator", async () => {
  const panel = await live([process("web-1", { port: 8080 })]);
  await press(panel, "o");
  expect(app.opened).toEqual(["http://localhost:8080"]);
  expect(on(panel)).toContain('"opened http://localhost:8080"');
  await say({ processes: [process("web-1", { simulator: { name: "collie-web", udid: "U-1" } })] });
  expect(on(panel)).toContain('"\u2197 Open simulator');
  await press(panel, "o");
  expect(app.opened).toHaveLength(1);
  expect(app.started.at(-1)?.line).toBe("open devices://device/open?id=U-1");
  expect(on(panel)).toContain('"opened DeviceHub on collie-web"');
});

test("a goes to the terminal that started the run while it is there", async () => {
  app.terminals.push("t7");
  const panel = await live([process("web-1", { terminal: "t7" })]);
  await press(panel, "a");
  expect(app.commands).toEqual(['pane.focus {"terminal":"t7"}']);
  app.terminals.length = 0;
  await say({ processes: [process("web-1", { terminal: "t7", output_at: app.now })] });
  await click(panel, "collie-terminal");
  expect(app.commands).toHaveLength(1);
  expect(on(panel)).toContain('"the terminal that started web is gone"');
});

test("1 and the name in the header open the list of targets; only enter and a click on a row choose, and nothing starts", async () => {
  const panel = await live([process("api-1")]);
  const before = on(panel);
  await press(panel, "1");
  expect(panel.input("target").focused).toBe(true);
  expect(on(panel)).toContain('"3 of 3"');
  await panel.type("io");
  expect(on(panel)).toContain('"1 of 3"');
  await press(panel, "down", "escape");
  expect(on(panel)).toBe(before);
  await click(panel, "collie-name");
  expect(panel.input("target").value()).toBe("");
  await panel.type("io");
  await press(panel, "enter");
  expect(on(panel)).not.toContain("collie-target-input");
  expect(on(panel)).toMatch(/id\("collie-name"\)[^]*?"ios"/);
  await press(panel, "1");
  await click(panel, "collie-pick-/code/app/gen");
  expect(on(panel)).toMatch(/id\("collie-name"\)[^]*?"gen"/);
  expect(runs()).toEqual([]);
  expect(asked("stop")).toEqual([]);
});

test("the list keeps its rows while the targets are read again, and a new answer changes neither the search nor the run on show", async () => {
  const panel = await live([process("web-1")]);
  app.answers.set("targets", () => null);
  await press(panel, "1");
  await panel.type("g");
  expect(on(panel)).toContain('"1 of 3"');
  const question = app.peer.sent.filter(({ method }) => method === "targets").at(-1);
  app.peer.say({ id: question?.["id"], result: { targets: [...targets, target("gql")] } });
  await pass(1000);
  expect(on(panel)).toContain('"2 of 4"');
  await press(panel, "escape");
  expect(on(panel)).toMatch(/id\("collie-name"\)[^]*?"web"/);
});

test("the list goes to its highlight when it opens, and when that or the text changes, not at news", async () => {
  const panel = await live([process("web-1")]);
  await press(panel, "1");
  expect(panel.scrollOf("sims").wanted).toBe(0);
  await press(panel, "down");
  expect(panel.scrollOf("sims").wanted).toBe(1);
  Object.assign(panel.scrollOf("sims"), { wanted: null });
  await say({ processes: [process("web-1", { port: 8080 })] });
  expect(panel.scrollOf("sims").wanted).toBeNull();
  await panel.type("g");
  expect(panel.scrollOf("sims").wanted).toBe(0);
});

const LEASE = { id: 5, resource: "port", port: 8080, holder: "herdr-collie", agent: null, acquired_at: 0 };

test("4 or a click selects a dib under its run, and neither changes the run on show, starts or stops anything", async () => {
  const panel = await live([process("web-1"), process("gen-2", { since: app.now, leases: [5] })], { leases: [LEASE] });
  const followed = asked("follow");
  expect(on(panel)).not.toContain("collie-release");
  await press(panel, "4");
  expect(on(panel)).toContain("collie-release");
  await press(panel, "escape");
  expect(on(panel)).not.toContain("collie-release");
  await click(panel, "collie-dib-5-gen-2");
  expect(on(panel)).toContain("collie-release");
  expect(asked("follow")).toEqual(followed);
  expect([...runs(), ...asked("stop"), ...asked("lease.release"), ...asked("lease.renew")]).toEqual([]);
});

test("4 goes through all the dibs and then to the first again, and s still stops the run on show", async () => {
  const loose = { ...LEASE, id: 6, port: 9090 };
  const panel = await live([process("web-1"), process("gen-2", { since: app.now, leases: [5] })], { leases: [loose, LEASE] });
  app.answers.set("lease.renew", () => ({ result: {} }));
  for (const id of [5, 6, 5]) {
    await press(panel, "4", "n");
    expect(asked("lease.renew").at(-1)).toEqual({ id, take: true });
  }
  await press(panel, "s");
  expect(asked("stop")).toEqual([{ cwd: "/code/app", target: "web-1" }]);
});

test("tab goes between the running list and the log", async () => {
  const panel = await live([process("api-1"), process("gen-2", { since: app.now })], { leases: [LEASE] });
  const followed = () => asked("follow").at(-1);
  await press(panel, "tab", "down");
  expect(followed()).toEqual({ logs: ["api-1"] });
  await press(panel, "tab", "down");
  expect(followed()).toEqual({ logs: ["gen-2"] });
  await press(panel, "shift-tab", "up");
  expect(followed()).toEqual({ logs: ["gen-2"] });
  await press(panel, "shift-tab", "up");
  expect(followed()).toEqual({ logs: ["api-1"] });
});

test("the recent runs open by key and by click, show an ended run's log, and leave out other projects", async () => {
  app.files.set("/code/fix/.git", "gitdir: /code/app/.git/worktrees/fix\n");
  app.files.set("/code/shop/.git/HEAD", "ref: refs/heads/main\n");
  /** @param {string} id @param {number} ended_at @param {string} folder */
  const ended = (id, ended_at, folder = "/code/app") =>
    process(id, { state: "exited", code: 0, since: 0, ended_at, dir: folder, worktree: folder });
  past = [ended("web-1", 30), ended("web-2", 20), ended("fix-3", 10, "/code/fix"), ended("shop-4", 40, "/code/shop")];
  past.push(...Array.from({ length: 5 }, (_, at) => ended(`old-${String(at)}`, at)));
  const panel = await live([process("api-1")]);
  const followed = () => asked("follow").at(-1);
  expect(on(panel)).toContain("RECENT");
  await press(panel, "3");
  expect(followed()).toEqual({ logs: ["api-1"] });
  await press(panel, "down");
  expect(followed()).toEqual({ logs: ["web-1"] });
  await press(panel, "down");
  expect(followed()).toEqual({ logs: ["web-2"] });
  await press(panel, "left");
  expect(followed()).toEqual({ logs: ["web-1"] });
  await press(panel, "left");
  expect(followed()).toEqual({ logs: ["api-1"] });
  await press(panel, "right");
  expect(followed()).toEqual({ logs: ["web-1"] });
  await click(panel, "collie-run-fix-3");
  expect(followed()).toEqual({ logs: ["fix-3"] });
  expect(on(panel)).not.toContain("collie-run-shop-4");
  expect(on(panel)).not.toContain("collie-run-old-0");
  await click(panel, "collie-recent-more");
  expect(on(panel)).toContain("collie-run-old-0");
  await click(panel, "collie-recent");
  expect(on(panel)).not.toContain("collie-run-web-1");
  expect(followed()).toEqual({ logs: ["fix-3"] });
  expect(runs()).toEqual([]);
});

test("the runs of a deleted worktree in the repo's folder stay with the repo, those of another repo in there do not", async () => {
  app.files.set("/code/app/vendor/lib/.git/HEAD", "ref: refs/heads/main\n");
  const gone = { dir: "/code/app/.claude/worktrees/x", worktree: "/code/app/.claude/worktrees/x" };
  const lib = { dir: "/code/app/vendor/lib", worktree: "/code/app/vendor/lib" };
  const ended = /** @type {const} */ ({ state: "exited", code: 0, since: 0, ended_at: 10 });
  past = [process("gone-1", { ...ended, ...gone }), process("lib-2", { ...ended, ...lib })];
  const panel = await live([process("api-3"), process("bot-4", gone)]);
  await press(panel, "3");
  expect(on(panel)).toContain("collie-run-gone-1");
  expect(on(panel)).not.toContain("collie-run-lib-2");
  expect(on(panel)).toContain("other worktrees");
  expect(on(panel)).not.toContain("other projects");
});

test("n renews the selected dib and a click releases it", async () => {
  const panel = await live([], { leases: [LEASE] });
  app.answers.set("lease.release", () => ({ result: {} }));
  app.answers.set("lease.renew", () => ({ result: {} }));
  await press(panel, "4", "n");
  expect(asked("lease.renew")).toEqual([{ id: 5, take: true }]);
  expect(asked("lease.release")).toEqual([]);
  expect(on(panel)).toContain('"renewed port 8080 for 2h"');
  await click(panel, "collie-release");
  expect(asked("lease.release")).toEqual([{ id: 5, take: true }]);
  expect(on(panel)).toContain('"released port 8080"');
});

test("a click renews the selected dib and x releases it", async () => {
  const panel = await live([], { leases: [LEASE] });
  app.answers.set("lease.release", () => ({ result: {} }));
  app.answers.set("lease.renew", () => ({ result: {} }));
  await press(panel, "4");
  await click(panel, "collie-renew");
  expect(asked("lease.renew")).toEqual([{ id: 5, take: true }]);
  expect(asked("lease.release")).toEqual([]);
  await press(panel, "x");
  expect(asked("lease.release")).toEqual([{ id: 5, take: true }]);
});

test("n and x work on an agent's dib with a collie that refuses them without take, and a refusal is shown in collie's words", async () => {
  const panel = await live([], { leases: [{ ...LEASE, holder: "claude:12", agent: "reviewer" }] });
  const refused = { error: { code: "held", message: "port 8080 is held by claude:12" } };
  for (const method of ["lease.renew", "lease.release"]) {
    app.answers.set(method, ({ take }) => (take === true ? { result: {} } : refused));
  }
  await press(panel, "4", "n");
  expect(on(panel)).toContain('"renewed port 8080 for 2h"');
  await press(panel, "x");
  expect(on(panel)).toContain('"released port 8080"');
  app.answers.set("lease.release", () => refused);
  await press(panel, "4", "x");
  expect(on(panel)).toContain('"port 8080 is held by claude:12"');
  expect(asked("lease.release")).toHaveLength(2);
});

test("x releases nothing without a selected dib, and does not go on to the next one when the selected one is gone", async () => {
  const panel = await live([], { leases: [LEASE, { ...LEASE, id: 6, port: 9090 }] });
  await press(panel, "x", "4");
  expect(on(panel)).toContain("collie-release");
  await say({ leases: [{ ...LEASE, id: 6, port: 9090 }] });
  expect(on(panel)).not.toContain("collie-release");
  await press(panel, "x");
  expect(asked("lease.release")).toEqual([]);
});

test("the second click of a double-click on a dib does not press the button that the first one brought", async () => {
  const panel = await live([], { leases: [LEASE] });
  await panel.does("collie-dib-5", "on_click", { click_count: 1 });
  await panel.does("collie-release", "on_click", { click_count: 2 });
  await panel.does("collie-renew", "on_click", { click_count: 2 });
  expect([...asked("lease.release"), ...asked("lease.renew")]).toEqual([]);
  await panel.does("collie-release", "on_click", { click_count: 1 });
  expect(asked("lease.release")).toEqual([{ id: 5, take: true }]);
});

test("x and n on a dib that was scrolled out of view only bring it back, and act when pressed again", async () => {
  const panel = await live([], { leases: [LEASE] });
  app.answers.set("lease.release", () => ({ result: {} }));
  app.answers.set("lease.renew", () => ({ result: {} }));
  await press(panel, "4");
  const list = panel.scrollOf("list");
  for (const [keystroke, method] of /** @type {const} */ ([
    ["n", "lease.renew"],
    ["x", "lease.release"],
  ])) {
    Object.assign(list, { y: 500, height: 100, wanted: null });
    await press(panel, keystroke);
    expect(asked(method)).toEqual([]);
    expect(list.wanted).not.toBe(null);
    expect(on(panel)).toContain(`port 8080 was out of view: press ${keystroke} again`);
    Object.assign(list, { y: 0 });
    await press(panel, keystroke);
    expect(asked(method)).toEqual([{ id: 5, take: true }]);
  }
});

test("x releases no dib that new runs above it pushed out of view", async () => {
  const panel = await live([], { leases: [LEASE] });
  await press(panel, "4");
  Object.assign(panel.scrollOf("list"), { height: 100 });
  await say({ processes: ["a-1", "b-2", "c-3", "d-4", "e-5"].map((id) => process(id)) });
  await press(panel, "x");
  expect(asked("lease.release")).toEqual([]);
  expect(on(panel)).toContain("was out of view");
});

test("x releases nothing while the panel is too low for a row of the running list", async () => {
  const panel = await live([], { leases: [LEASE] });
  await press(panel, "4");
  Object.assign(panel.scrollOf("list"), { height: 0 });
  await press(panel, "x");
  expect(asked("lease.release")).toEqual([]);
  expect(on(panel)).toContain("the panel is too low to show the selected dib");
});

test("x releases no other dib that got the number of the selected one after collie was started again", async () => {
  const panel = await live([], { leases: [LEASE] });
  await press(panel, "4");
  const other = { ...LEASE, port: 9090, acquired_at: 7 };
  app.peer.say({ ...QUIET, cursor: "c2", reset: true, leases: [other] });
  await pass(0);
  await press(panel, "x");
  expect(asked("lease.release")).toEqual([]);
  await pass(1000);
  expect(on(panel)).not.toContain("collie-release");
  await press(panel, "x");
  expect(asked("lease.release")).toEqual([]);
});

/** Collie stores what it is asked to. */
function storing() {
  app.answers.set("sim.set", (params) => {
    const {
      target: name,
      runtime = "",
      device = "",
      head,
      slim,
    } = /** @type {{ target: string, runtime?: string, device?: string, head?: boolean, slim?: "on" | "off" }} */ (params);
    const type = SIMULATORS.runtimes.find(({ id }) => id === runtime);
    const place =
      type === undefined
        ? {}
        : { runtime, runtime_name: type.name, device, device_name: type.devices.find(({ id }) => id === device)?.name ?? "" };
    return {
      result: { target: name, sim: choice({ ...place, ...(head === undefined ? {} : { head }), ...(slim === "on" ? { slim: [] } : {}) }) },
    };
  });
}

test("i picks a runtime by key; a device it lacks falls back and says so", async () => {
  storing();
  const panel = await live();
  await press(panel, "1", "down", "enter");
  await simulatorsRead();
  await press(panel, "i");
  expect(on(panel)).toContain('"iOS 18.6"');
  await press(panel, "down", "enter");
  expect(asked("sim.set")).toEqual([{ cwd: "/code/app", target: "ios", runtime: "iOS-18-6", device: "iPhone-16" }]);
  expect(on(panel)).toContain('"iPhone 17 Pro isn\'t on iOS 18.6 \u2014 using iPhone 16 \u00b7 iOS 18.6"');
  expect(on(panel)).toContain('"iPhone 16 \u25be"');
});

test("d filters the devices by what is typed; a pick for a live run waits for the next one", async () => {
  storing();
  const panel = await live([process("ios-1", { kind: "app" })]);
  await press(panel, "d");
  await panel.type("17e");
  expect(on(panel)).toContain('"iPhone 17e"');
  expect(on(panel)).not.toContain('"iPad Pro 13"');
  await press(panel, "enter");
  expect(asked("sim.set")).toEqual([{ cwd: "/code/app", target: "ios", runtime: "iOS-26-5", device: "iPhone-17e" }]);
  expect(on(panel)).toContain(`"iPhone 17e \u00b7 iOS 26.5${LATER}"`);
  await press(panel, "d");
  await panel.type("watch");
  expect(on(panel)).toContain(JSON.stringify('no device matching "watch" on iOS 26.5'));
  await press(panel, "enter", "escape");
  expect(asked("sim.set")).toHaveLength(1);
});

test("a pick names r only where r restarts the run on show", async () => {
  storing();
  const ended = process("ios-1", { kind: "app", since: 1, state: "exited", code: 0, ended_at: 2 });
  const panel = await live([ended, process("ios-2", { kind: "app", since: 3 })]);
  await press(panel, "h");
  expect(on(panel)).toContain(`"iPhone 17 Pro \u00b7 iOS 26.5 \u00b7 head on${LATER}"`);
  await click(panel, "collie-recent");
  await click(panel, "collie-run-ios-1");
  await press(panel, "h");
  expect(on(panel)).toContain('"iPhone 17 Pro \u00b7 iOS 26.5 \u00b7 head off \u2014 applies on next run"');
  const build = process("ios-3", { kind: "app", since: 5, scope: "build-only", state: "building" });
  await say({ processes: [{ ...ended, id: "ios-2", since: 3, ended_at: 4 }, build] });
  await click(panel, "collie-run-ios-3");
  await press(panel, "h");
  expect(on(panel)).toContain('"iPhone 17 Pro \u00b7 iOS 26.5 \u00b7 head on \u2014 applies on next run"');
});

test("typing into the device filter runs no command", async () => {
  const panel = await live();
  await press(panel, "1", "down", "enter");
  await simulatorsRead();
  await press(panel, "d", "r", "s", "y", "j");
  expect(runs()).toEqual([]);
  expect(on(panel)).toContain("collie-device-input");
});

test("a device or runtime is picked by a click, a physical one too, and an unavailable one says why", async () => {
  storing();
  const panel = await live();
  await press(panel, "1", "down", "enter");
  await click(panel, "collie-runtime");
  await click(panel, "collie-pick-D-2");
  expect(on(panel)).toContain('"Lab iPad is unavailable: unlock it and bring it onto the Mac\'s network, or connect it by cable"');
  await click(panel, "collie-pick-D-1");
  expect(asked("sim.set")).toEqual([{ cwd: "/code/app", target: "ios", physical: "D-1" }]);
});

test("h and the slim button flip their mode, and a double press asks once", async () => {
  storing();
  const panel = await live();
  await press(panel, "1", "down", "enter");
  await press(panel, "h");
  expect(on(panel)).toContain('"iPhone 17 Pro \u00b7 iOS 26.5 \u00b7 head on"');
  expect(on(panel)).toContain('"Head on"');
  await press(panel, "h");
  expect(on(panel)).toContain('"Head off"');
  await click(panel, "collie-slim");
  expect(asked("sim.set")).toEqual([
    { cwd: "/code/app", target: "ios", head: true },
    { cwd: "/code/app", target: "ios", head: false },
    { cwd: "/code/app", target: "ios", slim: "on" },
  ]);
  app.answers.set("sim.set", () => null);
  await press(panel, "h", "h");
  expect(asked("sim.set")).toHaveLength(4);
});

test("d, i and h say when a target has no simulator", async () => {
  const panel = await live();
  for (const key of ["d", "i", "h"]) {
    await press(panel, key);
    expect(on(panel)).toContain('"web uses no simulator"');
    await pass(5000);
  }
  expect(asked("sims")).toEqual([]);
});

test("a refused simulator choice says why and keeps the old one", async () => {
  app.answers.set("sim.set", () => ({ error: { code: "sim", message: "simctl is not there" } }));
  const panel = await live();
  await press(panel, "1", "down", "enter", "h");
  expect(on(panel)).toContain('"simctl is not there"');
  expect(on(panel)).toContain('"Head off"');
});

test("P pins the target on show and unpins it; a click on a star does it for its row, and the run on show stays", async () => {
  targets = [target("web", { pinned: false }), target("ios", { kind: "app", pinned: false })];
  app.answers.set("pin.set", ({ target: name, pinned }) => ({ result: { target: name, pinned } }));
  const panel = await live([process("web-1")]);
  await press(panel, "shift-p");
  expect(on(panel)).toContain('"pinned web"');
  expect(on(panel)).toMatch(/id\("collie-name"\)[^]*?"\u2605"[^]*?"web"/);
  await press(panel, "shift-p");
  expect(on(panel)).toContain('"unpinned web"');
  await press(panel, "1");
  await click(panel, "collie-star-/code/app/ios");
  expect(on(panel)).toContain('"collie-target-input"');
  expect(on(panel)).toMatch(/id\("collie-star-\/code\/app\/ios"\)[^]*?"\u2605"[^]*?id\("collie-star-\/code\/app\/web"\)[^]*?"\u2606"/);
  await press(panel, "escape");
  expect(on(panel)).toMatch(/id\("collie-name"\)[^]*?"\u2606"[^]*?"web"/);
  expect(asked("pin.set")).toEqual([
    { target: "web", cwd: "/code/app", pinned: true },
    { target: "web", cwd: "/code/app", pinned: false },
    { target: "ios", cwd: "/code/app", pinned: true },
  ]);
  expect([...asked("stop"), ...runs()]).toEqual([]);
});

test("a held P pins once", async () => {
  targets = [target("web", { pinned: false })];
  app.answers.set("pin.set", ({ target: name, pinned }) => ({ result: { target: name, pinned } }));
  const panel = await live([process("web-1")]);
  await press(panel, "shift-p");
  for (let repeats = 0; repeats < 3; repeats += 1) {
    await panel.press("shift-p", true);
    await pass(100);
  }
  await pass(600);
  expect(asked("pin.set")).toEqual([{ target: "web", cwd: "/code/app", pinned: true }]);
  expect(on(panel)).toMatch(/id\("collie-name"\)[^]*?"\u2605"[^]*?"web"/);
});

test("a pin whose answer is lost is read again and not sent again", async () => {
  targets = [target("web", { pinned: false })];
  app.answers.set("pin.set", () => {
    targets = [target("web", { pinned: true })];
    return null;
  });
  const panel = await live([process("web-1")]);
  await press(panel, "shift-p");
  app.peer.drop();
  await pass(5000);
  app.peer.say({ ...QUIET, cursor: "c2", reset: true, processes: [process("web-1")] });
  await pass(1000);
  expect(on(panel)).toMatch(/id\("collie-name"\)[^]*?"\u2605"[^]*?"web"/);
  expect(asked("pin.set")).toHaveLength(1);
});

test("a mistake in collie.toml is said, and gone once the panel looks again", async () => {
  app.answers.set("targets", () => ({ error: { code: "config", message: "collie.toml: expected `=`" } }));
  const panel = await live();
  expect(on(panel)).toContain('"collie.toml has a mistake"');
  app.answers.set("targets", () => ({ result: { targets } }));
  await click(panel, "collie-empty-look-again");
  await pass(1000);
  expect(on(panel)).not.toContain("has a mistake");
  expect(on(panel)).toContain('"web"');
});

test("targets are read when the panel is shown, when a run here starts or ends and when the list is opened, never on a timer", async () => {
  sharedLink(null).known = null;
  const panel = await live([process("web-1")]);
  for (let quiet = 0; quiet < 12; quiet += 1) {
    await pass(9000);
    await say({});
  }
  expect(asked("targets")).toHaveLength(1);
  await say({ processes: [process("web-1", { output_at: app.now })] });
  expect(asked("targets")).toHaveLength(1);
  await say({ processes: [process("web-1", { state: "exited", code: 0, ended_at: app.now })] });
  expect(asked("targets")).toHaveLength(2);
  panel.shown = false;
  await say({ processes: [process("web-2")] });
  await pass(20_000);
  const hidden = asked("targets").length;
  panel.shown = true;
  panel.draw();
  await pass(2000);
  expect(asked("targets").length).toBe(hidden + 1);
  await press(panel, "1");
  expect(asked("targets").length).toBe(hidden + 2);
});

test("two panels on one folder read its targets once", async () => {
  await live();
  const before = asked("targets").length;
  const second = await openPanel();
  panels.push(second);
  second.draw();
  await pass(2000);
  expect(asked("targets").length).toBeLessThanOrEqual(before + 1);
  expect(on(second)).toContain('"web"');
});

test("a panel opened through a link counts the runs of the real folder as its own", async () => {
  sharedLink(null).known = null;
  app.given = { cwd: "/tmp/app", machine: null };
  app.links.set("/tmp/app", "/private/tmp/app");
  app.files.set("/private/tmp/app/.git/HEAD", "ref: refs/heads/main\n");
  const here = { dir: "/private/tmp/app", worktree: "/private/tmp/app" };
  const panel = await live([process("web-1", here)]);
  expect(on(panel)).not.toContain('"other projects"');
  expect(asked("targets")).toEqual([{ cwd: "/private/tmp/app" }]);
});

test("collie's warning of an older daemon shows the banner until another build answers", async () => {
  app.built = 17;
  const panel = await live();
  app.programs.set("run web", () => ({
    ...printed("web-1"),
    stderr: '{"warning":"the collie daemon runs an older build than this collie; x"}',
  }));
  await press(panel, "r");
  expect(on(panel)).toContain("the daemon is an older build");
  expect(app.saved.get("outdated-build")).toBe("17");
  app.built = 18;
  app.peer.drop();
  await pass(2000);
  await say({ reset: true, processes: [process("web-1")] });
  expect(on(panel)).not.toContain("the daemon is an older build");
});
