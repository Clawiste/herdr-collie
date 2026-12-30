import { expect, test } from "bun:test";
import {
  beginning,
  belongs,
  called,
  choiceFor,
  choicesIn,
  ending,
  errandIn,
  meant,
  pickRows,
  usual,
  withChoice,
} from "../../mods/collie/core/errand.js";
import { carryOut, release } from "../../mods/collie/flows/errand.js";
import { process, target } from "../support/samples.js";

/** @typedef {import("../../mods/collie/core/errand.js").Known} Known */

const PLACE = { folder: "/code/app", root: "/code/app", repo: "/code/app/.git" };
const WEB = { name: "web", dir: "/code/app" };
const TARGETS = [target("web"), target("unit", { kind: "test" }), target("lint", { kind: "task" })];
const ENDED = { state: /** @type {const} */ ("exited"), code: 0, ended_at: 200_000 };

/** @param {Partial<Known>} different @returns {Known} */
function knowing(different = {}) {
  return { place: PLACE, remembered: null, targets: TARGETS, runs: [], ...different };
}

/** @param {string} folder @param {string} name @param {string} [dir] */
function choice(folder, name, dir = "/code/app") {
  return { machine: null, folder, target: { name, dir } };
}

/** @param {"run" | "test" | "stop"} does @param {Partial<Known>} different */
function chosen(does, different) {
  return usual(does, knowing(different))?.name ?? null;
}

test("a target remembered for the folder goes before a later run", () => {
  const runs = [process("lint-2", { since: 90_000 })];
  expect(chosen("run", { runs })).toBe("lint");
  expect(chosen("run", { runs, remembered: WEB })).toBe("web");
  expect(chosen("stop", { runs: [...runs, process("web-1")], remembered: WEB })).toBe("web");
  expect(chosen("stop", { runs: [...runs, process("web-1", ENDED)], remembered: WEB })).toBe("lint");
});

test("a remembered target that is gone, from collie and from its past, leaves it to the last run", () => {
  const remembered = { name: "old", dir: "/code/app" };
  expect(chosen("run", { runs: [process("lint-2")], remembered })).toBe("lint");
  expect(chosen("run", { remembered })).toBeNull();
});

test("a remembered name that only collie exec ran, or that the folder no longer has, cannot be started again", () => {
  const remembered = { name: "dev", dir: "/code/app" };
  const last = process("lint-2", { since: 1, ...ENDED });
  expect(chosen("run", { runs: [process("dev-3", { kind: "exec", since: 3 }), last], remembered })).toBe("lint");
  expect(chosen("run", { runs: [process("dev-3", { since: 3, ...ENDED }), last], remembered })).toBe("lint");
  expect(chosen("run", { runs: [process("dev-3", { since: 3, ...ENDED }), last] })).toBe("lint");
  expect(chosen("stop", { runs: [process("dev-3", { kind: "exec", since: 3 }), last], remembered })).toBe("dev");
});

test("a run of a subfolder that collie did not look into still counts", () => {
  const runs = [process("api-3", { since: 3, dir: "/code/app/api", ...ENDED }), process("lint-2", { since: 2, ...ENDED })];
  expect(chosen("run", { runs })).toBe("api");
  expect(chosen("run", { runs, targets: [...TARGETS, target("serve", { dir: "/code/app/api" })] })).toBe("lint");
});

test("the last run is the newest of the folder, not of the machine, and never one of collie exec", () => {
  const runs = [
    process("web-1", { since: 1, ...ENDED }),
    process("lint-2", { since: 2, ...ENDED }),
    process("api-3", { since: 3, dir: "/code/other", worktree: "/code/other" }),
    process("cargo test-4", { since: 4, kind: "exec" }),
  ];
  expect(chosen("run", { runs })).toBe("lint");
  expect(chosen("run", { runs: [...runs].reverse() })).toBe("lint");
});

test("no key takes a newer run of a worktree inside the folder", () => {
  const nested = { dir: "/code/app/.claude/worktrees/fix", worktree: "/code/app/.claude/worktrees/fix" };
  const runs = [
    process("web-1", { since: 1 }),
    process("unit-2", { since: 2, kind: "test", ...ENDED }),
    process("dev-3", { since: 3, ...nested }),
    process("check-4", { since: 4, kind: "test", ...nested }),
  ];
  expect(["run", "test", "stop"].map((does) => chosen(/** @type {"run" | "test" | "stop"} */ (does), { runs }))).toEqual([
    "unit",
    "unit",
    "web",
  ]);
  expect(chosen("stop", { runs: runs.slice(1) })).toBeNull();
  const place = { ...PLACE, folder: nested.dir, root: nested.dir };
  expect(chosen("stop", { runs, place })).toBe("check");
});

test("in a subfolder, the worktree's own run in a folder beside it does not count, one above it does", () => {
  const place = { ...PLACE, folder: "/code/app/web" };
  const runs = [process("web-1", { since: 1 }), process("api-2", { since: 2, dir: "/code/app/api" })];
  expect(chosen("stop", { runs, place })).toBe("web");
});

