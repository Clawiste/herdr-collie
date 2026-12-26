import { wrap } from "./log-rows.js";

/** From which width the lists stand beside the content, and from which the tabs stand beside the running list, in points. */
const WIDE = 860;
const MEDIUM = 520;

const SIDEBAR = 290;
const LINE = 20;
/** What the parts of the content take at most, in points. */
const PART = { name: 42, header: 104, tabs: 36, tools: 44, stackedTools: 78, bottom: 32 };

/**
 * How much of the content there is height for, beside its lines: `whole` is all of it, `plain` has no tools, and `bare` only the name's
 * line and the tabs.
 *
 * @typedef {"whole" | "plain" | "bare"} Chrome
 */

/**
 * Where the parts of the panel are, in points. `room` is the content's width, `sidebar` the width of the lists beside it and `lists`
 * the height of the lists above it; these two are null while the lists are hidden.
 *
 * `tools` says whether the log's tools stand in one row or in two.
 *
 * @typedef {{ room: number, chrome: Chrome, tools: "row" | "stacked" }} ContentLayout
 */
/**
 * @typedef {ContentLayout & ({ kind: "wide", sidebar: number | null }
 *   | { kind: "medium", lists: number | null }
 *   | { kind: "narrow", lists: number | null })} Layout
 */

/** How wide the content must be for the log's tools to stand in one row with their widest counts, in points. */
const ROW_OF_TOOLS = 700;

/**
 * @param {number} height  Left for the content and its lines.
 * @param {number} room  Its width.
 * @returns {ContentLayout}
 */
function contentIn(height, room) {
  const tools = room >= ROW_OF_TOOLS ? "row" : "stacked";
  const plain = PART.header + PART.tabs;
  const whole = plain + (tools === "row" ? PART.tools : PART.stackedTools);
  return { room, tools, chrome: height >= whole + 5 * LINE ? "whole" : height >= plain + 4 * LINE ? "plain" : "bare" };
}

/**
 * @param {number} width  Of the panel; 0 until it is laid out, which counts as a wide one.
 * @param {number} height
 * @param {boolean} sidebar  Whether the person has it shown.
 * @returns {Layout}
 */
export function layoutOf(width, height, sidebar) {
  const left = (height === 0 ? 800 : height) - PART.bottom;
  if (width === 0 || width >= WIDE) {
    const whole = width === 0 ? 1200 : width;
    return { kind: "wide", sidebar: sidebar ? SIDEBAR : null, ...contentIn(left, sidebar ? whole - SIDEBAR : whole) };
  }
  const kind = width >= MEDIUM ? "medium" : "narrow";
  const [share, most, least] = kind === "medium" ? [0.4, 260, 84] : [0.45, 340, 120];
  const spare = left - PART.name - PART.tabs - 3 * LINE;
  const lists = sidebar ? Math.round(Math.min(most, share * left, Math.max(least, spare))) : null;
  return { kind, lists, ...contentIn(left - (lists ?? 0), width) };
}

/** From which width on a docked panel has room for a word in its search field, in points. */
const WORD_IN_SEARCH = 330;

/** @param {number | null} docked  The width of a docked panel, 0 until it is laid out; null for any other panel. */
export function searchHint(docked) {
  return docked !== null && docked < WORD_IN_SEARCH ? "/" : "search";
}

/** Letters by their share of the text's size, a little more than Herdr's interface font needs. */
const THIN = /[ijl.I,:;'|!()[\] ·frt]/u;
const BROAD = /[mwMWA-Z%@\u2190-\u2bff\u2026]/u;

/**
 * How wide a line of text is at most, in points, without asking the app.
 *
 * @param {string} text
 * @param {number} size  Of the text.
 */
export function widthOf(text, size) {
  let sum = 0;
  for (const character of text) {
    if (character.charCodeAt(0) < 0x300) {
      sum += THIN.test(character) ? 0.36 : /[mwMW]/.test(character) ? 0.9 : BROAD.test(character) ? 0.72 : 0.61;
    } else {
      sum += BROAD.test(character) ? 0.95 : wrap(`${character}x`, 2, false).length > 1 ? 1.05 : 0.7;
    }
  }
  return sum * size;
}

/**
 * How wide boxes with these texts are in a row.
 *
 * @param {readonly string[]} texts
 * @param {{ size: number, box: number, gap: number }} look  `box` is what a box takes beside its text.
 */
export function rowWidth(texts, { size, box, gap }) {
  return texts.reduce((sum, text) => sum + widthOf(text, size) + box + gap, -gap);
}

/**
 * The first wording that fits, else the last: they are given from the most to the fewest words.
 *
 * @template T
 * @param {readonly [T, ...T[]]} wordings
 * @param {(wording: T) => boolean} fits
 * @returns {T}
 */
export function firstFit(wordings, fits) {
  return wordings.find(fits) ?? /** @type {T} */ (wordings.at(-1));
}

/** Less than this is no word any more, in points. */
const LEAST_WORD = 24;

/**
 * As many of the texts as fit a line, in their order, the last one perhaps cut.
 *
 * @param {readonly string[]} texts
 * @param {{ size: number, gap: number }} look
 * @param {number} room
 */
export function fitting(texts, { size, gap }, room) {
  let left = room;
  const shown = [];
  for (const text of texts) {
    if (left < LEAST_WORD && widthOf(text, size) > left) {
      break;
    }
    shown.push(cut(text, size, left));
    left -= widthOf(text, size) + gap;
  }
  return shown;
}

/**
 * The text, or its start with "…" when it is too wide.
 *
 * @param {string} text
 * @param {number} size
 * @param {number} room
 */
export function cut(text, size, room) {
  if (widthOf(text, size) <= room) {
    return text;
  }
  let shown = "";
  for (const character of text) {
    if (widthOf(`${shown}${character}\u2026`, size) > room) {
      break;
    }
    shown += character;
  }
  return `${shown.trimEnd()}\u2026`;
}
