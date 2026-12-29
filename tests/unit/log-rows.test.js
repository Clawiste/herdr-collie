import { expect, test } from "bun:test";
import { FOLLOWING, LogRows, wrap } from "../../mods/collie/core/log-rows.js";
import { KEPT_RECORDS, RunLog } from "../../mods/collie/core/records.js";

const PAGE = 10;

/** Every line and nothing but the lines. @type {import("../../mods/collie/core/log-view.js").LogView} */
const PLAIN = { filter: "", search: "", level: null, source: null, expanded: { kind: "all" }, marks: [], cleared: 0, columns: [] };

/** @param {RunLog} log @param {number} columns @param {Partial<typeof PLAIN>} different */
function rowsOf(log, columns, different = {}) {
  return new LogRows(log, columns, { ...PLAIN, ...different }, 48213);
}

/** What is on a row. @param {LogRows} rows @param {number} index */
function shown(rows, index) {
  const row = rows.at(index);
  if (row?.kind === "metadata") {
    return rows.metadata(row.of);
  }
  return row?.kind === "mark" ? `mark ${String(row.ts)}` : row?.text;
}

/** @param {string[]} lines @param {number} from  The time of the first one. */
function logOf(lines, from = 0) {
  const log = new RunLog();
  add(log, lines, from);
  return log;
}

/** @param {RunLog} log @param {string[]} lines @param {number} from */
function add(log, lines, from) {
  lines.forEach((line, index) => {
    log.append({ process: "a-1", ts: from + index, line });
  });
}

/** @param {number} count @param {number} from */
function numbered(count, from = 0) {
  return Array.from({ length: count }, (_, index) => `line ${String(from + index)}`);
}

/** @param {LogRows} rows */
function texts(rows) {
  return Array.from({ length: rows.count }, (_, index) => shown(rows, index));
}

/** @param {number} record @param {number | null} cursor @returns {import("../../mods/collie/core/log-rows.js").LogPlace} */
function held(record, cursor, part = 0) {
  return { kind: "held", cursor, top: { record, part } };
}

/** @param {number} cursor @returns {import("../../mods/collie/core/log-rows.js").LogPlace} */
function following(cursor) {
  return { kind: "following", cursor };
}

/** @type {[string, string, number, string[]][]} */
const WRAPPED = [
  ["an empty line", "", 4, [""]],
  ["a line that just fits", "abcd", 4, ["abcd"]],
  ["a longer one", "codebases", 4, ["code", "base", "s"]],
  ["accents", "\u017elu\u0165ou\u010dk\u00fd", 4, ["\u017elu\u0165", "ou\u010dk", "\u00fd"]],
  ["accents of their own", "e\u0301e\u0301e\u0301", 2, ["e\u0301e\u0301", "e\u0301"]],
  ["wide signs", "\u72ac\u72ac\u72ac", 5, ["\u72ac\u72ac", "\u72ac"]],
  ["emoji", "\u{1f415}\u{1f415}\u{1f415}", 4, ["\u{1f415}\u{1f415}", "\u{1f415}"]],
  ["a joined emoji", "\u{1f468}\u200d\u{1f469}ab", 3, ["\u{1f468}\u200d\u{1f469}a", "b"]],
];

test.each(WRAPPED)("wrapping keeps every character: %s", (_name, text, columns, lines) => {
  expect(wrap(text, columns, false)).toEqual(lines);
  expect(wrap(text, columns, /^[ -~]*$/.test(text))).toEqual(lines);
  expect(lines.join("")).toBe(text);
});

test("a record has a row for each of its lines, each with its own part, and without control characters", () => {
  const rows = rowsOf(logOf(["one\ntwo", "\tthree\u001b", "0123456789ab"]), 10);
  expect(texts(rows)).toEqual(["one", "two", "    three", "0123456789", "ab"]);
  expect(all(rows).map(placeOf)).toEqual(["0:0", "0:1", "1:0", "2:0", "2:1"]);
});

test("a colour code is removed whole", () => {
  const rows = rowsOf(logOf(["\u001b[31mFAILED\u001b[0m", "\u001b[1;38;5;9m2 errors\u001b[m[0]"]), 80);
  expect(texts(rows)).toEqual(["FAILED", "2 errors[0]"]);
});

