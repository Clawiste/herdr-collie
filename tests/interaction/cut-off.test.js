import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { RunLog } from "../../mods/collie/core/records.js";
import { Job } from "../../mods/collie/core/pieces.js";
import { app, Collie, collieThere, command, cutAt, cutInside, globalKey, openPanel, pass, print } from "../support/app.js";
import { drawn } from "../support/kit.js";
import { problems, process, target } from "../support/samples.js";

/** Herdr ends a piece of code that takes too long. What the person sees must be right again soon, and nothing be done twice. */

/** @typedef {Awaited<ReturnType<typeof openPanel>>} Panel */

const QUIET = { more: false, protocol: 1 };
/** Within this, a panel is as if nothing had been cut off. */
const SOON_MS = 5000;
const INTERRUPTED = "Herdr interrupted Collie";

/** @type {Panel[]} */
let panels = [];
let machines = 0;

beforeEach(() => {
  app.peers.length = 0;
  app.given = { cwd: "/code/app", machine: null };
  app.focused = { space: "s-here", cwd: "/code/app" };
  app.listening = true;
  app.draws = true;
  app.saved.set("columns", "[]");
  app.files.set("/state/desktop.json", '{"protocol":1,"port":4000,"token":"t1"}');
  app.files.set("/code/app/.git/HEAD", "ref: refs/heads/main\n");
  app.answers.set("targets", () => ({ result: { targets: [target("web")] } }));
  app.answers.set("history", () => ({ result: { runs: [] } }));
  app.answers.set("problems", () => ({ result: problems([]) }));
  app.programs.set("--json run ", () => ({ code: 0, stdout: JSON.stringify(process("web-1")) }));
});
afterEach(async () => {
  if (app.peers.length > 0) {
    app.peer.say({ ...QUIET, cursor: "end", reset: true });
    await pass(1000);
  }
  for (const panel of [...panels.splice(0), ...app.overlays.splice(0)]) {
    panel.close();
  }
  await pass(700_000);
  for (const kept of [app.answers, app.programs, app.files, app.shared, app.saved, app.printed]) {
    kept.clear();
  }
  for (const list of [app.started, app.messages, app.peers]) {
    list.length = 0;
  }
  app.focused = { space: "s-far" };
  app.spaces = app.spaces.filter(({ id }) => id !== "s-cut");
  app.layout = {};
});

/** @param {number} count @param {number} first */
function lines(count, first = 0) {
  return Array.from({ length: count }, (_, index) => ({
    process: "web-1",
    ts: first + index,
    line: `line ${String(first + index)}`,
  }));
}

/** The place in a stack that names the function that runs. @param {string} name */
const within = (name) => () => (new Error().stack ?? "").includes(name);

async function live(processes = [process("web-1")]) {
  const panel = await openPanel();
  panels.push(panel);
  panel.draw();
  await pass(1000);
  app.peer.say({ ...QUIET, cursor: "c1", reset: true, processes });
  await pass(1000);
  await panel.layOut(602, 200);
  print(lines(5));
  await pass(1000);
  return panel;
}

/** @param {Panel} panel */
function shownLines(panel) {
  return [...drawn(panel.tree).matchAll(/^ *"(line \d+)"$/gm)].map(([, text]) => text);
}

/** The panel follows, answers keys and shows each line once. @param {Panel} panel @param {number} printed  How many lines so far. */
async function expectWell(panel, printed) {
  print(lines(2, printed));
  await pass(1000);
  expect(shownLines(panel)).toEqual(lines(printed + 2).map(({ line }) => line));
  await command("?");
  expect(drawn(panel.tree)).toContain("collie-help-sheet");
  await panel.press("escape");
  expect(drawn(panel.tree)).not.toContain("collie-help-sheet");
  app.peer.say({ ...QUIET, cursor: "c9", processes: [process("web-1"), process("late-2", { since: 9 })] });
  await pass(1000);
  expect(drawn(panel.tree)).toContain("late");
}

/** @param {string} method */
const sent = (method) => app.peers.flatMap((peer) => peer.sent.filter((request) => request["method"] === method));

const starts = () => app.started.filter(({ line }) => line.includes("--json run "));

test("the link's loop, cut off in the middle of a message's lines: no line is lost and none comes twice", async () => {
  const panel = await live();
  let appended = 0;
  const cut = cutAt(RunLog.prototype, "append", () => {
    appended += 1;
    return appended === 3;
  });
  print(lines(6, 5));
  await pass(SOON_MS);
  expect(cut.done).toBe(true);
  expect(app.peers.length).toBe(2);
  expect(app.peers[0]?.closed).toBe(true);
  await expectWell(panel, 11);
});

