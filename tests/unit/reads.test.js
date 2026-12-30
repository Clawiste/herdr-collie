import { expect, test } from "bun:test";
import { valueOf } from "../../mods/collie/core/loaded.js";
import { Reads } from "../../mods/collie/flows/reads.js";
import { choice, problems, process, target } from "../support/samples.js";

const WEB = target("web");
const QUIET = { cursor: "c1", more: false, reset: false };

/** @typedef {Parameters<Parameters<Reads["send"]>[0]>[2]} Settle */

/** Reads whose questions wait for the test's answers. */
function asking() {
  const reads = new Reads();
  /** @type {{ method: string, cwd: string, rescan?: true, settle: Settle }[]} */
  const asked = [];
  const send = (at = 0, checkedAt = Infinity) =>
    reads.send(
      (method, params, settle) => {
        asked.push({ method, ...params, settle });
      },
      () => undefined,
      at,
      checkedAt,
    );
  return { reads, asked, send };
}

/** @param {{ settle: Settle }[]} asked @param {Parameters<Settle>[0]} answer */
function answer(asked, answer) {
  asked.at(-1)?.settle(answer);
}

test("panels on one folder share one question, and another folder has its own", () => {
  const { reads, asked, send } = asking();
  reads.want("/code/app", "targets", 1, "panel");
  reads.want("/code/app", "targets", 1, "panel");
  reads.want("/code/fix", "targets", 1, "panel");
  send();
  send();
  expect(asked.map(({ method, cwd }) => `${method} ${cwd}`)).toEqual(["targets /code/app", "targets /code/fix"]);
});

test("what is wanted while an answer is on its way is asked once more after it", () => {
  const { reads, asked, send } = asking();
  reads.want("/code/app", "targets", 1, "panel");
  send();
  reads.want("/code/app", "targets", 2, "panel");
  send();
  expect(asked).toHaveLength(1);
  answer(asked, { ok: true, value: { targets: [WEB] } });
  send();
  expect(asked).toHaveLength(2);
  expect(reads.of("/code/app").targets).toEqual({ kind: "loading", last: [WEB] });
});

test("a refusal keeps what was read before; a lost connection counts as not asked", () => {
  const { reads, asked, send } = asking();
  reads.want("/code/app", "targets", 1, "panel");
  send();
  answer(asked, { ok: true, value: { targets: [WEB] } });
  reads.want("/code/app", "targets", 2, "panel");
  send();
  answer(asked, { ok: false, error: { code: "config", message: "collie.toml: no" } });
  expect(reads.of("/code/app").targets).toEqual({ kind: "failed", last: [WEB], error: "collie.toml: no" });
  reads.want("/code/app", "targets", 3, "panel");
  send();
  answer(asked, { ok: false, error: { code: "closed", message: "" } });
  expect(reads.of("/code/app").targets.kind).toBe("failed");
  send();
  expect(asked).toHaveLength(4);
});

test("a run that starts or ends in a folder reads its targets again, any other change does not", () => {
  const { reads, asked, send } = asking();
  reads.want("/code/app/server", "targets", 1, "panel");
  send();
  answer(asked, { ok: true, value: { targets: [WEB] } });
  const run = process("web-1");
  const known = new Map([[run.id, run]]);
  reads.heed(known, { ...QUIET, processes: [{ ...run, output_at: 5 }] }, 2);
  reads.heed(known, { ...QUIET, processes: [process("api-2", { dir: "/code/shop", worktree: "/code/shop" })] }, 2);
  send();
  expect(asked).toHaveLength(1);
  reads.heed(known, { ...QUIET, processes: [{ ...run, state: "exited", ended_at: 5 }] }, 3);
  send();
  expect(asked.map(({ method }) => method)).toEqual(["targets", "targets"]);
});

test("the stop of a run, which collie only names as gone, reads its folder's targets again; one that had ended before does not", () => {
  const { reads, asked, send } = asking();
  reads.want("/code/app", "targets", 1, "panel");
  reads.want("/code/shop", "targets", 1, "panel");
  send();
  for (const { settle } of asked) {
    settle({ ok: true, value: { targets: [WEB] } });
  }
  const live = process("web-1");
  const ended = process("api-2", { dir: "/code/shop", worktree: "/code/shop", state: "exited", ended_at: 5 });
  const known = new Map([live, ended].map((run) => [run.id, run]));
  reads.heed(known, { ...QUIET, gone: [live.id, ended.id] }, 2);
  send(2);
  expect(asked.slice(2).map(({ method, cwd }) => `${method} ${cwd}`)).toEqual(["targets /code/app"]);
});