test("any other terminal control sequence is removed whole", () => {
  const rows = rowsOf(logOf(["\u001b[2K\u001b[1G[3/4] built", "\u001b[?25l50 %\u001b[?25h", "\u001b[1 q100 %\u001b[K"]), 80);
  expect(texts(rows)).toEqual(["[3/4] built", "50 %", "100 %"]);
});

test("rows are added and dropped step by step, and end as if made at once", () => {
  const log = logOf(numbered(10));
  const rows = rowsOf(log, 80);
  let count = 10;
  for (const step of [1, 400, 5000, 3, 12_000, 1]) {
    add(log, numbered(step, count), count);
    count += step;
    const before = rows.count;
    const { added, dropped } = rows.update(PLAIN);
    expect(rows.count).toBe(before + added - dropped);
    expect(texts(rows)).toEqual(texts(rowsOf(log, 80)));
  }
  expect(rows.count).toBe(KEPT_RECORDS);
  expect(rows.update(PLAIN)).toEqual({ added: 0, dropped: 0 });
});

test("the cursor moves a record at a time and pulls the view along only at its edges", () => {
  const rows = rowsOf(logOf(numbered(30)), 80);
  const up = rows.moved(following(29), "up", PAGE);
  expect(up).toEqual(held(20, 28));
  expect(rows.moved(up ?? FOLLOWING, "down", PAGE)).toEqual(following(29));
  expect(rows.moved(held(5, 5), "up", PAGE)).toEqual(held(4, 4));
  expect(rows.moved(held(5, 14), "down", PAGE)).toEqual(held(6, 15));
  expect(rows.moved(held(0, 0), "up", PAGE)).toEqual(held(0, 0));
});

test("with nothing chosen, or a record that is hidden, up chooses the last record in view and down the first", () => {
  const rows = rowsOf(logOf(numbered(60)), 80);
  expect(rows.moved(FOLLOWING, "up", PAGE)).toEqual(following(59));
  expect(rows.moved(FOLLOWING, "down", PAGE)).toEqual(held(50, 50));
  expect(rows.moved(held(30, null), "up", PAGE)).toEqual(held(30, 39));
  expect(rows.moved(held(30, null), "down", PAGE)).toEqual(held(30, 30));
  const filtered = rowsOf(logOf(numbered(60)), 80, { filter: "5" });
  expect(filtered.moved(held(35, 32), "up", 3)).toEqual(held(35, 50));
  expect(filtered.moved(held(35, 32), "down", 3)).toEqual(held(35, 35));
  const empty = rowsOf(logOf([]), 80);
  expect(empty.moved(FOLLOWING, "up", PAGE)).toBe(FOLLOWING);
});

test("a record that is chosen while it is partly cut comes into view", () => {
  const rows = rowsOf(logOf([...numbered(5), "a\nb\nc", ...numbered(6), "d\ne\nf", ...numbered(20)]), 80);
  expect(rows.moved(held(5, null, 1), "down", PAGE)).toEqual(held(5, 5));
  expect(rows.moved(held(5, null), "up", PAGE)).toEqual(held(5, 12, 2));
});

test("from a chosen record out of view, up and down go to its neighbour and the view jumps there", () => {
  const rows = rowsOf(logOf(numbered(60)), 80);
  expect(rows.moved(held(30, 5), "down", PAGE)).toEqual(held(6, 6));
  expect(rows.moved(held(10, 50), "up", PAGE)).toEqual(held(40, 49));
  expect(rows.moved(following(5), "up", PAGE)).toEqual(held(4, 4));
});

test("a page and the ends move the view and keep the choice", () => {
  const rows = rowsOf(logOf(numbered(35)), 80);
  expect(rows.moved(FOLLOWING, "page-up", PAGE)).toEqual(held(15, null));
  expect(rows.moved(held(15, 24), "page-down", PAGE)).toEqual(following(24));
  expect(rows.moved(following(30), "start", PAGE)).toEqual(held(0, 30));
  expect(rows.moved(held(0, 9), "end", PAGE)).toEqual(following(9));
  expect(rows.moved(held(0, null), "end", PAGE)).toEqual(FOLLOWING);
});

