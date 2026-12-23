import { expect, test } from "bun:test";
import { KEPT_RECORDS, RunLog } from "../../mods/collie/core/records.js";
import { applyMessage } from "../../mods/collie/core/snapshot.js";

const QUIET = { cursor: "c", reset: false, more: false };

test("a message changes only what it names", () => {
  const first = applyMessage(null, { ...QUIET, reset: true, processes: [{ id: "a-1" }, { id: "b-2" }], leases: [1] });
  const next = applyMessage(first, { ...QUIET, processes: [{ id: "c-3" }], gone: ["a-1"], queue: [2] });
  expect([...next.processes.keys()]).toEqual(["b-2", "c-3"]);
  expect(next.leases).toEqual([1]);
  expect(next.queue).toEqual([2]);
  expect([...first.processes.keys()]).toEqual(["a-1", "b-2"]);
});

test("a reset without processes means there are none", () => {
  const first = applyMessage(null, { ...QUIET, reset: true, processes: [{ id: "a-1" }], leases: [1] });
  expect(applyMessage(first, { ...QUIET, reset: true })).toEqual({ processes: new Map(), leases: [], queue: [], builds: null });
});

test("a run's log keeps its newest records, in order", () => {
  const log = new RunLog();
  for (let index = 0; index < KEPT_RECORDS + 3; index += 1) {
    log.append({ process: "a-1", ts: index, line: String(index) });
  }
  expect(log.added).toBe(KEPT_RECORDS + 3);
  expect(log.records().map(({ ts }) => ts)).toEqual(Array.from({ length: KEPT_RECORDS }, (_, index) => index + 3));
});
