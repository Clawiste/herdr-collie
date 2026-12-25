/**
 * One line on screen: a record, or a part of one that is too long for a line.
 *
 * @typedef {object} LogRow
 * @property {string} key
 * @property {number} record  The record's number in its `RunLog`.
 * @property {number} part  0 for the record's first line.
 * @property {string} text
 * @property {"error" | "warn" | "info" | "debug"} level
 */

/**
 * Where the person is in a log. `following` keeps the end in view, with the cursor on the newest record. `held` stays where it is
 * while new lines come: `top` is the first row in view.
 *
 * @typedef {{ kind: "following" } | { kind: "held", cursor: number, top: { record: number, part: number } }} LogPlace
 */

/** @typedef {"up" | "down" | "page-up" | "page-down" | "start" | "end"} LogMove */

/** @type {LogPlace} */
export const FOLLOWING = { kind: "following" };

const PLAIN = /^[\x20-\x7e]*$/;
const DROPPED_AT_ONCE = 5000;

/** Code points that take no cell: joiners, variation selectors, combining marks and skin tones. */
const NARROW = [
  [0x0300, 0x036f],
  [0x0483, 0x0489],
  [0x0591, 0x05bd],
  [0x0610, 0x061a],
  [0x064b, 0x065f],
  [0x0e34, 0x0e3a],
  [0x0e47, 0x0e4e],
  [0x200b, 0x200f],
  [0x2060, 0x2064],
  [0x20d0, 0x20f0],
  [0xfe00, 0xfe0f],
  [0xfe20, 0xfe2f],
  [0x1f3fb, 0x1f3ff],
  [0xe0100, 0xe01ef],
];

/** Code points that take two cells: East Asian wide and full-width ones, and emoji. */
const WIDE = [
  [0x1100, 0x115f],
  [0x231a, 0x231b],
  [0x23e9, 0x23ec],
  [0x25fd, 0x25fe],
  [0x2614, 0x2615],
  [0x2648, 0x2653],
  [0x26a1, 0x26a1],
  [0x26ce, 0x26ce],
  [0x26d4, 0x26d4],
  [0x2705, 0x2705],
  [0x270a, 0x270b],
  [0x2728, 0x2728],
  [0x274c, 0x274c],
  [0x2753, 0x2757],
  [0x2795, 0x2797],
  [0x2b1b, 0x2b1c],
  [0x2b50, 0x2b55],
  [0x2e80, 0x303e],
  [0x3041, 0xa4cf],
  [0xa960, 0xa97f],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe30, 0xfe6f],
  [0xff00, 0xff60],
  [0xffe0, 0xffe6],
  [0x1f000, 0x1faff],
  [0x20000, 0x3fffd],
];

/**
 * @param {number} code
 * @param {number[][]} ranges
 */
function within(code, ranges) {
  return ranges.some(([first = 0, last = 0]) => code >= first && code <= last);
}

/** @param {string} character */
function cells(character) {
  const code = character.codePointAt(0) ?? 0;
  if (code < 0x300) {
    return 1;
  }
  return within(code, NARROW) ? 0 : within(code, WIDE) ? 2 : 1;
}

/**
 * @param {string} text
 * @param {number} columns
 * @returns {string[]}  At least one line; none wider than `columns`.
 */
export function wrap(text, columns) {
  /** @type {string[]} */
  const lines = [];
  if (PLAIN.test(text)) {
    for (let start = 0; start === 0 || start < text.length; start += columns) {
      lines.push(text.slice(start, start + columns));
    }
    return lines;
  }
  let line = "";
  let width = 0;
  let joined = false;
  for (const character of text) {
    const taken = joined ? 0 : cells(character);
    joined = character === "\u200d";
    if (width + taken > columns && line !== "") {
      lines.push(line);
      line = "";
      width = 0;
    }
    line += character;
    width += taken;
  }
  lines.push(line);
  return lines;
}

/**
 * Without U+FE0F, which would draw some one-cell signs as a wider emoji, and without terminal control sequences and control characters.
 *
 * @param {string} line
 */
