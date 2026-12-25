import { expect, test } from "bun:test";
import { KEPT_RECORDS, RunLog } from "../../mods/collie/core/records.js";
import { applyMessage } from "../../mods/collie/core/snapshot.js";
import { process } from "../support/samples.js";

const QUIET = { cursor: "c", reset: false, more: false };
const LEASE = { id: 1, resource: "port", port: 3000, holder: "me", agent: null, acquired_at: 0 };
const WAITER = { resource: "build", holder: "me", agent: null };

test("a message changes only what it names", () => {
  const first = applyMessage(null, { ...QUIET, reset: true, processes: [process("a-1"), process("b-2")], leases: [LEASE] });
  const next = applyMessage(first, { ...QUIET, processes: [process("c-3")], gone: ["a-1"], queue: [WAITER] });
  expect([...next.processes.keys()]).toEqual(["b-2", "c-3"]);
  expect(next.leases).toEqual([LEASE]);
  expect(next.queue).toEqual([WAITER]);
  expect([...first.processes.keys()]).toEqual(["a-1", "b-2"]);
});

test("a reset without processes means there are none", () => {
  const first = applyMessage(null, { ...QUIET, reset: true, processes: [process("a-1")], leases: [LEASE] });
  expect(applyMessage(first, { ...QUIET, reset: true })).toEqual({ processes: new Map(), leases: [], queue: [], builds: null });
});

test("a message that brings only log lines leaves what is known as it was", () => {
  const first = applyMessage(null, { ...QUIET, reset: true, processes: [process("a-1")] });
  expect(applyMessage(first, { ...QUIET, records: [{ process: "a-1", ts: 1, line: "GET /" }] })).toBe(first);
});

test("a run's log keeps its newest records, in order", () => {
  const log = new RunLog();
  for (let index = 0; index < KEPT_RECORDS + 3; index += 1) {
    log.append({ process: "a-1", ts: index, line: String(index) });
  }
  expect(log.added).toBe(KEPT_RECORDS + 3);
  expect(log.records().map(({ ts }) => ts)).toEqual(Array.from({ length: KEPT_RECORDS }, (_, index) => index + 3));
});