test("a log that fits in view has nothing below it", () => {
  const rows = rowsOf(logOf(numbered(3)), 80);
  expect(rows.below(FOLLOWING, PAGE)).toBe(0);
  expect(rows.top(rows.moved(FOLLOWING, "start", PAGE) ?? FOLLOWING, PAGE)).toBe(0);
  expect(rows.below(rows.moved(FOLLOWING, "up", PAGE) ?? FOLLOWING, PAGE)).toBe(0);
  for (const place of [FOLLOWING, following(1), held(0, 1), held(0, null)]) {
    expect(rows.scrolledTo(place, 0, PAGE)).toBe(place);
  }
});

test("after the view moved, the choice is what it was, in view or not, and at the end the log follows", () => {
  const rows = rowsOf(logOf(numbered(35)), 80);
  expect(rows.scrolledTo(FOLLOWING, 5, PAGE)).toEqual(held(5, null));
  expect(rows.scrolledTo(held(5, 14), 10, PAGE)).toEqual(held(10, 14));
  expect(rows.scrolledTo(held(5, 14), 20, PAGE)).toEqual(held(20, 14));
  expect(rows.scrolledTo(held(20, 14), 25, PAGE)).toEqual(following(14));
  expect(rows.scrolledTo(held(20, null), 25, PAGE)).toEqual(FOLLOWING);
  expect(rows.scrolledTo(following(14), 5, PAGE)).toEqual(held(5, 14));
  const place = following(14);
  expect(rows.scrolledTo(place, 26, PAGE)).toBe(place);
});

test("new lines never change the choice, and once its record is dropped nothing is chosen", () => {
  const log = logOf(numbered(35));
  const rows = rowsOf(log, 80);
  expect(rows.cursor(FOLLOWING)).toBeNull();
  expect(rows.cursor(following(34))).toBe(34);
  add(log, numbered(100, 35), 35);
  rows.update(PLAIN);
  expect(rows.cursor(FOLLOWING)).toBeNull();
  expect(rows.cursor(following(34))).toBe(34);
  add(log, numbered(KEPT_RECORDS, 135), 135);
  rows.update(PLAIN);
  expect(rows.cursor(following(34))).toBeNull();
});

test("a press chooses the record and leaves the view; on the newest line at the end it follows", () => {
  const rows = rowsOf(logOf(numbered(35)), 80);
  expect(rows.pressed("27:0", 25, PAGE)).toEqual(held(25, 27));
  expect(rows.pressed("34:0", 25, PAGE)).toEqual(following(34));
});

test("the place outlives a new width: the same part of the same record is on top", () => {
  const log = logOf(["x".repeat(100), ...numbered(30)]);
  const place = held(3, 5);
  const wide = rowsOf(log, 100);
  const narrow = rowsOf(log, 10);
  expect(shown(wide, wide.top(place, PAGE))).toBe("line 2");
  expect(shown(narrow, narrow.top(place, PAGE))).toBe("line 2");
});

test("once its lines are dropped, a view that was scrolled up shows the oldest ones", () => {
  const log = logOf(numbered(KEPT_RECORDS + 100));
  const rows = rowsOf(log, 80);
  expect(rows.top(held(50, 55), PAGE)).toBe(0);
});

test("records that collie sent anew: the place is found again by its record", () => {
  const older = logOf(numbered(40));
  const place = held(12, 15);
  const anew = new RunLog();
  add(anew, numbered(5, 5), 5);
  expect(rowsOf(anew, 80).found(place, older)).toBeNull();
  add(anew, numbered(30, 10), 10);
  expect(rowsOf(anew, 80).found(place, older)).toEqual(held(7, 10));
});

test("records of one millisecond that come in two messages do not lose the place", () => {
  const older = logOf(["before"], 4);
  add(older, ["first"], 5);
  add(older, ["second"], 5);
  const anew = logOf(["first"], 5);
  expect(rowsOf(anew, 80).found(held(2, 2), older)).toBeNull();
  add(anew, ["second"], 5);
  add(anew, ["after"], 6);
  expect(rowsOf(anew, 80).found(held(2, 2), older)).toEqual(held(1, 1));
});

