import { expect, test } from "bun:test";
import { columnsFrom, filterOf, metadata } from "../../mods/collie/core/log-view.js";

/** @typedef {import("../../mods/collie/core/log-view.js").LogView} LogView */
/** @typedef {import("../../mods/collie/core/protocol.js").LogRecord} LogRecord */

/** @param {Partial<LogView>} different @returns {LogView} */
function view(different) {
  return { filter: "", search: "", level: null, source: null, expanded: { kind: "all" }, marks: [], cleared: 0, columns: [], ...different };
}

/** @type {LogRecord[]} */
const RECORDS = [
  { process: "a-1", ts: 0, line: "Compiling cart", source: "build", level: "info" },
  { process: "a-1", ts: 1, line: "GET /cart 200" },
  { process: "a-1", ts: 2, line: "POST /cart/checkout 500", level: "error", source: "stderr" },
  { process: "a-1", ts: 3, line: "slow query on cart", level: "warn" },
  { process: "a-1", ts: 4, line: "pool size 5", level: "debug" },
  { process: "a-1", ts: 5, line: "\u017dLU\u0164OU\u010cK\u00dd k\u016f\u0148 \u72ac", level: "debug" },
];

/** @type {[string, Partial<LogView>, number[]][]} */
const FILTERS = [
  ["nothing", {}, [0, 1, 2, 3, 4, 5]],
  ["a word, whatever its case", { filter: "CART" }, [0, 1, 2, 3]],
  ["words, as one text", { filter: "  slow   query " }, [3]],
  ["words in another order", { filter: "query slow" }, []],
  ["a level: that one and worse", { filter: "level=warn" }, [2, 3]],
  ["a level and a word", { filter: "level=info cart" }, [0, 1, 2, 3]],
  ["the last of two levels", { filter: "level=error level=debug pool" }, [4]],
  ["an unknown level, which counts for nothing", { filter: "level=loud pool" }, [4]],
  ["a source", { filter: "source=build" }, [0]],
  ["a source that lines without one have", { filter: "source=stdout cart" }, [1, 3]],
  ["an unknown source", { filter: "source=disk pool" }, [4]],
  ["a level chip", { level: "warn" }, [2, 3]],
  ["a source chip", { source: "stderr" }, [2]],
  ["a chip and typed words: both hold", { level: "warn", filter: "level=debug cart" }, [2, 3]],
  ["two sources that exclude each other", { source: "stderr", filter: "source=build" }, []],
  ["accents and signs, whatever their case", { filter: "\u017elu\u0165ou\u010dk\u00fd k\u016f\u0148 \u72ac" }, [5]],
];

test.each(FILTERS)("the filter keeps what matches %s", (_name, different, kept) => {
  const { takes, matches } = filterOf(view(different));
  expect(RECORDS.filter((record) => takes(record) && matches(record.line)).map(({ ts }) => ts)).toEqual(kept);
});

test("the metadata of a record, in the panel's own order", () => {
  const record = /** @type {const} */ ({
    process: "a-1",
    ts: new Date(2026, 0, 2, 9, 35, 27, 12).getTime(),
    line: "",
    level: "error",
    source: "stderr",
  });
  expect(metadata(record, ["time", "level", "source", "pid"], 48213)).toBe("09:35:27.012 \u00b7 E \u00b7 err \u00b7 pid 48213");
  expect(metadata({ process: "a-1", ts: 0, line: "" }, ["level", "source", "pid"], null)).toBe("I \u00b7 out \u00b7 pid -");
});

test("stored columns come back; what is no list of columns does not", () => {
  expect(columnsFrom('["pid","time"]')).toEqual(["time", "pid"]);
  expect(columnsFrom("[]")).toEqual([]);
  for (const bad of [null, "", "{", '"time"', '["time","size"]', "[1]"]) {
    expect(columnsFrom(bad)).toEqual(["time", "level", "source"]);
  }
});