test("outside git, a run in a folder below counts, though collie names that folder as its worktree", () => {
  const place = { folder: "/code/app", root: "/code/app", repo: "/code/app" };
  const runs = [process("api-1", { dir: "/code/app/api", worktree: "/code/app/api" })];
  expect(chosen("run", { runs, place })).toBe("api");
  expect(chosen("stop", { runs, place })).toBe("api");
});

test("stop takes the last one that still runs, and one of collie exec too", () => {
  expect(chosen("stop", { runs: [process("web-1"), process("lint-2", { since: 90_000, ...ENDED })] })).toBe("web");
  expect(chosen("stop", { runs: [process("cargo test-4", { kind: "exec" })] })).toBe("cargo test");
  expect(chosen("stop", { runs: [process("lint-2", ENDED)] })).toBeNull();
});

test("the tests key takes only test targets: the remembered one, else the one that ran last", () => {
  const runs = [process("unit-1", { kind: "test", since: 1, ...ENDED }), process("web-9", { since: 9 })];
  expect(chosen("test", { runs })).toBe("unit");
  expect(chosen("test", { runs, remembered: WEB })).toBe("unit");
  expect(chosen("test", { remembered: { name: "unit", dir: "/code/app" } })).toBe("unit");
  expect(chosen("test", { runs: [process("web-9")] })).toBeNull();
});

test("the first pin goes before the last run and after the remembered target; the tests key takes the first pinned tests, and stop no pin", () => {
  const targets = [
    target("web", { pinned: false }),
    target("lint", { kind: "task", pinned: true }),
    target("api", { pinned: true }),
    target("unit", { kind: "test", pinned: true }),
  ];
  const runs = [process("web-9", { since: 9 }), process("e2e-3", { kind: "test", since: 8 })];
  expect(chosen("run", { targets })).toBe("lint");
  expect(chosen("run", { targets, runs })).toBe("lint");
  expect(chosen("run", { targets, runs, remembered: WEB })).toBe("web");
  expect(chosen("test", { targets, runs })).toBe("unit");
  expect(chosen("test", { targets, runs, remembered: WEB })).toBe("unit");
  expect(chosen("test", { targets: targets.slice(0, 3), runs: [] })).toBeNull();
  expect(chosen("stop", { targets, runs })).toBe("web");
  expect(chosen("stop", { targets })).toBeNull();
});

test("the first pin brings its own newest run along", () => {
  const targets = [target("web"), target("lint", { kind: "task", pinned: true })];
  const runs = [process("lint-1", { since: 1, ...ENDED }), process("lint-2", { since: 2 }), process("web-9", { since: 9 })];
  expect(usual("run", knowing({ targets, runs }))).toMatchObject({ name: "lint", run: { id: "lint-2" } });
});

test("what is selected counts, but the tests key passes over anything that is no test", () => {
  const web = usual("run", knowing({ remembered: WEB }));
  const unit = usual("run", knowing({ remembered: { name: "unit", dir: "/code/app" } }));
  expect(meant("run", web)).toBe(web);
  expect(meant("stop", web)).toBe(web);
  expect(meant("test", web)).toBeNull();
  expect(meant("test", unit)).toBe(unit);
  expect(meant("test", null)).toBeNull();
});

test("a subfolder goes by the nearest folder above it whose target is its own too", () => {
  const place = { folder: "/code/app/web/src", root: "/code/app", repo: "/code/app/.git" };
  const top = choice("/code/app", "all");
  const near = choice("/code/app/web", "web", "/code/app/web");
  const beside = choice("/code/app", "api", "/code/app/api");
  expect(choiceFor([top, near], null, place)).toEqual(near.target);
  expect(choiceFor([top], null, place)).toEqual(top.target);
  expect(choiceFor([beside], null, place)).toBeNull();
  expect(choiceFor([choice("/code", "outside", "/code")], null, place)).toBeNull();
  expect(choiceFor([{ ...top, machine: "mini" }], null, place)).toBeNull();
  expect(choiceFor([choice("/code/app/web/src", "own", "/code/app/api"), near], null, place)?.name).toBe("own");
});

test("a new choice replaces its folder's own; the same one changes nothing", () => {
  const web = choice("/code/app", "web");
  const other = choice("/code/other", "api", "/code/other");
  const unit = choice("/code/app", "unit");
  const choices = [other, web];
  expect(withChoice(choices, choice("/code/app", "web"))).toBe(choices);
  expect(withChoice(choices, unit)).toEqual([unit, other]);
  expect(withChoice(choices, { ...unit, machine: "mini" })).toHaveLength(3);
});