test("the reader of collie's port, cut off while it takes a line apart", async () => {
  const panel = await live();
  const cut = cutAt(JSON, "parse", within("tcp-link.js"));
  print(lines(6, 5));
  await pass(SOON_MS);
  expect(cut.done).toBe(true);
  await expectWell(panel, 11);
});

test("the loop that takes over what is new, cut off before it is drawn", async () => {
  const panel = await live();
  const cut = cutAt(Collie.prototype, "read");
  print(lines(6, 5));
  await pass(SOON_MS);
  expect(cut.done).toBe(true);
  await expectWell(panel, 11);
});

test("the panel's tick", async () => {
  const panel = await live();
  const cut = cutAt(Date, "now", within("at tick "));
  await pass(SOON_MS);
  expect(cut.done).toBe(true);
  expect(app.peers.length).toBe(2);
  await expectWell(panel, 5);
});

for (const [name, where, method] of /** @type {const} */ ([
  ["?", "before it is looked at", "act"],
  ["pageup", "while it is done", "dispatch"],
])) {
  test(`the loop that takes Herdr's commands: ${name}, cut off ${where}, is lost, the panel says so, and the next one works`, async () => {
    const panel = await live();
    const cut = cutAt(Collie.prototype, method);
    await command(name);
    expect(cut.done).toBe(true);
    await pass(SOON_MS - 2000);
    expect(drawn(panel.tree)).toContain(INTERRUPTED);
    await command("?");
    expect(drawn(panel.tree)).toContain("collie-help-sheet");
    await command("?");
    await expectWell(panel, 5);
  });
}

test("the keys pressed before a panel had anything to show: the one that was cut off is lost, the others are done once", async () => {
  await live();
  const panel = await openPanel();
  panels.push(panel);
  panel.draw();
  await panel.press("z");
  await panel.press("v");
  const cut = cutAt(Collie.prototype, "read", within("pressEarly"));
  await pass(500);
  expect(cut.done).toBe(true);
  // Behind the others: before them it would open the help, and that takes no v.
  await panel.press("?");
  const key = cutAt(Collie.prototype, "act", (/** @type {{ kind: string }} */ { kind }) => kind === "key");
  await pass(2 * SOON_MS);
  expect(key.done).toBe(true);
  expect(drawn(panel.tree)).toContain('"Dibs"');
  expect(drawn(panel.tree)).toContain('"Metadata"');
});

for (const [what, name, inside] of /** @type {const} */ ([
  ["what it waits for is looked at", "read", "pressEarly"],
  ["the search opens", "act", "pressEarly"],
])) {
  test(`/run typed before collie's first answer, cut off while ${what}: nothing starts, and later keys work`, async () => {
    const panel = await openPanel();
    panels.push(panel);
    panel.draw();
    await pass(300);
    app.started.length = 0;
    for (const key of ["/", "r", "u", "n"]) {
      await panel.press(key);
    }
    const cut = cutAt(Collie.prototype, name, within(inside));
    app.peer.say({ ...QUIET, cursor: "c1", reset: true, processes: [process("web-1")] });
    await pass(SOON_MS);
    expect(cut.done).toBe(true);
    expect(starts()).toEqual([]);
    await panel.press("escape");
    await panel.press("v");
    expect(drawn(panel.tree)).toContain('"Metadata"');
  });
}

test("a drawing: Herdr shows the last one that worked, and the next comes by itself", async () => {
  // Nothing about an ended run asks for a drawing later.
  const panel = await live([process("web-1", { state: "exited", code: 0, ended_at: 200_000 })]);
  await pass(1000);
  const cut = cutAt(Collie.prototype, "draw");
  print(lines(6, 5));
  await pass(SOON_MS);
  expect(cut.done).toBe(true);
  expect(shownLines(panel)).toEqual(lines(11).map(({ line }) => line));
  expect(app.peers.length).toBe(1);
  expect(drawn(panel.tree)).not.toContain(INTERRUPTED);
});

for (const [where, method] of /** @type {const} */ ([
  ["before it was handed over", "ask"],
  ["after it was handed over", "redraw"],
])) {
  test(`the key that stops a run, cut off ${where}: nothing is sent twice, and the panel says what to look at`, async () => {
    const panel = await live();
    const cut = cutAt(Collie.prototype, method);
    await panel.press("s");
    await pass(SOON_MS);
    expect(cut.done).toBe(true);
    expect(sent("stop").length).toBe(method === "ask" ? 0 : 1);
    expect(drawn(panel.tree)).toMatch(/Herdr interrupted Collie|closed before the answer/);
    await expectWell(panel, 5);
    await pass(60_000);
    expect(sent("stop").length).toBe(method === "ask" ? 0 : 1);
  });
}

