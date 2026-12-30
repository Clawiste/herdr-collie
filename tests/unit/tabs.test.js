import { expect, test } from "bun:test";
import { dibName, releaseAlso, slotName, withDibs } from "../../mods/collie/core/dibs.js";
import { pastRun, pastRuns, recentFrom, recentRows } from "../../mods/collie/core/history.js";
import { lastRun, noTargets, standing, targetRows } from "../../mods/collie/core/targets.js";
import { process, target } from "../support/samples.js";

const MINUTE = 60_000;
const HERE = { folder: "/code/app", root: "/code/app", repo: "/code/app/.git" };
const REPOS = new Map([
  ["/code/app", "/code/app/.git"],
  ["/code/fix", "/code/app/.git"],
  ["/code/shop", "/code/shop/.git"],
]);

/** @param {string} id @param {number} ended_at @param {string} folder */
function past(id, ended_at, folder = "/code/app") {
  return process(id, { state: "exited", code: 0, since: ended_at - 1, ended_at, dir: folder, worktree: folder });
}

test("the ended runs of the repo stand together, the last ended first, those of another worktree with its branch or folder", () => {
  const long = { ...past("long-1", 9), since: 1, branch: "main" };
  const runs = [
    { ...past("short-2", 5), since: 4 },
    long,
    { ...past("fix-3", 7, "/code/fix"), branch: "fix/total" },
    { ...past("fix-6", 6, "/code/fix"), branch: null },
    past("shop-4", 8, "/code/shop"),
    process("live-5"),
  ];
  expect(pastRuns(runs, [], HERE, REPOS).map(({ run, elsewhere }) => [run.id, elsewhere])).toEqual([
    ["long-1", null],
    ["fix-3", "fix/total"],
    ["fix-6", "fix"],
    ["short-2", null],
  ]);
  expect(pastRuns([past("fix-3", 7, "/code/fix")], [], HERE, new Map())).toEqual([]);
  expect(pastRuns([], [{ ...past("fix-3", 7, "/code/fix"), repo: HERE.repo }], HERE, new Map())).toHaveLength(1);
});

test("an ended run of a worktree in the repo's own folder has its branch, whoever started it; one of a subfolder has none", () => {
  const nested = { ...past("bot-4", 4, "/code/app/.claude/worktrees/x"), branch: "bot/x" };
  const runs = [
    past("own-6", 6),
    { ...past("sub-5", 5), dir: "/code/app/crates/x" },
    { ...nested, holder: "claude:12" },
    { ...nested, id: "mine-3", ended_at: 3 },
    { ...past("fix-2", 2, "/code/fix"), branch: "fix/total" },
  ];
  const repos = new Map([...REPOS, ["/code/app/.claude/worktrees/x", "/code/app/.git"]]);
  expect(pastRuns(runs, [], HERE, repos).map(({ run, elsewhere }) => [run.id, elsewhere])).toEqual([
    ["own-6", null],
    ["sub-5", null],
    ["bot-4", "bot/x"],
    ["mine-3", "bot/x"],
    ["fix-2", "fix/total"],
  ]);
});

test("a run in both answers is there once, as the first one has it, and a live one never", () => {
  const run = past("a-1", 3);
  const runs = pastRuns([run, process("web-3")], [past("a-1", 1), past("b-2", 2), past("web-3", 9)], HERE, REPOS);
  expect(runs.map((each) => each.run)).toEqual([run, past("b-2", 2)]);
});

test("the ended runs get no row while there are none, one while they are folded, and no more than those shown while open", () => {
  const runs = pastRuns([past("a-1", 1), past("b-2", 2), past("c-3", 3)], [], HERE, REPOS);
  expect(recentRows([], { kind: "open", shown: 6 })).toEqual([]);
  expect(recentRows(runs, { kind: "folded" })).toEqual([{ kind: "recent-folded", last: { run: past("c-3", 3), elsewhere: null } }]);
  const kinds = (/** @type {number} */ shown) => recentRows(runs, { kind: "open", shown }).map((row) => ("run" in row ? row.run.id : row));
  expect(kinds(2)).toEqual([{ kind: "recent-open", hasMore: true }, "c-3", "b-2"]);
  expect(kinds(3)).toEqual([{ kind: "recent-open", hasMore: false }, "c-3", "b-2", "a-1"]);
});

