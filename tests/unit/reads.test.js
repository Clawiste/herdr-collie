import { expect, test } from "bun:test";
import { valueOf } from "../../mods/collie/core/loaded.js";
import { Reads } from "../../mods/collie/flows/reads.js";
import { choice, process, target } from "../support/samples.js";

const WEB = target("web");
const QUIET = { cursor: "c1", more: false, reset: false };

/** @typedef {Parameters<Parameters<Reads["send"]>[0]>[2]} Settle */

/** Reads whose questions wait for the test's answers. */
function asking() {
  const reads = new Reads();
  /** @type {{ method: string, cwd: string, settle: Settle }[]} */
  const asked = [];
  const send = (at = 0) => {
    reads.send(
      (method, { cwd }, settle) => {
        asked.push({ method, cwd, settle });
      },
      () => undefined,
      at,
    );
  };
  return { reads, asked, send };
}

/** @param {{ settle: Settle }[]} asked @param {Parameters<Settle>[0]} answer */
function answer(asked, answer) {
  asked.at(-1)?.settle(answer);
}

test("panels on one folder share one question, and another folder has its own", () => {
  const { reads, asked, send } = asking();
  reads.want("/code/app", "targets", 1);
  reads.want("/code/app", "targets", 1);
  reads.want("/code/fix", "targets", 1);
  send();
  send();
  expect(asked.map(({ method, cwd }) => `${method} ${cwd}`)).toEqual(["targets /code/app", "targets /code/fix"]);
});

test("what is wanted while an answer is on its way is asked once more after it", () => {
  const { reads, asked, send } = asking();
  reads.want("/code/app", "targets", 1);
  send();
  reads.want("/code/app", "targets", 2);
  send();
  expect(asked).toHaveLength(1);
  answer(asked, { ok: true, value: { targets: [WEB] } });
  send();
  expect(asked).toHaveLength(2);
  expect(reads.of("/code/app").targets).toEqual({ kind: "loading", last: [WEB] });
});

test("a refusal keeps what was read before; a lost connection counts as not asked", () => {
  const { reads, asked, send } = asking();
  reads.want("/code/app", "targets", 1);
  send();
  answer(asked, { ok: true, value: { targets: [WEB] } });
  reads.want("/code/app", "targets", 2);
  send();
  answer(asked, { ok: false, error: { code: "config", message: "collie.toml: no" } });
  expect(reads.of("/code/app").targets).toEqual({ kind: "failed", last: [WEB], error: "collie.toml: no" });
  reads.want("/code/app", "targets", 3);
  send();
  answer(asked, { ok: false, error: { code: "closed", message: "" } });
  expect(reads.of("/code/app").targets.kind).toBe("failed");
  send();
  expect(asked).toHaveLength(4);
});

test("a run that starts or ends in a folder reads its targets again, any other change does not", () => {
  const { reads, asked, send } = asking();
  reads.want("/code/app/server", "targets", 1);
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

test("history is read again once collie forgot a run, but only where it was looked at", () => {
  const { reads, asked, send } = asking();
  reads.want("/code/app", "history", 1);
  reads.want("/code/fix", "targets", 1);
  send();
  for (const { settle } of asked) {
    settle({ ok: true, value: { runs: [], targets: [] } });
  }
  reads.heed(new Map(), { ...QUIET, gone: ["web-1"] }, 2);
  send();
  expect(asked.slice(2).map(({ method, cwd }) => `${method} ${cwd}`)).toEqual(["history /code/app"]);
});

test("a stored simulator changes only its target, and a folder without a panel is forgotten", () => {
  const { reads, asked, send } = asking();
  reads.want("/code/app", "targets", 1);
  send();
  answer(asked, { ok: true, value: { targets: [WEB, target("ios", { sim: null })] } });
  const sim = choice({ device: "x" });
  reads.choose("/code/app", target("ios"), sim, 2);
  expect(reads.of("/code/app").targets).toMatchObject({ value: [WEB, { name: "ios", sim }] });
  send(3);
  expect(asked.length).toBe(1);
  reads.keep(new Set());
  expect(reads.of("/code/app").targets.kind).toBe("idle");
});

test("what changed before a question was sent does not ask it again; what changed after it does", () => {
  const { reads, asked, send } = asking();
  reads.want("/code/app", "targets", 1);
  send(5);
  answer(asked, { ok: true, value: { targets: [WEB] } });
  reads.want("/code/app", "targets", 3);
  send(6);
  expect(asked.length).toBe(1);
  reads.want("/code/app", "targets", 7);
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
    reads.want("/code/app", "targets", 1);
    send(1);
    answer(asked, { ok: true, value: { targets: [target("ios", { sim: null })] } });
    reads.want("/code/app", "targets", 2);
    send(2);
    const sim = choice({ device: "x" });
    reads.choose("/code/app", target("ios"), sim, 3);
    answer(asked, late);
    const { targets } = reads.of("/code/app");
    expect(targets.kind).toBe(/** @type {any} */ (kind));
    expect(valueOf(targets)).toEqual([target("ios", { sim })]);
    send(4);
    expect(asked.length).toBe(3);
  },
);