test("a start whose answer was cut off is not made again, and the panel says that it is unknown", async () => {
  const panel = await live();
  const cut = cutAt(Collie.prototype, "reach", (_key, /** @type {{ kind: string }} */ message) => message.kind === "started");
  await panel.press("r");
  await pass(SOON_MS);
  expect(cut.done).toBe(true);
  expect(starts().length).toBe(1);
  expect(drawn(panel.tree)).toContain("look whether web started before you start it again");
  await pass(60_000);
  expect(starts().length).toBe(1);
  await panel.press("r");
  await pass(1000);
  expect(starts().length).toBe(2);
});

test("a take-over whose answer was cut off is not made again, and the panel says that it is unknown", async () => {
  const held = '{"error":{"code":"held","message":"web is held by claude:12 (reviewer); pass --take to take it over"}}';
  app.programs.delete("--json run ");
  app.programs.set("--json run web", () => ({ code: 1, stderr: held }));
  app.programs.set("--json run --take", () => ({ code: 0, stdout: JSON.stringify(process("web-2")) }));
  const taken = () => starts().filter(({ line }) => line.includes("--take")).length;
  const panel = await live([process("web-1", { holder: "claude:12", agent: "reviewer" })]);
  await panel.press("r");
  await pass(1000);
  expect(drawn(panel.tree)).toContain('"Take over web?"');
  const cut = cutAt(Collie.prototype, "reach", (_key, /** @type {{ kind: string }} */ message) => message.kind === "started");
  await panel.press("y");
  await pass(SOON_MS);
  expect(cut.done).toBe(true);
  expect(taken()).toBe(1);
  expect(drawn(panel.tree)).toContain("look whether web started before you start it again");
  await pass(60_000);
  expect(taken()).toBe(1);
  await panel.press("r");
  await pass(1000);
  expect(drawn(panel.tree)).toContain('"Take over web?"');
});

test("the key that releases dibs, cut off after it was handed over: nothing is sent twice, and the panel says what to look at", async () => {
  app.answers.set("lease.release", () => ({ result: {} }));
  const panel = await live();
  const lease = { id: 5, resource: "port", port: 8080, holder: "herdr-collie", agent: null, acquired_at: 0 };
  app.peer.say({ ...QUIET, cursor: "web-1@5", leases: [lease] });
  await pass(1000);
  await panel.press("4");
  await panel.press("enter");
  const cut = cutAt(Collie.prototype, "redraw");
  await panel.press("x");
  await pass(SOON_MS);
  expect(cut.done).toBe(true);
  expect(sent("lease.release").length).toBe(1);
  expect(drawn(panel.tree)).toMatch(/Herdr interrupted Collie|closed before the answer/);
  await pass(60_000);
  expect(sent("lease.release").length).toBe(1);
  await expectWell(panel, 5);
});

test("a key that was cut off, and the next drawing too: the panel still says what to look at, once", async () => {
  const panel = await live();
  const key = cutAt(Collie.prototype, "dispatch");
  await panel.press("s");
  const drawing = cutAt(Collie.prototype, "draw");
  panel.draw();
  expect([key.done, drawing.done]).toEqual([true, true]);
  await pass(SOON_MS);
  expect(drawn(panel.tree)).toContain("look whether your last key or click did anything");
  await pass(60_000);
  expect(drawn(panel.tree)).not.toContain(INTERRUPTED);
  const next = cutAt(Collie.prototype, "draw");
  print(lines(1, 5));
  await pass(SOON_MS);
  expect(next.done).toBe(true);
  expect(drawn(panel.tree)).not.toContain(INTERRUPTED);
});

test("a move of the pointer that was cut off: the panel does not speak of a lost key or click", async () => {
  const panel = await live();
  const cut = cutAt(Collie.prototype, "hovered");
  await panel.does("collie-log-area", "on_mouse_move", { local_position: { x: 50, y: 85 } });
  expect(cut.done).toBe(true);
  await pass(SOON_MS);
  expect(drawn(panel.tree)).not.toContain(INTERRUPTED);
  await expectWell(panel, 5);
});

