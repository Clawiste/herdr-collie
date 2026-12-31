import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { app, command, globalKey, openPanel, pass, reloadOverlays } from "../support/app.js";
import { drawn } from "../support/kit.js";
import { process, target } from "../support/samples.js";

/** @typedef {Awaited<ReturnType<typeof openPanel>>} Panel */
/** @typedef {import("../../mods/collie/core/protocol.js").Process} Process */

const HELD = '{"error":{"code":"held","message":"web is held by claude:12 (reviewer); pass --take to take it over"}}';
const ENDED = { state: /** @type {const} */ ("exited"), code: 0, ended_at: 200_000 };
const KEPT = "collie.targets";
const QUIET = { more: false, protocol: 1 };

/** @type {Panel[]} */
let panels = [];
/** @type {import("../../mods/collie/core/protocol.js").Target[]} */
let targets = [];
/** @type {Process[]}  What collie still holds, of every folder. */
let live = [];
/** @type {Process[]} */
let past = [];

beforeEach(() => {
  app.given = { cwd: "/code/app", machine: null };
  app.focused = { space: "s-here", cwd: "/code/app" };
  app.files.set("/state/desktop.json", '{"protocol":1,"port":4000,"token":"t1"}');
  app.files.set("/code/app/.git/HEAD", "ref: refs/heads/main\n");
  app.files.set("/code/other/.git/HEAD", "ref: refs/heads/main\n");
  app.listening = true;
  app.draws = true;
  app.peers.length = 0;
  app.started.length = 0;
  app.shared.clear();
  targets = [target("web"), target("unit", { kind: "test" }), target("lint", { kind: "task" })];
  live = [];
  past = [];
  app.programs.set("--json targets", () => ({ code: 0, stdout: JSON.stringify({ targets }) }));
  app.programs.set("--json history", () => ({ code: 0, stdout: JSON.stringify({ runs: past }) }));
  app.programs.set("--json status", () => ({ code: 0, stdout: JSON.stringify({ processes: live }) }));
  app.programs.set("--json run ", () => ({ code: 0, stdout: JSON.stringify(process("web-1")) }));
  app.programs.set("--json stop ", () => ({ code: 0, stdout: '{"stopped":["web-1"]}' }));
  app.answers.set("targets", () => ({ result: { targets } }));
  app.answers.set("history", () => ({ result: { runs: past } }));
  app.answers.set("stop", () => ({ result: { stopped: ["web-1"] } }));
});
afterEach(async () => {
  if (panels.length > 0) {
    app.peer.say({ ...QUIET, cursor: "end", reset: true });
    await pass(1000);
  }
  for (const panel of [...panels.splice(0), ...app.overlays.splice(0)]) {
    panel.close();
  }
  await pass(700_000);
  for (const kept of [app.answers, app.programs, app.files, app.shared, app.saved]) {
    kept.clear();
  }
  for (const list of [app.started, app.messages, app.peers]) {
    list.length = 0;
  }
  app.sharedWrites = 0;
  app.focused = { space: "s-far" };
});

/** @param {Process[]} [processes] */
async function openLive(processes = live) {
  const panel = await openPanel();
  panels.push(panel);
  panel.draw();
  await pass(1000);
  app.peer.say({ ...QUIET, cursor: "c1", reset: true, processes });
  await pass(1000);
  return panel;
}

/** What collie was told to do: every start and stop, with its own arguments only. */
function deeds() {
  return app.started.flatMap(({ line }) => /--json ((?:run|stop) .*)$/.exec(line)?.[1] ?? []);
}

function said() {
  return app.messages.map(({ title, body }) => (body === undefined ? title : `${title}: ${body}`));
}

/** @param {string} mod @param {number} ms  Long enough, unless said, that the next press is not taken for the same key still held. */
async function pressed(mod, ms = 3000) {
  await globalKey(mod);
  await pass(ms);
}

/** The question or the list on screen. */
function shown() {
  const overlay = app.overlays.at(-1);
  if (overlay === undefined) {
    throw new Error("Nothing is open.");
  }
  return overlay;
}