test("only a saved open opens the ended runs; nothing saved or another word leaves them folded", () => {
  expect(recentFrom("open")).toEqual({ kind: "open", shown: 6 });
  for (const saved of ["folded", "history", "", null]) {
    expect(recentFrom(saved)).toEqual({ kind: "folded" });
  }
});

/** @type {[string, Partial<import("../../mods/collie/core/protocol.js").Process>][]} */
const ENDS = [
  ["\u2713", { state: "exited", code: 0 }],
  ["\u2717 65", { state: "crashed", code: 65 }],
  ["\u2717 sig 9", { state: "crashed", signal: 9 }],
  ["\u23f1", { state: "timed-out" }],
  ["\u25a0 stopped", { state: "stopped" }],
  ["\u2717 2 failed", { state: "crashed", code: 101, tests: { passed: 1, failed: 2, skipped: 0, duration_ms: 5 } }],
  ["\u23f1", { state: "timed-out", tests: { passed: 1, failed: 2, skipped: 0, duration_ms: 5 } }],
  ["\u2713 built", { state: "exited", code: 0, kind: "build" }],
  ["\u2713 built", { state: "exited", code: 0, scope: "build-only" }],
  ["\u2717 65", { state: "crashed", code: 65, kind: "build" }],
];

test.each(ENDS)("an ended run says %s, and when it ended", (text, ended) => {
  const run = process("a-1", { since: 0, ended_at: 72_000, ...ended });
  const { end, age, note } = pastRun(run, 72_000 + 4 * MINUTE);
  expect([end.text, age, note]).toEqual([text, "4m", null]);
});

test("an ended run of only some tests says so", () => {
  expect(pastRun({ ...past("a-1", 0), scope: "some-tests" }, MINUTE).note).toBe("(only)");
});

test("targets that only build come last, in their own order", () => {
  const list = [target("gen", { kind: "build" }), target("web"), target("docs", { kind: "build" }), target("api")];
  expect(targetRows(list, new Map([["web-1", process("web-1")]]), []).map((row) => [row.target.name, row.text])).toEqual([
    ["web", "running"],
    ["api", "\u2013"],
    ["gen", "build"],
    ["docs", "build"],
  ]);
});

test("pinned targets come first, in collie's order, also one that only builds", () => {
  const list = [
    target("web"),
    target("gen", { kind: "build", pinned: true }),
    target("docs", { kind: "build" }),
    target("api", { pinned: true }),
  ];
  const names = (/** @type {typeof list} */ targets) => targetRows(targets, new Map(), []).map((row) => row.target.name);
  expect(names(list)).toEqual(["gen", "api", "web", "docs"]);
  expect(names(list.map((each) => ({ ...each, pinned: false })))).toEqual(["web", "api", "gen", "docs"]);
});

test("a target shows how its newest run stands", () => {
  const web = target("web");
  expect(standing(web, null)).toBe("\u2013");
  expect(standing(target("gen", { kind: "build" }), null)).toBe("build");
  expect(standing(web, process("web-1"))).toBe("running");
  expect(standing(web, process("web-1", { state: "building" }))).toBe("building");
  expect(standing(web, process("web-1", { state: "crashed", code: 65, ended_at: 1 }))).toBe("\u2717 65");
});

const GEN = target("gen", { kind: "build" });
const FAILURES = { passed: 1, failed: 2, skipped: 0, duration_ms: 5 };