for (const [name, event, what] of /** @type {const} */ ([
  ["a move of the pointer outside the log", "on_mouse_move", {}],
  ["a turn of the wheel outside the log", "on_scroll_wheel", {}],
  ["the pointer's leaving the panel", "on_hover", false],
])) {
  test(`${name}, cut off: the panel is drawn all the same and does not speak of a lost key or click`, async () => {
    const panel = await live();
    const { drawings } = panel;
    const cut = cutAt(Collie.prototype, "redraw");
    await panel.does(null, event, what);
    expect([cut.done, panel.drawings]).toEqual([true, drawings]);
    await pass(SOON_MS);
    expect(panel.drawings).toBeGreaterThan(drawings);
    expect(drawn(panel.tree)).not.toContain(INTERRUPTED);
    await expectWell(panel, 5);
  });
}

test("a drawing cut off while the wheel turns: once the wheel rests, the panel asks for no more drawings", async () => {
  const panel = await live();
  const cut = cutAt(Collie.prototype, "draw");
  for (let turn = 0; turn < 150; turn += 1) {
    await panel.does(null, "on_scroll_wheel", {});
    await pass(20);
  }
  expect(cut.done).toBe(true);
  await pass(1000);
  const { asked } = panel;
  await pass(2000);
  expect(panel.asked - asked).toBeLessThan(5);
});

test("the pointer's leaving the log, cut off before it was noted: no record stays lit, and a move outside the log asks for a drawing", async () => {
  await live();
  const { panel, view } = await beside();
  await panel.does("collie-log-area", "on_mouse_move", { local_position: { x: 50, y: 85 } });
  await pass(1000);
  const { pointer } = view;
  expect(view.lit).not.toBeNull();
  const noting = { begin: () => undefined };
  const cut = cutAt(noting, "begin");
  Object.defineProperty(view, "pointer", { configurable: true, get: () => pointer, set: noting.begin });
  await panel.does("collie-log-area", "on_hover", false);
  Object.defineProperty(view, "pointer", { configurable: true, enumerable: true, writable: true, value: pointer });
  expect(cut.done).toBe(true);
  await pass(SOON_MS);
  expect(view.lit).toBeNull();
  const { asked } = panel;
  await panel.does(null, "on_mouse_move", {});
  expect(panel.asked).toBe(asked + 1);
  expect(drawn(panel.tree)).not.toContain(INTERRUPTED);
});

for (const [where, method] of /** @type {const} */ ([
  ["before the log moves", "holdLog"],
  ["after the log moved", "dragTo"],
])) {
  test(`a log that scrolls while text is dragged past its edge, cut off ${where}: the drag ends, and the next one scrolls again`, async () => {
    const panel = await live();
    print(lines(195, 5));
    await pass(1000);
    const drag = async () => {
      await panel.does("collie-log-area", "on_mouse_down", { button: "left", local_position: { x: 28, y: 110 } });
      await panel.does("collie-log-area", "on_window_mouse_move", { local_position: { x: 28, y: -30 }, pressed_button: "left" });
      await pass(200);
    };
    const atEnd = panel.logOffset;
    await drag();
    expect(panel.logOffset).toBeLessThan(atEnd);
    const cut = cutAt(Collie.prototype, method);
    await pass(SOON_MS);
    expect(cut.done).toBe(true);
    const { asked, logOffset } = panel;
    await pass(1000);
    expect([panel.asked, panel.logOffset]).toEqual([asked, logOffset]);
    await panel.does("collie-log-area", "on_window_mouse_move", { local_position: { x: 28, y: -60 }, pressed_button: "left" });
    await pass(1000);
    expect(panel.logOffset).toBe(logOffset);
    app.copied = "";
    await panel.press("cmd-c");
    expect(app.copied).toBe("");
    expect(drawn(panel.tree)).not.toContain(INTERRUPTED);
    await panel.does("collie-log-area", "on_window_mouse_up", { button: "left" });
    await drag();
    expect(panel.logOffset).toBeLessThan(logOffset);
    await panel.does("collie-log-area", "on_window_mouse_up", { button: "left" });
  });
}

test("a start that collie takes ten minutes for is never taken for cut off", async () => {
  /** @type {(printout: { code: number, stdout: string }) => void} */
  let end = () => undefined;
  app.programs.set(
    "--json run ",
    () =>
      new Promise((resolve) => {
        end = resolve;
      }),
  );
  const panel = await live();
  await panel.press("r");
  for (let minutes = 0; minutes < 9.5; minutes += 1 / 3) {
    app.peer.say({ ...QUIET, cursor: "c2" });
    await pass(20_000);
  }
  expect(drawn(panel.tree)).not.toContain(INTERRUPTED);
  expect(app.peers.length).toBe(1);
  end({ code: 0, stdout: JSON.stringify(process("web-1")) });
  await pass(1000);
  expect(drawn(panel.tree)).not.toContain(INTERRUPTED);
  expect(starts().length).toBe(1);
});