/** @param {string} name @param {string} [folder] */
function remembered(name, folder = "/code/app") {
  app.shared.set(KEPT, [{ machine: null, folder, target: { name, dir: folder } }]);
}

/** A program that goes on until the test ends it. @param {string} part @param {{ code: number, stdout?: string, stderr?: string }} printout */
function slow(part, printout) {
  /** @type {(() => void)[]} */
  const ends = [];
  app.programs.set(
    part,
    () =>
      new Promise((resolve) => {
        ends.push(() => {
          resolve(printout);
        });
      }),
  );
  return () => {
    ends.splice(0).forEach((end) => {
      end();
    });
  };
}

test("with Collie never opened, cmd-r runs the last run's target of the focused folder, says so, and leaves nothing open", async () => {
  past = [process("lint-2", { since: 2, ...ENDED }), process("web-1", { since: 1, ...ENDED })];
  await pressed("collie-run");
  expect(deeds()).toEqual(["run lint"]);
  expect(said()).toEqual(["started lint"]);
  expect(app.overlays).toEqual([]);
  expect(app.peers).toEqual([]);
});

test("closed, the target last chosen in Collie goes before the last run", async () => {
  past = [process("lint-2", ENDED)];
  remembered("web");
  await pressed("collie-run");
  expect(deeds()).toEqual(["run web"]);
});

test("nothing chosen and nothing run: a list, by the keyboard", async () => {
  await pressed("collie-run");
  expect(deeds()).toEqual([]);
  expect(shown().kind).toBe("dialog");
  expect(drawn(shown().tree)).toContain('"Run a target"');
  await shown().press("j");
  await shown().press("enter");
  await pass(2000);
  expect(deeds()).toEqual(["run unit"]);
  expect(app.overlays).toEqual([]);
});

test("a click in the list picks, escape leaves it", async () => {
  await pressed("collie-run");
  await shown().press("escape");
  await pass(2000);
  expect(deeds()).toEqual([]);
  expect(app.overlays).toEqual([]);
  await pressed("collie-run");
  await shown().does("collie-pick-/code/app/web", "on_click", {});
  await pass(2000);
  expect(deeds()).toEqual(["run web"]);
});

test("cmd-u: the selected test, else the folder's last one, else a list of tests only", async () => {
  await pressed("collie-test");
  expect(drawn(shown().tree)).toContain('"unit"');
  expect(drawn(shown().tree)).not.toContain('"web"');
  await shown().press("escape");
  past = [process("web-9", { since: 9, ...ENDED }), process("unit-1", { since: 1, kind: "test", ...ENDED })];
  remembered("web");
  await pressed("collie-test");
  expect(deeds()).toEqual(["run unit"]);
});

test("no target in the folder is said, and so is no test", async () => {
  targets = [target("web")];
  await pressed("collie-test");
  targets = [];
  await pressed("collie-run");
  expect(said()).toEqual(["no test target in app", "no target in app"]);
  expect(app.overlays).toEqual([]);
});

test("cmd-. stops the last own run by its id; with none running it says so", async () => {
  await pressed("collie-stop");
  live = [process("web-1", { since: 1 }), process("lint-2", { since: 2, ...ENDED })];
  await pressed("collie-stop");
  expect(deeds()).toEqual(["stop -- web-1"]);
  expect(said()).toEqual(["nothing is running in app", "stopped web"]);
});

test("cmd-. passes over the target last chosen once its run has ended", async () => {
  remembered("unit");
  live = [process("unit-2", { kind: "test", since: 2, ...ENDED }), process("web-1", { since: 1 })];
  await pressed("collie-stop");
  expect(deeds()).toEqual(["stop -- web-1"]);
  live = [process("unit-2", { kind: "test", since: 2, ...ENDED })];
  await pressed("collie-stop");
  expect(said()).toEqual(["stopped web", "nothing is running in app"]);
});

