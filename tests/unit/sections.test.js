import { expect, test } from "bun:test";
import { ago } from "../../mods/collie/core/age.js";
import { repoOf } from "../../mods/collie/core/repos.js";
import { badge, progress, quiet, runningRows, tone, waiting, waits, who } from "../../mods/collie/core/sections.js";
import { process } from "../support/samples.js";

/** @typedef {import("../../mods/collie/core/protocol.js").Process} Process */

const HERE = { folder: "/code/app", root: "/code/app", repo: "/code/app/.git" };
const MINUTE = 60_000;

/** @param {Process[]} runs @param {[string, string | null][]} repos */
function listed(runs, repos = []) {
  return runningRows(runs, HERE, new Map(repos)).map((row) =>
    row.kind === "section" ? `# ${row.section}` : "run" in row ? row.run.id : row.kind,
  );
}

test("every live run is in its section, the oldest first, however collie sends them", () => {
  const runs = [
    process("other-9", { dir: "/code/shop", worktree: "/code/shop" }),
    process("fix-8", { dir: "/code/app.fix/web", worktree: "/code/app.fix" }),
    process("test-7", { agent: "reviewer" }),
    process("bot-6", { holder: "claude:1234", since: 5 }),
    process("web-5", { since: 20 }),
    process("sub-4", { dir: "/code/app/crates/x", since: 10 }),
    process("old-3", { ended_at: 9 }),
  ];
  const repos = /** @type {[string, string][]} */ ([
    ["/code/shop", "/code/shop/.git"],
    ["/code/app.fix", "/code/app/.git"],
  ]);
  const expected = [
    ...["# yours", "sub-4", "web-5", "# agents", "bot-6", "test-7"],
    ...["# other worktrees", "fix-8", "# other projects", "other-9"],
  ];
  expect(listed(runs, repos)).toEqual(expected);
  expect(listed([...runs].reverse(), repos)).toEqual(expected);
});

test("a run belongs to the worktree it ran in, not to the folder that this one lies in", () => {
  const nested = { dir: "/code/app/.claude/worktrees/x", worktree: "/code/app/.claude/worktrees/x" };
  const runs = [
    process("own-1"),
    process("sub-2", { dir: "/code/app/crates/x" }),
    process("mine-3", { ...nested, since: 3 }),
    process("bot-4", { ...nested, holder: "claude:12", since: 4 }),
    process("fix-5", { dir: "/code/fix", worktree: "/code/fix", since: 5 }),
  ];
  /** @type {[string, string][]} */
  const repos = [nested.worktree, "/code/fix"].map((worktree) => [worktree, HERE.repo]);
  expect(listed(runs, repos)).toEqual(["# yours", "own-1", "sub-2", "# other worktrees", "mine-3", "bot-4", "fix-5"]);
});

test("the repo that collie names for a run counts before the one that its folder has now", () => {
  const gone = { dir: "/code/gone", worktree: "/code/gone" };
  const runs = [process("ours-1", { ...gone, repo: HERE.repo }), process("theirs-2", { ...gone, repo: "/code/shop/.git" })];
  for (const now of [null, "/code/gone/.git", HERE.repo]) {
    expect(listed(runs, [["/code/gone", now]])).toEqual(["# other worktrees", "ours-1", "# other projects", "theirs-2"]);
  }
});

test("outside git a run in a folder of the panel's is yours", () => {
  const rows = runningRows(
    [process("sub-1", { dir: "/notes/site", worktree: "/notes/site" }), process("b-2")],
    { folder: "/notes", root: "/notes", repo: "/notes" },
    new Map(),
  );
  expect(rows.map((row) => "section" in row && row.section)).toEqual(["yours", "yours", "other projects", "other projects"]);
});

test("the sections have names only when there is more than yours", () => {
  expect(listed([process("a-1"), process("b-2")])).toEqual(["a-1", "b-2"]);
  expect(listed([process("a-1", { agent: "x" })])).toEqual(["# agents", "a-1"]);
  expect(listed([])).toEqual([]);
});

test("a folder that only starts like the panel's is another one, also before its repo is known", () => {
  const run = process("a-1", { dir: "/code/app2", worktree: "/code/app2" });
  expect(listed([run], [["/code/app2", null]])).toEqual(["# other projects", "a-1"]);
});

test("with no folder known, no run is yours or an agent's by its folder", () => {
  const rows = runningRows(
    [process("a-1"), process("b-2", { agent: "x" })],
    { folder: "", root: "", repo: "" },
    new Map([["/code/app", null]]),
  );
  expect(rows.map((row) => "section" in row && row.section)).toEqual(["other projects", "other projects", "other projects"]);
});

/** @type {[string, string | null, string][]} */
const REPOS = [
  ["a main checkout", null, "/code/app/.git"],
  ["a worktree", "gitdir: /code/shop/.git/worktrees/fix\n", "/code/shop/.git"],
  ["a worktree with a relative path", "gitdir: ../shop/.git/worktrees/fix\n", "/code/shop/.git"],
  ["a submodule", "gitdir: ../.git/modules/app\n", "/code/.git/modules/app"],
  ["a file that says something else", "hello", "/code/app/.git"],
];

test.each(REPOS)("the repo of %s", (_name, pointer, repo) => {
  expect(repoOf("/code/app", pointer)).toBe(repo);
});

/** @type {[string, Partial<Process>][]} */
const BADGES = [
  ["running", {}],
  ["running :8080", { port: 8080 }],
  ["running :8080 iPhone 17", { port: 8080, simulator: { name: "iPhone 17" } }],
  ["running Test phone", { device: { name: "Test phone", udid: "U" } }],
  ["crashed (101)", { state: "crashed", code: 101 }],
  ["exited (0)", { state: "exited", code: 0 }],
  ["crashed (sig 11)", { state: "crashed", signal: 11 }],
  ["building \u2192 macmini", { state: "building", remote: { name: "macmini", id: null } }],
  ["building @macmini", { state: "building", remote: { name: "macmini", id: "x-1" } }],
  ["building \u00b7 waiting for a lock", { state: "building", blocked: true }],
];

