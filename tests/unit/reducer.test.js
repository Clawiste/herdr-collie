import { expect, test } from "bun:test";
import { FOLLOWING } from "../../mods/collie/core/log-rows.js";
import { NOTHING_READ } from "../../mods/collie/flows/reads.js";
import { initialState, reduce } from "../../mods/collie/state/reducer.js";
import { choice, process, SIMULATORS, target } from "../support/samples.js";

/** @typedef {import("../../mods/collie/state/reducer.js").PanelState} PanelState */
/** @typedef {import("../../mods/collie/state/reducer.js").Message} Message */

const HERE = { folder: "/code/app", root: "/code/app", repo: "/code/app/.git" };
const HELD = /** @type {const} */ ({ kind: "held", cursor: 3, top: { record: 1, part: 0 } });

/** @type {import("../../mods/collie/core/protocol.js").Lease[]} */
const LEASES = [];

/** @param {import("../../mods/collie/core/protocol.js").Process[]} runs @returns {Message} */
function news(...runs) {
  return newsAt(1, ...runs);
}

/** @param {number} completeAt @param {import("../../mods/collie/core/protocol.js").Process[]} runs @returns {Extract<Message, { kind: "processes" }>} */
function newsAt(completeAt, ...runs) {
  return { kind: "processes", processes: new Map(runs.map((run) => [run.id, run])), leases: LEASES, terminals: new Set(), completeAt };
}

/** @param {Message[]} messages @returns {PanelState} */
function after(...messages) {
  return messages.reduce((state, message) => reduce(state, message).state, initialState(HERE, 0, []));
}

const TWO = news(process("a-1", { since: 1 }), process("b-2", { since: 2 }));

test("the first run is chosen by itself, once", () => {
  const { state, effects } = reduce(initialState(HERE, 0, []), TWO);
  expect(state.chosen?.id).toBe("a-1");
  expect(effects).toEqual([
    { kind: "follow", run: "a-1" },
    { kind: "reveal", run: "a-1" },
  ]);
  const later = reduce(state, news(process("c-0", { since: 0 }), process("a-1", { since: 1, port: 80 })));
  expect(later.state.chosen?.id).toBe("a-1");
  expect(later.state.chosen?.port).toBe(80);
  expect(later.effects).toEqual([]);
});

test("a chosen run stays when it ends and when collie forgets it", () => {
  const ended = after(TWO, news(process("a-1", { since: 1, state: "exited", ended_at: 9 }), process("b-2")));
  expect(ended.chosen?.state).toBe("exited");
  expect(ended.rows.length).toBe(1);
  expect(reduce(ended, news(process("b-2"))).state.chosen?.id).toBe("a-1");
});

/** A panel opened at 100, which starts from what collie said at 50. */
const REOPENED = reduce(initialState(HERE, 100, []), newsAt(50, process("a-1", { since: 1 }), process("b-2", { since: 2 }))).state;

/** @param {number} ended_at */
function endedAt(ended_at) {
  return [process("a-1", { since: 1, state: "exited", ended_at }), process("b-2", { since: 2 })];
}

test("a reopened panel whose run ended before chooses the first live one at collie's first whole answer", () => {
  expect(REOPENED.chosen?.id).toBe("a-1");
  /** @type {import("../../mods/collie/state/reducer.js").Effect[]} */
  const expected = [
    { kind: "follow", run: "b-2" },
    { kind: "reveal", run: "b-2" },
  ];
  for (const runs of [endedAt(60), [process("b-2", { since: 2 })]]) {
    const { state, effects } = reduce(REOPENED, newsAt(150, ...runs));
    expect(state.chosen?.id).toBe("b-2");
    expect(effects).toEqual(expected);
  }
  const page = reduce(REOPENED, newsAt(50, ...endedAt(60))).state;
  expect(page.chosen?.id).toBe("a-1");
  expect(reduce(page, newsAt(150, ...endedAt(60))).effects).toEqual(expected);
});