test("someone else's run is stopped only after y", async () => {
  live = [process("web-1", { holder: "claude:12", agent: "reviewer" })];
  await pressed("collie-stop");
  expect(drawn(shown().tree)).toContain('"Stop web?"');
  await shown().press("n");
  await pass(2000);
  expect(deeds()).toEqual([]);
  expect(app.overlays).toEqual([]);
  await pressed("collie-stop");
  await shown().press("y");
  await pass(2000);
  expect(deeds()).toEqual(["stop -- web-1"]);
});

test("a held target is taken over only after y", async () => {
  remembered("web");
  live = [process("web-1", { holder: "claude:12", agent: "reviewer" })];
  app.programs.set("--json run web", () => ({ code: 3, stderr: HELD }));
  app.programs.delete("--json run ");
  app.programs.set("--json run --take", () => ({ code: 0, stdout: JSON.stringify(process("web-2")) }));
  await pressed("collie-run");
  expect(drawn(shown().tree)).toContain("claude:12 (reviewer)");
  await shown().press("n");
  await pass(2000);
  expect(deeds()).toEqual(["run web"]);
  await pressed("collie-run");
  await shown().press("y");
  await pass(2000);
  expect(deeds()).toEqual(["run web", "run web", "run --take web"]);
  expect(said()).toEqual(["started web"]);
});

test("a key too starts through the person's shell, and says when their variables are missing", async () => {
  app.programs.set("printenv SHELL", () => ({ code: 0, stdout: "/opt/bin/fish\n" }));
  remembered("web");
  await pressed("collie-run");
  expect(app.started.filter(({ line }) => line.startsWith("/bin/sh -c ") && line.includes(" /opt/bin/fish "))).toHaveLength(1);
  app.programs.set("--json run ", (/** @type {string[]} */ args) =>
    args[0] === "-c" ? { code: 1, stderr: "\n<collie-shell 0>\n" } : { code: 0, stdout: JSON.stringify(process("web-2")) },
  );
  await pressed("collie-run");
  expect(deeds()).toEqual(["run web", "run web", "run web"]);
  expect(app.messages.at(0)).toMatchObject({ title: "started web", level: "success" });
  expect(app.messages.at(1)).toEqual({
    title: "started web",
    body: "without the variables from your shell's startup files: fish ended before collie started",
    level: "warning",
  });
  app.programs.set("--json run ", (/** @type {string[]} */ args) => ({
    code: 1,
    stderr: args[0] === "-c" ? "\n<collie-shell 0>\n" : '{"error":{"code":"error","message":"PORT is not set"}}',
  }));
  await pressed("collie-run");
  expect(app.messages.at(2)).toEqual({
    title: "couldn't start web",
    body: "PORT is not set (without the variables from your shell's startup files: fish ended before collie started)",
    level: "error",
  });
});

test("a key pressed while the question is open does nothing", async () => {
  live = [process("web-1", { holder: "claude:12" })];
  await pressed("collie-stop");
  const question = shown();
  await pressed("collie-stop");
  await pressed("collie-run");
  expect(app.overlays).toEqual([question]);
  expect(deeds()).toEqual([]);
});

test("a failure says why, wherever it comes from", async () => {
  remembered("web");
  app.programs.set("--json run ", () => ({ code: 1, stderr: '{"error":{"code":"error","message":"no such program: vite"}}' }));
  await pressed("collie-run");
  app.programs.set("--json targets", () => ({ code: 127 }));
  await pressed("collie-run");
  live = [process("web-1")];
  app.programs.set("--json stop ", () => ({ code: 1, stderr: '{"error":{"code":"not_found","message":"web-1 has ended"}}' }));
  await pressed("collie-stop");
  expect(said()).toEqual([
    "couldn't start web: no such program: vite",
    "No targets found in /code/app: collie is not installed",
    "couldn't stop web: web-1 has ended",
  ]);
  expect(app.overlays).toEqual([]);
});

