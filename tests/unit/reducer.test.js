import { expect, test } from "bun:test";
import { FOLLOWING } from "../../mods/collie/core/log-rows.js";
import { NOTHING_READ } from "../../mods/collie/flows/reads.js";
import { testsKey } from "../../mods/collie/flows/test-reads.js";
import { contentOf, failuresOf, initialState, reduce, testRow, testsShown, toRun } from "../../mods/collie/state/reducer.js";
import { choice, problem, problems, process, result, SIMULATORS, target } from "../support/samples.js";

/** @typedef {import("../../mods/collie/state/reducer.js").PanelState} PanelState */
/** @typedef {import("../../mods/collie/state/reducer.js").Message} Message */

const HERE = { folder: "/code/app", root: "/code/app", repo: "/code/app/.git" };
const HELD = /** @type {const} */ ({ kind: "held", cursor: 3, top: { record: 1, part: 0 } });

/** @param {import("../../mods/collie/core/protocol.js").Process[]} runs @returns {Message} */
function news(...runs) {
  return newsAt(1, ...runs);
}

/** @param {number} completeAt @param {import("../../mods/collie/core/protocol.js").Process[]} runs @returns {Extract<Message, { kind: "processes" }>} */
function newsAt(completeAt, ...runs) {
  const processes = new Map(runs.map((run) => [run.id, run]));
  return { kind: "processes", processes, leases: [], queue: [], builds: null, terminals: new Set(), completeAt };
}

/** @param {Message[]} messages @returns {PanelState} */
function after(...messages) {
  return messages.reduce((state, message) => reduce(state, message).state, initialState(HERE, 0, [], true, { kind: "folded" }, null));
}

const TWO = news(process("a-1", { since: 1 }), process("b-2", { since: 2 }));

test("the first run is chosen by itself, once", () => {
  const { state, effects } = reduce(initialState(HERE, 0, [], true, { kind: "folded" }, null), TWO);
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
  expect(ended.rows.map(({ kind }) => kind)).toEqual(["run", "recent-folded"]);
  expect(reduce(ended, news(process("b-2"))).state.chosen?.id).toBe("a-1");
});

/** A panel opened at 100, which starts from what collie said at 50. */
const REOPENED = reduce(
  initialState(HERE, 100, [], true, { kind: "folded" }, null),
  newsAt(50, process("a-1", { since: 1 }), process("b-2", { since: 2 })),
).state;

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
  const opened = reduce(
    initialState(HERE, 100, [], true, { kind: "folded" }, null),
    newsAt(100, process("a-1", { since: 1 }), process("b-2", { since: 2 })),
  ).state;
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

test("left and right go to the first run of the section before and after, in the running list", () => {
  const agents = { agent: "x" };
  const list = after(news(process("a-1", { since: 1 }), process("b-2", { since: 2 }), process("c-3", agents), process("d-4", agents)));
  const chosen = (/** @type {string[]} */ ...pressed) => then(list, ...keys(...pressed)).state.chosen?.id;
  expect(chosen()).toBe("a-1");
  expect(chosen("right")).toBe("c-3");
  expect(chosen("right", "right")).toBe("c-3");
  expect(chosen("right", "j", "left")).toBe("c-3");
  expect(chosen("right", "j", "left", "left")).toBe("a-1");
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
  expect(wants(reduce(after(ended, reads, ...keys("3")), { kind: "run-pressed", run: "ios-2" }))).toBe(true);
});

test("a key that means nothing changes nothing", () => {
  const state = after(TWO);
  for (const keystroke of ["x", "toString", "cmd-j"]) {
    expect(reduce(state, { kind: "key", keystroke })).toEqual({ state, effects: [] });
  }
});

test("the repo of a worktree is read once, and only for a run outside the panel's own", () => {
  const away = process("c-3", { dir: "/code/fix/web", worktree: "/code/fix" });
  const first = reduce(initialState(HERE, 0, [], true, { kind: "folded" }, null), news(process("a-1"), away));
  expect(first.effects.filter(({ kind }) => kind === "read-repo")).toEqual([{ kind: "read-repo", worktree: "/code/fix" }]);
  const again = reduce(first.state, news(process("a-1"), away, process("d-4", { dir: "/code/fix", worktree: "/code/fix" })));
  expect(again.effects).toEqual([]);
  expect(again.state.rows).toContainEqual({ kind: "section", section: "other projects" });
  const known = reduce(again.state, { kind: "repo", worktree: "/code/fix", repo: "/code/app/.git" }).state;
  expect(known.rows).toContainEqual({ kind: "section", section: "other worktrees" });
  expect(known.rows).not.toContainEqual({ kind: "section", section: "other projects" });
  const named = process("e-5", { dir: "/code/new", worktree: "/code/new", repo: HERE.repo });
  expect(reduce(known, news(process("a-1"), away, named)).effects).toEqual([]);
});

const OPENED = after(TWO);

/** @param {string[]} keystrokes @returns {Message[]} */
function keys(...keystrokes) {
  return keystrokes.map((keystroke) => ({ kind: "key", keystroke }));
}