function printable(line) {
  return PLAIN.test(line)
    ? line
    : line
        .replaceAll("\t", "    ")
        // eslint-disable-next-line no-control-regex -- control characters are what it takes out
        .replaceAll(/\x1b\[[0-?]*[ -/]*[@-~]|\ufe0f|[\x00-\x09\x0b-\x1f\x7f]/g, "");
}

/** A run's log as lines on screen, all of one height. */
export class LogRows {
  #log;
  #columns;
  /** @type {LogRow[]}  Those before `#first` are dropped already. */
  #rows = [];
  #first = 0;
  /** The number of the next record to read. */
  #next = 0;

  /**
   * @param {import("./records.js").RunLog} log
   * @param {number} columns  How many characters fit on a line.
   */
  constructor(log, columns) {
    this.#log = log;
    this.#columns = columns;
    this.update();
  }

  get log() {
    return this.#log;
  }

  get columns() {
    return this.#columns;
  }

  get count() {
    return this.#rows.length - this.#first;
  }

  /** @param {number} index */
  at(index) {
    return this.#rows[this.#first + index];
  }

  /**
   * Adds the rows of the records that came since, and drops those of records the log no longer keeps.
   *
   * @returns {{ added: number, dropped: number }}
   */
  update() {
    const { added: end, oldest } = this.#log;
    const before = this.#rows.length;
    for (let number = Math.max(this.#next, oldest); number < end; number += 1) {
      const record = this.#log.at(number);
      if (record !== undefined) {
        this.#add(number, record);
      }
    }
    this.#next = end;
    const added = this.#rows.length - before;
    const first = this.#first;
    while ((this.#rows[this.#first]?.record ?? oldest) < oldest) {
      this.#first += 1;
    }
    const dropped = this.#first - first;
    if (this.#first >= DROPPED_AT_ONCE) {
      this.#rows = this.#rows.slice(this.#first);
      this.#first = 0;
    }
    return { added, dropped };
  }

  /**
   * @param {number} number
   * @param {import("./protocol.js").LogRecord} record
   */
  #add(number, { line, level = "info" }) {
    let part = 0;
    for (const text of printable(line).split("\n")) {
      for (const piece of wrap(text, this.#columns)) {
        this.#rows.push({ key: `${String(number)}:${String(part)}`, record: number, part, text: piece, level });
        part += 1;
      }
    }
  }

  /**
   * @param {{ record: number, part: number }} place
   * @returns {number}  The index of that row, or of the next one there is.
   */
  indexOf({ record, part }) {
    let low = 0;
    let high = this.count;
    while (low < high) {
      const middle = (low + high) >> 1;
      const row = this.at(middle);
      if (row !== undefined && (row.record < record || (row.record === record && row.part < part))) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    return low;
  }

  /**
   * @param {LogPlace} place
   * @param {number} page  How many rows fit in view.
   * @returns {number}  The index of the first row in view.
   */
  top(place, page) {
    const last = Math.max(0, this.count - page);
    return place.kind === "following" ? last : Math.min(last, this.indexOf(place.top));
  }

  /**
   * The place after the view moved so that `index` is its first row. The cursor stays in view, and the end follows.
   *
   * @param {LogPlace} place
   * @param {number} index
   * @param {number} page
   * @returns {LogPlace}
   */
  scrolledTo(place, index, page) {
    const last = this.count - page;
    const top = Math.max(0, Math.min(last, index));
    if (index >= last && last > 0) {
      return FOLLOWING;
    }
    const newest = this.at(this.count - 1)?.record ?? 0;
    const cursor = place.kind === "following" ? newest : place.cursor;
    const first = this.at(top)?.record ?? 0;
    const lowest = this.at(Math.min(this.count, top + page) - 1)?.record ?? newest;
    return this.#held(top, Math.max(first, Math.min(lowest, cursor)), page);
  }

  /**
   * @param {LogPlace} place
   * @param {LogMove} move
   * @param {number} page
   * @returns {LogPlace}
   */
  moved(place, move, page) {
    const top = this.top(place, page);
    switch (move) {
      case "start":
        return this.scrolledTo(place, 0, page);
      case "end":
        return FOLLOWING;
      case "page-up":
        return this.scrolledTo(place, top - page, page);
      case "page-down":
        return this.scrolledTo(place, top + page, page);
      case "up":
      case "down": {
        const newest = this.at(this.count - 1)?.record ?? 0;
        const oldest = this.at(0)?.record ?? 0;
        const from = place.kind === "following" ? newest : place.cursor;
        const cursor = Math.max(oldest, Math.min(newest, from + (move === "up" ? -1 : 1)));
        const first = this.indexOf({ record: cursor, part: 0 });
        const end = this.indexOf({ record: cursor + 1, part: 0 });
        return this.#held(Math.min(first, Math.max(top, end - page)), cursor, page);
      }
    }
  }

  /**
   * The place after a press on a row: the cursor goes there and the view stays.
   *
   * @param {string} key
   * @param {number} top  The index of the first row in view.
   * @param {number} page
   * @returns {LogPlace}
   */
  pressed(key, top, page) {
    return this.#held(top, Number.parseInt(key, 10), page);
  }

  /**
   * @param {number} top
   * @param {number} cursor
   * @param {number} page
   * @returns {LogPlace}
   */
  #held(top, cursor, page) {
    const row = this.at(top);
    const atEnd = top >= this.count - page && cursor === this.at(this.count - 1)?.record;
    return row === undefined || atEnd ? FOLLOWING : { kind: "held", cursor, top: { record: row.record, part: row.part } };
  }

  /**
   * A place in an older log of the same run, found again in this one after collie sent its records anew.
   *
   * @param {LogPlace} place
   * @param {import("./records.js").RunLog} older
   * @returns {LogPlace | null}  Null while the records from there are still to come; the oldest kept line when they are gone for good.
   */
  found(place, older) {
    if (place.kind === "following" || older === this.#log) {
      return place;
    }
    const wanted = older.at(place.top.record);
    const newest = this.#log.at(this.#log.added - 1);
    if (wanted !== undefined && !this.#log.caughtUp && (newest === undefined || newest.ts <= wanted.ts)) {
      return null;
    }
    const same = this.#same(wanted);
    const top = same === null ? { record: this.#log.oldest, part: 0 } : { record: same, part: place.top.part };
    return { kind: "held", cursor: this.#same(older.at(place.cursor)) ?? top.record, top };
  }

  /** @param {import("./protocol.js").LogRecord | undefined} wanted */
  #same(wanted) {
    if (wanted === undefined) {
      return null;
    }
    for (let number = this.#log.added - 1; number >= this.#log.oldest; number -= 1) {
      const record = this.#log.at(number);
      if (record?.ts === wanted.ts && record.line === wanted.line) {
        return number;
      }
    }
    return null;
  }

  /**
   * @param {LogPlace} place
   * @param {number} page
   * @returns {number}  How many rows are below the view.
   */
  below(place, page) {
    return Math.max(0, this.count - page - this.top(place, page));
  }
}