test("records that collie sent anew: the chosen one is waited for too, also while the log follows", () => {
  const older = logOf(numbered(40));
  const anew = logOf(numbered(15, 5), 5);
  expect(rowsOf(anew, 80).found(FOLLOWING, older)).toEqual(FOLLOWING);
  expect(rowsOf(anew, 80).found(held(12, null), older)).toEqual(held(7, null));
  expect(rowsOf(anew, 80).found(held(12, 30), older)).toBeNull();
  expect(rowsOf(anew, 80).found(following(30), older)).toBeNull();
  add(anew, numbered(20, 20), 20);
  expect(rowsOf(anew, 80).found(held(12, 30), older)).toEqual(held(7, 25));
  expect(rowsOf(anew, 80).found(following(30), older)).toEqual(following(25));
});

test("when the records of the place are gone for good, the oldest kept line is on top and nothing is chosen", () => {
  const older = logOf(numbered(40));
  const anew = logOf(numbered(30, 100), 100);
  anew.caughtUp = true;
  expect(rowsOf(anew, 80).found(held(12, 15), older)).toEqual(held(0, null));
  expect(rowsOf(anew, 80).found(following(15), older)).toEqual(FOLLOWING);
});

/** @param {LogRows} rows */
function all(rows) {
  return Array.from({ length: rows.count }, (_, index) => rows.at(index));
}

/** @param {import("../../mods/collie/core/log-rows.js").LogRow | undefined} row */
function placeOf(row) {
  return `${String(row?.record)}:${String(row?.part)}`;
}

/** @param {number} ts @param {string} line @param {Partial<import("../../mods/collie/core/protocol.js").LogRecord>} different */
function record(ts, line, different = {}) {
  return { process: "a-1", ts, line, ...different };
}

const FOLDED = /** @type {const} */ ({ kind: "some", records: new Set() });
const LEVELS = /** @type {const} */ (["error", "warn", "info", "debug"]);

test("a record with many lines shows its first one and how many more there are, until it is unfolded", () => {
  const log = logOf(["alpha", "beta\nmore\nand more\n", "gamma"]);
  const folded = rowsOf(log, 40, { expanded: FOLDED });
  expect(texts(folded)).toEqual(["alpha", "beta", "gamma"]);
  expect(all(folded).map((row) => row?.kind === "text" && row.fold)).toEqual([null, { open: false, hidden: 2 }, null]);
  expect([0, 1, 2].map((number) => folded.folds(number))).toEqual([false, true, false]);
  const open = rowsOf(log, 40, { expanded: { kind: "some", records: new Set([1]) } });
  expect(texts(open)).toEqual(["alpha", "beta", "more", "and more", "gamma"]);
  expect(open.folds(1)).toBe(true);
});

test("the count of hidden lines goes on a row of its own when it does not fit beside the text", () => {
  const log = logOf(["12345678\nx"]);
  expect(texts(rowsOf(log, 17, { expanded: FOLDED }))).toEqual(["12345678"]);
  const narrow = rowsOf(log, 16, { expanded: FOLDED });
  expect(texts(narrow)).toEqual(["12345678", ""]);
  expect(all(narrow).map((row) => row?.kind === "text" && row.fold?.hidden)).toEqual([0, 1]);
});

test("the search marks every row of a line that has it, and neither hidden lines nor metadata", () => {
  const log = logOf(["\u017dLU\u0164OU\u010cK\u00dd k\u016f\u0148 \u72ac", "head\nk\u016f\u0148", "nothing"]);
  /** @param {Partial<typeof PLAIN>} different */
  const hits = (different) => all(rowsOf(log, 10, different)).map((row) => row?.kind === "text" && row.hit);
  expect(hits({ search: "K\u016e\u0147" })).toEqual([true, true, false, true, false]);
  expect(hits({ search: "K\u016e\u0147", expanded: FOLDED })).toEqual([true, true, false, false, false]);
  expect(hits({ search: "\u72ac" })).toEqual([true, true, false, false, false]);
  expect(hits({ search: "I", columns: ["level"], expanded: FOLDED }).filter(Boolean).length).toBe(1);
  expect(hits({})).toEqual([false, false, false, false, false]);
});