test("the loop for another machine, cut off while it takes over a page", async () => {
  machines += 1;
  const machine = `cut${String(machines)}`;
  app.given = { cwd: "/code/app", machine };
  app.files.set(`${machine}:/code/app/.git/HEAD`, "ref: refs/heads/main\n");
  for (const [name, answer] of Object.entries({ targets: { targets: [] }, history: { runs: [] }, problems: problems([]) })) {
    app.programs.set(`--json ${name}`, () => ({ code: 0, stdout: JSON.stringify(answer) }));
  }
  const collie = collieThere();
  const panel = await openPanel();
  panels.push(panel);
  panel.draw();
  await pass(1000);
  await collie.say({ reset: true, processes: [process("web-1")] });
  await panel.layOut(602, 200);
  print(lines(5));
  await pass(1000);
  let appended = 0;
  const cut = cutAt(RunLog.prototype, "append", () => {
    appended += 1;
    return appended === 3;
  });
  print(lines(6, 5));
  await pass(SOON_MS);
  expect(cut.done).toBe(true);
  print(lines(2, 11));
  await pass(1000);
  expect(shownLines(panel)).toEqual(lines(13).map(({ line }) => line));
});

for (const [when, part, titles, made] of /** @type {const} */ ([
  ["before it started anything", "--json targets", ["Herdr interrupted Collie, so nothing was done"], 0],
  ["after it started web", "--json run ", ["starting web", "Herdr interrupted Collie while starting web"], 1],
])) {
  test(`a global key, cut off ${when}: it says so, closes, and does nothing again`, async () => {
    app.programs.set("--json targets", () => ({ code: 0, stdout: JSON.stringify({ targets: [target("web")] }) }));
    app.programs.set("--json history", () => ({ code: 0, stdout: '{"runs":[]}' }));
    app.programs.set("--json status", () => ({ code: 0, stdout: '{"processes":[]}' }));
    app.shared.set("collie.targets", [{ machine: null, folder: "/code/app", target: { name: "web", dir: "/code/app" } }]);
    const answered = within("flows/");
    const cut = cutAt(JSON, "parse", () => answered() && app.started.at(-1)?.line.includes(part) === true);
    await globalKey("collie-run");
    await pass(SOON_MS);
    expect(cut.done).toBe(true);
    expect(app.messages.map((message) => message.title)).toEqual([...titles]);
    expect(app.overlays).toEqual([]);
    await pass(60_000);
    expect(starts().length).toBe(made);
    app.messages.length = 0;
    await globalKey("collie-run");
    await pass(1000);
    expect(app.messages.map((message) => message.title)).toContain("started web");
  });
}

test("a panel, cut off while it closes: the one beside it takes the connection over, and is the one that is used", async () => {
  const closing = await live();
  const panel = await openPanel();
  panels.push(panel);
  panel.draw();
  await pass(1000);
  await panel.layOut(602, 200);
  const cut = cutAt(Collie.prototype, "leave");
  panels.shift();
  closing.close();
  expect(cut.done).toBe(true);
  await pass(SOON_MS);
  await expectWell(panel, 5);
});

/** How many connections to collie are open. */
const connections = () => app.peers.filter((peer) => !peer.closed).length;

/**
 * Opens a panel beside the last one and draws it.
 *
 * @returns {Promise<{ panel: Panel, view: InstanceType<typeof Collie> }>}
 */
async function beside() {
  /** @type {InstanceType<typeof Collie>[]} */
  const views = [];
  const real = Reflect.get(Collie.prototype, "init");
  const init = spyOn(Collie.prototype, "init").mockImplementation(
    /** @this {InstanceType<typeof Collie>} @param {Parameters<typeof real>} args */
    function (...args) {
      views.push(this);
      real.apply(this, args);
    },
  );
  const panel = await openPanel();
  init.mockRestore();
  panels.push(panel);
  panel.draw();
  await pass(1000);
  await panel.layOut(602, 200);
  const [view] = views;
  if (view === undefined) {
    throw new Error("No panel was opened.");
  }
  return { panel, view };
}