test("outside a repo, a run in a folder below the panel's one reads its targets and problems again", () => {
  const { reads, asked, send } = asking();
  reads.want("/tmp/plain", "targets", 1, "panel");
  reads.want("/tmp/plain", "problems", 1, "panel");
  send();
  asked[0]?.settle({ ok: true, value: { targets: [WEB] } });
  asked[1]?.settle({ ok: true, value: problems([]) });
  const run = process("sub-1", { dir: "/tmp/plain/sub", worktree: "/tmp/plain/sub" });
  const beside = process("other-2", { dir: "/tmp/plainer", worktree: "/tmp/plainer", state: "exited", ended_at: 5 });
  reads.heed(new Map([[beside.id, { ...beside, ended_at: null }]]), { ...QUIET, processes: [beside] }, 2);
  send(2);
  expect(asked).toHaveLength(2);
  reads.heed(new Map([[run.id, run]]), { ...QUIET, processes: [{ ...run, state: "exited", ended_at: 5 }] }, 3);
  send(3);
  expect(asked.slice(2)).toMatchObject([
    { method: "targets", cwd: "/tmp/plain" },
    { method: "problems", cwd: "/tmp/plain", rescan: true },
  ]);
});

test("what the panel wants stays back until collie is known to have run since; what the person wants goes at once", () => {
  const { reads, asked, send } = asking();
  reads.want("/code/app", "targets", 5, "panel");
  reads.want("/code/app", "history", 7, "panel");
  expect(send(8, 4)).toBe(7);
  expect(asked).toEqual([]);
  expect(send(8, 5)).toBe(7);
  expect(asked.map(({ method }) => method)).toEqual(["targets"]);
  reads.want("/code/app", "history", 9, "person");
  expect(send(9, 5)).toBe(0);
  expect(asked.map(({ method }) => method)).toEqual(["targets", "history"]);
});

test("a read of the person's that the connection cut off is asked again only as one of the panel's", () => {
  const { reads, asked, send } = asking();
  reads.want("/code/app", "targets", 5, "person");
  expect(send(5, 0)).toBe(0);
  answer(asked, { ok: false, error: { code: "closed", message: "" } });
  expect(send(6, 0)).toBe(5);
  expect(asked).toHaveLength(1);
  send(7, 7);
  expect(asked).toHaveLength(2);
});

test("history is read again once collie forgot a run, but only where it was looked at", () => {
  const { reads, asked, send } = asking();
  reads.want("/code/app", "history", 1, "panel");
  reads.want("/code/fix", "targets", 1, "panel");
  send();
  for (const { settle } of asked) {
    settle({ ok: true, value: { runs: [], targets: [] } });
  }
  reads.heed(new Map(), { ...QUIET, gone: ["web-1"] }, 2);
  send();
  expect(asked.slice(2).map(({ method, cwd }) => `${method} ${cwd}`)).toEqual(["history /code/app"]);
});

test("a stored simulator or pin changes only its target, and a folder without a panel is forgotten", () => {
  const { reads, asked, send } = asking();
  reads.want("/code/app", "targets", 1, "panel");
  send();
  answer(asked, { ok: true, value: { targets: [WEB, target("ios", { sim: null })] } });
  const sim = choice({ device: "x" });
  reads.choose("/code/app", target("ios"), { sim }, 2);
  expect(reads.of("/code/app").targets).toMatchObject({ value: [WEB, { name: "ios", sim }] });
  reads.choose("/code/app", target("ios"), { pinned: true }, 2);
  expect(reads.of("/code/app").targets).toEqual({ kind: "ready", value: [WEB, target("ios", { sim, pinned: true })] });
  send(3);
  expect(asked.length).toBe(1);
  reads.keep(new Set(), 0);
  expect(reads.of("/code/app").targets.kind).toBe("idle");
});

test("a folder that a panel comes back to keeps its answers and is not asked about, and only the last ten such folders do", () => {
  const { reads, asked, send } = asking();
  const folders = Array.from({ length: 12 }, (_, at) => `/code/${String(at)}`);
  for (const folder of folders) {
    reads.want(folder, "targets", 1, "panel");
    send(1);
    answer(asked, { ok: true, value: { targets: [WEB] } });
    reads.keep(new Set([folder]), 10);
  }
  expect(folders.filter((folder) => reads.of(folder).targets.kind === "idle")).toEqual(["/code/0"]);
  reads.want("/code/11", "targets", 2, "panel");
  reads.keep(new Set(), 10);
  send(2);
  expect(asked.length).toBe(12);
  expect(reads.of("/code/11").targets).toEqual({ kind: "ready", value: [WEB] });
});

test("what changed before a question was sent does not ask it again; what changed after it does", () => {
  const { reads, asked, send } = asking();
  reads.want("/code/app", "targets", 1, "panel");
  send(5);
  answer(asked, { ok: true, value: { targets: [WEB] } });
  reads.want("/code/app", "targets", 3, "panel");
  send(6);
  expect(asked.length).toBe(1);
  reads.want("/code/app", "targets", 7, "panel");
  send(7);
  expect(asked.length).toBe(2);
});