test("records with the same metadata have it once, under the last one; a mark ends the group", () => {
  const log = new RunLog();
  log.append(record(1, "a"));
  log.append(record(1, "b"));
  const marks = [{ place: 3.5, ts: 7 }];
  const view = { ...PLAIN, columns: /** @type {const} */ (["time", "level", "source"]) };
  const rows = new LogRows(log, 40, view, null);
  log.append(record(1, "c"));
  log.append(record(2, "d"));
  rows.update(view);
  rows.update({ ...view, marks });
  log.append(record(2, "e"));
  log.append(record(2, "f"));
  rows.update({ ...view, marks });
  /** @param {number} ms @returns {unknown} */
  const meta = (ms) => expect.stringMatching(new RegExp(`^\\d\\d:\\d\\d:00\\.00${String(ms)} \u00b7 I \u00b7 out$`));
  /** @type {unknown[][]} */
  const got = all(rows).map((row, index) => [shown(rows, index), row?.record]);
  expect(got).toEqual([
    ["a", 0],
    ["b", 1],
    ["c", 2],
    [meta(1), 2],
    ["d", 3],
    [meta(2), 3],
    ["mark 7", 3.5],
    ["e", 4],
    ["f", 5],
    [meta(2), 5],
  ]);
  expect(all(rows)).toEqual(all(new LogRows(log, 40, { ...view, marks }, null)));
});

test("metadata goes under the whole record, and without columns there is none", () => {
  const log = new RunLog();
  log.append(record(0, "abcdef", { level: "error", source: "stderr" }));
  expect(texts(rowsOf(log, 4, { columns: ["level", "source", "pid"] }))).toEqual(["abcd", "ef", "E \u00b7 err \u00b7 pid 48213"]);
  expect(texts(rowsOf(log, 4))).toEqual(["abcd", "ef"]);
});

test("clear hides the records before it and leaves the log itself alone", () => {
  const log = logOf(numbered(20));
  const rows = rowsOf(log, 80, { cleared: 18, search: "line" });
  expect(texts(rows)).toEqual(["line 18", "line 19"]);
  expect(rows.counts).toEqual({ error: 0, warn: 0, info: 2, debug: 0 });
  expect(log.records().length).toBe(20);
  expect(rowsOf(log, 80, { cleared: 20 }).count).toBe(0);
});

/** @type {[string, Partial<typeof PLAIN>][]} */
const VIEWS = [
  ["a filter", { filter: "7" }],
  ["a level", { level: "warn" }],
  ["a source", { source: "stderr" }],
  ["a search", { search: "42" }],
  ["everything folded", { expanded: FOLDED }],
  ["one record unfolded", { expanded: { kind: "some", records: new Set([4, 13_001]) } }],
  ["metadata", { columns: ["time", "level", "source", "pid"] }],
  ["marks", { columns: ["level"], marks: [3.5, 3.75, 700.5, 9000.5].map((place) => ({ place, ts: place })) }],
  ["all of it", { filter: "1", level: "info", search: "2", expanded: FOLDED, columns: ["level", "time"] }],
];