test.each(BADGES)("the badge %p", (text, different) => {
  expect(badge(process("a-1", different))).toBe(text);
});

test("each state has its colour", () => {
  const states = /** @type {const} */ (["queued", "building", "running", "exited", "crashed", "timed-out", "stopped"]);
  expect(states.map((state) => tone(process("a-1", { state })))).toEqual(["busy", "busy", "good", "none", "bad", "bad", "none"]);
});

/** @type {[import("../../mods/collie/core/protocol.js").Progress | null, ReturnType<typeof progress>][]} */
const PROGRESSES = [
  [null, null],
  [{ done: 4 }, null],
  [
    { done: 31, total: 124, unit: "crates" },
    { text: "31/124 crates", share: 0.25 },
  ],
  [
    { done: 31, total: null, unit: "crates" },
    { text: "31 crates", share: null },
  ],
  [
    { done: 210, total: 323, unit: "steps", estimated: true },
    { text: "~210/323 steps", share: null },
  ],
  [
    { done: 400, total: 323, unit: "steps", estimated: true },
    { text: "400 steps", share: null },
  ],
  [
    { done: 210, total: 323, unit: "steps", estimated: true, targets: { started: 2, total: 4 } },
    { text: "target 2/4 \u00b7 ~210/323 steps", share: null },
  ],
  [
    { done: 838, total: 867, unit: "crates", estimated: false, targets: null },
    { text: "838/867 crates", share: 838 / 867 },
  ],
];

test.each(PROGRESSES)("the progress of %j", (made, expected) => {
  expect(progress(process("a-1", { state: "building", progress: made }))).toEqual(expected);
});

test("quiet is said of a run that should print, after five minutes", () => {
  const build = process("a-1", { state: "building", since: 0, output_at: MINUTE });
  expect(quiet(build, 6 * MINUTE - 1)).toBeNull();
  expect(quiet(build, 13 * MINUTE)).toBe("quiet 12m");
  expect(quiet(process("a-1", { kind: "test", since: 0 }), 5 * MINUTE)).toBe("quiet 5m");
  expect(quiet(process("a-1", { kind: "server", since: 0 }), 60 * MINUTE)).toBeNull();
});

test("who holds a run", () => {
  expect(who(process("a-1"))).toBe("you");
  expect(who(process("a-1", { holder: "claude:12", agent: "reviewer" }))).toBe("claude:12 (reviewer)");
  expect(who(process("a-1", { holder: "terminal" }))).toBe("terminal");
});

/** @type {[string | null, Partial<Process>, Partial<import("../../mods/collie/core/snapshot.js").Snapshot>][]} */
const WAITS = [
  [null, {}, {}],
  ["queued for a build slot", { awaits_slot: true }, {}],
  ["queued for a build slot (2 of 2 busy)", { awaits_slot: true }, { builds: { cap: 2, running: ["a", "b"], short_of: null } }],
  [
    "queued for a build slot (1 of 2 busy, machine short of memory)",
    { awaits_slot: true },
    { builds: { cap: 2, running: ["a"], short_of: "memory" } },
  ],
  [
    "queued for a build slot (2 of 2 busy; macmini: 1 of 2 slots free, 3 queued)",
    { awaits_slot: true },
    { builds: { cap: 2, running: ["a", "b"], short_of: null, remote: { host: "macmini", cap: 2, running: 1, queued: 3 } } },
  ],
  ["moving to macmini", { remote: { name: "macmini", id: null } }, {}],
  ["queued for a build slot on macmini", { awaits_slot: true, remote: { name: "macmini", id: "x-1" } }, {}],
  [
    "queued for iPhone behind claude:12",
    { state: "queued", device: { name: "iPhone", udid: "U" } },
    { leases: [{ id: 1, resource: "device", acquired_at: 0, holder: "claude:12", agent: null, device: { name: "iPhone", udid: "U" } }] },
  ],
  ["queued for iPhone", { state: "queued", device: { name: "iPhone", udid: "U" } }, {}],
];

test.each(WAITS)("what a run waits for: %p", (text, different, snapshot) => {
  expect(waiting(process("a-1", different), { processes: new Map(), leases: [], queue: [], builds: null, ...snapshot })).toBe(text);
});

/** @type {[string | null, Partial<Process>][]} */
const SHORT_WAITS = [
  [null, {}],
  [null, { state: "queued" }],
  ["waits for a build slot", { state: "queued", awaits_slot: true }],
  ["waits for a build slot on macmini", { awaits_slot: true, remote: { name: "macmini", id: "x-1" } }],
  ["waits for a lock", { state: "building", blocked: true }],
  ["waits for iPhone", { state: "queued", device: { name: "iPhone", udid: "U" } }],
  [null, { device: { name: "iPhone", udid: "U" } }],
];

test.each(SHORT_WAITS)("what a run's row says it waits for: %p", (text, different) => {
  expect(waits(process("a-1", different))).toBe(text);
});

test("an age moves in steps of ten seconds, then of a minute", () => {
  const ages = [0, 9999, 10_000, 59_999, MINUTE, 12 * MINUTE + 59_000, 185 * MINUTE, (9 * 24 + 20) * 60 * MINUTE];
  expect(ages.map(ago)).toEqual(["0s", "0s", "10s", "50s", "1m", "12m", "3h5m", "9d20h"]);
});