test("the whole answer settles the choice even when it brings no news of the runs", () => {
  const page = newsAt(50, ...endedAt(60));
  const { state, effects } = reduce(reduce(REOPENED, page).state, { ...page, completeAt: 150 });
  expect(state.chosen?.id).toBe("b-2");
  expect(effects).toEqual([
    { kind: "follow", run: "b-2" },
    { kind: "reveal", run: "b-2" },
  ]);
});

test("a run that collie forgets after the panel was opened stays chosen", () => {
  const opened = reduce(initialState(HERE, 100, []), newsAt(100, process("a-1", { since: 1 }), process("b-2", { since: 2 }))).state;
  const { state, effects } = reduce(opened, newsAt(150, process("b-2", { since: 2 })));
  expect(state.chosen?.id).toBe("a-1");
  expect(effects).toEqual([]);
});

test("after the person moved in the log, the panel chooses no other run; keeping the log on its lines does not count", () => {
  /** @param {Message} message */
  const chosenAfter = (message) => reduce(reduce(REOPENED, message).state, newsAt(150, ...endedAt(60))).state.chosen?.id;
  expect(chosenAfter({ kind: "log-pressed", log: HELD })).toBe("a-1");
  expect(chosenAfter({ kind: "log-scrolled", log: HELD })).toBe("a-1");
  expect(chosenAfter({ kind: "key", keystroke: "pageup" })).toBe("a-1");
  expect(chosenAfter({ kind: "log-scrolled", log: REOPENED.log })).toBe("b-2");
  expect(chosenAfter({ kind: "log-moved", log: HELD })).toBe("b-2");
});

test("a look at the log that finds it where it was changes nothing", () => {
  const state = after(TWO, { kind: "log-scrolled", log: HELD });
  expect(state.log).toBe(HELD);
  expect(reduce(state, { kind: "log-scrolled", log: HELD }).state).toBe(state);
});

test("a run that ended while the panel was open stays chosen, and so does the person's own choice", () => {
  expect(reduce(REOPENED, newsAt(150, ...endedAt(120))).state.chosen?.id).toBe("a-1");
  const settled = reduce(REOPENED, newsAt(150, process("a-1", { since: 1 }), process("b-2", { since: 2 }))).state;
  expect(reduce(settled, newsAt(200, ...endedAt(180))).state.chosen?.id).toBe("a-1");
  const pressed = reduce(REOPENED, { kind: "run-pressed", run: "a-1" }).state;
  expect(reduce(pressed, newsAt(150, ...endedAt(60))).state.chosen?.id).toBe("a-1");
});

test("keys move the choice and stop at the ends; section names are passed over", () => {
  const list = news(process("a-1", { since: 1 }), process("b-2", { agent: "x" }));
  const down = after(list, { kind: "key", keystroke: "j" });
  expect(down.chosen?.id).toBe("b-2");
  expect(reduce(down, { kind: "key", keystroke: "down" }).state.chosen?.id).toBe("b-2");
  expect(reduce(down, { kind: "key", keystroke: "k" }).state.chosen?.id).toBe("a-1");
});

test("a new choice starts at the end of its log; the same one keeps its place", () => {
  const scrolled = after(TWO, { kind: "log-pressed", log: HELD });
  expect(scrolled.focus).toBe("log");
  const same = reduce(scrolled, { kind: "run-pressed", run: "a-1" });
  expect(same.state).toMatchObject({ focus: "list", log: HELD });
  expect(same.effects).toEqual([{ kind: "reveal", run: "a-1" }]);
  expect(reduce(scrolled, { kind: "run-pressed", run: "b-2" }).state).toMatchObject({ focus: "list", log: FOLLOWING });
});