test.each(VIEWS)("with %s, rows made step by step are as if made at once, through drops, marks and a clear", (_name, different) => {
  const log = new RunLog();
  let view = { ...PLAIN, ...different };
  let rows = new LogRows(log, 30, view, 1);
  let next = 0;
  for (const step of [1, 9, 690, 4000, 1300, 3, 7000, 500, 1]) {
    if (different.marks === undefined) {
      if (step === 7000) {
        view = { ...view, marks: [], cleared: next };
        expect(rows.shows(log, 30, view, 1)).toBe(false);
        rows = new LogRows(log, 30, view, 1);
        expect(rows.count).toBe(0);
      }
      view = { ...view, marks: [...view.marks, { place: next - 0.5, ts: next }] };
      expect(rows.shows(log, 30, view, 1)).toBe(true);
      rows.update(view);
      expect(all(rows)).toEqual(all(new LogRows(log, 30, view, 1)));
    }
    for (const end = next + step; next < end; next += 1) {
      const line = next % 4 === 0 ? `line ${String(next)}\nsecond ${String(next)}` : `line ${String(next)}`;
      log.append(record(next >> 1, line, { level: LEVELS[next % 4] ?? "info", source: next % 3 === 0 ? "stderr" : "stdout" }));
    }
    const before = rows.count;
    const { added, dropped } = rows.update(view);
    expect(rows.count).toBe(before + added - dropped);
    const anew = new LogRows(log, 30, view, 1);
    expect(all(rows)).toEqual(all(anew));
    expect(rows.counts).toEqual(anew.counts);
  }
  expect(rows.count).toBeGreaterThan(0);
  expect(new Set(all(rows).map(placeOf)).size).toBe(rows.count);
});

/** @type {[string, Partial<typeof PLAIN>][]} */
const CHANGES = [
  ["filter", { filter: "a" }],
  ["search", { search: "a" }],
  ["level", { level: "warn" }],
  ["source", { source: "build" }],
  ["columns", { columns: ["pid"] }],
  ["folds", { expanded: { kind: "some", records: new Set([1]) } }],
  ["clear", { cleared: 1 }],
];

test.each(CHANGES)("the rows have to be made anew after a change of the %s, and not after a mark", (_name, different) => {
  const log = logOf(numbered(3));
  const rows = rowsOf(log, 40);
  expect(rows.shows(log, 40, { ...PLAIN, ...different }, 48213)).toBe(false);
  expect(rows.shows(log, 40, { ...PLAIN, marks: [{ place: 2.5, ts: 0 }] }, 48213)).toBe(true);
  expect(rows.shows(log, 41, PLAIN, 48213)).toBe(false);
  expect(rows.shows(logOf([]), 40, PLAIN, 48213)).toBe(false);
  expect(rows.shows(log, 40, PLAIN, 7)).toBe(true);
});

test("the rows have to be made anew once a mark has another place among them, and not for one that is still to come", () => {
  const log = logOf(numbered(3));
  /** @param {number[]} places */
  const marked = (...places) => ({ ...PLAIN, marks: places.map((place) => ({ place, ts: 0 })) });
  const rows = new LogRows(log, 40, marked(1.5, 7.5), null);
  expect(rows.shows(log, 40, marked(1.5, 7.5), null)).toBe(true);
  expect(rows.shows(log, 40, marked(1.5, 4.5), null)).toBe(true);
  expect(rows.shows(log, 40, marked(1.5, 1.75), null)).toBe(false);
  expect(rows.shows(log, 40, marked(0.5, 7.5), null)).toBe(false);
  expect(rows.shows(log, 40, marked(), null)).toBe(false);
});

test("a held place stays with its record through a filter: hidden, the next one shown is on top, and it comes back", () => {
  const log = logOf(numbered(100));
  const place = held(43, 47);
  const rows = rowsOf(log, 80, { filter: "5" });
  expect(shown(rows, rows.top(place, 3))).toBe("line 45");
  expect(rows.cursor(place)).toBeNull();
  const again = rowsOf(log, 80);
  expect(shown(again, again.top(place, 3))).toBe("line 43");
  expect(again.cursor(place)).toBe(47);
  expect(rowsOf(log, 80, { filter: "nowhere" }).cursor(place)).toBeNull();
});

test("a held place stays on its line when a record above it is unfolded", () => {
  const log = logOf(["head\na\nb\nc", ...numbered(30)]);
  const place = held(4, 6);
  for (const records of [new Set([0]), new Set([1])]) {
    const rows = rowsOf(log, 80, { expanded: { kind: "some", records } });
    expect(shown(rows, rows.top(place, PAGE))).toBe("line 3");
  }
});