/** @type {[string, Parameters<Settle>[0], string][]} */
const LATE_ANSWERS = [
  ["an older answer", { ok: true, value: { targets: [target("ios", { sim: null })] } }, "ready"],
  ["a refusal", { ok: false, error: { code: "error", message: "busy" } }, "failed"],
  ["a lost connection", { ok: false, error: { code: "closed", message: "closed" } }, "ready"],
];

test.each(LATE_ANSWERS)(
  "a simulator stored while the targets are read again outlives %s, and they are asked once more",
  (_, late, kind) => {
    const { reads, asked, send } = asking();
    reads.want("/code/app", "targets", 1, "panel");
    send(1);
    answer(asked, { ok: true, value: { targets: [target("ios", { sim: null })] } });
    reads.want("/code/app", "targets", 2, "panel");
    send(2);
    const sim = choice({ device: "x" });
    reads.choose("/code/app", target("ios"), { sim }, 3);
    answer(asked, late);
    const { targets } = reads.of("/code/app");
    expect(targets.kind).toBe(/** @type {any} */ (kind));
    expect(valueOf(targets)).toEqual([target("ios", { sim })]);
    send(4);
    expect(asked.length).toBe(3);
  },
);

/** A folder whose problems were read at 1. */
function readOnce() {
  const { asked, send, reads } = asking();
  reads.want("/code/app", "problems", 1, "panel");
  send(1);
  answer(asked, { ok: true, value: problems([]) });
  asked.length = 0;
  return { asked, send, reads };
}

test("runs here that end together read the problems once, todos included", () => {
  const { reads, asked, send } = readOnce();
  const runs = [process("web-1"), process("api-2")];
  const known = new Map(runs.map((run) => [run.id, run]));
  const ended = runs.map((run) => ({ ...run, state: /** @type {const} */ ("exited"), ended_at: 5 }));
  reads.heed(known, { ...QUIET, processes: ended }, 2);
  reads.heed(known, { ...QUIET, processes: ended }, 3);
  send(3);
  expect(asked).toMatchObject([{ method: "problems", cwd: "/code/app", rescan: true }]);
});

test("a run that starts, one elsewhere and one that is no target leave the problems as they are", () => {
  const { reads, asked, send } = readOnce();
  const done = { state: /** @type {const} */ ("exited"), ended_at: 5 };
  const elsewhere = process("x-2", { ...done, dir: "/code/fix", worktree: "/code/fix" });
  const processes = [process("web-1"), elsewhere, process("x-3", { ...done, kind: "exec" })];
  reads.heed(new Map(), { ...QUIET, processes }, 2);
  send(2);
  expect(asked).toEqual([]);
});

test("the end of a run does not read problems that nobody asked for", () => {
  const { reads, asked, send } = asking();
  reads.want("/code/app", "targets", 1, "panel");
  send(1);
  reads.heed(new Map(), { ...QUIET, processes: [process("web-1", { state: "exited", ended_at: 5 })] }, 2);
  send(2);
  expect(asked.map(({ method }) => method)).toEqual(["targets"]);
});

/** @type {["want" | "rescan", "want" | "rescan"][]} */
const ORDERS = [
  ["want", "rescan"],
  ["rescan", "want"],
];

test.each(ORDERS)("a %s and a %s at one moment are one scan", (...order) => {
  const { reads, asked, send } = readOnce();
  for (const each of order) {
    if (each === "rescan") {
      reads.rescan("/code/app", 2, "panel");
    } else {
      reads.want("/code/app", "problems", 2, "panel");
    }
  }
  send(2);
  answer(asked, { ok: true, value: problems([]) });
  send(3);
  expect(asked.map(({ rescan }) => rescan)).toEqual([true]);
});

test("a scan that is wanted at the moment of a read is not lost", () => {
  const { reads, asked, send } = readOnce();
  reads.want("/code/app", "problems", 2, "panel");
  send(2);
  reads.rescan("/code/app", 2, "panel");
  answer(asked, { ok: true, value: problems([]) });
  send(2);
  expect(asked.map(({ rescan }) => rescan)).toEqual([undefined, true]);
});

test("a scan that the connection cut off is asked again as a scan, and the read after it is a plain one", () => {
  const { reads, asked, send } = readOnce();
  reads.rescan("/code/app", 2, "panel");
  send(2);
  answer(asked, { ok: false, error: { code: "closed", message: "" } });
  expect(reads.of("/code/app").problems.kind).toBe("ready");
  send(3);
  answer(asked, { ok: true, value: problems([]) });
  reads.want("/code/app", "problems", 4, "panel");
  send(4);
  expect(asked.map(({ rescan }) => rescan)).toEqual([true, true, undefined]);
});