test("where no folder is known, nothing is started, stopped or listed", async () => {
  app.focused = { space: "s-here" };
  live = [process("web-1")];
  await pressed("collie-stop");
  await pressed("collie-run");
  expect(deeds()).toEqual([]);
  const none = "no folder to look in: Focus a terminal in your project first.";
  expect(said()).toEqual([none, none]);
});

test("two presses in a row start one run, and a slow start is announced", async () => {
  remembered("web");
  const end = slow("--json run ", { code: 0, stdout: JSON.stringify(process("web-1")) });
  await globalKey("collie-run");
  await pressed("collie-run");
  await pressed("collie-run");
  expect(deeds()).toEqual(["run web"]);
  expect(said()).toContain("starting web");
  expect(said()).toContain("web is already starting");
  end();
  await pass(2000);
  expect(said().at(-1)).toBe("started web");
  expect(app.overlays).toEqual([]);
  await pressed("collie-run");
  expect(deeds()).toEqual(["run web", "run web"]);
});

test("a copy that was closed says nothing late, and its target can be started again", async () => {
  remembered("web");
  const end = slow("--json run ", { code: 0, stdout: JSON.stringify(process("web-1")) });
  await pressed("collie-run");
  const said = app.messages.length;
  app.overlays.splice(0).forEach((copy) => {
    copy.close();
  });
  end();
  await pass(2000);
  expect(app.messages).toHaveLength(said);
  await pressed("collie-run");
  expect(deeds()).toEqual(["run web", "run web"]);
});

test("with Collie on screen, what is selected there goes before what is remembered; another folder's is named", async () => {
  remembered("lint", "/code/other");
  app.focused = { space: "s-here", cwd: "/code/other" };
  const panel = await openLive();
  await panel.press("1");
  await panel.press("down");
  await panel.press("enter");
  await pass(1000);
  await pressed("collie-run");
  const [ran] = deeds();
  expect(ran).toStartWith("run ");
  expect(ran).not.toBe("run --take");
  expect(said()).toEqual([`started ${String(ran).slice(4)} in app`]);
  expect(app.started.filter(({ line }) => line.includes("--json targets"))).toEqual([]);
});

test("with an ended run selected on screen, cmd-r still runs its target, also while a newer run of it is live", async () => {
  live = [process("web-1", { since: 1, state: "exited", code: 0, ended_at: 2 }), process("web-2", { since: 3 })];
  const panel = await openLive();
  await panel.does("collie-recent", "on_click", {});
  await panel.does("collie-run-web-1", "on_click", {});
  await pressed("collie-run");
  expect(deeds()).toEqual(["run web"]);
});

test("of two panels, the one used last says the target", async () => {
  live = [process("web-1", { since: 1 }), process("lint-2", { since: 2, kind: "task" })];
  const first = await openLive();
  const second = await openPanel();
  panels.push(second);
  second.draw();
  await pass(1000);
  await first.does("collie-run-lint-2", "on_click", {});
  await second.does("collie-run-web-1", "on_click", {});
  await first.does("collie-run-lint-2", "on_click", {});
  await pressed("collie-stop");
  await second.does("collie-run-web-1", "on_click", {});
  await pressed("collie-stop");
  expect(deeds()).toEqual(["stop -- lint-2", "stop -- web-1"]);
});

test("a panel behind another tab does not say the target", async () => {
  live = [process("web-1", { since: 1 }), process("lint-2", { since: 2, kind: "task" })];
  const first = await openLive();
  const second = await openPanel();
  panels.push(second);
  second.draw();
  await pass(1000);
  await first.does("collie-run-lint-2", "on_click", {});
  await second.does("collie-run-web-1", "on_click", {});
  second.shown = false;
  await pressed("collie-stop");
  expect(deeds()).toEqual(["stop -- lint-2"]);
});

test("one press of Collie's own command starts, stops and asks once, however many panels are on screen", async () => {
  live = [process("web-1")];
  await openLive();
  for (let more = 0; more < 2; more += 1) {
    const panel = await openPanel();
    panels.push(panel);
    panel.draw();
    await pass(1000);
  }
  await command("run");
  await pass(2000);
  expect(deeds()).toEqual(["run web"]);
  await command("stop");
  await pass(2000);
  expect(app.peers.flatMap(({ sent }) => sent).filter(({ method }) => method === "stop")).toHaveLength(1);
});