test("in the log the same keys move its cursor, and the log's own keys work from anywhere", () => {
  const log = after(TWO, { kind: "log-pressed", log: HELD });
  expect(reduce(log, { kind: "key", keystroke: "j" })).toEqual({ state: log, effects: [{ kind: "move-log", move: "down" }] });
  expect(reduce(log, { kind: "key", keystroke: "up" }).effects).toEqual([{ kind: "move-log", move: "up" }]);
  const list = after(TWO);
  const moves = ["g", "home", "shift-g", "end", "pageup", "pagedown"].map((keystroke) => reduce(list, { kind: "key", keystroke }).effects);
  expect(moves).toEqual(
    /** @type {const} */ (["start", "start", "end", "end", "page-up", "page-down"]).map((move) => [{ kind: "move-log", move }]),
  );
});

test("the simulators are asked for however a run that uses them gets on show, and only then", () => {
  const web = process("web-1", { since: 1 });
  const ios = process("ios-2", { since: 2 });
  /** @type {Message} */
  const reads = {
    kind: "reads",
    reads: { ...NOTHING_READ, targets: { kind: "ready", value: [target("web"), target("ios", { kind: "app", sim: choice() })] } },
  };
  /** @param {{ effects: import("../../mods/collie/state/reducer.js").Effect[] }} step */
  const wants = ({ effects }) => effects.some(({ kind }) => kind === "want-sims");
  expect(wants(reduce(after(news(web, ios)), reads))).toBe(false);
  expect(wants(reduce(after(news(web, ios), reads), { kind: "run-pressed", run: "ios-2" }))).toBe(true);
  expect(wants(reduce(after(reads), news(ios)))).toBe(true);
  expect(wants(reduce(after(news(ios)), reads))).toBe(true);
  const ended = news(web, { ...ios, state: "exited", ended_at: 9 });
  expect(wants(reduce(after(ended, reads), { kind: "past-pressed", run: "ios-2" }))).toBe(true);
});

test("a key that means nothing changes nothing", () => {
  const state = after(TWO);
  for (const keystroke of ["x", "toString", "cmd-j"]) {
    expect(reduce(state, { kind: "key", keystroke })).toEqual({ state, effects: [] });
  }
});

test("the repo of a worktree is read once, and only for a run outside the panel's own", () => {
  const away = process("c-3", { dir: "/code/fix/web", worktree: "/code/fix" });
  const first = reduce(initialState(HERE, 0, []), news(process("a-1"), away));
  expect(first.effects.filter(({ kind }) => kind === "read-repo")).toEqual([{ kind: "read-repo", worktree: "/code/fix" }]);
  const again = reduce(first.state, news(process("a-1"), away, process("d-4", { dir: "/code/fix", worktree: "/code/fix" })));
  expect(again.effects).toEqual([]);
  expect(again.state.rows).toContainEqual({ kind: "section", section: "other projects" });
  const known = reduce(again.state, { kind: "repo", worktree: "/code/fix", repo: "/code/app/.git" }).state;
  expect(known.rows).toContainEqual({ kind: "section", section: "other worktrees" });
  expect(known.rows).not.toContainEqual({ kind: "section", section: "other projects" });
});

const OPENED = after(TWO);

/** @param {string[]} keystrokes @returns {Message[]} */
function keys(...keystrokes) {
  return keystrokes.map((keystroke) => ({ kind: "key", keystroke }));
}

/** @param {PanelState} state @param {Message[]} messages */
function then(state, ...messages) {
  /** @type {import("../../mods/collie/state/reducer.js").Effect[]} */
  const effects = [];
  for (const message of messages) {
    const step = reduce(state, message);
    state = step.state;
    effects.push(...step.effects);
  }
  return { state, effects };
}

test("while the person types, only enter and escape do something, and the text stays", () => {
  for (const [key, field] of /** @type {const} */ ([
    ["f", "filter"],
    ["/", "search"],
  ])) {
    const typing = then(OPENED, ...keys(key));
    expect(typing.state.open).toEqual({ kind: field });
    expect(typing.effects).toEqual([{ kind: "type", field }]);
    const typed = then(
      typing.state,
      { kind: "typed", field, text: "gem" },
      ...keys("g", "e", "m", "j", "c", "f", "v", "space", "cmd-c", "["),
    );
    expect(typed.effects).toEqual([]);
    expect(typed.state.view).toEqual({ ...OPENED.view, [field]: "gem" });
    for (const end of ["enter", "escape"]) {
      const closed = then(typed.state, ...keys(end));
      expect(closed.effects).toEqual([{ kind: "stop-typing" }]);
      expect(closed.state).toEqual({ ...typed.state, open: null });
    }
  }
});