test("a hundred folders are remembered, and the oldest goes", () => {
  /** @type {readonly import("../../mods/collie/core/errand.js").Choice[]} */
  let choices = [];
  for (let at = 0; at < 101; at += 1) {
    choices = withChoice(choices, choice(`/code/${String(at)}`, "web"));
  }
  expect(choices).toHaveLength(100);
  expect(choices.at(-1)?.folder).toBe("/code/1");
  const again = withChoice(choices, choice("/code/1", "web"));
  expect(again.at(0)?.folder).toBe("/code/1");
  expect(again).toHaveLength(100);
  expect(withChoice(again, choice("/code/1", "web"))).toBe(again);
});

test("stored choices of another shape are passed over", () => {
  const web = choice("/code/app", "web");
  expect(choicesIn([web, null, 3, { folder: "/code/app" }, { folder: "/code/app", target: { name: "web" } }])).toEqual([web]);
  expect(choicesIn(null)).toEqual([]);
  expect(choicesIn("web")).toEqual([]);
});

test("a target belongs to a folder that it is in, below or above of, in one worktree", () => {
  const place = { folder: "/code/app/web", root: "/code/app", repo: "/code/app/.git" };
  expect(["/code/app/web", "/code/app/web/src", "/code/app"].map((dir) => belongs(dir, place))).toEqual([true, true, true]);
  expect(["/code/app/api", "/code", "/code/app/webs"].map((dir) => belongs(dir, place))).toEqual([false, false, false]);
});

test("the list names what a target is, its folder when it is another one, and its last run; for tests only tests", () => {
  const targets = [...TARGETS, target("api", { dir: "/code/app/api" })];
  const place = { folder: "/code/app/web", root: "/code/app", repo: "/code/app/.git" };
  const rows = pickRows("run", knowing({ targets, runs: [process("lint-1", { kind: "task", ...ENDED })], place: PLACE }));
  expect(rows.map(({ name }) => name).sort()).toEqual(["api", "lint", "unit", "web"]);
  expect(rows.find(({ name }) => name === "web")?.facts).toBe("server");
  expect(pickRows("run", knowing({ targets, place })).find(({ name }) => name === "api")?.facts).toBe("api \u00b7 server");
  expect(pickRows("test", knowing()).map(({ name }) => name)).toEqual(["unit"]);
});

test("a message names a target's folder only when the person is elsewhere", () => {
  expect(called(WEB, PLACE)).toBe("web");
  expect(called(WEB, { ...PLACE, folder: "/code/app/src" })).toBe("web");
  expect(called({ name: "api", dir: "/code/app/server" }, PLACE)).toBe("api in server");
  expect(called({ name: "api", dir: "/code/other" }, PLACE)).toBe("api in other");
});

test("a run of the panel's own holder stops at once; anyone else's asks first", () => {
  const from = { machine: null, place: PLACE, now: 60_000 + 4 * 60_000 };
  /** @param {Parameters<typeof process>[1]} different */
  const end = (different) => {
    const subject = usual("stop", knowing({ runs: [process("web-1", different)] }));
    return subject === null ? null : ending(subject, from);
  };
  const then = { does: "end", machine: null, place: PLACE, run: { id: "web-1", name: "web", dir: "/code/app" } };
  expect(end({})).toEqual(/** @type {any} */ ({ ok: true, value: then }));
  const asks = end({ holder: "claude:12", agent: "reviewer" });
  expect(asks).toMatchObject({ ok: true, value: { does: "ask", title: "Stop web?", then } });
  expect(JSON.stringify(asks)).toContain("has been running it for 4 minutes");
});

test("a start never takes a held target by itself, and what is not live does not stop", () => {
  const subject = usual("run", knowing({ remembered: WEB }));
  if (subject === null) {
    throw new Error("Nothing was chosen.");
  }
  expect(beginning(subject, { machine: null, place: PLACE })).toEqual({
    ok: true,
    value: { does: "start", machine: null, place: PLACE, start: WEB, take: false },
  });
  expect(ending(subject, { machine: null, place: PLACE, now: 0 })).toEqual({ ok: false, error: "web is not running" });
});

test("a run whose name starts with a dash is stopped, not read as an option", async () => {
  /** @type {string[][]} */
  const sent = [];
  const host = /** @type {import("../../mods/collie/flows/host.js").ErrandHost} */ (
    /** @type {unknown} */ ({
      exec: (/** @type {string} */ _program, /** @type {string[]} */ args) => {
        sent.push(args.slice(args.indexOf("collie")));
        return Promise.resolve({ kind: "exited", code: 0, stdout: "{}", stderr: "" });
      },
      notify: () => undefined,
      began: () => undefined,
    })
  );
  const by = {};
  await carryOut(host, { does: "end", machine: null, place: PLACE, run: { id: "-x", name: "-x", dir: "/code/app" } }, by);
  release(by);
  expect(sent).toEqual([["collie", "--json", "stop", "--", "-x"]]);
});

test("only what a key hands on is an errand", () => {
  expect(errandIn({ does: "run", overlay: "o1" })).toMatchObject({ does: "run" });
  expect(errandIn({ cwd: "/code/app" })).toBeNull();
  expect(errandIn({ does: "dance" })).toBeNull();
  expect(errandIn(null)).toBeNull();
});