test("a command that only moves reaches every panel on screen", async () => {
  live = [process("web-1")];
  const first = await openLive();
  const second = await openPanel();
  panels.push(second);
  second.draw();
  await pass(1000);
  await command("dibs");
  await pass(1000);
  for (const panel of [first, second]) {
    expect(drawn(panel.tree)).toContain('"no dibs"');
  }
});

test("the command for the list of targets opens it only in the panel used last", async () => {
  live = [process("web-1")];
  const first = await openLive();
  const second = await openPanel();
  panels.push(second);
  second.draw();
  await pass(1000);
  await first.press("3");
  await command("targets");
  await pass(1000);
  expect(drawn(first.tree)).toContain("collie-target-input");
  expect(drawn(second.tree)).not.toContain("collie-target-input");
});

test("the panel and the global key together start a target once", async () => {
  remembered("web");
  live = [process("web-1")];
  const panel = await openLive();
  const end = slow("--json run ", { code: 0, stdout: JSON.stringify(process("web-2")) });
  await panel.press("r");
  await pass(600);
  await pressed("collie-run");
  expect(deeds()).toEqual(["run web"]);
  expect(said()).toEqual(["web is already starting"]);
  end();
  await pass(1000);
});

test("going through a list saves the choice once, a second after the last step; the same choice again is not saved", async () => {
  const panel = await openLive([process("web-1"), process("unit-2"), process("lint-3")]);
  for (const key of ["down", "down", "up", "down"]) {
    await panel.press(key);
    await pass(200);
  }
  expect(app.sharedWrites).toBe(0);
  await pass(2000);
  expect(app.sharedWrites).toBe(1);
  await panel.press("up");
  await panel.press("down");
  await pass(3000);
  expect(app.sharedWrites).toBe(1);
  await pass(60_000);
  expect(app.sharedWrites).toBe(1);
});

test("a panel closed before the second is over does not lose the choice", async () => {
  const panel = await openLive();
  await panel.press("1");
  await panel.press("down");
  await panel.press("enter");
  panel.close();
  panels = [];
  expect(app.sharedWrites).toBe(1);
  await pressed("collie-run");
  const [choice] = /** @type {import("../../mods/collie/core/errand.js").Choice[]} */ (app.shared.get(KEPT));
  expect(deeds()).toEqual([`run ${String(choice?.target.name)}`]);
});

test("a run that the panel shows by itself is not remembered", async () => {
  live = [process("web-1")];
  await openLive();
  await pass(5000);
  expect(app.sharedWrites).toBe(0);
});

test("the target that the panel chose by itself counts once the person uses the panel with it", async () => {
  const panel = await openLive([]);
  await command("targets");
  await pass(2000);
  panel.close();
  panels.length = 0;
  past = [process("lint-2", ENDED)];
  await pressed("collie-run");
  expect(deeds()).toEqual(["run web"]);
});

test("of two panels, a command saves the choice of the one used last", async () => {
  await openLive([]);
  const second = await openLive([process("web-1", { since: 1 }), process("unit-2", { since: 2 })]);
  await second.press("1");
  await second.press("escape");
  await command("next");
  await pass(2000);
  const [choice] = /** @type {import("../../mods/collie/core/errand.js").Choice[]} */ (app.shared.get(KEPT));
  expect(choice?.target.name).toBe("unit");
  expect(app.sharedWrites).toBe(1);
});

test("the unseen copy connects to nothing and never keeps the link's loop", async () => {
  const panel = await openLive([process("web-1")]);
  const before = app.peers.length;
  const end = slow("--json run ", { code: 0, stdout: JSON.stringify(process("web-2")) });
  await pressed("collie-run");
  expect(app.overlays.map(({ kind }) => kind)).toEqual(["window"]);
  expect(app.peers).toHaveLength(before);
  end();
  await pass(2000);
  expect(app.overlays).toEqual([]);
  expect(panel.drawings).toBeGreaterThan(0);
  expect(app.peer.closed).toBe(false);
});

