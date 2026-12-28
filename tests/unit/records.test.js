import { expect, test } from "bun:test";
import { KEPT_RECORDS, RunLog } from "../../mods/collie/core/records.js";

/** @param {RunLog} log @param {number} first @param {number} end */
function append(log, first, end) {
  for (let number = first; number < end; number += 1) {
    log.append({ process: "web-1", ts: number, line: `line ${String(number)}` });
  }
}

/** @param {RunLog} log */
const lines = (log) => log.records().map(({ line }) => line);

test("a log cut back to a place goes on from there, with the same numbers", () => {
  const log = new RunLog();
  append(log, 0, 8);
  const back = log.upTo(5);
  expect(lines(back)).toEqual(["line 0", "line 1", "line 2", "line 3", "line 4"]);
  append(back, 5, 9);
  expect(back.at(8)?.line).toBe("line 8");
  expect(lines(back)).toHaveLength(9);
  expect(lines(log)).toHaveLength(8);
});

test("a full log cut back does not show the later lines that took the places of its oldest ones", () => {
  const log = new RunLog();
  append(log, 0, KEPT_RECORDS + 10);
  const back = log.upTo(KEPT_RECORDS + 4);
  expect(back.at(9)).toBeUndefined();
  expect(lines(back)[0]).toBe("line 10");
  expect(lines(back).at(-1)).toBe(`line ${String(KEPT_RECORDS + 3)}`);
  append(back, KEPT_RECORDS + 4, KEPT_RECORDS + 20);
  expect(lines(back)).toHaveLength(KEPT_RECORDS);
  expect(lines(back)[0]).toBe("line 20");
});