test("one thing is open at a time: another one takes its place", () => {
  const typing = then(OPENED, { kind: "open", what: "search" }).state;
  const picking = then(typing, { kind: "open", what: "columns" });
  expect(picking.state.open).toEqual({ kind: "columns", at: 0 });
  expect(picking.effects).toEqual([{ kind: "stop-typing" }]);
  expect(then(picking.state, { kind: "field-left", field: "search" }).state.open).toEqual({ kind: "columns", at: 0 });
  expect(then(typing, { kind: "field-focused", field: "filter" }, { kind: "field-left", field: "search" }).state.open).toEqual({
    kind: "filter",
  });
  expect(then(typing, { kind: "field-left", field: "search" }).state.open).toBeNull();
});

test("the metadata list: its keys move, toggle and save, and nothing else runs", () => {
  const open = then(OPENED, ...keys("v")).state;
  const moved = then(open, ...keys("up", "j", "down", "tab", "shift-tab", "k", "c", "m", "g", "f"));
  expect(moved.state.open).toEqual({ kind: "columns", at: 0 });
  expect(moved.effects).toEqual([]);
  expect(then(open, ...keys("k")).state.open).toEqual({ kind: "columns", at: 3 });
  const on = then(open, ...keys("k", "space", "j", "enter"));
  expect(on.state.view.columns).toEqual(["time", "pid"]);
  expect(on.effects).toEqual([
    { kind: "save-columns", columns: ["pid"] },
    { kind: "save-columns", columns: ["time", "pid"] },
  ]);
  expect(then(on.state, { kind: "column-pressed", column: "time" }).state.view.columns).toEqual(["pid"]);
  for (const end of ["escape", "v"]) {
    expect(then(open, ...keys(end)).state.open).toBeNull();
  }
});

test("a record is unfolded and folded; unfold all, and fold all again", () => {
  const one = then(OPENED, { kind: "fold-pressed", record: 4 });
  expect(one.state.view.expanded).toEqual({ kind: "some", records: new Set([4]) });
  expect(one.effects).toEqual([{ kind: "show-cursor" }]);
  expect(then(one.state, { kind: "fold-pressed", record: 4 }).state.view.expanded).toEqual({ kind: "some", records: new Set() });
  const all = then(one.state, ...keys("e")).state;
  expect(all.view.expanded).toEqual({ kind: "all" });
  expect(then(all, { kind: "fold-pressed", record: 4 }).state).toEqual(all);
  expect(then(all, ...keys("e")).state.view.expanded).toEqual({ kind: "some", records: new Set() });
});

test("marks after the same record keep their order between it and the next", () => {
  const { view } = then(
    OPENED,
    { kind: "marked", after: 5, ts: 1 },
    { kind: "marked", after: 5, ts: 2 },
    { kind: "marked", after: 5, ts: 3 },
    { kind: "marked", after: 6, ts: 4 },
  ).state;
  const places = view.marks.map(({ place }) => place);
  expect(places).toEqual([...places].sort((a, b) => a - b));
  expect(new Set(places).size).toBe(4);
  expect(places.map((place) => Math.ceil(place))).toEqual([5, 5, 5, 6]);
  expect(view.marks.map(({ ts }) => ts)).toEqual([1, 2, 3, 4]);
});