test("a held key does its work once, and the next press after it was let go does the next", async () => {
  live = [process("web-1", { since: 1 }), process("lint-2", { since: 2, kind: "task" })];
  app.programs.set("--json stop ", () => {
    live = live.slice(0, 1);
    return { code: 0, stdout: "{}" };
  });
  for (let repeat = 0; repeat < 5; repeat += 1) {
    await pressed("collie-stop", 1800);
  }
  expect(deeds()).toEqual(["stop -- lint-2"]);
  await pass(1000);
  await pressed("collie-stop");
  expect(deeds()).toEqual(["stop -- lint-2", "stop -- web-1"]);
});

test("a run key held past the start starts one run", async () => {
  remembered("web");
  for (let repeat = 0; repeat < 5; repeat += 1) {
    await pressed("collie-run", 1800);
  }
  expect(deeds()).toEqual(["run web"]);
  expect(said()).toEqual(["started web"]);
});

test("a target that collie no longer has is passed over from then on, until it has run again", async () => {
  const api = { target: "dev", dir: "/code/app/api", ...ENDED };
  app.shared.set(KEPT, [{ machine: null, folder: "/code/app", target: { name: "dev", dir: api.dir } }]);
  live = [process("dev-2", { since: 2, ...api })];
  past = [process("lint-1", { since: 1, kind: "task", ...ENDED })];
  app.programs.set("--json run dev", () => ({
    code: 1,
    stderr: '{"error":{"code":"not_found","message":"no target dev in /code/app/api"}}',
  }));
  app.programs.delete("--json run ");
  app.programs.set("--json run lint", () => ({ code: 0, stdout: JSON.stringify(process("lint-3")) }));
  await pressed("collie-run");
  await pressed("collie-run");
  expect(deeds()).toEqual(["run dev", "run lint"]);
  expect(said()).toEqual(["couldn't start dev in api: no target dev in /code/app/api", "started lint"]);
  live = [process("dev-4", { since: app.now, ...api })];
  await pressed("collie-run");
  expect(deeds().at(-1)).toBe("run dev");
});

test("a target whose folder is gone is passed over, one that did not start for another reason is not", async () => {
  app.shared.set(KEPT, [{ machine: null, folder: "/code/app", target: { name: "preview", dir: "/code/app/site" } }]);
  past = [
    process("preview-2", { since: 2, target: "preview", dir: "/code/app/site", ...ENDED }),
    process("lint-1", { since: 1, kind: "task", ...ENDED }),
  ];
  app.programs.set("--json run preview", () => Promise.reject(new Error("cannot start env")));
  app.programs.delete("--json run ");
  app.programs.set("--json run lint", () => ({ code: 0, stdout: JSON.stringify(process("lint-3")) }));
  await pressed("collie-run");
  app.programs.set("test -d /code/app/site", () => ({ code: 1 }));
  await pressed("collie-run");
  await pressed("collie-run");
  expect(deeds()).toEqual(["run preview", "run preview", "run lint"]);
  expect(said()).toEqual([
    "couldn't start preview in site: cannot start env",
    "couldn't start preview in site: its folder is gone: /code/app/site",
    "started lint",
  ]);
});

test("an answered question or list ends the wait for the key to be let go", async () => {
  live = [process("web-1", { holder: "claude:12" })];
  for (const answer of ["n", "escape", "y"]) {
    await pressed("collie-stop", 500);
    await shown().press(answer);
    await pass(500);
  }
  expect(deeds()).toEqual(["stop -- web-1"]);
  live = [];
  for (const answer of ["escape", "enter"]) {
    await pressed("collie-run", 500);
    await shown().press(answer);
    await pass(500);
  }
  expect(deeds()).toEqual(["stop -- web-1", "run web"]);
});