/** @type {[string, import("../../mods/collie/core/protocol.js").Target, Parameters<typeof process>[1] | null, ReturnType<typeof lastRun>][]} */
const LAST_RUNS = [
  ["none", target("web"), null, { facts: "never run", tone: "none" }],
  ["none of a build", GEN, null, { facts: "never run", tone: "none" }],
  ["a running one", target("web"), {}, { facts: "running \u00b7 12m", tone: "good" }],
  ["a building one", target("web"), { state: "building" }, { facts: "building \u00b7 12m", tone: "busy" }],
  ["a good one", target("web"), { state: "exited", code: 0, ended_at: 9 * MINUTE }, { facts: "\u2713 \u00b7 4m", tone: "good" }],
  ["a crash", target("web"), { state: "crashed", code: 65, ended_at: 9 * MINUTE }, { facts: "\u2717 65 \u00b7 4m", tone: "bad" }],
  ["a stopped one", target("web"), { state: "stopped", ended_at: 9 * MINUTE }, { facts: "\u25a0 \u00b7 4m", tone: "none" }],
  [
    "failed tests",
    target("web"),
    { state: "crashed", code: 1, ended_at: 9 * MINUTE, tests: FAILURES },
    { facts: "\u2717 2 failed \u00b7 4m", tone: "bad" },
  ],
  ["a good build", GEN, { state: "exited", code: 0, ended_at: 9 * MINUTE }, { facts: "\u2713 built \u00b7 4m", tone: "good" }],
  ["a failed build", GEN, { state: "crashed", code: 1, ended_at: 9 * MINUTE }, { facts: "\u2717 1 \u00b7 4m", tone: "bad" }],
];

test.each(LAST_RUNS)("the list of targets shows a target's last run: %s", (_what, of, different, shown) => {
  const run = different === null ? null : process("web-1", different);
  expect(lastRun({ target: of, run, text: standing(of, run) }, 13 * MINUTE)).toEqual(shown);
});

test("a target's last run comes from the history too, and only a history that was read says that it never ran", () => {
  const list = [target("web"), target("api")];
  const live = new Map([["web-3", process("web-3", { since: 5 * MINUTE })]]);
  /** @param {Parameters<typeof targetRows>[1]} processes @param {Parameters<typeof targetRows>[2]} history */
  const facts = (processes, history) => targetRows(list, processes, history).map((row) => lastRun(row, 9 * MINUTE).facts);
  expect(facts(new Map(), null)).toEqual(["", ""]);
  expect(facts(live, null)).toEqual(["running \u00b7 4m", ""]);
  expect(facts(new Map(), [past("web-1", 1), past("web-2", 2 * MINUTE)])).toEqual(["\u2713 \u00b7 7m", "never run"]);
  expect(facts(live, [past("web-1", 1)])).toEqual(["running \u00b7 4m", "never run"]);
});

test("no targets: a mistake in collie.toml, a Tuist file, or how to add one", () => {
  expect(noTargets("/code/app", "collie.toml: expected `=` at line 3", null)).toEqual({
    title: "collie.toml has a mistake",
    text: "collie.toml: expected `=` at line 3\nfix it; the pane picks it up",
    isError: true,
  });
  expect(noTargets("/code/app", null, "Project.swift").text).toBe("Project.swift found, run `tuist generate`");
  expect(noTargets("/code/app", null, null).title).toBe("No targets found in /code/app");
  expect(noTargets("/code/app", "permission denied", null)).toMatchObject({ text: "permission denied", isError: true });
});

/** @param {Partial<import("../../mods/collie/core/protocol.js").Lease>} different */
function lease(different) {
  return { id: 1, resource: "port", acquired_at: 0, holder: "claude:12", agent: "reviewer", ...different };
}

/** @param {string} device @param {string} [runtime] */
function simulator(device, runtime) {
  return { resource: "simulator", simulator: { name: "collie-ios", udid: "U", device, ...(runtime === undefined ? {} : { runtime }) } };
}

/** @type {[string, Partial<import("../../mods/collie/core/protocol.js").Lease>][]} */
const DIBS = [
  ["port 8080", { port: 8080 }],
  ["postgres :5433", { resource: "postgres", service: {}, port: 5433 }],
  ["iPhone 17 Pro \u00b7 26.5", simulator("iPhone 17 Pro", "iOS 26.5")],
  ["iPhone 17 Pro", simulator("iPhone 17 Pro")],
  ["Test phone", { resource: "device", device: { name: "Test phone", udid: "D-1" } }],
  ["build slot ios", { resource: "build", name: "ios" }],
];