test("clear and another run drop marks and folds; filter, search, chips and columns stay", () => {
  const narrowed = then(
    OPENED,
    { kind: "typed", field: "filter", text: "cart" },
    { kind: "typed", field: "search", text: "post" },
    { kind: "level", level: "warn" },
    { kind: "source", source: "stderr" },
    { kind: "column-pressed", column: "pid" },
  ).state;
  const used = then(
    narrowed,
    { kind: "marked", after: 5, ts: 1 },
    { kind: "fold-pressed", record: 2 },
    { kind: "log-moved", log: HELD },
  ).state;
  const cleared = then(used, { kind: "cleared", from: 9 }).state;
  expect(cleared.view).toEqual({ ...narrowed.view, cleared: 9 });
  expect(cleared.log).toEqual(FOLLOWING);
  expect(then(cleared, ...keys("j")).state.view).toEqual(narrowed.view);
  expect(then(used, ...keys("e"), { kind: "cleared", from: 9 }).state.view.expanded).toEqual({ kind: "all" });
});

test("enter and cmd-c are the log's; escape goes back to the runs", () => {
  expect(then(OPENED, ...keys("enter", "cmd-c")).effects).toEqual([]);
  const focused = then(OPENED, { kind: "log-pressed", log: HELD }).state;
  expect(then(focused, ...keys("enter", "cmd-c")).effects).toEqual([{ kind: "fold" }, { kind: "copy" }]);
  expect(then(focused, ...keys("escape")).state.focus).toBe("list");
  expect(then(focused, ...keys("m", "c")).effects).toEqual([{ kind: "mark" }, { kind: "clear" }]);
});

/** @type {import("../../mods/collie/flows/reads.js").FolderReads} */
const READ = {
  targets: { kind: "ready", value: [target("web"), target("ios", { kind: "app", sim: choice() })] },
  history: { kind: "ready", value: [process("web-0", { state: "exited", code: 0, since: 0, ended_at: 1 })] },
  sims: { kind: "ready", value: SIMULATORS },
};
const ON_IOS = after({ kind: "reads", reads: READ }, news(process("ios-2", { kind: "app" })));

test("a run that appears by itself is not chosen once the person put the keys elsewhere, so s stops nothing", () => {
  for (const { state } of [then(after(news()), ...keys("4")), then(after(news()), { kind: "tab-pressed", tab: "history" })]) {
    const appeared = then(state, news(process("a-1")));
    expect(appeared.state).toMatchObject({ focus: "tab", tab: state.tab, chosen: null });
    expect(then(appeared.state, ...keys("s")).effects).toEqual([]);
  }
  expect(then(REOPENED, ...keys("4"), newsAt(150, ...endedAt(60))).state).toMatchObject({ focus: "tab", chosen: { id: "a-1" } });
});

test("a tab opened by its number or a click leaves the run on show; tab goes to its row", () => {
  for (const tab of /** @type {const} */ (["targets", "history", "dibs"])) {
    const opened = then(ON_IOS, { kind: "tab-pressed", tab });
    expect(opened.state).toMatchObject({ tab, focus: "tab", chosen: { id: "ios-2" }, aim: null });
    expect(opened.effects).toEqual(tab === "history" ? [{ kind: "want", names: ["history"] }] : []);
  }
  expect(then(ON_IOS, ...keys("3")).state.chosen?.id).toBe("ios-2");
  expect(then(ON_IOS, ...keys("shift-tab")).state.aim).toEqual({ name: "ios", dir: "/code/app" });
});

test("tab passes over an open tab without rows", () => {
  expect(then(OPENED, ...keys("shift-tab")).state.focus).toBe("log");
  expect(then(OPENED, ...keys("tab", "tab")).state.focus).toBe("list");
});

test("in a simulator list j and k stop at the ends, the arrows go round, and page keys stay inside", () => {
  /** @param {string[]} keystrokes */
  const at = (...keystrokes) => then(ON_IOS, ...keys(...keystrokes)).state.open;
  expect(at("i")).toEqual({ kind: "runtimes", at: 0 });
  expect(at("i", "k")).toEqual({ kind: "runtimes", at: 0 });
  expect(at("i", "j", "j", "j", "j", "j")).toEqual({ kind: "runtimes", at: 3 });
  expect(at("i", "up")).toEqual({ kind: "runtimes", at: 3 });
  expect(at("i", "up", "down")).toEqual({ kind: "runtimes", at: 0 });
  expect(at("d", "pagedown")).toEqual({ kind: "devices", at: 4, text: "" });
  expect(at("d", "pagedown", "pageup")).toEqual({ kind: "devices", at: 0, text: "" });
  expect(at("d", "j")).toEqual({ kind: "devices", at: 0, text: "" });
});