test("collie that does not answer is said, not taken for nothing running or a list", async () => {
  app.programs.set("--json status", () => ({ code: 1, stderr: '{"error":{"code":"unavailable","message":"the daemon is gone"}}' }));
  await pressed("collie-stop");
  app.programs.set("--json status", () => ({ code: 0, stdout: '{"processes":[]}' }));
  app.programs.set("--json history", () => ({ code: 1, stderr: '{"error":{"code":"error","message":"the history is locked"}}' }));
  await pressed("collie-run");
  expect(said()).toEqual([
    "couldn't look up the runs of app: the daemon is gone",
    "couldn't look up the runs of app: the history is locked",
  ]);
  expect(app.overlays).toEqual([]);
});

test("a start that took too long, with collie gone since, is not called started or failed", async () => {
  remembered("web");
  /** What the app does with a program that takes longer than it may. @type {(reason: Error) => void} */
  let end = () => undefined;
  app.programs.set(
    "--json run ",
    () =>
      new Promise((_resolve, reject) => {
        end = reject;
      }),
  );
  await pressed("collie-run");
  app.programs.set("--json status", () => ({ code: 1, stderr: '{"error":{"code":"unavailable","message":"the daemon is gone"}}' }));
  await pass(600_000);
  end(new Error("timed out"));
  await pass(2000);
  expect(said().at(-1)).toBe("collie does not say whether web started: the daemon is gone");
});

test("of two questions at once, the first stays and the second is said", async () => {
  remembered("web");
  live = [process("lint-2", { kind: "task", holder: "claude:12" })];
  app.programs.delete("--json run ");
  const end = slow("--json run web", { code: 3, stderr: HELD });
  await pressed("collie-run");
  await pressed("collie-stop");
  const question = shown();
  expect(drawn(question.tree)).toContain('"Stop lint?"');
  end();
  await pass(2000);
  expect(app.overlays).toEqual([question]);
  expect(app.messages.at(-1)?.title).toBe("couldn't start web");
});

test("a reload while collie starts something does not start it again, and says what it was", async () => {
  remembered("web");
  const end = slow("--json run ", { code: 0, stdout: JSON.stringify(process("web-1")) });
  await pressed("collie-run");
  const old = await reloadOverlays();
  await pass(3000);
  end();
  await pass(2000);
  expect(deeds()).toEqual(["run web"]);
  expect(app.messages.map(({ title }) => title)).toEqual(["starting web", "Collie was reloaded while starting web"]);
  expect(app.overlays).toEqual([]);
  old.forEach((copy) => {
    copy.close();
  });
});

test("a reload before anything was decided does nothing, and says so", async () => {
  const end = slow("--json targets", { code: 0, stdout: JSON.stringify({ targets }) });
  await pressed("collie-run");
  const old = await reloadOverlays();
  end();
  await pass(3000);
  expect(deeds()).toEqual([]);
  expect(said()).toEqual(["Collie was reloaded, so nothing was done: Press the key again."]);
  expect(app.overlays).toEqual([]);
  old.forEach((copy) => {
    copy.close();
  });
});

test("an error thrown on the way, early or late, ends in a message and leaves nothing open", async () => {
  /** @param {string} body */
  const failed = (body) => [{ title: "couldn't do what the key asked for", body, level: "error" }];
  const { focused } = app;
  const logged = spyOn(console, "log").mockImplementation(() => undefined);
  try {
    app.programs.set("--json history", () => ({ code: 0, stdout: '{"runs":[null]}' }));
    await pressed("collie-run");
    const [[early] = []] = logged.mock.calls;
    const [, reason = "no error was logged"] = /^TypeError: (.+)\n[^]*\bat /.exec(String(early)) ?? [];
    expect(app.messages).toEqual(failed(reason));
    expect(app.overlays).toEqual([]);
    app.messages.length = 0;
    Object.defineProperty(app, "focused", {
      configurable: true,
      get: () => {
        throw new Error("no window");
      },
    });
    await pressed("collie-test");
    expect(logged.mock.calls).toEqual([[early], [expect.stringMatching(/^Error: no window\n[^]*\bat /)]]);
  } finally {
    Object.defineProperty(app, "focused", { configurable: true, enumerable: true, writable: true, value: focused });
    logged.mockRestore();
  }
  expect(app.messages).toEqual(failed("no window"));
  expect(app.overlays).toEqual([]);
});