/**
 * Does the same again and again, each time cut off at another call that `name` makes, itself or through others, until each had its turn.
 *
 * @param {string} name
 * @param {(cutOff: (work: () => unknown) => Promise<string | null>) => Promise<void>} once  `cutOff` does the work that is cut off, waits
 *   until all must be right again, and says where the cut was.
 */
async function atEachCall(name, once) {
  /** @type {Set<string>} */
  const had = new Set();
  for (let places = -1; places < had.size;) {
    places = had.size;
    await once(async (work) => {
      const cut = cutInside(name, had);
      try {
        await work();
        await pass(SOON_MS);
      } finally {
        cut.end();
      }
      return cut.place;
    });
    for (const panel of panels.splice(0)) {
      panel.close();
    }
    await pass(1000);
    app.peers.length = 0;
    app.messages.length = 0;
    app.started.length = 0;
    app.printed.clear();
  }
  expect(had.size).toBeGreaterThan(3);
}

test("a request, cut off before its wait for the write before it is counted: the panel says so, and the next one goes out", async () => {
  const panel = await live();
  const cut = cutAt(Job.prototype, "begin", within("tcp-link.js"));
  await panel.press("s");
  await pass(SOON_MS);
  expect(cut.done).toBe(true);
  expect(sent("stop")).toEqual([]);
  expect(drawn(panel.tree)).toMatch(/Herdr interrupted Collie|closed before the answer/);
  await panel.press("s");
  await pass(1000);
  expect(sent("stop").length).toBe(1);
  await expectWell(panel, 5);
});

test("a write, cut off at each of its calls: nothing is sent twice, and the panel goes on", async () => {
  await atEachCall("write", async (cutOff) => {
    const panel = await live();
    const place = await cutOff(() => panel.press("s"));
    expect([place, sent("stop").length <= 1]).toEqual([place, true]);
    await expectWell(panel, 5);
  });
}, 60_000);

test("a start, cut off at the call that begins the wait for its answer, can be made again", async () => {
  const panel = await live();
  const cut = cutAt(Promise.prototype, "then", () => {
    const stack = new Error().stack ?? "";
    return stack.includes("core/pieces.js") && app.started.at(-1)?.line.includes("--json run ") === true;
  });
  await panel.press("r");
  await pass(SOON_MS);
  expect(cut.done).toBe(true);
  expect(drawn(panel.tree)).toContain("look whether web started before you start it again");
  expect(starts().length).toBe(1);
  await panel.press("r");
  await pass(1000);
  expect(starts().length).toBe(2);
});

for (const [name, cutFirst] of /** @type {const} */ ([
  [
    "the loop that takes Herdr's commands",
    async () => {
      const cut = cutAt(Collie.prototype, "act");
      await command("?");
      return cut;
    },
  ],
  ["the panel's tick", () => Promise.resolve(cutAt(Date, "now", within("at tick ")))],
])) {
  test(`${name}, and then what watches it at each of its calls: one copy of it goes on`, async () => {
    await atEachCall("watch", async (cutOff) => {
      const panel = await live();
      const first = await cutFirst();
      await cutOff(() => undefined);
      expect(first.done).toBe(true);
      expect(connections()).toBe(1);
      await expectWell(panel, 5);
    });
  }, 120_000);
}

test("a start whose answer is cut off while the docked panel is on another machine can be made again back here", async () => {
  const block = { id: "collie", type: "block", content: { mod: "collie", props: { bare: true } } };
  app.layout = { id: "panel-body", type: "stack", active: "collie", children: [block] };
  app.given = { bare: true };
  machines += 1;
  const there = `cut${String(machines)}`;
  app.spaces.push({ id: "s-cut", machine: there, folder: null, tabs: [] });
  app.focused = { space: "s-here", cwd: "/code/app" };
  /** @type {(printout: { code: number, stdout: string }) => void} */
  let end = () => undefined;
  app.programs.set(
    "--json run ",
    () =>
      new Promise((resolve) => {
        end = resolve;
      }),
  );
  const panel = await live();
  await panel.press("r");
  await pass(1000);
  expect(starts().length).toBe(1);
  app.focused = { space: "s-cut", cwd: "/code/app" };
  panel.draw();
  await pass(1000);
  const stdout = JSON.stringify(process("web-1"));
  const cut = cutAt(JSON, "parse", (text) => text === stdout);
  end({ code: 0, stdout });
  await pass(SOON_MS);
  expect(cut.done).toBe(true);
  app.focused = { space: "s-here", cwd: "/code/app" };
  panel.draw();
  await pass(2000);
  await panel.press("r");
  await pass(1000);
  expect(starts().length).toBe(2);
});

