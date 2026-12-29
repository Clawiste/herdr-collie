import { filterOf, levelOf, metadata, sameMetadata } from "./log-view.js";
import { KEPT_RECORDS } from "./records.js";

/** @typedef {import("./log-view.js").LogView} LogView */
/** @typedef {import("./protocol.js").LogRecord} LogRecord */

/**
 * One line on screen: a record or a part of one, the metadata under a group of records, or a mark.
 *
 * @typedef {{ record: number, part: number }
 *   & ({ kind: "text", text: string, wrapped: boolean, level: import("./log-view.js").Level, hit: boolean, fold: Fold | null }
 *     | { kind: "metadata", of: LogRecord }
 *     | { kind: "mark", ts: number })} LogRow
 *   `record` is the record's number in its `RunLog`, for metadata that of the record above it, and for a mark its place between two.
 *   `part` is 0 for the first line. `wrapped` says that the text goes on from the row before, with no newline between them.
 */

/** @typedef {{ record: number, part: number, column: number }} LogEnd  One end of a selection: in a text row, after `column` cells. */

/** @typedef {{ open: boolean, hidden: number }} Fold  Of a record with many lines; `hidden` lines are to be counted after this row. */

/**
 * Where the person is in a log. `cursor` is the record or mark they chose, in view or not, null for none. `following` keeps the end in
 * view. `held` stays where it is while new lines come: `top` is the first row in view.
 *
 * @typedef {{ cursor: number | null }
 *   & ({ kind: "following" } | { kind: "held", top: { record: number, part: number } })} LogPlace
 */

/**
 * `match` and `mark` go to the nearest one above or below the first line in view.
 *
 * @typedef {"up" | "down" | "page-up" | "page-down" | "start" | "end"
 *   | "older-match" | "newer-match" | "older-mark" | "newer-mark"} LogMove
 */

/** @type {LogPlace}  At the end with nothing chosen. */
export const FOLLOWING = { kind: "following", cursor: null };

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
 * @param {boolean} plain  Whether `PLAIN` is known to match the text.
 * @returns {string[]}  At least one line; none wider than `columns`.
 */
