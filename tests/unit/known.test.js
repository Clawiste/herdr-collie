import { expect, test } from "bun:test";
import { KEPT_RECORDS, RunLog } from "../../mods/collie/core/records.js";
import { applyMessage } from "../../mods/collie/core/snapshot.js";
import { process } from "../support/samples.js";

const QUIET = { cursor: "c", reset: false, more: false };
const LEASE = { holder: "me", agent: null };

test("a message changes only what it names", () => {
  const first = applyMessage(null, { ...QUIET, reset: true, processes: [process("a-1"), process("b-2")], leases: [LEASE] });
  const next = applyMessage(first, { ...QUIET, processes: [process("c-3")], gone: ["a-1"], queue: [2] });
  expect([...next.processes.keys()]).toEqual(["b-2", "c-3"]);
  expect(next.leases).toEqual([LEASE]);
  expect(next.queue).toEqual([2]);
  expect([...first.processes.keys()]).toEqual(["a-1", "b-2"]);
});

test("a reset without processes means there are none", () => {
  const first = applyMessage(null, { ...QUIET, reset: true, processes: [process("a-1")], leases: [LEASE] });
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