test("n and N go to the nearest hit above and below the first line in view, and say when there is none", () => {
  const rows = rowsOf(logOf(numbered(60)), 80, { search: "5" });
  const older = rows.moved(held(30, 32), "older-match", PAGE);
  expect(older).toEqual(held(25, 32));
  expect(rows.moved(older ?? FOLLOWING, "older-match", PAGE)).toEqual(held(15, 32));
  expect(rows.moved(held(30, null), "newer-match", PAGE)).toEqual(held(35, null));
  expect(rows.moved(held(5, 5), "older-match", PAGE)).toBeNull();
  expect(rowsOf(logOf(numbered(60)), 80).moved(held(30, 32), "older-match", PAGE)).toBeNull();
});

test("the cursor can be on a mark, and the keys for marks find it", () => {
  const marks = [10, 40].map((after) => ({ place: after - 0.5, ts: after }));
  const rows = rowsOf(logOf(numbered(60)), 80, { marks });
  expect(rows.moved(held(30, 32), "older-mark", PAGE)).toEqual(held(9.5, 32));
  expect(rows.moved(held(30, null), "newer-mark", PAGE)).toEqual(held(39.5, null));
  expect(rows.moved(held(39.5, 39.5), "newer-mark", PAGE)).toBeNull();
  const above = rows.moved(held(30, 40), "up", PAGE);
  expect(above).toEqual(held(31, 39.5));
  expect(rows.moved(above ?? FOLLOWING, "up", PAGE)).toEqual(held(31, 39));
  expect(rows.folds(39.5)).toBe(false);
  expect(rows.pressed("39.5:0", 30, PAGE)).toEqual(held(29, 39.5));
});

test("when a filter hides every record, j and k do not choose the mark that is left", () => {
  const rows = rowsOf(logOf(numbered(60)), 80, { marks: [{ place: 9.5, ts: 10 }], filter: "nowhere" });
  expect(rows.hidesAll).toBe(true);
  for (const place of [FOLLOWING, following(20), held(20, null), held(20, 20)]) {
    expect(rows.moved(place, "up", PAGE)).toBe(place);
    expect(rows.moved(place, "down", PAGE)).toBe(place);
  }
});

test("an unfolded record comes into view whole when it fits, else from its first line, and stays when that is in view", () => {
  const long = ["head", ...numbered(6)].join("\n");
  const longer = ["head", ...numbered(20)].join("\n");
  const log = logOf([...numbered(20), long, ...numbered(20), longer, ...numbered(20)]);
  const rows = rowsOf(log, 80);
  expect(rows.revealed(held(12, 20), PAGE)).toEqual(held(17, 20));
  expect(rows.revealed(held(20, 20), PAGE)).toEqual(held(20, 20));
  expect(rows.revealed(held(35, 41), PAGE)).toEqual(held(35, 41));
  expect(rows.revealed(held(25, 41), PAGE)).toEqual(held(41, 41));
  for (const place of [FOLLOWING, held(12, null)]) {
    expect(rows.revealed(place, PAGE)).toBe(place);
  }
});

test("records that collie sent anew: folds, marks and the clear are found again by their records", () => {
  const older = logOf(numbered(40));
  const anew = logOf(numbered(35, 5), 5);
  anew.caughtUp = true;
  const view = {
    ...PLAIN,
    expanded: /** @type {const} */ ({ kind: "some", records: new Set([2, 30]) }),
    marks: [3.5, 20.5].map((place) => ({ place, ts: place })),
    cleared: 10,
  };
  const rows = rowsOf(anew, 80);
  expect(rows.viewOf(view, older)).toEqual({
    ...view,
    expanded: { kind: "some", records: new Set([25]) },
    marks: [{ place: 15.5, ts: 20.5 }],
    cleared: 5,
  });
  expect(rows.viewOf({ ...view, cleared: 3 }, older).cleared).toBe(0);
  expect(rows.found(held(20.5, 21), older)).toEqual(held(15.5, 16));
});

test("records that collie sent anew: a mark set before the first line is still before it", () => {
  const marks = [{ place: -0.5, ts: 1 }];
  const rows = rowsOf(logOf(numbered(5)), 80);
  expect(rows.viewOf({ ...PLAIN, marks }, logOf(numbered(3))).marks).toEqual(marks);
  expect(rows.viewOf({ ...PLAIN, marks }, new RunLog()).marks).toEqual(marks);
});