test("a long list has a height of its own and keeps the chosen row in view", async () => {
  await pressed("collie-run");
  expect(drawn(shown().tree)).not.toContain("h(400)");
  await shown().press("escape");
  targets = Array.from({ length: 60 }, (_, at) => target(`t${String(at + 10)}`));
  await pressed("collie-run");
  expect(drawn(shown().tree)).toContain("h(400)");
  for (let step = 0; step < 70; step += 1) {
    await shown().press("j");
  }
  expect(shown().revealedInPick).toBe(59);
  await shown().press("enter");
  await pass(2000);
  expect(deeds()).toEqual(["run t69"]);
});

test.each([false, true])(
  "of three panels, the last used one hidden and frames late, one stops once (newest first: %p)",
  async (newestFirst) => {
    live = [process("web-1", { since: 1 }), process("lint-2", { since: 2, kind: "task" })];
    const first = await openLive();
    const second = await openPanel();
    const third = await openPanel();
    panels.push(second, third);
    second.draw();
    third.draw();
    await pass(1000);
    await first.does("collie-run-web-1", "on_click", {});
    await second.does("collie-run-lint-2", "on_click", {});
    await third.does("collie-run-web-1", "on_click", {});
    third.shown = false;
    app.draws = false;
    await command("stop", newestFirst);
    await pass(2000);
    app.draws = true;
    await pass(3000);
    const stops = app.peers.flatMap(({ sent }) => sent).filter(({ method }) => method === "stop");
    expect(stops).toHaveLength(1);
    expect(JSON.stringify(stops)).toContain("lint-2");
    expect(app.messages).toEqual([]);
  },
);

test("a command that no panel could draw for in five seconds does nothing, and that is said once", async () => {
  live = [process("web-1")];
  await openLive();
  await openLive();
  app.draws = false;
  await command("stop");
  await pass(6000);
  expect(said()).toEqual(["Herdr's window did not draw in time, so Collie did nothing: Press the key again."]);
  app.draws = true;
  await pass(3000);
  expect(app.peers.flatMap(({ sent }) => sent).filter(({ method }) => method === "stop")).toEqual([]);
  await command("stop");
  await pass(3000);
  expect(app.peers.flatMap(({ sent }) => sent).filter(({ method }) => method === "stop")).toHaveLength(1);
});

test("cmd-r in a window that is late to draw waits for what is selected in Collie, and never takes another target", async () => {
  remembered("lint", "/code/other");
  app.focused = { space: "s-here", cwd: "/code/other" };
  live = [process("web-1")];
  await openLive();
  app.draws = false;
  await globalKey("collie-run");
  await pass(3000);
  expect(deeds()).toEqual([]);
  app.draws = true;
  await pass(3000);
  expect(deeds()).toEqual(["run web"]);
  app.messages.length = 0;
  app.draws = false;
  await globalKey("collie-run");
  await pass(6000);
  expect(deeds()).toEqual(["run web"]);
  expect(said()).toEqual(["Herdr's window did not draw in time, so nothing was done: Press the key again."]);
  expect(app.overlays).toEqual([]);
  app.draws = true;
  await pass(1000);
});

test("a command that moves is remembered by the panel on screen, though another was used last", async () => {
  await openLive([]);
  const second = await openLive([process("web-1", { since: 1 }), process("unit-2", { since: 2 })]);
  await second.press("1");
  await second.press("escape");
  second.shown = false;
  await command("next");
  await pass(3000);
  const [choice] = /** @type {import("../../mods/collie/core/errand.js").Choice[]} */ (app.shared.get(KEPT));
  expect(choice?.target.name).toBe("unit");
});