test("a panel in a background tab, cut off there, does not count as on screen: a command goes to the one that is", async () => {
  const shown = await live();
  const { panel: behind, view } = await beside();
  await behind.press("tab");
  behind.shown = false;
  print(lines(1, 5));
  await pass(7000);
  const { subscription } = view;
  if (subscription === null) {
    throw new Error("The panel has no subscription.");
  }
  const cut = cutAt(subscription, "takeRun");
  await pass(SOON_MS);
  expect(cut.done).toBe(true);
  await command("?");
  await pass(1000);
  expect(drawn(shown.tree)).toContain("collie-help-sheet");
  behind.shown = true;
  behind.draw();
  expect(drawn(behind.tree)).not.toContain("collie-help-sheet");
});

test("the panel that runs the connection, cut off at each call while it closes: one connection is left, then none", async () => {
  app.answers.set("stop", () => null);
  await atEachCall("leave", async (cutOff) => {
    const closing = await live();
    const { panel } = await beside();
    await panel.press("s");
    await pass(600);
    expect(sent("stop").length).toBe(1);
    let said = "";
    const place = await cutOff(async () => {
      panels.shift();
      closing.close();
      for (let looks = 0; looks < 10; looks += 1) {
        await pass(500);
        said += drawn(panel.tree);
      }
    });
    expect([place, connections()]).toEqual([place, 1]);
    expect([place, said.includes("closed before the answer")]).toEqual([place, true]);
    expect(sent("stop").length).toBe(1);
    await expectWell(panel, 5);
    panels.shift();
    panel.close();
    await pass(1000);
    expect([place, connections()]).toEqual([place, 0]);
  });
}, 120_000);

test("a connection that was cut off before the link had it is closed", async () => {
  const panel = await openPanel();
  panels.push(panel);
  const cut = cutAt(Set.prototype, "add", (value) => typeof value === "object" && value !== null && "read" in value);
  panel.draw();
  await pass(SOON_MS);
  expect(cut.done).toBe(true);
  expect(app.peers.length).toBe(2);
  expect(connections()).toBe(1);
});

test("a global key, cut off at each call from where its watch begins: it leaves no window, and says when nothing was done", async () => {
  app.programs.set("--json targets", () => ({ code: 0, stdout: JSON.stringify({ targets: [target("web")] }) }));
  app.programs.set("--json history", () => ({ code: 0, stdout: '{"runs":[]}' }));
  app.programs.set("--json status", () => ({ code: 0, stdout: '{"processes":[]}' }));
  await atEachCall("work", async (cutOff) => {
    app.shared.set("collie.targets", [{ machine: null, folder: "/code/app", target: { name: "web", dir: "/code/app" } }]);
    const place = await cutOff(() => globalKey("collie-run"));
    const said = app.messages.map((message) => message.title).join(", ");
    expect([place, app.overlays.length]).toEqual([place, 0]);
    expect(starts().length <= 1).toBe(true);
    expect(said).toMatch(starts().length === 1 ? /started web|while starting web/ : /nothing was done|while starting web/);
  });
}, 60_000);

test("a global key, cut off as it closes its window: the window is closed all the same, and nothing more is said", async () => {
  app.programs.set("--json targets", () => ({ code: 0, stdout: JSON.stringify({ targets: [target("web")] }) }));
  app.programs.set("--json history", () => ({ code: 0, stdout: '{"runs":[]}' }));
  app.programs.set("--json status", () => ({ code: 0, stdout: '{"processes":[]}' }));
  app.shared.set("collie.targets", [{ machine: null, folder: "/code/app", target: { name: "web", dir: "/code/app" } }]);
  const cut = cutAt(app.overlays, "findIndex", within("collie/errand.js"));
  await globalKey("collie-run");
  await pass(SOON_MS);
  expect(cut.done).toBe(true);
  expect(app.overlays).toEqual([]);
  expect(app.messages.map((message) => message.title)).toEqual(["started web"]);
});

const OWN = process("web-1");
const OTHERS = process("web-1", { holder: "claude:12", agent: "reviewer" });
/** What a global key says and opens when it is pressed. @typedef {{ said: string[], questions: number }} Told */
const NOTHING_RUNS = { said: ["nothing is running in app"], questions: 0 };
const STARTED = { said: ["started web"], questions: 0 };
const STOPPED = { said: ["stopped web"], questions: 0 };
const ASKED = { said: [], questions: 1 };