export function wrap(text, columns, plain) {
  /** @type {string[]} */
  const lines = [];
  if (plain) {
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
 * Each character with the columns it starts and ends at. One that takes no cell has those of the character it belongs to.
 *
 * @param {string} text
 */
function* placed(text) {
  let start = 0;
  let end = 0;
  let joined = false;
  for (const character of text) {
    const taken = joined ? 0 : cells(character);
    joined = character === "\u200d";
    if (taken > 0) {
      start = end;
      end += taken;
    }
    yield { character, start, end };
  }
}

/**
 * @param {string} text
 * @param {number} x  In cells, from the text's left edge.
 * @returns {number}  The column of the nearest gap between two characters; for `Infinity` the text's width.
 */
export function columnAt(text, x) {
  let width = 0;
  for (const { start, end } of placed(text)) {
    if (x < (start + end) / 2) {
      return start;
    }
    width = end;
  }
  return width;
}

/**
 * @param {string} text
 * @param {number} from  In cells, as `to`.
 * @param {number} to
 */
export function cut(text, from, to) {
  let part = "";
  for (const { character, start } of placed(text)) {
    if (start >= from && start < to) {
      part += character;
    }
  }
  return part;
}

/**
 * Without U+FE0F, which would draw some one-cell signs as a wider emoji, and without terminal control sequences and control characters.
 *
 * @param {string} line
 */
export function printable(line) {
  return (
    line
      .replaceAll("\t", "    ")
      // eslint-disable-next-line no-control-regex -- control characters are what it takes out
      .replaceAll(/\x1b\[[0-?]*[ -/]*[@-~]|\ufe0f|[\x00-\x09\x0b-\x1f\x7f]/g, "")
  );
}

/** @param {number} count  How many lines a folded record hides. */
export function hiddenLines(count) {
  return ` +${String(count)} lines`;
}

/**
 * @param {string} text
 * @param {boolean} plain
 */
function width(text, plain) {
  if (plain) {
    return text.length;
  }
  let taken = 0;
  for (const character of text) {
    taken += cells(character);
  }
  return taken;
}

/** A run's log as lines on screen, all of one height. */
export class LogRows {
  #log;
  #columns;
  #view;
  #pid;
  #filter;
  #searched;
  /** @type {LogRow[]}  Those before `#first` are dropped already. */
  #rows = [];
  #first = 0;
  /** The number of the next record to read. */
  #next = 0;
  /** How many of the view's marks are rows. */
  #marked = 0;
  /** @type {{ number: number, record: LogRecord } | null}  The record shown last, when no mark is below it. */
  #newest = null;
  /** @type {import("./log-view.js").Level[]}  Of the records the log keeps, each at its number in a ring. */
  #levels = [];
  #counts = { error: 0, warn: 0, info: 0, debug: 0 };

  /**
   * @param {import("./records.js").RunLog} log
   * @param {number} columns  How many characters fit on a line.
   * @param {LogView} view
   * @param {number | null} pid  The run's process, for the metadata.
   */
  constructor(log, columns, view, pid) {
    this.#log = log;
    this.#columns = columns;
    this.#view = view;
    this.#pid = pid;
    this.#filter = filterOf(view);
    this.#searched = view.search.toLowerCase();
    this.#next = view.cleared;
    this.update(view);
  }

  get log() {
    return this.#log;
  }

  /** How many records there are of each level, whatever the filter hides. */
  get counts() {
    return this.#counts;
  }

  /**
   * @param {import("./records.js").RunLog} log
   * @param {number} columns
   * @param {LogView} view
   * @param {number | null} pid
   * @returns {boolean}  Whether `update` is enough to show that, so nothing has to be made anew.
   */
  shows(log, columns, view, pid) {
    const mine = this.#view;
    return (
      log === this.#log &&
      columns === this.#columns &&
      (pid === this.#pid || !view.columns.includes("pid")) &&
      view.filter === mine.filter &&
      view.search === mine.search &&
      view.level === mine.level &&
      view.source === mine.source &&
      view.expanded === mine.expanded &&
      view.cleared === mine.cleared &&
      view.columns === mine.columns &&
      view.marks.length >= this.#marked &&
      view.marks.every(({ place }, index) => (index < this.#marked ? mine.marks[index]?.place === place : place > this.#next - 1))
    );
  }

  get count() {
    return this.#rows.length - this.#first;
  }

  /** Whether the filter hides every record there is, so that at most marks are left. */
  get hidesAll() {
    let first = 0;
    while (this.at(first)?.kind === "mark") {
      first += 1;
    }
    const { error, warn, info, debug } = this.#counts;
    return first === this.count && error + warn + info + debug > 0;
  }

  /** @param {LogRecord} record  Of a metadata row. */
  metadata(record) {
    return metadata(record, this.#view.columns, this.#pid);
  }

  /** @param {number} index */
  at(index) {
    return index < 0 ? undefined : this.#rows[this.#first + index];
  }

  /**
   * Adds the rows of the records and marks that came since, and drops those of records the log no longer keeps.
   *
   * @param {LogView} view  One that `shows` agrees to: it may have more marks than before.
   * @returns {{ added: number, dropped: number }}
   */
  update(view) {
    this.#view = view;
    const { added: end, oldest } = this.#log;
    const before = this.#rows.length;
    for (let number = Math.max(this.#next, oldest); number < end; number += 1) {
      const record = this.#log.at(number);
      if (record !== undefined) {
        this.#addMarks(number, oldest);
        this.#add(number, record);
      }
    }
    this.#addMarks(end, oldest);
    this.#describe();
    this.#next = Math.max(this.#next, end);
    const added = this.#rows.length - before;
    const first = this.#first;
    while (Math.ceil(this.#rows[this.#first]?.record ?? oldest) < oldest) {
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
   * @param {number} end  The number of the record that comes after them.
   * @param {number} oldest
   */
  #addMarks(end, oldest) {
    for (;;) {
      const mark = this.#view.marks[this.#marked];
      if (mark === undefined || mark.place > end) {
        return;
      }
      this.#marked += 1;
      if (Math.ceil(mark.place) >= oldest) {
        this.#describe();
        this.#newest = null;
        this.#rows.push({ kind: "mark", record: mark.place, part: 0, ts: mark.ts });
      }
    }
  }

  /**
   * @param {number} number
   * @param {LogRecord} record
   */
  #add(number, record) {
    const level = levelOf(record);
    const slot = number % KEPT_RECORDS;
    const replaced = this.#levels[slot];
    if (replaced !== undefined) {
      this.#counts[replaced] -= 1;
    }
    this.#levels[slot] = level;
    this.#counts[level] += 1;
    if (!this.#filter.takes(record)) {
      return;
    }
    const plain = PLAIN.test(record.line);
    const printed = plain ? record.line : printable(record.line);
    if (!this.#filter.matches(printed)) {
      return;
    }
    if (this.#newest !== null && !sameMetadata(this.#newest.record, record, this.#view.columns)) {
      this.#describe();
    } else if (this.count > 0 && this.#rows.at(-1)?.kind === "metadata") {
      this.#rows.pop();
    }
    const [first = "", ...rest] = (printed.endsWith("\n") ? printed.slice(0, -1) : printed).split("\n");
    const { expanded } = this.#view;
    const open = expanded.kind === "all" || expanded.records.has(number);
    let part = 0;
    /**
     * @param {string} text
     * @param {boolean} wrapped
     * @param {boolean} hit
     * @param {number} hidden
     */
    const push = (text, wrapped, hit, hidden) => {
      const fold = rest.length === 0 ? null : { open, hidden };
      this.#rows.push({ kind: "text", record: number, part, text, wrapped, level, hit, fold });
      part += 1;
    };
    for (const text of open ? [first, ...rest] : [first]) {
      const hit = this.#searched !== "" && text.toLowerCase().includes(this.#searched);
      const simple = plain || PLAIN.test(text);
      const pieces = wrap(text, this.#columns, simple);
      const last = pieces.length - 1;
      const hidden = open ? 0 : rest.length;
      const counted = hidden > 0 && width(pieces[last] ?? "", simple) + hiddenLines(hidden).length > this.#columns;
      pieces.forEach((piece, index) => {
        push(piece, index > 0, hit, index === last && !counted ? hidden : 0);
      });
      if (counted) {
        push("", true, hit, hidden);
      }
    }
    this.#newest = { number, record };
  }

  /** Puts the metadata under the record shown last, unless it is there. */
  #describe() {
    const last = this.#rows.at(-1);
    if (this.#newest === null || last?.kind !== "text" || this.#view.columns.length === 0) {
      return;
    }
    const { number, record } = this.#newest;
    this.#rows.push({ kind: "metadata", record: number, part: last.part + 1, of: record });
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
   * The place after the view moved so that `index` is its first row. The cursor stays on its record, and the end follows.
   *
   * @param {LogPlace} place
   * @param {number} index
   * @param {number} page
   * @returns {LogPlace}  The same object when the view cannot move.
   */
  scrolledTo(place, index, page) {
    const last = this.count - page;
    const { cursor } = place;
    if (last <= 0 || (index >= last && place.kind === "following")) {
      return place;
    }
    const row = this.at(Math.max(0, index));
    return index >= last || row === undefined
      ? { kind: "following", cursor }
      : { kind: "held", cursor, top: { record: row.record, part: row.part } };
  }

  /**
   * @param {LogPlace} place
   * @param {LogMove} move
   * @param {number} page
   * @returns {LogPlace | null}  Null when there is no further match or mark.
   */
  moved(place, move, page) {
    const top = this.top(place, page);
    switch (move) {
      case "start":
        return this.scrolledTo(place, 0, page);
      case "end":
        return { kind: "following", cursor: place.cursor };
      case "page-up":
        return this.scrolledTo(place, top - page, page);
      case "page-down":
        return this.scrolledTo(place, top + page, page);
      case "up":
      case "down": {
        if (this.hidesAll) {
          return place;
        }
        const from = this.cursor(place);
        if (from === null) {
          const row = this.at(move === "up" ? Math.min(this.count, top + page) - 1 : top);
          return row === undefined ? place : this.#revealed(row.record, top, page);
        }
        const next = move === "up" ? this.indexOf({ record: from, part: 0 }) - 1 : this.#after(from);
        return this.#revealed(this.at(next)?.record ?? from, top, page);
      }
      case "older-match":
      case "older-mark":
      case "newer-match":
      case "newer-mark": {
        const by = move.startsWith("older") ? -1 : 1;
        for (let index = top + by; index >= 0 && index < this.count; index += by) {
          const row = this.at(index);
          if (move.endsWith("mark") ? row?.kind === "mark" : row?.kind === "text" && row.hit) {
            return this.scrolledTo(place, index, page);
          }
        }
        return null;
      }
    }
  }

  /**
   * @param {LogPlace} place
   * @returns {number | null}  The chosen record or mark, in view or not. Null when there is none, or it is hidden or dropped.
   */
  cursor({ cursor }) {
    return cursor !== null && this.at(this.indexOf({ record: cursor, part: 0 }))?.record === cursor ? cursor : null;
  }

  /** @param {number} record */
  #after(record) {
    return this.indexOf({ record, part: Infinity });
  }

  /**
   * @param {number} number
   * @returns {boolean}  Whether that record has lines that can be folded away.
   */
  folds(number) {
    const row = this.at(this.indexOf({ record: number, part: 0 }));
    return row?.record === number && row.kind === "text" && row.fold !== null;
  }

  /**
   * The place after the chosen record got more or fewer lines: the view moves no further than it takes to show it.
   *
   * @param {LogPlace} place
   * @param {number} page
   * @returns {LogPlace}  The same object when no chosen record is shown.
   */
  revealed(place, page) {
    const cursor = this.cursor(place);
    return cursor === null ? place : this.#revealed(cursor, this.top(place, page), page);
  }

  /**
   * @param {number} cursor
   * @param {number} top
   * @param {number} page
   */
  #revealed(cursor, top, page) {
    const first = this.indexOf({ record: cursor, part: 0 });
    const lowest = this.#after(cursor) - page;
    const stays = lowest > first && first >= top && first < top + page;
    return this.#held(stays ? top : Math.min(first, Math.max(top, lowest)), cursor, page);
  }

  /**
   * The place after a press on a row: its record is chosen and the view stays.
   *
   * @param {string} key
   * @param {number} top  The index of the first row in view.
   * @param {number} page
   * @returns {LogPlace}
   */
  pressed(key, top, page) {
    return this.#held(top, Number.parseFloat(key), page);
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
    return row === undefined || atEnd
      ? { kind: "following", cursor }
      : { kind: "held", cursor, top: { record: row.record, part: row.part } };
  }

  /**
   * A place in an older log of the same run, found again in this one after collie sent its records anew.
   *
   * @param {LogPlace} place
   * @param {import("./records.js").RunLog} older
   * @returns {LogPlace | null}  Null while the records from there or the chosen one are still to come. When they are gone for good, the
   *   oldest kept line is on top and nothing is chosen.
   */
  found(place, older) {
    if (older === this.#log) {
      return place;
    }
    const newest = this.#log.at(this.#log.added - 1);
    const isToCome = [place.cursor, place.kind === "held" ? place.top.record : null].some((number) => {
      const wanted = number === null ? undefined : older.at(Math.floor(number));
      return wanted !== undefined && (newest === undefined || newest.ts <= wanted.ts);
    });
    if (isToCome && !this.#log.caughtUp) {
      return null;
    }
    const cursor = place.cursor === null ? null : this.#now(place.cursor, older);
    if (place.kind === "following") {
      return { kind: "following", cursor };
    }
    const same = this.#now(place.top.record, older);
    const top = same === null ? { record: this.#log.oldest, part: 0 } : { record: same, part: place.top.part };
    return { kind: "held", cursor, top };
  }

  /**
   * What a view of an older log of the same run shows, in this one's numbers.
   *
   * @param {LogView} view
   * @param {import("./records.js").RunLog} older
   * @returns {LogView}
   */
  viewOf(view, older) {
    const { expanded } = view;
    const before = this.#now(view.cleared - 1, older);
    return {
      ...view,
      expanded:
        expanded.kind === "all"
          ? expanded
          : { kind: "some", records: new Set([...expanded.records].flatMap((number) => this.#now(number, older) ?? [])) },
      marks: view.marks.flatMap((mark) => {
        const place = this.#now(mark.place, older);
        return place === null ? [] : [{ ...mark, place }];
      }),
      cleared: before === null ? 0 : before + 1,
    };
  }

  /**
   * @param {number} number  Of a record in the older log, or a mark's place.
   * @param {import("./records.js").RunLog} older
   */
  #now(number, older) {
    if (older.added === 0) {
      return number;
    }
    for (const beside of new Set([Math.floor(number), Math.ceil(number)])) {
      const same = this.#same(older.at(beside));
      if (same !== null) {
        return same + number - beside;
      }
    }
    return null;
  }

  /** @param {LogRecord | undefined} wanted */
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

  /**
   * @param {number} index  Of the row under the pointer. One past either end counts as the row at that end.
   * @param {number} x  How far into its text the pointer is, in cells.
   * @returns {LogEnd | null}  There, or in the nearest text when that row has none. Null when there is no text at all.
   */
  endAt(index, x) {
    const pointed = Math.max(0, Math.min(this.count - 1, index));
    let near = pointed;
    while (near >= 0 && this.at(near)?.kind !== "text") {
      near -= 1;
    }
    if (near < 0) {
      near = pointed;
      while (near < this.count && this.at(near)?.kind !== "text") {
        near += 1;
      }
    }
    const row = this.at(near);
    return row?.kind === "text"
      ? { record: row.record, part: row.part, column: columnAt(row.text, near === pointed ? x : near < pointed ? Infinity : 0) }
      : null;
  }

  /**
   * @param {{ from: LogEnd, to: LogEnd }} selection  Its ends in either order.
   * @param {number} index
   * @returns {{ from: number, to: number } | null}  The columns of that row's text that are selected. Null when none are.
   */
  marked(selection, index) {
    const row = this.at(index);
    const { first, last } = this.#span(selection);
    if (row?.kind !== "text" || index < first.index || index > last.index) {
      return null;
    }
    const from = index === first.index ? first.column : 0;
    const to = index === last.index ? last.column : columnAt(row.text, Infinity);
    return from < to ? { from, to } : null;
  }

  /**
   * @param {{ from: LogEnd, to: LogEnd }} selection  Its ends in either order.
   * @returns {string}  The selected text as it is shown, but without the breaks that only the width made. Empty when nothing is left of it.
   */
  copied(selection) {
    const { first, last } = this.#span(selection);
    /** @type {string[]} */
    const pieces = [];
    for (let index = first.index; index <= last.index; index += 1) {
      const row = this.at(index);
      if (row?.kind === "text") {
        const from = index === first.index ? first.column : 0;
        const to = index === last.index ? last.column : Infinity;
        pieces.push(pieces.length === 0 || row.wrapped ? "" : "\n", from === 0 && to === Infinity ? row.text : cut(row.text, from, to));
      }
    }
    return pieces.join("");
  }

  /**
   * Where a selection is now. An end whose record was dropped is at the start of the oldest row.
   *
   * @param {{ from: LogEnd, to: LogEnd }} selection
   */
  #span({ from, to }) {
    const isForward = (from.record - to.record || from.part - to.part || from.column - to.column) <= 0;
    /** @param {LogEnd} end */
    const now = (end) => {
      const index = this.indexOf(end);
      return { index, column: this.at(index)?.record === end.record ? end.column : 0 };
    };
    return isForward ? { first: now(from), last: now(to) } : { first: now(to), last: now(from) };
  }
}