test("the commands for the next and previous row move in an open list too", () => {
  expect(then(ON_IOS, ...keys("i", "next", "next", "previous")).state.open).toEqual({ kind: "runtimes", at: 1 });
  expect(then(OPENED, ...keys("v", "next")).state.open).toEqual({ kind: "columns", at: 1 });
});

test("the row that is chosen already can be picked again; while collie stores it, another change says so", () => {
  const picked = then(ON_IOS, ...keys("i", "enter"));
  expect(picked.effects).toMatchObject([
    { kind: "ask", request: { kind: "sim", params: { runtime: "iOS-26-5", device: "iPhone-17-Pro" } } },
  ]);
  expect(then(picked.state, ...keys("h")).effects).toEqual([{ kind: "say", text: "ios's simulator is already being changed" }]);
});

test("a simulator list opens only once there is something to list, and a failed read is tried again", () => {
  /** @param {import("../../mods/collie/flows/reads.js").FolderReads["sims"]} sims */
  const press = (sims) => then(ON_IOS, { kind: "reads", reads: { ...READ, sims } }, ...keys("d"));
  const loading = press({ kind: "loading", last: null });
  expect(loading.state.open).toBeNull();
  expect(loading.effects).toEqual([{ kind: "say", text: "loading simulators\u2026" }]);
  expect(press({ kind: "failed", last: null, error: "xcrun is missing" }).effects).toEqual([
    { kind: "say", text: "xcrun is missing" },
    { kind: "want", names: ["sims"] },
  ]);
  expect(press({ kind: "failed", last: SIMULATORS, error: "busy" }).state.open).toMatchObject({ kind: "devices" });
  expect(press({ kind: "ready", value: { runtimes: [], physical: [] } }).effects).toEqual([
    { kind: "say", text: "no iOS runtimes installed" },
  ]);
});

/** @type {[import("../../mods/collie/flows/run.js").Ran, string][]} */
const REFUSALS = [
  [
    { kind: "held", refusal: "a is held by claude:12; pass --take to take it over" },
    "a is held by claude:12: run it again to take it over",
  ],
  [{ kind: "failed", text: "no such target: a" }, "no such target: a"],
];

test.each(REFUSALS)("a refusal of an earlier press shows along the bottom only", (ran, text) => {
  const newer = then(OPENED, ...keys("r", "j", "r"));
  const [first] = newer.effects.flatMap((effect) => (effect.kind === "start" ? [effect] : []));
  if (first === undefined) {
    throw new Error("The first press started nothing.");
  }
  const late = then(newer.state, { kind: "started", start: first.start, turn: first.turn, ran, now: 0 });
  expect(late.effects).toEqual([{ kind: "say", text }]);
  expect(late.state).toEqual({ ...newer.state, pending: late.state.pending });
});

test("news that changes nothing keeps the same state, and news of a live run keeps the prepared history", () => {
  const state = after({ kind: "reads", reads: READ }, TWO);
  expect(reduce(state, TWO).state).toBe(state);
  const next = reduce(state, news(process("a-1", { since: 1, port: 80 }), process("b-2", { since: 2 }))).state;
  expect(next.past).toBe(state.past);
  expect(reduce(state, { kind: "reads", reads: { ...READ, sims: { kind: "idle" } } }).state.targets).toBe(state.targets);
});

test("without a run, the log's keys do nothing", () => {
  const empty = after(news());
  const pressed = then(empty, ...keys("f", "/", "v", "e", "m", "c", "n", "]", "g"));
  expect(pressed.state).toEqual(empty);
  expect(pressed.effects).toEqual([]);
});