for (const [what, mod, runs, answer, first, again] of /** @type {[string, string, unknown[], string | null, Told, Told][]} */ ([
  ["nothing is running", "collie-stop", [], null, NOTHING_RUNS, NOTHING_RUNS],
  ["web started", "collie-run", [], null, STARTED, STARTED],
  ["web stopped", "collie-stop", [OWN], null, STOPPED, STOPPED],
  ["esc in the question", "collie-stop", [OTHERS], "escape", { said: [], questions: 0 }, ASKED],
  ["y in the question", "collie-stop", [OTHERS], "y", STOPPED, ASKED],
])) {
  test(`a global key, cut off at the first call of its close after ${what}: the next press works`, async () => {
    app.programs.set("--json targets", () => ({ code: 0, stdout: JSON.stringify({ targets: [target("web")] }) }));
    app.programs.set("--json history", () => ({ code: 0, stdout: '{"runs":[]}' }));
    app.programs.set("--json status", () => ({ code: 0, stdout: JSON.stringify({ processes: runs }) }));
    app.programs.set("--json stop ", () => ({ code: 0, stdout: "{}" }));
    app.shared.set("collie.targets", [{ machine: null, folder: "/code/app", target: { name: "web", dir: "/code/app" } }]);
    const told = () => ({ said: app.messages.map(({ title }) => title), questions: app.overlays.length });
    const cutClose = () => cutAt(Set.prototype, "add", (value) => value instanceof Collie);
    let cut = answer === null ? cutClose() : null;
    await globalKey(mod);
    await pass(SOON_MS);
    if (answer !== null) {
      cut = cutClose();
      await app.overlays[0]?.press(answer);
      await pass(SOON_MS);
    }
    expect(cut?.done).toBe(true);
    expect(told()).toEqual(first);
    app.messages.length = 0;
    await globalKey(mod);
    await pass(SOON_MS);
    expect(told()).toEqual(again);
  });
}

test("a global key, cut off at its work and then at the first call of its close: the next press works", async () => {
  app.programs.set("--json targets", () => ({ code: 0, stdout: JSON.stringify({ targets: [target("web")] }) }));
  app.programs.set("--json history", () => ({ code: 0, stdout: '{"runs":[]}' }));
  app.programs.set("--json status", () => ({ code: 0, stdout: '{"processes":[]}' }));
  app.shared.set("collie.targets", [{ machine: null, folder: "/code/app", target: { name: "web", dir: "/code/app" } }]);
  const work = cutAt(JSON, "parse", within("flows/"));
  const close = cutAt(Set.prototype, "add", (value) => value instanceof Collie);
  await globalKey("collie-run");
  await pass(SOON_MS);
  expect([work.done, close.done]).toEqual([true, true]);
  app.messages.length = 0;
  await globalKey("collie-run");
  await pass(SOON_MS);
  expect(app.messages.map(({ title }) => title)).toEqual(["started web"]);
});

test("a drawing that was cut off before it was noted: a quiet panel is drawn again, and shows what comes later", async () => {
  const panel = await live([process("web-1", { state: "exited", code: 0, ended_at: 200_000 })]);
  await pass(1000);
  const cut = cutAt(Collie.prototype, "during", (what) => what === "drawing");
  print(lines(6, 5));
  await pass(12_000);
  expect(cut.done).toBe(true);
  print(lines(2, 11));
  await pass(1000);
  expect(shownLines(panel)).toEqual(lines(13).map(({ line }) => line));
});

test("a panel that fails while it closes does not keep the others from opening and from recovering", async () => {
  const panel = await live();
  const { panel: closing, view } = await beside();
  const real = Reflect.get(view, "leave");
  view.leave = function () {
    real.call(this);
    throw new Error("It cannot be saved");
  };
  panels.pop();
  expect(() => {
    closing.close();
  }).toThrow("It cannot be saved");
  const cut = cutAt(Date, "now", within("at tick "));
  await pass(SOON_MS);
  expect(cut.done).toBe(true);
  await expectWell(panel, 5);
  await beside();
});

test("a panel that closes with something not sent says that once, also when it is cut off after it", async () => {
  const panel = await live();
  const { panel: closing, view } = await beside();
  view.hasDropped = true;
  const cut = cutAt(Set.prototype, "delete", within("at leave "));
  panels.pop();
  closing.close();
  await pass(SOON_MS);
  expect(cut.done).toBe(true);
  expect(app.messages.map(({ title }) => title)).toEqual([
    "Collie's panel closed before it had a connection: what you asked for was not sent.",
  ]);
  await expectWell(panel, 5);
});
