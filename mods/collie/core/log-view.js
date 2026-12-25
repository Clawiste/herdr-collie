import { clock } from "./age.js";

/** @typedef {import("./protocol.js").LogRecord} LogRecord */
/** @typedef {"error" | "warn" | "info" | "debug"} Level */
/** @typedef {"build" | "stdout" | "stderr"} Source */
/** @typedef {"time" | "level" | "source" | "pid"} Column */

/**
 * A rule the person put across the log.
 *
 * @typedef {object} Mark
 * @property {number} place  Between the numbers of the two records around it.
 * @property {number} ts  When it was put there, in Unix milliseconds.
 */

/** @typedef {{ kind: "some", records: ReadonlySet<number> } | { kind: "all" }} Expanded  The records shown with all their lines. */

/**
 * What one panel shows of a run's log.
 *
 * @typedef {object} LogView
 * @property {string} filter  As typed: words, `level=` and `source=`.
 * @property {string} search
 * @property {Level | null} level  This level and worse; null for all.
 * @property {Source | null} source
 * @property {Expanded} expanded
 * @property {readonly Mark[]} marks  Oldest first.
 * @property {number} cleared  The number of the first record that is not cleared away.
 * @property {readonly Column[]} columns  The metadata on show, in the order of `COLUMNS`.
 */

/** @type {readonly Column[]} */
export const COLUMNS = ["time", "level", "source", "pid"];

/** @type {readonly Level[]}  Worst first. */
const LEVELS = ["error", "warn", "info", "debug"];

/** @type {readonly Source[]} */
const SOURCES = ["build", "stdout", "stderr"];

/** @type {Record<Source, string>} */
const SOURCE_WORDS = { build: "build", stdout: "out", stderr: "err" };

/** @param {LogRecord} record */
export function levelOf({ level = "info" }) {
  return level;
}

/** @param {LogRecord} record */
function sourceOf({ source = "stdout" }) {
  return source;
}

/**
 * @param {string | null} text  The columns as stored: a JSON list.
 * @returns {readonly Column[]}  Without the pid when nothing usable was stored.
 */
export function columnsFrom(text) {
  try {
    /** @type {unknown} */
    const stored = JSON.parse(text ?? "");
    if (Array.isArray(stored) && stored.every((column) => COLUMNS.some((known) => known === column))) {
      return COLUMNS.filter((column) => stored.includes(column));
    }
  } catch {
    // The same as nothing stored.
  }
  return ["time", "level", "source"];
}

/**
 * @param {LogView} view
 * @returns {{ takes: (record: LogRecord) => boolean, matches: (text: string) => boolean }}
 *   A record is shown when `takes` agrees to its level and source and `matches` to its printed text.
 */
export function filterOf({ filter, level, source }) {
  /** @type {Level | undefined} */
  let typedLevel;
  /** @type {Source | undefined} */
  let typedSource;
  const words = [];
  for (const word of filter.split(/\s+/u)) {
    if (word.startsWith("level=")) {
      typedLevel = LEVELS.find((name) => word === `level=${name}`);
    } else if (word.startsWith("source=")) {
      typedSource = SOURCES.find((name) => word === `source=${name}`);
    } else if (word !== "") {
      words.push(word.toLowerCase());
    }
  }
  const wanted = words.join(" ");
  const worst = Math.min(...[typedLevel, level].map((name) => (name ? LEVELS.indexOf(name) : LEVELS.length)));
  const sources = [typedSource, source].filter((name) => name !== undefined && name !== null);
  return {
    takes: (record) => LEVELS.indexOf(levelOf(record)) <= worst && sources.every((name) => name === sourceOf(record)),
    matches: (text) => wanted === "" || text.toLowerCase().includes(wanted),
  };
}

/**
 * @param {LogRecord} one
 * @param {LogRecord} other
 * @param {readonly Column[]} columns
 */
export function sameMetadata(one, other, columns) {
  return columns.every((column) => {
    switch (column) {
      case "time":
        return one.ts === other.ts;
      case "level":
        return levelOf(one) === levelOf(other);
      case "source":
        return sourceOf(one) === sourceOf(other);
      case "pid":
        return true;
    }
  });
}

/**
 * @param {LogRecord} record
 * @param {readonly Column[]} columns
 * @param {number | null} pid
 * @returns {string}  As "14:01:48.120 · E · err · pid 48213".
 */
export function metadata(record, columns, pid) {
  return columns
    .map((column) => {
      switch (column) {
        case "time":
          return `${clock(record.ts)}.${String(new Date(record.ts).getMilliseconds()).padStart(3, "0")}`;
        case "level":
          return levelOf(record).charAt(0).toUpperCase();
        case "source":
          return SOURCE_WORDS[sourceOf(record)];
        case "pid":
          return `pid ${pid === null ? "-" : String(pid)}`;
      }
    })
    .join(" · ");
}