/** @param {number} record @param {number} column @returns {import("../../mods/collie/core/log-rows.js").LogEnd} */
function end(record, column, part = 0) {
  return { record, part, column };
}

/** What a drag between two ends copies, whichever way it went. @param {LogRows} rows @param {ReturnType<typeof end>} from @param {ReturnType<typeof end>} to */
function copied(rows, from, to) {
  const text = rows.copied({ from, to });
  expect(rows.copied({ from: to, to: from })).toBe(text);
  return text;
}

test("a selection copies no newline where only the width broke the line, and one at a real newline and between records", () => {
  const rows = rowsOf(logOf(["codebases", "ab\ncd", "last"]), 4);
  expect(texts(rows)).toEqual(["code", "base", "s", "ab", "cd", "last"]);
  expect(copied(rows, end(0, 2), end(0, 1, 2))).toBe("debases");
  expect(copied(rows, end(0, 0, 2), end(2, 2))).toBe("s\nab\ncd\nla");
});

test("a selection copies characters whole, and a tab as the spaces it is shown as", () => {
  const rows = rowsOf(logOf(["\ta", "\u72ac\u72acb", "\u{1f468}\u200d\u{1f469}e\u0301z"]), 80);
  expect(copied(rows, end(0, 2), end(0, 5))).toBe("  a");
  expect(copied(rows, end(1, 2), end(1, 5))).toBe("\u72acb");
  expect(copied(rows, end(2, 0), end(2, 2))).toBe("\u{1f468}\u200d\u{1f469}");
  expect(copied(rows, end(2, 2), end(2, 3))).toBe("e\u0301");
});

test("a selection leaves out metadata, marks and what a fold hides", () => {
  const log = logOf(["first", "head\n  hidden", "last"]);
  const rows = rowsOf(log, 80, { columns: ["pid"], marks: [{ place: 0.5, ts: 1 }], expanded: { kind: "some", records: new Set() } });
  expect(texts(rows)).toEqual(["first", "pid 48213", "mark 1", "head", "last", "pid 48213"]);
  expect(copied(rows, end(0, 0), end(2, 4))).toBe("first\nhead\nlast");
  const whole = { from: end(0, 0), to: end(2, 4) };
  expect(Array.from({ length: rows.count }, (_, index) => rows.marked(whole, index))).toEqual([
    { from: 0, to: 5 },
    null,
    null,
    { from: 0, to: 4 },
    { from: 0, to: 4 },
    null,
  ]);
  expect(rows.endAt(1, 3)).toEqual(end(0, 5));
  expect(rows.endAt(2, 3)).toEqual(end(0, 5));
  expect(rows.endAt(99, 3)).toEqual(end(2, 4));
});

test("the pointer names the nearest gap between two characters, and never the middle of one", () => {
  const rows = rowsOf(logOf(["a\u72acb"]), 80);
  expect([-3, 0.4, 0.6, 1.9, 2.1, 3.4, 3.6, 50].map((x) => rows.endAt(0, x)?.column)).toEqual([0, 0, 1, 1, 3, 3, 4, 4]);
  expect(rowsOf(new RunLog(), 80).endAt(0, 1)).toBeNull();
});

test("a selection outlives new lines and the loss of its start, and is gone with its last record", () => {
  const log = logOf(numbered(KEPT_RECORDS));
  const rows = rowsOf(log, 80);
  const both = { from: end(1, 5), to: end(3, 4) };
  expect(rows.copied(both)).toBe("1\nline 2\nline");
  add(log, numbered(2, KEPT_RECORDS), KEPT_RECORDS);
  rows.update(PLAIN);
  expect(rows.copied(both)).toBe("line 2\nline");
  expect(rows.marked(both, 0)).toEqual({ from: 0, to: 6 });
  add(log, numbered(2, KEPT_RECORDS + 2), KEPT_RECORDS + 2);
  rows.update(PLAIN);
  expect(rows.copied(both)).toBe("");
  expect(rows.marked(both, 0)).toBeNull();
});
