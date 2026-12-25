import { expect, test } from "bun:test";
import { FOLLOWING, LogRows, wrap } from "../../mods/collie/core/log-rows.js";
import { KEPT_RECORDS, RunLog } from "../../mods/collie/core/records.js";

const PAGE = 10;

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
  return Array.from({ length: rows.count }, (_, index) => rows.at(index)?.text);
}

/** @param {number} record @param {number} cursor @returns {import("../../mods/collie/core/log-rows.js").LogPlace} */
function held(record, cursor, part = 0) {
  return { kind: "held", cursor, top: { record, part } };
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
  expect(wrap(text, columns)).toEqual(lines);
  expect(lines.join("")).toBe(text);
});

test("a record has a row for each of its lines, with one key each, and without control characters", () => {
  const rows = new LogRows(logOf(["one\ntwo", "\tthree\u001b", "0123456789ab"]), 10);
  expect(texts(rows)).toEqual(["one", "two", "    three", "0123456789", "ab"]);
  expect(Array.from({ length: rows.count }, (_, index) => rows.at(index)?.key)).toEqual(["0:0", "0:1", "1:0", "2:0", "2:1"]);
});

test("a colour code is removed whole", () => {
  const rows = new LogRows(logOf(["\u001b[31mFAILED\u001b[0m", "\u001b[1;38;5;9m2 errors\u001b[m[0]"]), 80);
  expect(texts(rows)).toEqual(["FAILED", "2 errors[0]"]);
});

test("any other terminal control sequence is removed whole", () => {
  const rows = new LogRows(logOf(["\u001b[2K\u001b[1G[3/4] built", "\u001b[?25l50 %\u001b[?25h", "\u001b[1 q100 %\u001b[K"]), 80);
  expect(texts(rows)).toEqual(["[3/4] built", "50 %", "100 %"]);
});

test("rows are added and dropped step by step, and end as if made at once", () => {
  const log = logOf(numbered(10));
  const rows = new LogRows(log, 80);
  let count = 10;
  for (const step of [1, 400, 5000, 3, 12_000, 1]) {
    add(log, numbered(step, count), count);
    count += step;
    const before = rows.count;
    const { added, dropped } = rows.update();
    expect(rows.count).toBe(before + added - dropped);
    expect(texts(rows)).toEqual(texts(new LogRows(log, 80)));
  }
  expect(rows.count).toBe(KEPT_RECORDS);
  expect(rows.update()).toEqual({ added: 0, dropped: 0 });
});

test("the cursor moves a record at a time and pulls the view along only at its edges", () => {
  const rows = new LogRows(logOf(numbered(30)), 80);
  const up = rows.moved(FOLLOWING, "up", PAGE);
  expect(up).toEqual(held(20, 28));
  expect(rows.moved(up, "down", PAGE)).toEqual(FOLLOWING);
  expect(rows.moved(held(5, 5), "up", PAGE)).toEqual(held(4, 4));
  expect(rows.moved(held(5, 14), "down", PAGE)).toEqual(held(6, 15));
  expect(rows.moved(held(0, 0), "up", PAGE)).toEqual(held(0, 0));
});

test("a page and the ends", () => {
  const rows = new LogRows(logOf(numbered(35)), 80);
  expect(rows.moved(FOLLOWING, "page-up", PAGE)).toEqual(held(15, 24));
  expect(rows.moved(held(15, 24), "page-down", PAGE)).toEqual(FOLLOWING);
  expect(rows.moved(FOLLOWING, "start", PAGE)).toEqual(held(0, 9));
  expect(rows.moved(held(0, 9), "end", PAGE)).toEqual(FOLLOWING);
});

test("a log that fits in view has nothing below it", () => {
  const rows = new LogRows(logOf(numbered(3)), 80);
  expect(rows.below(FOLLOWING, PAGE)).toBe(0);
  expect(rows.top(rows.moved(FOLLOWING, "start", PAGE), PAGE)).toBe(0);
  expect(rows.below(rows.moved(FOLLOWING, "up", PAGE), PAGE)).toBe(0);
});

test("after the view moved, the cursor is in it, and at the end the log follows", () => {
  const rows = new LogRows(logOf(numbered(35)), 80);
  expect(rows.scrolledTo(FOLLOWING, 5, PAGE)).toEqual(held(5, 14));
  expect(rows.scrolledTo(held(5, 14), 20, PAGE)).toEqual(held(20, 20));
  expect(rows.scrolledTo(held(20, 20), 25, PAGE)).toEqual(FOLLOWING);
});

test("a press moves the cursor and not the view; on the newest line at the end it follows", () => {
  const rows = new LogRows(logOf(numbered(35)), 80);
  expect(rows.pressed("27:0", 25, PAGE)).toEqual(held(25, 27));
  expect(rows.pressed("34:0", 25, PAGE)).toEqual(FOLLOWING);
});

test("the place outlives a new width: the same part of the same record is on top", () => {
  const log = logOf(["x".repeat(100), ...numbered(30)]);
  const place = held(3, 5);
  const wide = new LogRows(log, 100);
  const narrow = new LogRows(log, 10);
  expect(wide.at(wide.top(place, PAGE))?.text).toBe("line 2");
  expect(narrow.at(narrow.top(place, PAGE))?.text).toBe("line 2");
});

test("once its lines are dropped, a view that was scrolled up shows the oldest ones", () => {
  const log = logOf(numbered(KEPT_RECORDS + 100));
  const rows = new LogRows(log, 80);
  expect(rows.top(held(50, 55), PAGE)).toBe(0);
});

test("records that collie sent anew: the place is found again by its record", () => {
  const older = logOf(numbered(40));
  const place = held(12, 15);
  const anew = new RunLog();
  add(anew, numbered(5, 5), 5);
  expect(new LogRows(anew, 80).found(place, older)).toBeNull();
  add(anew, numbered(30, 10), 10);
  expect(new LogRows(anew, 80).found(place, older)).toEqual(held(7, 10));
});

test("records of one millisecond that come in two messages do not lose the place", () => {
  const older = logOf(["before"], 4);
  add(older, ["first"], 5);
  add(older, ["second"], 5);
  const anew = logOf(["first"], 5);
  expect(new LogRows(anew, 80).found(held(2, 2), older)).toBeNull();
  add(anew, ["second"], 5);
  add(anew, ["after"], 6);
  expect(new LogRows(anew, 80).found(held(2, 2), older)).toEqual(held(1, 1));
});

test("when the record of the place is gone for good, the oldest kept line is on top", () => {
  const older = logOf(numbered(40));
  const anew = logOf(numbered(30, 100), 100);
  anew.caughtUp = true;
  expect(new LogRows(anew, 80).found(held(12, 15), older)).toEqual(held(0, 0));
});