/** The person chooses a target in the list.  @param {string} name @returns {Message[]} */
function choosing(name) {
  return [...keys("1"), { kind: "typed", field: "target", text: name }, ...keys("enter")];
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

test("the chosen level and the chosen source go off by themselves when they are pressed again", () => {
  const both = then(OPENED, { kind: "level", level: "warn" }, { kind: "source", source: "stderr" }).state;
  expect(then(both, { kind: "source", source: "stderr" }).state.view).toMatchObject({ level: "warn", source: null });
  expect(then(both, { kind: "level", level: "warn" }).state.view).toMatchObject({ level: null, source: "stderr" });
  expect(then(both, { kind: "level", level: "error" }).state.view).toMatchObject({ level: "error", source: "stderr" });
});

test("one press takes off all that narrows the log, also while the filter is being typed", () => {
  const typing = then(
    OPENED,
    { kind: "level", level: "warn" },
    { kind: "source", source: "stderr" },
    { kind: "typed", field: "search", text: "post" },
    ...keys("f"),
    { kind: "typed", field: "filter", text: "cart" },
  ).state;
  const all = then(typing, { kind: "all-pressed" });
  expect(all.state.view).toEqual(OPENED.view);
  expect(all.state.open).toBe(null);
  expect(all.effects).toEqual([{ kind: "stop-typing" }, { kind: "empty-fields" }]);
});

test("the help, the lists' button and the way out work while a filter is being typed, and its text stays", () => {
  const typing = then(OPENED, ...keys("f"), { kind: "typed", field: "filter", text: "cart" }).state;
  expect(then(typing, { kind: "frame-pressed", does: "quit" })).toEqual({ state: typing, effects: [{ kind: "quit" }] });
  const help = then(typing, { kind: "frame-pressed", does: "help" });
  expect(help.state.open).toEqual({ kind: "help" });
  expect(help.state.view.filter).toBe("cart");
  expect(help.effects).toEqual([{ kind: "stop-typing" }]);
  const lists = then(typing, { kind: "frame-pressed", does: "sidebar" });
  expect(lists.state).toMatchObject({ sidebar: false, open: typing.open, view: { filter: "cart" } });
  expect(lists.effects).toEqual([{ kind: "save-sidebar", shown: false }]);
});

test("cmd-c copies while the log is on show, also with the keys in the lists, and not over the help or a list", () => {
  for (const pressed of [[], ["tab"], ["4"]]) {
    expect(then(then(OPENED, ...keys(...pressed)).state, ...keys("cmd-c")).effects).toEqual([{ kind: "copy" }]);
  }
  for (const pressed of ["?", "v"]) {
    expect(then(then(OPENED, ...keys(pressed)).state, ...keys("cmd-c")).effects).toEqual([]);
  }
  expect(then(then(OPENED, ...keys("p")).state, ...keys("cmd-c")).effects).toEqual([{ kind: "say", text: "nothing to copy" }]);
});

test("enter is the log's; escape goes back to the runs", () => {
  expect(then(OPENED, ...keys("enter")).effects).toEqual([]);
  const focused = then(OPENED, { kind: "log-pressed", log: HELD }).state;
  expect(then(focused, ...keys("enter", "cmd-c")).effects).toEqual([{ kind: "fold" }, { kind: "copy" }]);
  expect(then(focused, ...keys("escape")).state.focus).toBe("list");
  expect(then(focused, ...keys("m", "c")).effects).toEqual([{ kind: "mark" }, { kind: "clear" }]);
});

/** @type {import("../../mods/collie/flows/reads.js").FolderReads} */
const READ = {
  ...NOTHING_READ,
  targets: { kind: "ready", value: [target("web"), target("ios", { kind: "app", sim: choice() })] },
  history: { kind: "ready", value: [process("web-0", { state: "exited", code: 0, since: 0, ended_at: 1 })] },
  sims: { kind: "ready", value: SIMULATORS },
};
const ON_IOS = after({ kind: "reads", reads: READ }, news(process("ios-2", { kind: "app" })));

/** @param {number} id @returns {import("../../mods/collie/core/protocol.js").Lease} */
function dib(id) {
  return { id, resource: "port", port: 8000 + id, holder: "claude:12", agent: null, acquired_at: 0 };
}

/** @param {number[]} ids @param {import("../../mods/collie/core/protocol.js").Process[]} runs @returns {Message} */
function holding(ids, ...runs) {
  return { ...newsAt(1, ...runs), leases: ids.map(dib), builds: { cap: 2, running: ["a-1"], short_of: null } };
}

const HOLDERS = [process("a-1", { since: 1, leases: [1] }), process("b-2", { since: 2, leases: [2, 3] })];
/** `a-1`, on show, has a build slot and holds 1; `b-2` holds 2 and 3; nobody holds 4. */
const HOLDING = after(past(jobs(8)), holding([1, 2, 3, 4], ...HOLDERS));

test("a run that appears by itself is not chosen once a dib is selected, so s stops nothing", () => {
  const { state } = then(after(holding([4])), ...keys("4"));
  expect(state).toMatchObject({ focus: "list", lease: 4, chosen: null });
  const appeared = then(state, holding([4], process("a-1")));
  expect(appeared.state).toMatchObject({ lease: 4, chosen: null });
  expect(then(appeared.state, ...keys("s")).effects).toEqual([]);
});

test("4 goes through every dib in the list and round, passes over the build slot, and leaves the run on show for s", () => {
  let state = HOLDING;
  for (const lease of [1, 2, 3, 4, 1]) {
    const next = then(state, ...keys("4"));
    expect(next.state).toMatchObject({ focus: "list", lease, chosen: { id: "a-1", chosenBy: "panel" } });
    expect(next.effects).toEqual([{ kind: "reveal-dib", lease }]);
    state = next.state;
  }
  expect(then(state, ...keys("s")).effects).toMatchObject([{ kind: "ask", request: { kind: "stop", run: "a-1" } }]);
  expect(then(OPENED, ...keys("4"))).toEqual({ state: OPENED, effects: [{ kind: "say", text: "no dibs" }] });
});

test("j and k pass over the dibs, going on from the selected one, and choosing a run drops the selected dib", () => {
  expect(then(HOLDING, ...keys("j")).state).toMatchObject({ chosen: { id: "b-2" }, lease: null });
  expect(then(HOLDING, ...keys("4", "j")).state).toMatchObject({ chosen: { id: "b-2" }, lease: null });
  const onDib = then(HOLDING, ...keys("4", "4")).state;
  expect(onDib.lease).toBe(2);
  expect(then(onDib, ...keys("k")).state).toMatchObject({ chosen: { id: "b-2" }, lease: null });
  expect(then(onDib, ...keys("j")).state).toMatchObject({ chosen: { id: "a-1" }, lease: 2 });
  expect(then(onDib, { kind: "run-pressed", run: "a-1" }).state).toMatchObject({ chosen: { id: "a-1" }, lease: null });
  expect(then(onDib, ...keys("escape")).state).toMatchObject({ chosen: { id: "a-1" }, lease: null });
});

test("x and n act on the selected dib alone, and n means the older match again without one", () => {
  const onDib = then(HOLDING, { kind: "lease-pressed", lease: 2 }).state;
  expect(onDib).toMatchObject({ lease: 2, focus: "list", chosen: { id: "a-1" } });
  expect(then(onDib, ...keys("x")).effects).toEqual([
    { kind: "ask", request: { kind: "release", lease: 2, name: "port 8002", also: { stops: "b", deletes: null } } },
  ]);
  expect(then(onDib, ...keys("n")).effects).toEqual([{ kind: "ask", request: { kind: "renew", lease: 2, name: "port 8002" } }]);
  expect(then(HOLDING, ...keys("x")).effects).toEqual([]);
  expect(then(HOLDING, ...keys("n")).effects).toEqual([{ kind: "move-log", move: "older-match" }]);
});

test("a dib that goes while it is selected takes the selection with it, so x and n release and renew nothing", () => {
  const onDib = then(HOLDING, { kind: "lease-pressed", lease: 2 }).state;
  const gone = then(onDib, holding([1, 3, 4], ...HOLDERS)).state;
  expect(gone).toMatchObject({ lease: null, chosen: { id: "a-1" } });
  expect(then(gone, ...keys("x")).effects).toEqual([]);
  expect(then(gone, ...keys("n")).effects).not.toContainEqual(expect.objectContaining({ kind: "ask" }));
  for (const kind of /** @type {const} */ (["release-pressed", "renew-pressed"])) {
    expect(then(gone, { kind, lease: 2 }).effects).toEqual([{ kind: "say", text: "that dib is already gone" }]);
  }
});

test("another dib with the number of the selected one is not selected, but a renewed one stays so", () => {
  const onDib = then(HOLDING, { kind: "lease-pressed", lease: 2 }).state;
  const dibs = holding([1, 2, 3, 4], ...HOLDERS);
  /** @param {object} changes @returns {Message} */
  const changed = (changes) => {
    const message = /** @type {Extract<Message, { kind: "processes" }>} */ (dibs);
    return { ...message, leases: message.leases.map((each) => (each.id === 2 ? { ...each, ...changes } : each)) };
  };
  expect(then(onDib, changed({ expires_at: 99 })).state.lease).toBe(2);
  for (const other of [{ acquired_at: 7 }, { resource: "simulator" }]) {
    const next = then(onDib, changed(other)).state;
    expect(next).toMatchObject({ lease: null, chosen: { id: "a-1" } });
    expect(then(next, { kind: "release-pressed", lease: 2 }).effects).toEqual([{ kind: "say", text: "that dib is already gone" }]);
  }
});

/** This many runs of `job` that have ended, `job-1` first. @param {number} count */
function jobs(count) {
  return Array.from({ length: count }, (_, at) =>
    process(`job-${String(at + 1)}`, { since: at, state: "exited", code: 0, ended_at: at + 100 }),
  );
}

/** @param {import("../../mods/collie/core/protocol.js").Process[]} history @returns {Message} */
function past(history) {
  return { kind: "reads", reads: { ...NOTHING_READ, history: { kind: "ready", value: history } } };
}

/** The ended runs that have a row. @param {PanelState} state */
function recent({ rows }) {
  return rows.flatMap((row) => (row.kind === "recent-run" ? [row.run.id] : []));
}

/** `a-1`, on show, and `b-2` run, and eight runs have ended. */
const BUSY = after(past(jobs(8)), TWO);
const LAST_SIX = ["job-8", "job-7", "job-6", "job-5", "job-4", "job-3"];

test("the ended runs are one folded line, which 3 or a click opens and folds", () => {
  expect(BUSY.rows.at(-1)).toMatchObject({ kind: "recent-folded", last: { run: { id: "job-8" } } });
  expect(recent(BUSY)).toEqual([]);
  for (const message of /** @type {Message[]} */ ([...keys("3"), { kind: "recent-pressed" }])) {
    const opened = then(BUSY, message);
    expect(recent(opened.state)).toEqual(LAST_SIX);
    expect(opened.state.focus).toBe("list");
    expect(opened.effects).toEqual([
      { kind: "want", names: ["history"] },
      { kind: "reveal-recent", rows: 7 },
      { kind: "save-recent", recent: "open" },
    ]);
    const folded = then(opened.state, message);
    expect(folded.state.rows).toEqual(BUSY.rows);
    expect(folded.effects).toEqual([{ kind: "save-recent", recent: "folded" }]);
  }
});

test("3 shows a hidden list with the ended runs open, also when they were open before", () => {
  for (const opened of [[], ["3"]]) {
    const { state, effects } = then(then(BUSY, ...keys(...opened, "z")).state, ...keys("3"));
    expect(state).toMatchObject({ sidebar: true, focus: "list", recent: { kind: "open", shown: 6 } });
    expect(effects).toContainEqual({ kind: "save-sidebar", shown: true });
  }
});

test("without ended runs 3 says why and changes nothing", () => {
  /** @type {[import("../../mods/collie/flows/reads.js").FolderReads["history"], string][]} */
  const cases = [
    [{ kind: "ready", value: [] }, "no finished runs in this repository"],
    [{ kind: "loading", last: null }, "still reading the finished runs"],
    [{ kind: "failed", last: null, error: "the database is locked" }, "couldn't read the history: the database is locked"],
  ];
  for (const [history, text] of cases) {
    const state = after({ kind: "reads", reads: { ...NOTHING_READ, history } }, TWO);
    expect(then(state, ...keys("3"))).toEqual({
      state,
      effects: [
        { kind: "want", names: ["history"] },
        { kind: "say", text },
      ],
    });
  }
});

test("more ended runs come by a click, or by moving down past the last row", () => {
  const opened = then(BUSY, ...keys("3")).state;
  expect(opened.rows).toContainEqual({ kind: "recent-open", hasMore: true });
  const clicked = then(opened, { kind: "more-pressed" });
  expect(recent(clicked.state)).toEqual([...LAST_SIX, "job-2", "job-1"]);
  expect(clicked.state.chosen?.id).toBe("a-1");
  expect(clicked.effects).toEqual([{ kind: "reveal-recent", rows: 2 }]);
  expect(clicked.state.rows).toContainEqual({ kind: "recent-open", hasMore: false });
  const moved = then(opened, { kind: "run-pressed", run: "job-3" }, ...keys("j")).state;
  expect(recent(moved)).toHaveLength(8);
  expect(moved.chosen?.id).toBe("job-2");
  expect(then(moved, ...keys("j", "j", "j")).state.chosen?.id).toBe("job-1");
});

test("down from the last running row goes to the first ended run while they are open, and up goes back", () => {
  const opened = then(BUSY, ...keys("3", "j")).state;
  expect(opened.chosen?.id).toBe("b-2");
  const down = then(opened, ...keys("j"));
  expect(down.state.chosen?.id).toBe("job-8");
  expect(down.effects).toContainEqual({ kind: "follow", run: "job-8" });
  const up = then(down.state, ...keys("k"));
  expect(up.state.chosen?.id).toBe("b-2");
  expect(up.effects).toContainEqual({ kind: "follow", run: "b-2" });
});

test("moving never opens the ended runs", () => {
  const { state } = then(BUSY, ...keys("j", "j", "j"));
  expect(state.chosen?.id).toBe("b-2");
  expect(state.recent).toEqual({ kind: "folded" });
});

test("the arrows count the open ended runs as one section", () => {
  const opened = then(BUSY, ...keys("3")).state;
  const next = then(opened, ...keys("right")).state;
  expect(next.chosen?.id).toBe("job-8");
  expect(then(next, ...keys("left")).state.chosen?.id).toBe("a-1");
  expect(then(BUSY, ...keys("right")).state.chosen?.id).toBe("a-1");
});

test("folding while an ended run is on show leaves it there, and the next j or k starts from the nearest running row", () => {
  const onPast = then(BUSY, ...keys("3"), { kind: "run-pressed", run: "job-6" }).state;
  const folded = then(onPast, ...keys("3"));
  expect(folded.state.chosen).toBe(onPast.chosen);
  expect(folded.effects).toEqual([{ kind: "save-recent", recent: "folded" }]);
  for (const key of ["j", "k"]) {
    expect(then(folded.state, ...keys(key)).state.chosen?.id).toBe("b-2");
  }
});

test("opening and folding the ended runs, the list and the dibs leaves the run on show, and starts and stops nothing", () => {
  for (const chosen of ["a-1", "job-7"]) {
    let state = then(BUSY, ...keys("3"), { kind: "run-pressed", run: chosen }).state;
    for (const key of ["3", "3", "4", "z", "3", "z", "z", "1", "escape"]) {
      const next = then(state, ...keys(key));
      expect(next.state.chosen?.id, key).toBe(chosen);
      expect(
        next.effects.filter(({ kind }) => ["ask", "start", "follow"].includes(kind)),
        key,
      ).toEqual([]);
      state = next.state;
    }
  }
});

test("the ended run on show keeps its row when newer ones end", () => {
  const onLast = then(BUSY, ...keys("3"), { kind: "run-pressed", run: "job-3" }).state;
  const later = then(onLast, past(jobs(12))).state;
  expect(later.chosen?.id).toBe("job-3");
  expect(recent(later).at(-1)).toBe("job-3");
  expect(then(later, ...keys("k")).state.chosen?.id).toBe("job-4");
});

test("a run that ends while it is on show moves to the ended runs and stays on show", () => {
  const ended = process("a-1", { since: 1, state: "exited", code: 0, ended_at: 900 });
  const { state } = then(then(BUSY, ...keys("3")).state, news(ended, process("b-2", { since: 2 })));
  expect(state.chosen).toMatchObject({ id: "a-1", state: "exited" });
  expect(recent(state)[0]).toBe("a-1");
});

test("s on an ended run stops nothing and says so, also while its target runs again", () => {
  const { state } = then(after(past([process("a-0", { since: 0, state: "exited", ended_at: 1 })]), TWO), ...keys("3"), {
    kind: "run-pressed",
    run: "a-0",
  });
  expect(state.chosen?.id).toBe("a-0");
  expect(then(state, ...keys("s"))).toEqual({ state, effects: [{ kind: "say", text: "this run of a has ended" }] });
});

test("of 10,000 ended runs only six get a row", () => {
  const { state } = then(after(past(jobs(10_000)), TWO), ...keys("3"));
  expect(recent(state)).toHaveLength(6);
  expect(state.rows).toHaveLength(9);
});

test("a run on show says whether the panel or the person chose it", () => {
  const byPanel = after(TWO);
  expect(byPanel.chosen?.chosenBy).toBe("panel");
  const newer = news(process("a-1", { since: 1, port: 80 }), process("b-2", { since: 2 }));
  expect(reduce(byPanel, newer).state.chosen).toMatchObject({ port: 80, chosenBy: "panel" });
  expect(then(byPanel, ...keys("4")).state.chosen).toMatchObject({ id: "a-1", chosenBy: "panel" });
  for (const message of /** @type {Message[]} */ ([...keys("j"), { kind: "run-pressed", run: "a-1" }])) {
    const byPerson = then(byPanel, message).state;
    expect(byPerson.chosen?.chosenBy).toBe("person");
    expect(reduce(byPerson, newer).state.chosen?.chosenBy).toBe("person");
  }
  expect(then(ON_IOS, ...keys("3")).state.chosen).toMatchObject({ id: "ios-2", chosenBy: "panel" });
  expect(then(ON_IOS, ...choosing("ios")).state.chosen).toMatchObject({ id: "ios-2", chosenBy: "person" });
});

test("tab goes between the running list and the content, and keeps the selected dib", () => {
  expect(then(OPENED, ...keys("shift-tab")).state.focus).toBe("log");
  expect(then(OPENED, ...keys("tab", "tab")).state.focus).toBe("list");
  expect(then(HOLDING, ...keys("4", "4", "tab", "tab")).state).toMatchObject({ focus: "list", lease: 2 });
  expect(then(HOLDING, ...keys("4", "4", "tab", "x")).effects).not.toContainEqual(expect.objectContaining({ kind: "ask" }));
});

test("in a simulator list j and k stop at the ends, the arrows and tab go round, and page keys stay inside", () => {
  /** @param {string[]} keystrokes */
  const at = (...keystrokes) => then(ON_IOS, ...keys(...keystrokes)).state.open;
  expect(at("i")).toEqual({ kind: "runtimes", at: 0 });
  expect(at("i", "k")).toEqual({ kind: "runtimes", at: 0 });
  expect(at("i", "j", "j", "j", "j", "j")).toEqual({ kind: "runtimes", at: 3 });
  expect(at("i", "up")).toEqual({ kind: "runtimes", at: 3 });
  expect(at("i", "up", "down")).toEqual({ kind: "runtimes", at: 0 });
  expect(at("i", "shift-tab")).toEqual({ kind: "runtimes", at: 3 });
  expect(at("i", "shift-tab", "tab")).toEqual({ kind: "runtimes", at: 0 });
  expect(at("d", "tab")).toEqual({ kind: "devices", at: 1, text: "" });
  expect(at("d", "pagedown")).toEqual({ kind: "devices", at: 4, text: "" });
  expect(at("d", "pagedown", "pageup")).toEqual({ kind: "devices", at: 0, text: "" });
  expect(at("d", "j")).toEqual({ kind: "devices", at: 0, text: "" });
});

test("a page in a list is ten rows", () => {
  const devices = Array.from({ length: 30 }, (_, index) => ({ id: `d-${String(index)}`, name: `Phone ${String(index)}` }));
  /** @type {import("../../mods/collie/flows/reads.js").FolderReads["sims"]} */
  const sims = { kind: "ready", value: { runtimes: [{ id: "iOS-26-5", name: "iOS 26.5", devices }], physical: [] } };
  const open = then(after({ kind: "reads", reads: { ...READ, sims } }, news(process("ios-2", { kind: "app" }))), ...keys("d")).state;
  const start = open.open?.kind === "devices" ? open.open.at : Number.NaN;
  const down = then(open, ...keys("pagedown")).state;
  expect(down.open).toMatchObject({ at: start + 10 });
  expect(then(down, ...keys("pagedown")).state.open).toMatchObject({ at: start + 20 });
  expect(then(down, ...keys("pageup")).state.open).toMatchObject({ at: start });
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

/** @param {import("../../mods/collie/flows/reads.js").FolderReads["sims"]} sims @returns {Message} */
const simsRead = (sims) => ({ kind: "reads", reads: { ...READ, sims } });

test("a simulator list opens before the simulators are known; a failed read is tried again, and with none installed it stays shut", () => {
  /** @param {import("../../mods/collie/flows/reads.js").FolderReads["sims"]} sims */
  const press = (sims) => then(ON_IOS, simsRead(sims), ...keys("d"));
  expect(press({ kind: "loading", last: null }).state.open).toEqual({ kind: "devices", at: 0, text: "" });
  const failed = press({ kind: "failed", last: null, error: "xcrun is missing" });
  expect(failed.state.open).toMatchObject({ kind: "devices" });
  expect(failed.effects).toContainEqual({ kind: "want", names: ["sims"] });
  expect(press({ kind: "failed", last: SIMULATORS, error: "busy" }).state.open).toMatchObject({ kind: "devices" });
  expect(press({ kind: "ready", value: { runtimes: [], physical: [] } })).toMatchObject({
    state: { open: null },
    effects: [{ kind: "say", text: "no iOS runtimes installed" }],
  });
});

test("letters typed for a list that still loads start and stop nothing, and the list opens at the current one", () => {
  for (const key of ["d", "i"]) {
    const typed = then(ON_IOS, simsRead({ kind: "loading", last: null }), ...keys(key, "r", "s", "o", "shift-f", "q", "enter"));
    expect(typed.effects.filter(({ kind }) => kind !== "type")).toEqual([]);
    expect(typed.state.open).toMatchObject({ at: 0 });
  }
  /** @type {import("../../mods/collie/flows/reads.js").FolderReads["targets"]} */
  const targets = { kind: "ready", value: [target("ios", { kind: "app", sim: choice({ device: "iPhone-17e" }) })] };
  const later = then(ON_IOS, { kind: "reads", reads: { ...READ, targets, sims: { kind: "loading", last: null } } }, ...keys("d"), {
    kind: "reads",
    reads: { ...READ, targets },
  });
  expect(later.state.open).toEqual({ kind: "devices", at: 1, text: "" });
});

/** @param {Partial<import("../../mods/collie/flows/reads.js").FolderReads>} reads @returns {Message} */
const read = (reads) => ({ kind: "reads", reads: { ...NOTHING_READ, ...reads } });
const UNREAD = after(news(process("ios-2", { kind: "app" })));

test("before the targets are read a simulator list opens as loading: the letters are its own, and the targets decide what comes of it", () => {
  for (const key of ["d", "i"]) {
    const { state, effects } = then(UNREAD, ...keys(key, "r", "s", "o", "shift-f", "q", "enter"));
    expect(state.open).toMatchObject({ at: 0 });
    expect(effects.filter(({ kind }) => kind !== "type")).toEqual([{ kind: "want-sims", by: "person" }]);
    expect(then(state, read({ sims: READ.sims })).state.open).toMatchObject({ at: 0 });
    const none = then(state, read({ sims: READ.sims, targets: { kind: "ready", value: [target("ios", { kind: "app" })] } }));
    expect(none.state.open).toBeNull();
    expect(none.effects).toContainEqual({ kind: "say", text: "ios uses no simulator" });
    const failed = then(state, read({ targets: { kind: "failed", last: null, error: "collie.toml: no" } }));
    expect(failed.state.open).toBeNull();
    expect(failed.effects).toContainEqual({ kind: "say", text: "couldn't read the targets: collie.toml: no" });
  }
  /** @type {import("../../mods/collie/flows/reads.js").FolderReads["targets"]} */
  const targets = { kind: "ready", value: [target("ios", { kind: "app", sim: choice({ device: "iPhone-17e" }) })] };
  expect(then(UNREAD, ...keys("d"), read({ sims: READ.sims }), read({ sims: READ.sims, targets })).state.open).toEqual({
    kind: "devices",
    at: 1,
    text: "",
  });
});

test("before the targets are read, or when that failed, the simulator's switches say so and change nothing", () => {
  expect(then(UNREAD, ...keys("h")).effects).toEqual([{ kind: "say", text: "still reading the targets" }]);
  const failed = read({ targets: { kind: "failed", last: null, error: "collie.toml: no" } });
  expect(then(then(UNREAD, failed).state, ...keys("h")).effects).toEqual([
    { kind: "say", text: "couldn't read the targets: collie.toml: no" },
  ]);
});

/** @param {import("../../mods/collie/core/protocol.js").Target[]} value @returns {Message} */
const targetsRead = (...value) => ({ kind: "reads", reads: { ...READ, targets: { kind: "ready", value } } });
const WITH_PINS = after(
  targetsRead(target("web", { pinned: false }), target("ios", { kind: "app", pinned: true })),
  news(process("web-1", { since: 5 }), process("ios-2", { kind: "app", since: 6 })),
);

test("shift-p and a click on a star pin a target or unpin it; what is on show stays, and nothing starts or stops", () => {
  const listOpen = then(WITH_PINS, ...keys("1"), { kind: "typed", field: "target", text: "i" }).state;
  const onIos = then(WITH_PINS, { kind: "run-pressed", run: "ios-2" }).state;
  /** @type {[PanelState, Message, string, boolean][]} */
  const presses = [
    [WITH_PINS, { kind: "key", keystroke: "shift-p" }, "web", true],
    [onIos, { kind: "key", keystroke: "shift-p" }, "ios", false],
    [listOpen, { kind: "star-pressed", name: "ios", dir: "/code/app" }, "ios", false],
  ];
  for (const [before, message, name, pinned] of presses) {
    const request = /** @type {const} */ ({ kind: "pin", target: { name, dir: "/code/app" }, pinned });
    const pressed = then(before, message);
    expect(pressed.effects).toEqual([{ kind: "ask", request }]);
    const { state, effects } = then(pressed.state, { kind: "answered", request, result: { ok: true, value: { target: name, pinned } } });
    expect(effects).toEqual([
      { kind: "store-pin", target: request.target, pinned },
      { kind: "say", text: `${pinned ? "pinned" : "unpinned"} ${name}` },
    ]);
    expect(state).toEqual(before);
    const read = then(state, targetsRead(target("web", { pinned }), target("ios", { kind: "app", pinned })));
    expect(read.state).toMatchObject({ chosen: { id: before.chosen?.id }, aim: before.aim, focus: before.focus });
    expect(read.effects).toEqual([]);
  }
  expect(then(listOpen, { kind: "star-pressed", name: "gone", dir: "/code/app" }).effects).toEqual([
    { kind: "say", text: "gone is gone: choose another" },
  ]);
});

test("while a pin is on its way another press only says so; whatever fails has the targets read again and is not sent again", () => {
  const pressed = then(WITH_PINS, ...keys("shift-p"));
  expect(then(pressed.state, ...keys("shift-p")).effects).toEqual([{ kind: "say", text: "web's pin is already being changed" }]);
  const request = /** @type {const} */ ({ kind: "pin", target: { name: "web", dir: "/code/app" }, pinned: true });
  for (const [code, text] of [
    ["closed", "pin web: the connection closed"],
    ["not_found", "the connection closed"],
  ]) {
    const error = { code: /** @type {"closed"} */ (code), message: "the connection closed" };
    const { state, effects } = then(pressed.state, { kind: "answered", request, result: { ok: false, error } });
    expect(effects).toEqual([
      { kind: "want", names: ["targets"] },
      { kind: "say", text: String(text) },
    ]);
    expect(state).toEqual(WITH_PINS);
  }
});

test("shift-p says why it cannot pin", () => {
  /** @param {PanelState} state */
  const said = (state) => then(state, ...keys("shift-p")).effects;
  expect(said(WEB_AND_IOS)).toEqual([{ kind: "say", text: "pins need a newer collie" }]);
  expect(
    said(then(WITH_PINS, news(process("cargo test-4", { kind: "exec" })), { kind: "run-pressed", run: "cargo test-4" }).state),
  ).toEqual([{ kind: "say", text: "only a target of this folder can be pinned" }]);
  expect(said(UNREAD)).toEqual([{ kind: "say", text: "still reading the targets" }]);
  expect(said(then(UNREAD, read({ targets: { kind: "failed", last: null, error: "collie.toml: no" } })).state)).toEqual([
    { kind: "say", text: "couldn't read the targets: collie.toml: no" },
  ]);
});

test("a panel where nothing was chosen shows this worktree's live run, else the first pin, else the first target", () => {
  const pinned = targetsRead(target("web", { pinned: false }), target("ios", { kind: "app", pinned: true }));
  const none = targetsRead(target("web", { pinned: false }), target("ios", { kind: "app", pinned: false }));
  const ended = process("web-1", { since: 5, state: "exited", code: 0, ended_at: 6 });
  expect(after(pinned, news(ended)).aim).toMatchObject({ name: "ios", chosenBy: "panel" });
  expect(after(none, news(ended)).aim).toMatchObject({ name: "web" });
  expect(after(targetsRead(target("web"), target("ios")), news(ended)).aim).toMatchObject({ name: "web" });
  expect(after(pinned, news(process("web-1", { since: 5 }))).chosen?.id).toBe("web-1");
  const chosen = then(after(pinned, news(ended)), ...choosing("web")).state;
  expect(then(chosen, pinned).state.aim).toMatchObject({ name: "web", chosenBy: "person" });
  const later = then(after(none, news(ended)), pinned).state;
  expect(later.aim).toMatchObject({ name: "web" });
});

test("q asks to close the panel, but is a letter while the person types", () => {
  expect(then(OPENED, ...keys("q")).effects).toEqual([{ kind: "quit" }]);
  expect(then(OPENED, ...keys("f", "q")).effects).toEqual([{ kind: "type", field: "filter" }]);
});

test("the help scrolls, and its keys reach nothing behind it", () => {
  const help = then(OPENED, ...keys("?"));
  expect(help).toMatchObject({ state: { open: { kind: "help" } }, effects: [] });
  expect(then(help.state, ...keys("j", "up")).effects).toEqual([
    { kind: "scroll-help", by: 1 },
    { kind: "scroll-help", by: -1 },
  ]);
  expect(then(help.state, ...keys("r", "s", "q", "z", "c", "enter", "tab", "4"))).toEqual({ state: help.state, effects: [] });
  for (const end of ["?", "shift-/", "escape"]) {
    expect(then(help.state, ...keys(end)).state).toEqual(OPENED);
  }
});

test("hiding the sidebar keeps the run, the place in the log and what is typed, and gives the log the keys", () => {
  const used = then(
    OPENED,
    { kind: "run-pressed", run: "b-2" },
    { kind: "log-moved", log: HELD },
    { kind: "typed", field: "filter", text: "cart" },
  ).state;
  const hidden = then(used, ...keys("z"));
  expect(hidden.effects).toEqual([{ kind: "save-sidebar", shown: false }]);
  expect(hidden.state).toEqual({ ...used, sidebar: false, focus: "log" });
  expect(then(hidden.state, ...keys("j")).effects).toEqual([{ kind: "move-log", move: "down" }]);
  const shown = then(hidden.state, ...keys("z"));
  expect(shown.effects).toEqual([{ kind: "save-sidebar", shown: true }]);
  expect(shown.state).toEqual({ ...used, focus: "log" });
});

test("while the sidebar is hidden no key goes to a list that nobody sees; the key of the next dib shows it again", () => {
  const hidden = then(OPENED, ...keys("z")).state;
  expect(then(hidden, ...keys("tab", "shift-tab", "escape"))).toEqual({ state: hidden, effects: [] });
  const dibs = then(then(HOLDING, ...keys("z")).state, ...keys("4"));
  expect(dibs.state).toMatchObject({ sidebar: true, focus: "list", lease: 1 });
  expect(dibs.effects).toContainEqual({ kind: "save-sidebar", shown: true });
});

/** The names in the open list of targets, and the one that is marked.  @param {PanelState} state */
function listed({ open }) {
  return open?.kind === "targets"
    ? { names: open.rows.map(({ target }) => target.name), marked: open.at === null ? undefined : open.rows[open.at]?.target.name }
    : null;
}

const WEB_AND_IOS = after(
  { kind: "reads", reads: READ },
  news(process("web-1", { since: 5 }), process("ios-2", { kind: "app", since: 6 })),
);

test("the list of targets opens on the target on show, by its key and by the header's button, and reads them again", () => {
  const onIos = then(WEB_AND_IOS, { kind: "run-pressed", run: "ios-2" }).state;
  for (const message of /** @type {Message[]} */ ([...keys("1"), { kind: "frame-pressed", does: "targets" }])) {
    const { state, effects } = then(onIos, message);
    expect(listed(state)).toEqual({ names: ["web", "ios"], marked: "ios" });
    expect(effects).toEqual([
      { kind: "type", field: "target" },
      { kind: "want", names: ["targets"] },
    ]);
  }
  const typing = then(onIos, ...keys("f")).state;
  expect(listed(then(typing, { kind: "frame-pressed", does: "targets" }).state)?.marked).toBe("ios");
});

test("opening the list of targets, typing in it, moving in it and closing it change nothing else and start nothing", () => {
  const before = then(WEB_AND_IOS, { kind: "log-moved", log: HELD }).state;
  const open = then(
    before,
    ...keys("1", "r", "s", "q", "shift-p", "cmd-c", "down", "up", "tab", "shift-tab", "pagedown", "left", "right"),
    { kind: "typed", field: "target", text: "IO" },
    news(process("web-1", { since: 5 }), process("ios-2", { kind: "app", since: 6 }), process("ios-3", { kind: "app", since: 7 })),
  );
  expect(listed(open.state)).toEqual({ names: ["ios"], marked: "ios" });
  expect(open.state.chosen).toMatchObject({ id: "web-1", chosenBy: "panel" });
  const closed = then(open.state, ...keys("escape"));
  expect(closed.state).toMatchObject({ open: null, aim: null, focus: "list", log: HELD, chosen: { id: "web-1", chosenBy: "panel" } });
  expect(then(before, ...keys("1", "escape")).state).toEqual(before);
  expect([...open.effects, ...closed.effects].map(({ kind }) => kind)).toEqual(["type", "want", "stop-typing"]);
});

test("enter and a click on a row show the target's newest run and give its log the keys; nothing starts", () => {
  const typed = then(WEB_AND_IOS, ...keys("1"), { kind: "typed", field: "target", text: "io" }).state;
  for (const message of /** @type {Message[]} */ ([...keys("enter"), { kind: "target-picked", name: "ios", dir: "/code/app" }])) {
    const { state, effects } = then(typed, message);
    expect(state).toMatchObject({ open: null, focus: "log", aim: { name: "ios", chosenBy: "person" }, chosen: { id: "ios-2" } });
    expect(effects).toContainEqual({ kind: "follow", run: "ios-2" });
    expect(startsOf({ state, effects })).toEqual([]);
    expect(effects.filter(({ kind }) => kind === "ask")).toEqual([]);
  }
});

test("without a match enter only says so; the arrows go round, and what is typed starts again at the first row", () => {
  const none = then(WEB_AND_IOS, ...keys("1"), { kind: "typed", field: "target", text: "zz" }).state;
  expect(then(none, ...keys("enter", "down", "up"))).toEqual({
    state: none,
    effects: [{ kind: "say", text: 'no target matching "zz"' }],
  });
  const without = after(read({ targets: { kind: "ready", value: [] } }));
  expect(then(without, ...keys("1", "enter")).effects).toContainEqual({ kind: "say", text: "No targets found in /code/app" });
  expect(listed(then(WEB_AND_IOS, ...keys("1", "up")).state)?.marked).toBe("ios");
  expect(listed(then(WEB_AND_IOS, ...keys("1", "down", "down")).state)?.marked).toBe("web");
  expect(listed(then(WEB_AND_IOS, ...keys("1", "down"), { kind: "typed", field: "target", text: "" }).state)?.marked).toBe("web");
});

test("targets that are read again keep the open list's rows until the answer, and the mark on its target after it", () => {
  const { targets } = READ;
  const open = then(WEB_AND_IOS, ...keys("1", "down")).state;
  const loading = then(open, {
    kind: "reads",
    reads: { ...READ, targets: { kind: "loading", last: targets.kind === "ready" ? targets.value : null } },
  }).state;
  expect(listed(loading)).toEqual({ names: ["web", "ios"], marked: "ios" });
  /** @param {string[]} names @returns {Message} */
  const read = (...names) => ({
    kind: "reads",
    reads: { ...READ, targets: { kind: "ready", value: names.map((name) => target(name)) } },
  });
  expect(listed(then(loading, read("api", "web", "ios")).state)).toEqual({ names: ["api", "web", "ios"], marked: "ios" });
  expect(listed(then(loading, read()).state)).toEqual({ names: [], marked: undefined });
  const gone = then(loading, read("web")).state;
  expect(listed(gone)).toEqual({ names: ["web"], marked: undefined });
  expect(then(gone, ...keys("enter"))).toEqual({
    state: gone,
    effects: [{ kind: "say", text: "the highlighted target is gone: move to another first" }],
  });
  expect(listed(then(gone, ...keys("down")).state)?.marked).toBe("web");
  expect(listed(then(gone, ...keys("up")).state)?.marked).toBe("web");
});

test("a click takes the target that was drawn there, also after its row moved, and says so when it is gone", () => {
  const open = then(WEB_AND_IOS, ...keys("1")).state;
  /** @type {Message} */
  const clicked = { kind: "target-picked", name: "ios", dir: "/code/app" };
  /** @param {import("../../mods/collie/core/protocol.js").Target[]} value @returns {Message} */
  const answer = (...value) => ({ kind: "reads", reads: { ...READ, targets: { kind: "ready", value } } });
  const elsewhere = target("ios", { dir: "/code/app/old" });
  expect(then(open, answer(elsewhere, target("api"), target("ios"), target("web")), clicked).state.aim).toMatchObject({
    name: "ios",
    dir: "/code/app",
  });
  const gone = then(open, answer(elsewhere, target("web"))).state;
  expect(then(gone, clicked)).toEqual({ state: gone, effects: [{ kind: "say", text: "ios is gone: choose another" }] });
});

test("a restart that ends while the list is open leaves the run on show, whose new one shows once the list is closed", () => {
  const { state: pressed, effects } = then(WEB_AND_IOS, ...keys("r"));
  const [first] = effects.flatMap((effect) => (effect.kind === "start" ? [effect] : []));
  if (first === undefined) {
    throw new Error("The press started nothing.");
  }
  const ran = /** @type {const} */ ({ kind: "started", run: process("web-3", { since: 9 }) });
  const open = then(pressed, ...keys("1"), { kind: "started", start: first.start, turn: first.turn, ran, now: 0 });
  expect(open.state.chosen?.id).toBe("web-1");
  expect(open.effects).not.toContainEqual({ kind: "follow", run: "web-3" });
  const closed = then(open.state, ...keys("escape"));
  expect(closed.state.chosen?.id).toBe("web-3");
  expect(closed.effects).toContainEqual({ kind: "follow", run: "web-3" });
  const other = then(open.state, ...keys("down", "enter"));
  expect(other.state.chosen?.id).toBe("ios-2");
  expect(other.effects).not.toContainEqual({ kind: "follow", run: "web-3" });
});

test("collie's first whole answer changes no run under the open list; the live one shows once that is closed", () => {
  const open = then(REOPENED, ...keys("1"), newsAt(150, ...endedAt(60)));
  expect(open.state.chosen?.id).toBe("a-1");
  expect(open.effects).not.toContainEqual({ kind: "follow", run: "b-2" });
  expect(then(open.state, ...keys("escape")).state.chosen?.id).toBe("b-2");
});

/** Nothing runs here: the first target's last run is on show, and the keys go to it. */
const FIRST_SCREEN = after({ kind: "reads", reads: READ }, news(process("web-1", { since: 5, state: "exited", code: 0, ended_at: 6 })));

test("on the first screen the log keeps the keys once one is used there, so a run that starts later is not chosen by them", () => {
  const moved = then(FIRST_SCREEN, ...keys("j"));
  expect(moved.effects).toEqual([{ kind: "move-log", move: "down" }]);
  const later = then(
    moved.state,
    news(process("web-1", { since: 5, state: "exited", code: 0, ended_at: 6 }), process("zed-2", { since: 9 })),
    ...keys("j"),
  );
  expect(later.state.chosen?.id).toBe("web-1");
  expect(later.effects).toContainEqual({ kind: "move-log", move: "down" });
  expect(then(later.state, ...keys("s")).effects).not.toContainEqual(expect.objectContaining({ kind: "ask" }));
});

test("on the first screen a click in the log keeps the keys there too", () => {
  const ended = process("web-1", { since: 5, state: "exited", code: 0, ended_at: 6 });
  for (const clicked of /** @type {Message[]} */ ([
    { kind: "field-focused", field: "filter" },
    { kind: "open", what: "columns" },
    { kind: "level", level: "error" },
    { kind: "source", source: "app" },
    { kind: "all-pressed" },
  ])) {
    const later = then(FIRST_SCREEN, clicked, { kind: "close" }, news(ended, process("zed-2", { since: 9 })), ...keys("j"));
    expect(later.state).toMatchObject({ focus: "log", chosen: { id: "web-1" } });
    expect(later.effects).toContainEqual({ kind: "move-log", move: "down" });
  }
});

test("on the first screen esc selects the first dib if there is one, or gives the keys to the ended runs while they are open", () => {
  expect(FIRST_SCREEN.focus).toBe("list");
  const ended = process("web-1", { since: 5, state: "exited", code: 0, ended_at: 6 });
  const held = then(FIRST_SCREEN, holding([4], ended), ...keys("escape")).state;
  expect(held).toMatchObject({ focus: "list", lease: 4, chosen: { id: "web-1" } });
  const inLog = then(FIRST_SCREEN, ...keys("3"), { kind: "log-pressed", log: HELD }).state;
  expect(inLog.focus).toBe("log");
  expect(then(inLog, ...keys("escape")).state).toMatchObject({ focus: "list", chosen: { id: "web-1" } });
});

test("the target on show stays on its run while the list is open, and shows its newest one once that is closed", () => {
  const older = process("web-1", { since: 5, state: "exited", ended_at: 6 });
  const { state, effects } = then(
    after({ kind: "reads", reads: READ }, news(older)),
    ...choosing("web"),
    ...keys("1"),
    news(older, process("web-2", { since: 7 })),
  );
  expect(state.chosen?.id).toBe("web-1");
  expect(effects).not.toContainEqual({ kind: "follow", run: "web-2" });
  expect(then(state, ...keys("escape")).state.chosen?.id).toBe("web-2");
});

test("by itself the panel shows this worktree's first live run, else the first target, never another worktree's run", () => {
  const elsewhere = process("web-7", { since: 0, dir: "/code/other", worktree: "/code/other" });
  const none = after({ kind: "reads", reads: READ }, news(elsewhere));
  expect(none).toMatchObject({ chosen: null, aim: { name: "web", dir: "/code/app", chosenBy: "panel" } });
  expect(after({ kind: "reads", reads: READ }, news(elsewhere, process("ios-2", { kind: "app" }))).chosen?.id).toBe("ios-2");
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

const MISSING = "without the variables from your shell's startup files: zsh ended before collie started";
const ENDED_EARLY = /** @type {const} */ ({ shell: "zsh", why: "ended" });

/** @type {[import("../../mods/collie/flows/run.js").Ran, string][]} */
const WITHOUT_SHELL = [
  [{ kind: "started", run: null, without: ENDED_EARLY }, `started a ${MISSING}`],
  [{ kind: "timeout", without: ENDED_EARLY }, `still starting a (${MISSING})`],
  [{ kind: "failed", text: "no PORT", without: ENDED_EARLY }, `no PORT (${MISSING})`],
];

test.each(WITHOUT_SHELL)("that a target was started without the shell's variables is said for an earlier press too", (ran, text) => {
  const newer = then(OPENED, ...keys("r", "j", "r"));
  const [first] = newer.effects.flatMap((effect) => (effect.kind === "start" ? [effect] : []));
  if (first === undefined) {
    throw new Error("The first press started nothing.");
  }
  const late = then(newer.state, { kind: "started", start: first.start, turn: first.turn, ran, now: 0 });
  expect(late.effects).toEqual([{ kind: "say", text, isLong: true }]);
});

test("a held target opens no question in a folder that the panel has left, and `y` starts nothing on a machine out of reach", () => {
  const pressed = then(OPENED, ...keys("r"));
  const [first] = pressed.effects.flatMap((effect) => (effect.kind === "start" ? [effect] : []));
  if (first === undefined) {
    throw new Error("The press started nothing.");
  }
  const ran = /** @type {const} */ ({ kind: "held", refusal: "a is held by claude:12; pass --take to take it over" });
  const message = /** @type {const} */ ({ kind: "started", start: first.start, turn: first.turn, ran, now: 0 });
  expect(then(pressed.state, message).state.open?.kind).toBe("take");
  const cut = then(pressed.state, message, { kind: "away", machine: "mini" }, ...keys("y"));
  expect(cut.state.open).toBeNull();
  expect(cut.effects).toEqual([{ kind: "say", text: `can't start ${first.start.name}: mini can't be reached` }]);
  const left = then(pressed.state, { ...message, left: true });
  expect(left.effects).toEqual([{ kind: "say", text: "a is held by claude:12: run it again to take it over" }]);
  expect(left.state.open).toBeNull();
  expect(left.state.pending.size).toBe(0);
});

test("news that changes nothing keeps the same state, and news of a live run keeps the prepared history", () => {
  const state = after({ kind: "reads", reads: READ }, TWO);
  expect(reduce(state, TWO).state).toBe(state);
  const next = reduce(state, news(process("a-1", { since: 1, port: 80 }), process("b-2", { since: 2 }))).state;
  expect(next.past).toBe(state.past);
  expect(reduce(state, { kind: "reads", reads: { ...READ, sims: { kind: "idle" } } }).state.targets).toBe(state.targets);
});

const UNIT = { name: "unit", dir: "/code/app" };
const FAILED = [
  result("a::one", "failed", { failure: { message: "no", cursor: "c-one" } }),
  result("a::two"),
  result("three", "failed", { failure: { message: "no" } }),
];
const TESTED = { sep: "::", tests: FAILED };
const ENDED = process("unit-1", {
  kind: "test",
  since: 1,
  state: "crashed",
  ended_at: 9,
  tests: { passed: 1, failed: 2, skipped: 0, duration_ms: 5 },
});
const RESULTS = new Map([
  [testsKey({ kind: "target", ...UNIT }), /** @type {const} */ ({ kind: "ready", value: TESTED })],
  [testsKey({ kind: "run", id: "unit-1" }), /** @type {const} */ ({ kind: "ready", value: TESTED })],
]);
/** @type {import("../../mods/collie/flows/reads.js").FolderReads} */
const WITH_TESTS = { ...READ, targets: { kind: "ready", value: [target("web"), target("unit", { kind: "test" })] } };
/** A run of tests that has ended, whose target the person chose. */
const SHOWN = after({ kind: "reads", reads: WITH_TESTS }, news(ENDED), { kind: "tests", results: RESULTS }, ...choosing("unit"));
/** The same, with the keys in its tests. */
const TESTS = then(SHOWN, ...keys("2")).state;
/** The same, with a server that runs, so the running list can have the keys. */
const BESIDE_WEB = then(TESTS, news(process("web-1", { since: 5 }), ENDED)).state;

/** The lines that can be selected.  @param {PanelState} state */
function labels(state) {
  return state.tests.lines.flatMap((line) => (line.kind === "failure" ? [`!${line.id}`] : "label" in line ? [line.label] : []));
}

/** @param {PanelState} state */
function chosenLabel(state) {
  const row = testRow(state);
  return row === null ? null : row.kind === "failure" ? `!${row.id}` : row.label;
}

/** @param {ReturnType<typeof then>} step */
function startsOf({ effects }) {
  return effects.flatMap((effect) => (effect.kind === "start" ? [[effect.start.name, effect.start.only]] : []));
}

test("the failed tests are above the tree, whose groups are folded until the person unfolds them", () => {
  expect(labels(TESTS)).toEqual(["!a::one", "!three", "a", "three"]);
  const open = then(TESTS, ...keys("j", "j", "j", "right")).state;
  expect(labels(open)).toEqual(["!a::one", "!three", "a", "one", "two", "three"]);
  /** @type {PanelState["results"]} */
  const again = new Map([[testsKey({ kind: "run", id: "unit-1" }), { kind: "ready", value: { ...TESTED } }]]);
  expect(labels(then(open, { kind: "tests", results: again }).state)).toHaveLength(6);
});

test("moving in the tree keeps the chosen run", () => {
  const live = process("web-1", { since: 5 });
  const before = then(TESTS, news(live, ENDED)).state;
  for (const pressed of ["j", "k", "down", "left", "right", "space", "enter"]) {
    const { state, effects } = then(before, ...keys("j", "j", "j", pressed));
    expect(state.chosen).toBe(before.chosen);
    expect(state.aim).toEqual(before.aim);
    expect(effects.map(({ kind }) => kind)).not.toContain("follow");
  }
  const older = then(
    before,
    ...keys("3"),
    { kind: "run-pressed", run: "web-1" },
    { kind: "run-pressed", run: "unit-1" },
    ...keys("2", "j"),
  ).state;
  expect(older.chosen?.id).toBe("unit-1");
});

test("2, t and the tab beside the logs leave the run on show; without tests they say so and nothing moves", () => {
  for (const messages of [keys("2"), keys("t"), [/** @type {const} */ ({ kind: "content-pressed", content: "tests" })]]) {
    const step = then(then(SHOWN, ...keys("t")).state, ...messages);
    expect(contentOf(step.state)?.kind).toBe("tests");
    expect(step.state).toMatchObject({ focus: "log", chosen: { id: "unit-1" } });
    expect(step.effects).toEqual([]);
    const without = then(OPENED, ...messages);
    expect(without.state).toMatchObject({ prefers: null, chosen: OPENED.chosen });
    expect(without.effects).toEqual([{ kind: "say", text: "a has no tests" }]);
  }
});

test("with nothing on show, 2 sends to the targets, unless the folder is known to have none", () => {
  const says = (/** @type {PanelState} */ state) => then(state, ...keys("2")).effects;
  const choose = [{ kind: /** @type {const} */ ("say"), text: "no target on show: choose one with 1" }];
  expect(says(after(news()))).toEqual(choose);
  expect(says(after({ kind: "reads", reads: WITH_TESTS }))).toEqual(choose);
  expect(says(after({ kind: "reads", reads: WITH_TESTS }, news()))).toEqual([{ kind: "say", text: "web has no tests" }]);
  /** @type {import("../../mods/collie/flows/reads.js").FolderReads} */
  const without = { ...READ, targets: { kind: "ready", value: [] } };
  expect(says(after({ kind: "reads", reads: without }, news()))).toEqual([{ kind: "say", text: "this worktree has no tests" }]);
});

test("j and k choose a row; left goes up and folds, right unfolds", () => {
  expect(chosenLabel(then(TESTS, ...keys("j")).state)).toBe("!a::one");
  expect(chosenLabel(then(TESTS, ...keys("j", "j", "j", "j", "j", "j")).state)).toBe("three");
  const open = then(TESTS, ...keys("j", "j", "j", "right")).state;
  const one = then(open, ...keys("j")).state;
  expect(chosenLabel(one)).toBe("one");
  expect(then(one, ...keys("right")).state).toBe(one);
  const up = then(one, ...keys("left")).state;
  expect(chosenLabel(up)).toBe("a");
  expect(labels(up)).toHaveLength(6);
  const folded = then(up, ...keys("left")).state;
  expect(labels(folded)).toHaveLength(4);
  expect(then(folded, ...keys("left")).state).toBe(folded);
  const failure = then(TESTS, ...keys("j")).state;
  expect(then(failure, ...keys("left", "right")).state).toBe(failure);
});

test("the first click on a test chooses it, a second one opens it; a click on a group also folds it", () => {
  const press = (/** @type {PanelState} */ state, /** @type {string} */ label) => {
    const key = state.tests.lines.flatMap((line) => ("label" in line && line.label === label ? [line.key] : []))[0] ?? "";
    return then(state, { kind: "test-pressed", key });
  };
  const open = press(TESTS, "a").state;
  expect(labels(open)).toHaveLength(6);
  expect(labels(press(open, "a").state)).toHaveLength(4);
  const chosen = press(open, "one");
  expect(chosenLabel(chosen.state)).toBe("one");
  expect(chosen.effects).toEqual([{ kind: "reveal-test", row: 4 }]);
  expect(press(chosen.state, "one").effects).toContainEqual({ kind: "read-from", cursor: "c-one" });
  expect(then(TESTS, { kind: "test-pressed", key: "gone" }).state).toBe(TESTS);
});

test("enter folds a group and unfolds it", () => {
  const open = then(TESTS, ...keys("j", "j", "j", "enter")).state;
  expect(labels(open)).toContain("one");
  expect(labels(then(open, ...keys("enter")).state)).toEqual(labels(TESTS));
});

/** @param {PanelState} state */
function entering(state) {
  const content = contentOf(state);
  return content?.kind === "tests" ? content.enter : null;
}

test("down and up pass every one of the tests that share an id, also when their results are read again", () => {
  const shared = [result("dup", "failed"), result("dup"), result("other"), result("dup", "failed")];
  /** @returns {Message} */
  const read = () => ({
    kind: "tests",
    results: new Map([[testsKey({ kind: "run", id: "unit-1" }), { kind: "ready", value: { sep: "::", tests: [...shared] } }]]),
  });
  let state = then(TESTS, read()).state;
  const rows = [...state.tests.rows.keys()];
  expect(rows).toHaveLength(6);
  for (const key of rows) {
    state = then(state, ...keys("down"), read()).state;
    expect(state.test?.key).toBe(key);
  }
  for (const key of rows.slice(0, -1).reverse()) {
    state = then(state, ...keys("up"), read()).state;
    expect(state.test?.key).toBe(key);
  }
});

/**
 * A rerun of `unit` that has ended, first without its results, then with these.
 *
 * @param {string} id
 * @param {string[]} failed
 * @returns {Message[]}
 */
function rerun(id, failed) {
  const own = testsKey({ kind: "run", id });
  const tests = failed.map((name) => result(name, "failed", { process: id, failure: { message: "no", cursor: `c-${name}` } }));
  return [
    news({ ...ENDED, id, since: 10, ended_at: 11 }),
    { kind: "tests", results: new Map([[own, { kind: "loading", last: null }]]) },
    { kind: "tests", results: new Map([[own, { kind: "ready", value: { sep: "::", tests } }]]) },
  ];
}
/** The same for a run whose tests all pass. @param {string} id @param {string[]} names @returns {Message[]} */
function passing(id, names) {
  const own = testsKey({ kind: "run", id });
  const tests = names.map((name) => result(name, "passed", { process: id }));
  return [...rerun(id, []).slice(0, 2), { kind: "tests", results: new Map([[own, { kind: "ready", value: { sep: "::", tests } }]]) }];
}
const MANY = then(TESTS, ...rerun("unit-2", ["t1", "t2", "t3", "t4", "t5"]));

test("when the chosen test is gone after a rerun, the row in its place is chosen and shown, and nothing else changes", () => {
  const before = then(MANY.state, ...keys("j", "j", "j", "j")).state;
  expect(chosenLabel(before)).toBe("!t4");
  /** @type {[string[], string, number][]} */
  const rows = [
    [["t1", "t2", "t3", "t5"], "!t5", 3],
    [["t1", "t5", "t4"], "!t4", 2],
    [["t1", "t2"], "!t2", 1],
    [["t1"], "!t1", 0],
  ];
  for (const [failed, label, row] of rows) {
    const { state, effects } = then(before, ...rerun("unit-3", failed));
    expect(chosenLabel(state)).toBe(label);
    expect(effects.filter(({ kind }) => kind === "reveal-test")).toEqual([{ kind: "reveal-test", row }]);
    expect(state).toMatchObject({ focus: before.focus, settled: before.settled, logsOf: before.logsOf, prefers: before.prefers });
  }
  const none = then(before, ...rerun("unit-3", [])).state;
  expect(chosenLabel(none)).toBeNull();
  expect(chosenLabel(then(none, ...rerun("unit-4", ["t1", "t2", "t3", "t5"])).state)).toBe("!t5");
});

test("a chosen failure that is gone gives its place to another failure while there is one", () => {
  const last = then(MANY.state, ...keys("j", "j", "j", "j", "j")).state;
  expect(chosenLabel(last)).toBe("!t5");
  expect(chosenLabel(then(last, ...rerun("unit-3", ["t1", "t2", "t3", "t4"])).state)).toBe("!t4");
  const none = then(last, ...passing("unit-3", ["t1", "t2"])).state;
  expect(chosenLabel(none)).toBe("t2");
  expect(chosenLabel(then(none, ...rerun("unit-4", ["t1"])).state)).toBe("!t1");
  expect(chosenLabel(then(none, ...rerun("unit-4", ["t1", "t2", "t3", "t4"])).state)).toBe("!t4");
  for (const pressed of ["r", "space"]) {
    expect(chosenLabel(then(none, ...keys(pressed), ...passing("unit-4", ["t1", "t3", "t4", "t5", "t6"])).state)).toBe("t3");
  }
});

test("without a chosen test, a rerun chooses none and starts at the top", () => {
  const { state, effects } = then(MANY.state, ...rerun("unit-3", ["t1"]));
  expect(state.test).toBeNull();
  expect(effects.filter(({ kind }) => kind === "reveal-test")).toEqual([{ kind: "reveal-test", row: 0 }]);
});

test("a neighbour that was chosen by itself stays until the person's own is back, opens with enter and is copied, but the first click only chooses it", () => {
  const gone = then(then(MANY.state, ...keys("j", "j", "j", "j")).state, ...rerun("unit-3", ["t1", "t2", "t3", "t5"])).state;
  expect(then(gone, ...keys("enter")).effects).toContainEqual({ kind: "read-from", cursor: "c-t5" });
  expect(then(gone, ...keys("cmd-c")).effects).toEqual([{ kind: "copy-text", text: "t5\nno", said: "copied the failure" }]);
  expect(toRun(gone)).toMatchObject({ kind: "row", only: ["t5"] });
  const press = /** @type {const} */ ({ kind: "test-pressed", key: gone.test?.key ?? "" });
  const first = then(gone, press);
  expect(first.effects.map(({ kind }) => kind)).toEqual(["reveal-test"]);
  expect(then(first.state, press).effects).toContainEqual({ kind: "read-from", cursor: "c-t5" });
  expect(chosenLabel(then(gone, ...rerun("unit-4", ["t5", "t1", "t2"])).state)).toBe("!t5");
  expect(chosenLabel(then(gone, ...rerun("unit-4", ["t5", "t4", "t1", "t2"])).state)).toBe("!t4");
  expect(chosenLabel(then(first.state, ...rerun("unit-4", ["t5", "t4", "t1", "t2"])).state)).toBe("!t5");
});

test("a neighbour that the person used stays chosen when their first choice is back", () => {
  const gone = then(then(MANY.state, ...keys("j", "j", "j", "j")).state, ...rerun("unit-3", ["t1", "t2", "t3", "t5"])).state;
  for (const pressed of ["r", "space", "enter"]) {
    expect(chosenLabel(then(gone, ...keys(pressed), ...rerun("unit-4", ["t4", "t5"])).state)).toBe("!t5");
  }
});

test("a group that was chosen by itself stays chosen when it unfolds and the person's first choice is in it", () => {
  const [ended, loading] = rerun("unit-2", []);
  const own = testsKey({ kind: "run", id: "unit-2" });
  const read = (/** @type {string[]} */ ...ids) =>
    /** @type {Message} */ ({
      kind: "tests",
      results: new Map([[own, { kind: "ready", value: { sep: "::", tests: ids.map((id) => result(id)) } }]]),
    });
  const two = then(
    TESTS,
    /** @type {Message} */ (ended),
    /** @type {Message} */ (loading),
    read("a::b::one", "a::b::two"),
    ...keys("j", "right", "j", "j"),
  );
  expect(chosenLabel(two.state)).toBe("two");
  const group = then(two.state, read("a::b::one", "a::b::two", "a::c")).state;
  expect(chosenLabel(group)).toBe("a");
  for (const pressed of ["right", "enter"]) {
    const { state, effects } = then(group, ...keys(pressed));
    expect(labels(state)).toContain("two");
    expect(chosenLabel(state)).toBe("a");
    expect(effects).toEqual([]);
  }
});

test("a chosen test of one target chooses nothing in another", () => {
  const other = { ...ENDED, id: "more-1", target: "more", since: 10, ended_at: 11 };
  const chosen = then(TESTS, ...keys("j"), news(ENDED, other)).state;
  /** @type {PanelState["results"]} */
  const results = new Map([[testsKey({ kind: "run", id: "more-1" }), { kind: "ready", value: TESTED }]]);
  const { state } = then(chosen, ...keys("3"), { kind: "run-pressed", run: "more-1" }, { kind: "tests", results });
  expect(state.tests.rows.size).toBeGreaterThan(0);
  expect(state.test).toBeNull();
});

test("enter opens the chosen one of the failures that share an id", () => {
  const shared = ["c1", "c2"].map((cursor) => result("dup", "failed", { failure: { message: "no", cursor } }));
  /** @type {PanelState["results"]} */
  const results = new Map([[testsKey({ kind: "run", id: "unit-1" }), { kind: "ready", value: { sep: "::", tests: shared } }]]);
  let state = then(TESTS, { kind: "tests", results }).state;
  for (const cursor of ["c1", "c2", "c1", "c2"]) {
    state = then(state, ...keys("down")).state;
    expect(then(state, ...keys("enter")).effects).toContainEqual({ kind: "read-from", cursor });
  }
});

test("enter on a failed test shows the log from there; without a place, its errors; on a passed one, it says why not", () => {
  const at = then(TESTS, ...keys("j", "enter"));
  expect(at.effects).toContainEqual({ kind: "read-from", cursor: "c-one" });
  expect(at.state).toMatchObject({ focus: "log", logsOf: "unit-1", log: { kind: "held", cursor: 0 }, view: { level: null } });
  expect(contentOf(at.state)).toEqual({ kind: "logs" });
  expect(then(TESTS, ...keys("enter")).effects).toContainEqual({ kind: "read-from", cursor: "c-one" });
  const errors = then(TESTS, ...keys("j", "j", "enter"));
  expect(errors.effects).toContainEqual({ kind: "read-from", cursor: null });
  expect(errors.state).toMatchObject({ focus: "log", log: FOLLOWING, view: { level: "error" } });
  const two = then(TESTS, ...keys("j", "j", "j", "right", "j", "j")).state;
  expect(chosenLabel(two)).toBe("two");
  expect(then(two, ...keys("enter"))).toEqual({ state: two, effects: [{ kind: "say", text: "only a failed test opens in the logs" }] });
  expect(entering(TESTS)).toEqual({ kind: "open", cursor: "c-one" });
  expect(entering(then(TESTS, ...keys("j", "j", "j")).state)?.kind).toBe("fold");
  /** @type {PanelState["results"]} */
  const passed = new Map([[testsKey({ kind: "run", id: "unit-1" }), { kind: "ready", value: { sep: "::", tests: [result("ok")] } }]]);
  const none = then(TESTS, { kind: "tests", results: passed }, ...keys("enter"));
  expect(none.effects).toContainEqual({ kind: "say", text: "no failed test to open" });
  const [older] = FAILED;
  if (older === undefined) {
    throw new Error("Nothing failed.");
  }
  /** @type {PanelState["results"]} */
  const gone = new Map([
    [testsKey({ kind: "run", id: "unit-1" }), { kind: "ready", value: { sep: "::", tests: [{ ...older, process: "unit-0" }] } }],
  ]);
  const missing = then(TESTS, { kind: "tests", results: gone }, ...keys("j", "enter"));
  expect(missing.effects).toContainEqual({ kind: "say", text: "it failed in another run: open that one from the recent runs (3)" });
  expect(entering(missing.state)?.kind).toBe("refuse");
});

test("cmd-c copies a failed test, chosen above the tree or in it, and nothing of a passed one or a group", () => {
  const copied = /** @type {const} */ ({ kind: "copy-text", text: "a::one\nno", said: "copied the failure" });
  expect(then(TESTS, ...keys("j", "cmd-c")).effects).toContainEqual(copied);
  const group = then(TESTS, ...keys("j", "j", "j", "right")).state;
  const [one, two] = [then(group, ...keys("j")).state, then(group, ...keys("j", "j")).state];
  expect([group, one, two].map(chosenLabel)).toEqual(["a", "one", "two"]);
  expect(then(one, ...keys("cmd-c")).effects).toEqual([copied]);
  for (const state of [TESTS, group, two]) {
    expect(then(state, ...keys("cmd-c")).effects).toEqual([{ kind: "say", text: "nothing to copy" }]);
  }
});

test("r runs the marked tests, else the row while the tests have the keys, else all; the label says which", () => {
  /** @type {[PanelState, string, string[], string][]} */
  const rows = [
    [TESTS, "all", [], "Run"],
    [then(TESTS, ...keys("j")).state, "row", ["a::one"], "Rerun it"],
    [then(TESTS, ...keys("j", "j", "j")).state, "row", ["a::"], "Rerun it"],
    [then(BESIDE_WEB, ...keys("j", "escape")).state, "all", [], "Run"],
    [then(TESTS, ...keys("j", "space", "j", "j", "space", "k")).state, "marked", ["a::one", "a::"], "Run 2 marked"],
    [then(TESTS, ...keys("j", "space", "t")).state, "marked", ["a::one"], "Run 1 marked"],
  ];
  for (const [state, kind, only, label] of rows) {
    expect(toRun(state)).toMatchObject({ kind, verb: "Run", only, label });
    expect(startsOf(then(state, ...keys("r")))).toEqual([["unit", only]]);
    expect(startsOf(then(state, { kind: "button-pressed", does: "run" }))).toEqual([["unit", only]]);
  }
});

test("while the target runs, each start of its tests says that it restarts the run", () => {
  const live = then(TESTS, news(process("unit-2", { kind: "test", since: 90 }), ENDED), { kind: "run-pressed", run: "unit-2" }).state;
  const inTests = then(live, ...keys("2")).state;
  const picked = then(inTests, ...keys("j")).state;
  expect(toRun(inTests)).toMatchObject({ kind: "all", verb: "Restart", label: "Restart" });
  expect(toRun(picked)).toMatchObject({ kind: "row", verb: "Restart", label: "Restart with it" });
  expect(contentOf(picked)).toMatchObject({ rerun: { verb: "Restart", label: "Restart with it", only: ["a::one"] } });
  const marked = then(picked, ...keys("space")).state;
  expect(toRun(marked)).toMatchObject({ kind: "marked", verb: "Restart", label: "Restart with 1 marked" });
  expect(contentOf(marked)).toMatchObject({ marked: ["a::one"], rerun: { kind: "row", only: ["a::one"] } });
});

test("while a newer run is live, nothing of an ended run's tests is run again: r, F and the button only say so", () => {
  const newer = process("unit-2", { kind: "test", since: 90 });
  const old = then(after({ kind: "reads", reads: WITH_TESTS }, news(ENDED, newer), { kind: "tests", results: RESULTS }), {
    kind: "recent-pressed",
  }).state;
  const inTests = then(old, { kind: "run-pressed", run: "unit-1" }, ...keys("2")).state;
  const picked = then(inTests, ...keys("j")).state;
  const marked = then(picked, ...keys("space")).state;
  expect(toRun(inTests)).toMatchObject({ verb: "Run", label: "Run" });
  expect(toRun(picked)).toMatchObject({ verb: "Run", label: "Rerun it" });
  expect(toRun(marked)).toMatchObject({ verb: "Run", label: "Run 1 marked" });
  const refused = /** @type {const} */ ({ kind: "say", text: "this run of unit has ended: a newer one is live" });
  for (const state of [inTests, picked, marked]) {
    expect(then(state, ...keys("r")).effects).toEqual([refused]);
    expect(then(state, ...keys("shift-f")).effects).toEqual([refused]);
  }
  expect(then(picked, { kind: "button-pressed", does: "rerun-failure" }).effects).toEqual([refused]);
  const alone = then(picked, news(ENDED, { ...newer, state: "exited", code: 0, ended_at: 95 })).state;
  expect(startsOf(then(alone, ...keys("shift-f")))).toEqual([["unit", ["a::one", "three"]]]);
});

test("while only a build of the target is live, each start of its tests says that it runs them", () => {
  const build = process("unit-2", { kind: "test", since: 90, scope: "build-only" });
  const live = then(TESTS, news(build, ENDED), { kind: "run-pressed", run: "unit-2" }, ...keys("2", "j")).state;
  expect(toRun(live)).toMatchObject({ verb: "Run", label: "Rerun it" });
  expect(toRun(then(live, ...keys("space")).state)).toMatchObject({ verb: "Run", label: "Run 1 marked" });
  expect(startsOf(then(live, ...keys("r")))).toEqual([["unit", ["a::one"]]]);
});

test("an answer about a simulator names r only while its own target is on show", () => {
  const onIos = then(WEB_AND_IOS, { kind: "run-pressed", run: "ios-2" });
  const asked = then(onIos.state, ...keys("h"));
  const [ask] = asked.effects;
  if (ask?.kind !== "ask") {
    throw new Error("The choice is asked for.");
  }
  /** @type {Message} */
  const answer = { kind: "answered", request: ask.request, result: { ok: true, value: { sim: choice({ head: true }) } } };
  const later = "iPhone 17 Pro \u00b7 iOS 26.5 \u00b7 head on \u2014 applies on next run";
  expect(then(asked.state, answer).effects).toContainEqual({ kind: "say", text: `${later} (r to restart)` });
  const onWeb = then(asked.state, { kind: "run-pressed", run: "web-1" }).state;
  expect(toRun(onWeb)).toMatchObject({ verb: "Restart" });
  expect(then(onWeb, answer).effects).toContainEqual({ kind: "say", text: later });
});

test("with the help open, the first button keeps what r starts once it is closed", () => {
  const picked = then(TESTS, ...keys("j")).state;
  const helped = then(picked, ...keys("?")).state;
  expect(helped.open).not.toBeNull();
  expect(toRun(helped)).toEqual(toRun(picked));
});

test("marks of another target neither count nor hold up escape", () => {
  const e2e = { name: "e2e", dir: "/code/app" };
  const state = { ...BESIDE_WEB, marks: { target: e2e, ids: new Set(["a::one"]) } };
  expect(contentOf(state)).toMatchObject({ marked: [] });
  expect(toRun(state)).toMatchObject({ kind: "all", only: [] });
  const left = then(state, ...keys("escape")).state;
  expect(left.focus).toBe("list");
  expect(left.marks).not.toBeNull();
});

test("the chosen test stays chosen when a rerun of its target comes on show, and goes with another target's run", () => {
  const picked = then(TESTS, ...keys("j", "j")).state;
  const next = process("unit-2", { kind: "test", since: 90 });
  const rerun = then(picked, news(next, ENDED), { kind: "run-pressed", run: "unit-2" }).state;
  expect(rerun.chosen?.id).toBe("unit-2");
  expect(chosenLabel(rerun)).toBe("!three");
  const other = then(picked, news(process("web-1", { since: 90 }), ENDED), { kind: "run-pressed", run: "web-1" }).state;
  expect(other.chosen?.id).toBe("web-1");
  expect(other.test).toBeNull();
});

test("space needs a row to mark; escape takes the marks off first, then gives the keys to the running list, if anything is in it", () => {
  expect(then(TESTS, ...keys("space")).effects).toEqual([{ kind: "say", text: "no test selected to mark" }]);
  const marked = then(BESIDE_WEB, ...keys("j", "space", "escape")).state;
  expect(marked).toMatchObject({ marks: null, focus: "log" });
  expect(then(marked, ...keys("escape")).state.focus).toBe("list");
  expect(then(TESTS, ...keys("escape")).state.focus).toBe("log");
});

test("marks go once their run has started, and stay when it did not", () => {
  const pressed = then(TESTS, ...keys("j", "j", "j", "space", "r"));
  const [start] = pressed.effects.flatMap((effect) => (effect.kind === "start" ? [effect] : []));
  if (start === undefined) {
    throw new Error("Nothing started.");
  }
  const message = /** @type {const} */ ({ kind: "started", start: start.start, turn: start.turn, now: 0 });
  const run = process("unit-2", { kind: "test" });
  const started = then(pressed.state, { ...message, ran: { kind: "started", run } });
  expect(started.state.marks).toBeNull();
  expect(started.effects).toContainEqual({ kind: "say", text: "started unit (1 of its tests)" });
  expect(then(pressed.state, { ...message, ran: { kind: "failed", text: "no" } }).state.marks).not.toBeNull();
  const more = then(pressed.state, ...keys("j", "space"), { ...message, ran: { kind: "started", run } });
  expect(more.state.marks?.ids).toEqual(new Set(["a::", "three"]));
});

test("a run with failures shows its tests; t switches them and those to come; f, / and v go to the log", () => {
  expect(contentOf(SHOWN)).toMatchObject({ kind: "tests", picked: null, isOther: false, report: { kind: "results" } });
  const logs = then(SHOWN, ...keys("t")).state;
  expect(contentOf(logs)).toEqual({ kind: "logs" });
  expect(contentOf(then(logs, news({ ...ENDED, output_at: 90 })).state)).toEqual({ kind: "logs" });
  expect(contentOf(then(logs, ...keys("t")).state)?.kind).toBe("tests");
  for (const key of ["f", "/", "v"]) {
    expect(contentOf(then(SHOWN, ...keys(key)).state)).toEqual({ kind: "logs" });
  }
});

/** The same run, before it ended. */
const RUNNING = after(
  { kind: "reads", reads: WITH_TESTS },
  news({ ...ENDED, state: "running", ended_at: null, tests: null }),
  { kind: "tests", results: RESULTS },
  ...choosing("unit"),
);

/** @type {[string, Message, Message][]} */
const LOG_TOOLS = [
  ["the filter", { kind: "open", what: "filter" }, { kind: "close" }],
  ["the search", { kind: "open", what: "search" }, { kind: "close" }],
  ["the columns", { kind: "open", what: "columns" }, { kind: "close" }],
  ["a clicked search", { kind: "field-focused", field: "search" }, { kind: "field-left", field: "search" }],
];

test.each(LOG_TOOLS)("with %s open when the run ends with failures, its log stays, also once that is closed", (_what, open, close) => {
  const ended = then(RUNNING, open, news(ENDED)).state;
  expect(contentOf(ended)).toEqual({ kind: "logs" });
  expect(contentOf(then(ended, close).state)).toEqual({ kind: "logs" });
});

test.each(LOG_TOOLS)("with %s open, another run with failures that the person clicks shows its tests", (_what, open) => {
  const web = process("web-1", { since: 5 });
  const typing = then(after({ kind: "reads", reads: WITH_TESTS }, news(web, ENDED), { kind: "tests", results: RESULTS }), open).state;
  expect(contentOf(typing)).toEqual({ kind: "logs" });
  const picked = then(typing, { kind: "recent-pressed" }, { kind: "run-pressed", run: "unit-1" }).state;
  expect(contentOf(picked)?.kind).toBe("tests");
  expect(picked.open).toBeNull();
});

test.each(LOG_TOOLS)("with %s closed before the run ends with failures, its tests come by themselves", (_what, open, close) => {
  const closed = then(RUNNING, open, close).state;
  expect(contentOf(closed)).toEqual({ kind: "logs" });
  expect(contentOf(then(closed, news(ENDED)).state)?.kind).toBe("tests");
});

test.each(LOG_TOOLS)("with %s opened from the tests, the log of that run stays once it is closed", (_what, open, close) => {
  const closed = then(SHOWN, open, close).state;
  expect(contentOf(closed)).toEqual({ kind: "logs" });
  expect(contentOf(then(closed, news({ ...ENDED })).state)).toEqual({ kind: "logs" });
});

test("F reruns every failed test of an ended run, and says of a live one that it isn't over", () => {
  expect(startsOf(then(TESTS, ...keys("shift-f")))).toEqual([["unit", ["a::one", "three"]]]);
  expect(startsOf(then(TESTS, ...keys("j", "j"), { kind: "button-pressed", does: "rerun-failure" }))).toEqual([["unit", ["three"]]]);
  const live = then(TESTS, news({ ...ENDED, state: "running", ended_at: null })).state;
  expect(then(live, ...keys("shift-f")).effects).toEqual([
    { kind: "say", text: "this run isn't over: F reruns the failed tests once it is" },
  ]);
  expect(startsOf(then(OPENED, ...keys("shift-f")))).toEqual([]);
});

test("a live run shows the tests of the run before; they count for neither F nor the tab's failures", () => {
  const live = then(TESTS, news(process("unit-2", { kind: "test", since: 90 }), ENDED), { kind: "run-pressed", run: "unit-2" }).state;
  expect(contentOf(live)).toMatchObject({ kind: "tests", isOther: true, report: { kind: "running" } });
  expect(labels(live)).toEqual(labels(TESTS));
  expect(failuresOf(live)).toEqual([]);
  const tests = { passed: 1, failed: 0, skipped: 0, duration_ms: null };
  const none = then(live, news(process("unit-2", { kind: "test", since: 90, tests }), ENDED));
  expect(then(none.state, ...keys("shift-f")).effects).toEqual([
    { kind: "say", text: "this run isn't over: F reruns the failed tests once it is" },
  ]);
});

test("F after a run that did not build reruns the failed tests of the run before", () => {
  const run = process("unit-2", { ...ENDED, id: "unit-2", since: 90, ended_at: 99, stage: "unbuilt", tests: null });
  const unbuilt = then(SHOWN, news(run, ENDED), ...keys("3"), { kind: "run-pressed", run: "unit-2" }, ...keys("2")).state;
  expect(contentOf(unbuilt)).toMatchObject({ kind: "tests", isOther: true, report: { kind: "unbuilt" } });
  expect(failuresOf(unbuilt)).toHaveLength(2);
  expect(startsOf(then(unbuilt, ...keys("shift-f")))).toEqual([["unit", ["a::one", "three"]]]);
});

test("enter in the tests of a run that did not build goes to its errors, and F starts nothing without failed tests", () => {
  const run = { ...ENDED, stage: /** @type {const} */ ("unbuilt"), tests: null };
  const live = process("unit-1", { kind: "test" });
  const unbuilt = after(news(live), news(run), { kind: "content-pressed", content: "tests" });
  expect(contentOf(unbuilt)).toMatchObject({ kind: "tests", report: { kind: "unbuilt" } });
  const opened = then(unbuilt, ...keys("enter"));
  expect(opened.effects).toContainEqual({ kind: "read-from", cursor: null });
  expect(opened.state.view.level).toBe("error");
  expect(startsOf(then(unbuilt, ...keys("shift-f")))).toEqual([]);
});

test("one read is asked for: an ended run's own tests, else the newest of the target on show", () => {
  expect(testsShown(SHOWN)).toEqual([{ kind: "run", id: "unit-1" }]);
  expect(testsShown(RUNNING)).toEqual([{ kind: "target", ...UNIT }]);
  expect(testsShown(after({ kind: "reads", reads: WITH_TESTS }, ...choosing("unit")))).toEqual([{ kind: "target", ...UNIT }]);
  expect(testsShown(then(SHOWN, ...choosing("web")).state)).toEqual([]);
  expect(testsShown(OPENED)).toEqual([]);
});

test("the lines are made anew only when the target, its results or an unfolded group changes", () => {
  /** @type {[string, Message[]][]} */
  const kept = [
    ["news of other runs", [news(ENDED, process("web-3", { output_at: 5 }))]],
    ["news of the same run", [news({ ...ENDED, output_at: 90 })]],
    ["the answer that was there", [{ kind: "tests", results: new Map(RESULTS) }]],
    ["moving in the tests", keys("j", "j", "k")],
    ["marking", keys("j", "space", "escape")],
    ["the logs and back", keys("t", "t")],
    ["the recent runs and the dibs", keys("3", "4")],
  ];
  for (const [what, messages] of kept) {
    expect(then(TESTS, ...messages).state.tests, what).toBe(TESTS.tests);
  }
  const live = then(RUNNING, ...keys("2")).state;
  const counted = news({ ...ENDED, state: "running", ended_at: null, tests: { passed: 1, failed: 1, skipped: 0, duration_ms: 1 } });
  expect(then(live, counted).state.tests).toBe(live.tests);
  /** @type {PanelState["results"]} */
  const again = new Map([[testsKey({ kind: "run", id: "unit-1" }), { kind: "ready", value: { ...TESTED } }]]);
  /** @type {[string, Message[]][]} */
  const renewed = [
    ["other results", [{ kind: "tests", results: again }]],
    ["a group", keys("j", "j", "j", "right")],
    ["another target", choosing("web")],
  ];
  for (const [what, messages] of renewed) {
    expect(then(TESTS, ...messages).state.tests.lines, what).not.toBe(TESTS.tests.lines);
  }
});

test("without a run, the log's keys do nothing", () => {
  const empty = after(news());
  const pressed = then(empty, ...keys("f", "/", "v", "e", "m", "c", "n", "]", "g"));
  expect(pressed.state).toEqual(empty);
  expect(pressed.effects).toEqual([]);
});

const ERROR = problem("a.rs", 5, { new: true });
/** @type {Extract<Message, { kind: "reads" }>} */
const PROBLEMS = {
  kind: "reads",
  reads: {
    ...NOTHING_READ,
    problems: { kind: "ready", value: problems([ERROR, problem("b.rs", 2, { kind: "lint" }), problem("", null)]) },
  },
};

test("p shows the problems with the keys in them, and goes back to the run and to where the keys were", () => {
  const before = after(TWO, PROBLEMS, { kind: "key", keystroke: "j" });
  const open = reduce(before, { kind: "key", keystroke: "p" }).state;
  expect(contentOf(open)?.kind).toBe("problems");
  const { state, effects } = reduce(open, { kind: "key", keystroke: "p" });
  expect(contentOf(state)).toEqual(contentOf(before));
  expect([state.focus, state.chosen?.id]).toEqual([before.focus, "b-2"]);
  expect(effects.filter(({ kind }) => kind === "follow")).toEqual([]);
});

test("escape gives the keys to the sidebar, and the problems stay", () => {
  const { state, effects } = then(after(TWO, PROBLEMS), ...keys("p", "escape"));
  expect(contentOf(state)?.kind).toBe("problems");
  expect(state.focus).toBe("list");
  expect(effects.filter(({ kind }) => kind !== "reveal-problem")).toEqual([]);
  expect(then(state, ...keys("j")).state).toMatchObject({ focus: "list", chosen: { id: "b-2" } });
});

test("without a run to go back to, the keys go to the list", () => {
  const { state } = then(
    after({ kind: "reads", reads: READ }, news(process("web-1"))),
    { kind: "log-pressed", log: HELD },
    ...keys("p"),
    ...choosing("ios"),
    { kind: "content-pressed", content: "problems" },
    ...keys("p"),
  );
  expect([state.chosen, state.focus]).toEqual([null, "list"]);
});

const BUILT = process("app-1", { state: "crashed", code: 1, ended_at: 60_000 });
/** The problems on show, with a run that builds nothing behind them. */
const LISTED = after(news(process("web-2"), BUILT), PROBLEMS, ...keys("p"));

test("moving to a problem puts the run that found it on show at the problem's record, and p shows it there", () => {
  const { state, effects } = then(LISTED, ...keys("j"));
  expect(state.chosen?.id).toBe("app-1");
  expect(effects).toEqual([
    { kind: "reveal-problem", at: 1 },
    { kind: "read-record", cursor: "at-1" },
  ]);
  expect(contentOf(state)?.kind).toBe("problems");
  expect(state.log).toEqual({ kind: "held", cursor: 0, top: { record: 0, part: 0 } });
  const back = then(state, ...keys("p")).state;
  expect(contentOf(back)?.kind).toBe("logs");
  expect([back.chosen?.id, back.focus]).toEqual(["app-1", "log"]);
  expect(startsOf(then(state, ...keys("r"))).map(([name]) => name)).toEqual(["app"]);
});

test("cmd-c in the problems copies the row on show, also one that nobody chose and also all of a folded file", () => {
  const open = after(PROBLEMS, ...keys("p"));
  const copied = (/** @type {string[]} */ ...pressed) => then(open, ...keys(...pressed, "cmd-c")).effects.at(-1);
  const text = "a.rs:5: error: cannot find 'total' in scope";
  expect(open.chosen).toBeNull();
  expect(copied()).toEqual({ kind: "copy-text", text, said: "copied 1 problem" });
  expect(copied("left")).toEqual({ kind: "copy-text", text, said: "copied 1 problem" });
  expect(copied("j")).toEqual({ kind: "copy-text", text, said: "copied the problem" });
});

test("a drag in the problems gives them the keys and leaves what was chosen alone", () => {
  const { problems: before, chosen } = LISTED;
  const { state, effects } = then({ ...LISTED, focus: "list" }, { kind: "problem-dragged" });
  expect(state).toMatchObject({ focus: "log", settled: true, chosen });
  expect(state.problems).toBe(before);
  expect(effects).toEqual([]);
});

/** @type {[string, Message[]][]} */
const STAYS = [
  ["a file's row", [{ kind: "problem-pressed", key: "file\ta.rs" }]],
  ["a problem without a build", [{ kind: "problem-kind-pressed", of: "todo" }, ...keys("right", "j")]],
  ["the new ones only", keys("b")],
  ["one kind", keys("w")],
  ["a scan", keys("u")],
  [
    "a new answer",
    [{ kind: "reads", reads: { ...PROBLEMS.reads, problems: { kind: "ready", value: problems([problem("0.rs", 1), ERROR]) } } }],
  ],
];

test.each(STAYS)("%s leaves the run on show", (_what, messages) => {
  const todo = problem("d.rs", 1, { kind: "todo", tag: "TODO", new: null });
  const read = { ...NOTHING_READ, problems: /** @type {const} */ ({ kind: "ready", value: problems([ERROR, todo]) }) };
  const { state, effects } = then(reduce(LISTED, { kind: "reads", reads: read }).state, ...messages);
  expect(state.chosen?.id).toBe("web-2");
  expect(effects.filter(({ kind }) => kind === "read-record" || kind === "follow")).toEqual([]);
});

test("a problem whose run is gone says so once the history was read, and one whose run is only in the history shows it", () => {
  const saysGone = /** @type {const} */ ({ kind: "say", text: "log no longer kept" });
  /** @param {import("../../mods/collie/flows/reads.js").FolderReads["history"]} history */
  const picked = (history) => then(after(TWO, { kind: "reads", reads: { ...PROBLEMS.reads, history } }), ...keys("p", "j"));
  const gone = picked({ kind: "ready", value: [] });
  expect(gone.effects).toContainEqual(saysGone);
  expect(gone.state.chosen?.id).toBe("a-1");
  expect(picked({ kind: "failed", last: null, error: "no" }).effects).toContainEqual(saysGone);
  expect(picked({ kind: "loading", last: null }).effects).not.toContainEqual(saysGone);
  expect(picked({ kind: "ready", value: [BUILT] }).state.chosen?.id).toBe("app-1");
});

test("a problem without a place shows its run's log at the end, and leaves the log of the same run as it is", () => {
  const sources = [{ target: "app", process: "app-1", cursor: null, ended_at: 60_000 }];
  const value = problems([problem("a.rs", 1, { sources }), problem("a.rs", 2, { sources })]);
  const reads = { ...NOTHING_READ, problems: /** @type {const} */ ({ kind: "ready", value }) };
  const first = then(reduce(LISTED, { kind: "reads", reads }).state, ...keys("j"));
  expect(first.effects).toContainEqual({ kind: "read-record", cursor: null });
  expect(first.state).toMatchObject({ chosen: { id: "app-1" }, log: FOLLOWING });
  expect(then(first.state, ...keys("j")).effects).toEqual([{ kind: "reveal-problem", at: 2 }]);
});

/** @type {[string, Message[]][]} */
const CHOICES = [
  ["the recent runs", [{ kind: "recent-pressed" }, { kind: "run-pressed", run: "unit-1" }]],
  ["the recent runs with the keys", keys("3", "j")],
  ["the targets", choosing("unit")],
];
/** @type {import("../../mods/collie/flows/reads.js").FolderReads} */
const WITH_FAILURES = {
  ...WITH_TESTS,
  history: { kind: "ready", value: [ENDED, process("web-0", { state: "exited", since: 0, ended_at: 1 })] },
  problems: PROBLEMS.reads.problems,
};

test.each(CHOICES)("a run with failed tests that the person chooses in %s shows its tests, not the problems", (_what, messages) => {
  const open = after({ kind: "reads", reads: WITH_FAILURES }, news(process("web-2", { since: 2 }), ENDED), ...keys("p"));
  const { state } = then(open, ...messages);
  expect(state.chosen?.id).toBe("unit-1");
  expect(contentOf(state)?.kind).toBe("tests");
  expect(contentOf(then(open, ...keys("3"), { kind: "run-pressed", run: "web-0" }).state)?.kind).toBe("problems");
});

test("tests that fail while the problems are on show leave them there", () => {
  const live = news({ ...ENDED, state: "running", ended_at: null, tests: null });
  const open = after({ kind: "reads", reads: WITH_FAILURES }, live, ...choosing("unit"), ...keys("p"));
  const { state } = then(open, news(ENDED));
  expect(state.chosen?.tests?.failed).toBe(2);
  expect(contentOf(state)?.kind).toBe("problems");
});

test("the keys stay where the person put them since the problems were opened", () => {
  const moved = after(holding([4], ...HOLDERS), PROBLEMS, { kind: "key", keystroke: "p" }, { kind: "lease-pressed", lease: 4 });
  const { focus } = moved;
  expect(focus).toBe("list");
  expect(reduce(moved, { kind: "key", keystroke: "p" }).state.focus).toBe(focus);
});

test("w goes through every kind and back to all", () => {
  let state = after(TWO, PROBLEMS, { kind: "key", keystroke: "p" });
  const kinds = [0, 1, 2, 3, 4].map(() => {
    state = reduce(state, { kind: "key", keystroke: "w" }).state;
    return state.problems.view.kind;
  });
  expect(kinds).toEqual(["error", "warning", "lint", "todo", null]);
});

test("the keys of the problems do nothing elsewhere", () => {
  const state = after(TWO, PROBLEMS);
  for (const keystroke of ["b", "w", "u"]) {
    expect(reduce(state, { kind: "key", keystroke })).toEqual({ state, effects: [] });
  }
});

test("enter asks for the file at its line, in the worktree that collie read; one without a line at its first", () => {
  const open = after(TWO, PROBLEMS, { kind: "key", keystroke: "p" }, { kind: "problem-pressed", key: "file\ta.rs" });
  const folded = open.problems.rows.map(({ kind }) => kind);
  expect(folded).toEqual(["file", "file", "problem", "file"]);
  const { key } = after(TWO, PROBLEMS).problems.rows.find((row) => row.kind === "problem" && row.problem === ERROR) ?? { key: "" };
  const picked = after(TWO, PROBLEMS, { kind: "key", keystroke: "p" }, { kind: "problem-pressed", key });
  expect(reduce(picked, { kind: "key", keystroke: "enter" }).effects).toEqual([{ kind: "edit", root: "/code/app", path: "a.rs", line: 5 }]);
});

test("the chosen row outlives an answer that puts others before it, and one without it leaves the nearest", () => {
  const { key } = after(PROBLEMS).problems.rows.find((row) => row.kind === "problem" && row.problem === ERROR) ?? { key: "" };
  const picked = after(TWO, PROBLEMS, { kind: "key", keystroke: "p" }, { kind: "problem-pressed", key });
  /** @param {import("../../mods/collie/core/protocol.js").Problem[]} items */
  const answered = (...items) =>
    reduce(picked, { kind: "reads", reads: { ...NOTHING_READ, problems: { kind: "ready", value: problems(items) } } }).state.problems;
  const more = answered(problem("0.rs", 1, { new: true }), ERROR);
  expect(more.rows[more.at]?.key).toBe(key);
  const { rows, at } = answered(problem("0.rs", 1));
  expect(rows[at]).toBeDefined();
});

test("a problem that goes and comes back is chosen by the next click, not opened", () => {
  const { key } = after(PROBLEMS).problems.rows.find((row) => row.kind === "problem" && row.problem === ERROR) ?? { key: "" };
  const pressed = /** @type {const} */ ({ kind: "problem-pressed", key });
  const empty = { ...PROBLEMS.reads, problems: /** @type {const} */ ({ kind: "ready", value: problems([]) }) };
  const back = after(TWO, PROBLEMS, ...keys("p"), pressed, { kind: "reads", reads: empty }, PROBLEMS);
  const opens = (/** @type {Message[]} */ ...messages) => then(back, ...messages).effects.some(({ kind }) => kind === "edit");
  expect([opens(pressed), opens(pressed, pressed)]).toEqual([false, true]);
});