test.each(DIBS)("the dib %s", (name, different) => {
  expect(dibName(lease(different))).toBe(name);
});

/**
 * What stands under the runs web-1 and ios-2, and after them.
 *
 * @param {Partial<import("../../mods/collie/core/snapshot.js").Snapshot>} snapshot
 * @param {number[]} web  The dibs of web-1.
 */
function held(snapshot, web = []) {
  /** @type {import("../../mods/collie/core/sections.js").RunningRow[]} */
  const runs = [process("web-1", { leases: web }), process("ios-2")].map((run) => ({ kind: "run", run, section: "yours" }));
  return withDibs(runs, { leases: [], queue: [], builds: null, ...snapshot }).map((row) => {
    switch (row.kind) {
      case "run":
        return row.run.id;
      case "section":
        return `# ${row.section}`;
      case "slot":
        return `${row.of} ${slotName(row)}`;
      case "dib":
        return `${row.of} ${dibName(row.lease)}`;
      case "loose-dib":
        return dibName(row.lease);
      case "note":
        return row.text;
      case "recent-folded":
      case "recent-run":
      case "recent-open":
        return row.kind;
    }
  });
}

test("a run has its build slot and the dibs that it lists itself under it; a dib that no live run lists comes after the runs", () => {
  const leases = [lease({ port: 8080 }), lease({ id: 2, port: 8081, process: "web-1" }), lease({ id: 3, port: 8082 })];
  const builds = { cap: 3, remote: null, running: ["api-9", "ios-2"], short_of: null };
  expect(held({ leases, builds }, [3, 1, 7])).toEqual([
    ...["web-1", "web-1 port 8082", "web-1 port 8080"],
    ...["ios-2", "ios-2 build slot 2 of 3"],
    ...["# held without a run", "port 8081"],
  ]);
  expect(held({ leases: leases.slice(0, 1), builds }, [1])).toEqual(["web-1", "web-1 port 8080", "ios-2", "ios-2 build slot 2 of 3"]);
});

test("who waits without a run, then the slots of the other machine; a run that waits says it itself", () => {
  const you = { holder: "herdr-collie", agent: null };
  const queue = [
    { ...you, resource: "build", process: "web-1", name: "ios" },
    { ...you, resource: "port", preferred: 3000 },
    { ...you, resource: "port" },
    { ...you, resource: "device", process: null, device: { name: "Test phone" } },
  ];
  const builds = { cap: 2, running: [], short_of: null };
  expect(held({ queue, builds: { ...builds, remote: { host: "macmini", cap: 2, running: 1, queued: 3 } } })).toEqual([
    ...["web-1", "ios-2", "# held without a run"],
    "\u2026 you waits for port 3000",
    "\u2026 you waits for any port",
    "\u2026 you waits for Test phone",
    "\u21c4 macmini: 1 of 2 slots free, 3 queued",
  ]);
  expect(held({ builds: { ...builds, remote: { host: "macmini", error: "no answer" } } }).at(-1)).toBe("\u21c4 macmini: no answer");
});

test("releasing a dib also stops the live run that lists it, and deletes the simulator or database that collie made", () => {
  const runs = [process("old-1", { leases: [1], ended_at: 5 }), process("web-2", { target: "web", leases: [1] })];
  expect(releaseAlso(lease({ port: 8080 }), runs)).toEqual({ stops: "web", deletes: null });
  expect(releaseAlso(lease({ id: 2, ...simulator("iPhone 17 Pro") }), runs)).toEqual({ stops: null, deletes: "simulator" });
  expect(releaseAlso(lease({ id: 3, resource: "postgres", service: {}, port: 5433 }), [])).toEqual({ stops: null, deletes: "database" });
});
