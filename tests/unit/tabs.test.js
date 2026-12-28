import { expect, test } from "bun:test";
import { leaseRow, waitingLines } from "../../mods/collie/core/dibs.js";
import { historyRows, pastRun } from "../../mods/collie/core/history.js";
import { noTargets, standing, targetRows } from "../../mods/collie/core/targets.js";
import { process, target } from "../support/samples.js";

const MINUTE = 60_000;
const HERE = { folder: "/code/app", root: "/code/app", repo: "/code/app/.git" };
const REPOS = new Map([
  ["/code/app", "/code/app/.git"],
  ["/code/fix", "/code/app/.git"],
  ["/code/shop", "/code/shop/.git"],
]);

/** @param {string} id @param {number} since @param {string} folder */
function past(id, since, folder = "/code/app") {
  return process(id, { state: "exited", code: 0, since, ended_at: since + 1, dir: folder, worktree: folder });
}

/** @param {ReturnType<typeof historyRows>} rows */
function named(rows) {
  return rows.map((row) => (row.kind === "section" ? row.section : row.run.id));
}

test("history has the newest run first in each section, this worktree's before the others", () => {
  const runs = [past("a-1", 1), past("b-2", 5, "/code/shop"), past("c-3", 3, "/code/fix"), past("d-4", 4), process("live-5")];
  expect(named(historyRows(runs, [], HERE, REPOS))).toEqual([
    "this worktree",
    "d-4",
    "a-1",
    "other worktrees",
    "c-3",
    "other projects",
    "b-2",
  ]);
});

test("with runs of this worktree only, history has no section names; a run in both answers is there once", () => {
  const run = past("a-1", 1);
  expect(named(historyRows([run], [run, past("b-2", 2)], HERE, REPOS))).toEqual(["b-2", "a-1"]);
});

/** @type {[string, Partial<import("../../mods/collie/core/protocol.js").Process>][]} */
const ENDS = [
  ["\u2713", { state: "exited", code: 0 }],
  ["\u2717 65", { state: "crashed", code: 65 }],
  ["\u2717 sig 9", { state: "crashed", signal: 9 }],
  ["\u23f1", { state: "timed-out" }],
  ["\u25a0", { state: "stopped" }],
];

test.each(ENDS)("a past run ends with %s, when and after how long", (text, ended) => {
  const run = process("a-1", { since: 0, ended_at: 72_000, ...ended });
  const { end, facts, note, here } = pastRun({ kind: "run", run, section: "this worktree" }, 72_000 + 4 * MINUTE);
  expect([end.text, facts, note, here]).toEqual([text, "4m ago \u00b7 1m12s", null, true]);
});

test("a past run says what it was narrowed to, and its folder when it is not of here", () => {
  const run = { ...past("a-1", 0, "/code/fix"), scope: /** @type {const} */ ("some-tests") };
  const row = pastRun({ kind: "run", run, section: "other worktrees" }, MINUTE);
  expect(row.note).toBe("(only)");
  expect(row.here).toBe(false);
  expect(row.facts).toEndWith(" \u00b7 fix");
  expect(pastRun({ kind: "run", run: { ...run, scope: "build-only" }, section: "this worktree" }, 0).note).toBe("(build only)");
});

test("targets that only build come last, in their own order", () => {
  const list = [target("gen", { kind: "build" }), target("web"), target("docs", { kind: "build" }), target("api")];
  expect(targetRows(list, new Map([["web-1", process("web-1")]])).map((row) => [row.target.name, row.text])).toEqual([
    ["web", "running"],
    ["api", "\u2013"],
    ["gen", "build"],
    ["docs", "build"],
  ]);
});

test("a target shows how its newest run stands", () => {
  const web = target("web");
  expect(standing(web, null).text).toBe("\u2013");
  expect(standing(target("gen", { kind: "build" }), null).text).toBe("build");
  expect(standing(web, process("web-1"))).toEqual({ text: "running", tone: "good" });
  expect(standing(web, process("web-1", { state: "building" }))).toEqual({ text: "building", tone: "busy" });
  expect(standing(web, process("web-1", { state: "crashed", code: 65, ended_at: 1 }))).toEqual({ text: "\u2717 65", tone: "bad" });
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

/** @param {Partial<import("../../mods/collie/core/snapshot.js").Snapshot>} different */
function snapshot(different) {
  return { processes: new Map(), leases: [], queue: [], builds: null, ...different };
}

/** @type {[string, Partial<import("../../mods/collie/core/protocol.js").Lease>, { title: string, facts: string }][]} */
const LEASES = [
  ["a port", { port: 8080, process: "web-1" }, { title: "port 8080", facts: "claude:12 (reviewer) \u00b7 web-1" }],
  ["a service", { resource: "postgres", service: {}, port: 5433 }, { title: "postgres :5433", facts: "claude:12 (reviewer)" }],
  [
    "a simulator",
    { resource: "simulator", simulator: { name: "collie-ios", udid: "U", device: "iPhone 17 Pro", runtime: "iOS 26.5" } },
    { title: "iPhone 17 Pro \u00b7 iOS 26.5", facts: "claude:12 (reviewer) \u00b7 collie-ios" },
  ],
  ["a device", { resource: "device", device: { name: "Test phone", udid: "D-1" } }, { title: "Test phone", facts: "claude:12 (reviewer)" }],
];

test.each(LEASES)("dibs on %s", (_what, different, row) => {
  expect(leaseRow(lease(different), snapshot({}))).toEqual(row);
});

test("a build slot is counted among the slots, not among all dibs", () => {
  const slot = lease({ id: 3, resource: "build", name: "ios" });
  const leases = [lease({ port: 8080 }), lease({ id: 2, resource: "build" }), slot];
  expect(leaseRow(slot, snapshot({ leases, builds: { cap: 3, remote: null, running: ["web", "ios"], short_of: null } }))).toEqual({
    title: "build slot 2 of 3",
    facts: "claude:12 (reviewer) \u00b7 ios",
  });
});

test("who waits for what, then the slots of the other machine", () => {
  const you = { holder: "herdr-collie", agent: null };
  const queue = [
    { ...you, resource: "build", process: "web-1", name: "ios" },
    { ...you, resource: "port", preferred: 3000 },
    { ...you, resource: "port" },
    { ...you, resource: "device", process: "ios-2", device: { name: "Test phone" } },
  ];
  const builds = { cap: 2, running: [], short_of: null };
  expect(waitingLines(snapshot({ queue, builds: { ...builds, remote: { host: "macmini", cap: 2, running: 1, queued: 3 } } }))).toEqual([
    "\u2026 you (web-1) waits for a build slot (ios)",
    "\u2026 you waits for port 3000",
    "\u2026 you waits for any port",
    "\u2026 you (ios-2) waits for Test phone",
    "\u21c4 macmini: 1 of 2 slots free, 3 queued",
  ]);
  expect(waitingLines(snapshot({ builds: { ...builds, remote: { host: "macmini", error: "no answer" } } }))).toEqual([
    "\u21c4 macmini: no answer",
  ]);
});
