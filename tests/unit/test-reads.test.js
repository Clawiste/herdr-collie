import { expect, test } from "bun:test";
import { TestReads, testsKey } from "../../mods/collie/flows/test-reads.js";
import { process, result } from "../support/samples.js";

/** @typedef {Parameters<Parameters<TestReads["send"]>[0]>[2]} Settle */
/** @typedef {import("../../mods/collie/flows/test-reads.js").TestsOf} TestsOf */

/** @type {TestsOf} */
const UNIT = { kind: "target", name: "unit", dir: "/code/app" };
/** @type {TestsOf} */
const RUN = { kind: "run", id: "unit-1" };
const FIRST = { sep: "::", tests: [result("a", "failed")] };
const QUIET = { cursor: "c1", more: false, reset: false };
const LIVE = process("unit-1", { kind: "test" });
const BEFORE = new Map([[LIVE.id, LIVE]]);

/** Reads whose questions wait for the test's answers. */
function asking() {
  const reads = new TestReads();
  /** @type {{ params: Record<string, unknown>, settle: Settle }[]} */
  const asked = [];
  let changes = 0;
  return {
    reads,
    asked,
    changes: () => changes,
    /** @param {number} at */
    send: (at, checkedAt = Infinity) =>
      reads.send(
        (_method, params, settle) => {
          asked.push({ params, settle });
        },
        () => {
          changes += 1;
        },
        at,
        checkedAt,
      ),
    /** @param {TestsOf} of */
    of: (of) => reads.results.get(testsKey(of)),
  };
}

test("a target is asked by its name and folder, a run by its id, each once however many panels show it", () => {
  const { reads, asked, send } = asking();
  reads.show([UNIT, RUN, UNIT], 1);
  send(1);
  send(2);
  expect(asked.map(({ params }) => params)).toEqual([{ target: "unit", cwd: "/code/app" }, { process: "unit-1" }]);
});

test("a run of the target that ends has the target read again; its start, its lines and other runs do not", () => {
  const { reads, asked, send, of } = asking();
  reads.show([UNIT, RUN], 1);
  send(1);
  for (const { settle } of asked) {
    settle({ ok: true, value: FIRST });
  }
  reads.heed(new Map(), { ...QUIET, processes: [LIVE] }, 2);
  reads.heed(BEFORE, { ...QUIET, processes: [{ ...LIVE, output_at: 9 }] }, 3);
  reads.heed(new Map(), { ...QUIET, processes: [process("e2e-1", { ended_at: 9 })] }, 4);
  send(5);
  expect(asked).toHaveLength(2);
  reads.heed(BEFORE, { ...QUIET, processes: [{ ...LIVE, state: "exited", ended_at: 9 }] }, 6);
  send(6);
  expect(asked.slice(2).map(({ params }) => params)).toEqual([{ target: "unit", cwd: "/code/app" }]);
  expect(of(UNIT)).toEqual({ kind: "loading", last: FIRST });
  const known = new Map([[LIVE.id, { ...LIVE, ended_at: 9 }]]);
  asked[2]?.settle({ ok: true, value: FIRST });
  reads.heed(known, { ...QUIET, processes: [{ ...LIVE, ended_at: 9, output_at: 10 }] }, 7);
  send(7);
  expect(asked).toHaveLength(3);
});

test("an answer for what no panel shows any more changes nothing, also when it is shown again meanwhile", () => {
  const { reads, asked, send, of, changes } = asking();
  reads.show([RUN], 1);
  send(1);
  reads.show([], 2);
  expect(of(RUN)).toBeUndefined();
  const before = changes();
  asked[0]?.settle({ ok: true, value: FIRST });
  expect(of(RUN)).toBeUndefined();
  expect(changes()).toBe(before);
  reads.show([RUN], 3);
  send(3);
  asked[0]?.settle({ ok: true, value: FIRST });
  expect(of(RUN)).toEqual({ kind: "loading", last: null });
  asked[1]?.settle({ ok: true, value: FIRST });
  expect(of(RUN)).toEqual({ kind: "ready", value: FIRST });
});

test("the results of as many targets as asked for stay when no panel shows them any more, the last ones", () => {
  const { reads, asked, send, of } = asking();
  const all = ["a", "b", "c"].map((name) => /** @type {TestsOf} */ ({ kind: "target", name, dir: "/code/app" }));
  for (const [at, target] of all.entries()) {
    reads.show([target], at + 1, 2);
    send(at + 1);
    asked[at]?.settle({ ok: true, value: FIRST });
  }
  reads.show([], 4, 2);
  expect(all.map((target) => of(target)?.kind)).toEqual([undefined, "ready", "ready"]);
  reads.show([], 5);
  expect(all.map((target) => of(target)?.kind)).toEqual([undefined, undefined, undefined]);
});

test("tests that collie never ran are an answer; a refusal keeps the old results until they are shown again", () => {
  const { reads, asked, send, of } = asking();
  reads.show([UNIT], 1);
  send(1);
  asked[0]?.settle({ ok: false, error: { code: "not_found", message: "no results" } });
  expect(of(UNIT)).toEqual({ kind: "ready", value: null });
  reads.wantAll(2, "panel");
  send(2);
  asked[1]?.settle({ ok: true, value: FIRST });
  reads.wantAll(3, "panel");
  send(3);
  asked[2]?.settle({ ok: false, error: { code: "internal", message: "the database is locked" } });
  expect(of(UNIT)).toEqual({ kind: "failed", last: FIRST, error: "the database is locked" });
  send(4);
  expect(asked).toHaveLength(3);
  reads.show([UNIT], 5);
  send(5);
  expect(asked).toHaveLength(4);
});

test("a connection that ends in the middle of a read counts as not asked, and the old results stay", () => {
  const { reads, asked, send, of } = asking();
  reads.show([UNIT, RUN], 1);
  send(1);
  asked[0]?.settle({ ok: true, value: FIRST });
  reads.wantAll(2, "panel");
  send(2);
  for (const { settle } of asked.slice(1)) {
    settle({ ok: false, error: { code: "closed", message: "" } });
  }
  expect(of(UNIT)).toEqual({ kind: "ready", value: FIRST });
  expect(of(RUN)).toEqual({ kind: "idle" });
  send(3);
  expect(asked.slice(3).map(({ params }) => params)).toEqual([{ target: "unit", cwd: "/code/app" }, { process: "unit-1" }]);
});

test('tests that a panel shows wait until collie is known to run; the person\'s "look again" does not', () => {
  const { reads, asked, send } = asking();
  reads.show([UNIT], 5);
  expect(send(6, 4)).toBe(5);
  expect(asked).toEqual([]);
  expect(send(6, 6)).toBe(0);
  asked[0]?.settle({ ok: true, value: FIRST });
  reads.wantAll(8, "panel");
  expect(send(8, 6)).toBe(8);
  reads.wantAll(9, "person");
  expect(send(9, 6)).toBe(0);
  expect(asked).toHaveLength(2);
});

test("the results of an ended run are read once, unless that failed", () => {
  const { reads, asked, send } = asking();
  reads.show([RUN], 1);
  send(1);
  asked[0]?.settle({ ok: false, error: { code: "timeout", message: "collie took too long" } });
  reads.wantAll(2, "panel");
  send(2);
  expect(asked).toHaveLength(2);
  asked[1]?.settle({ ok: true, value: FIRST });
  reads.wantAll(3, "panel");
  reads.show([RUN], 4);
  send(4);
  expect(asked).toHaveLength(2);
});
