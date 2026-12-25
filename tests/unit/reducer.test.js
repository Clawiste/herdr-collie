import { expect, test } from "bun:test";
import { FOLLOWING } from "../../mods/collie/core/log-rows.js";
import { initialState, reduce } from "../../mods/collie/state/reducer.js";
import { process } from "../support/samples.js";

/** @typedef {import("../../mods/collie/state/reducer.js").PanelState} PanelState */
/** @typedef {import("../../mods/collie/state/reducer.js").Message} Message */

const HERE = { root: "/code/app", repo: "/code/app/.git" };
const HELD = /** @type {const} */ ({ kind: "held", cursor: 3, top: { record: 1, part: 0 } });

/** @param {import("../../mods/collie/core/protocol.js").Process[]} runs @returns {Message} */
function news(...runs) {
  return newsAt(1, ...runs);
}

/** @param {number} completeAt @param {import("../../mods/collie/core/protocol.js").Process[]} runs @returns {Extract<Message, { kind: "processes" }>} */
function newsAt(completeAt, ...runs) {
  return { kind: "processes", processes: new Map(runs.map((run) => [run.id, run])), completeAt };
}

/** @param {Message[]} messages @returns {PanelState} */
function after(...messages) {
  return messages.reduce((state, message) => reduce(state, message).state, initialState(HERE, 0));
}

const TWO = news(process("a-1", { since: 1 }), process("b-2", { since: 2 }));

test("the first run is chosen by itself, once", () => {
  const { state, effects } = reduce(initialState(HERE, 0), TWO);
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
const REOPENED = reduce(initialState(HERE, 100), newsAt(50, process("a-1", { since: 1 }), process("b-2", { since: 2 }))).state;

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
  const opened = reduce(initialState(HERE, 100), newsAt(100, process("a-1", { since: 1 }), process("b-2", { since: 2 }))).state;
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

test("a key that means nothing changes nothing", () => {
  const state = after(TWO);
  for (const keystroke of ["x", "toString", "cmd-j"]) {
    expect(reduce(state, { kind: "key", keystroke })).toEqual({ state, effects: [] });
  }
});

test("the repo of a worktree is read once, and only for a run outside the panel's own", () => {
  const away = process("c-3", { dir: "/code/fix/web", worktree: "/code/fix" });
  const first = reduce(initialState(HERE, 0), news(process("a-1"), away));
  expect(first.effects.filter(({ kind }) => kind === "read-repo")).toEqual([{ kind: "read-repo", worktree: "/code/fix" }]);
  const again = reduce(first.state, news(process("a-1"), away, process("d-4", { dir: "/code/fix", worktree: "/code/fix" })));
  expect(again.effects).toEqual([]);
  expect(again.state.rows).toContainEqual({ kind: "section", section: "other projects" });
  const known = reduce(again.state, { kind: "repo", worktree: "/code/fix", repo: "/code/app/.git" }).state;
  expect(known.rows).toContainEqual({ kind: "section", section: "other worktrees" });
  expect(known.rows).not.toContainEqual({ kind: "section", section: "other projects" });
});
