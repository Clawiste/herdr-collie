import { cut, rowWidth, widthOf } from "./layout.js";

/**
 * What a command does. The panel's state decides whether it can do it now.
 *
 * @typedef {{ kind: "step", by: 1 | -1 }
 *   | { kind: "section", by: 1 | -1 }
 *   | { kind: "open", what: "filter" | "search" | "columns" | "targets" | "devices" | "runtimes" }
 *   | { kind: "run" | "failed" | "stop" | "browse" | "jump" | "pin" | "block" | "tests" | "recent" | "dibs" | "content" | "problems" | "only-new" | "next-kind" | "rescan" | "head" | "enter" | "copy" | "check" | "back" | "quit" | "help" | "sidebar" }
 *   | LogAction} CommandAction
 */
/**
 * What only does something once there is a log.
 *
 * @typedef {{ kind: "log", move: import("./log-rows.js").LogMove } | { kind: "fold-all" | "mark" | "clear" }} LogAction
 */

/** @typedef {{ name: string, keys: string[], does: CommandAction }} Command */

/**
 * Every command of the panel. `HELP` has the words for their keys.
 *
 * @type {readonly Command[]}
 */
export const COMMANDS = [
  { name: "quit", keys: ["q"], does: { kind: "quit" } },
  { name: "help", keys: ["?", "shift-/"], does: { kind: "help" } },
  { name: "sidebar", keys: ["z"], does: { kind: "sidebar" } },
  { name: "run", keys: ["r", "shift-r"], does: { kind: "run" } },
  { name: "failed", keys: ["shift-f"], does: { kind: "failed" } },
  { name: "stop", keys: ["s"], does: { kind: "stop" } },
  { name: "open", keys: ["o"], does: { kind: "browse" } },
  { name: "terminal", keys: ["a"], does: { kind: "jump" } },
  { name: "pin", keys: ["shift-p"], does: { kind: "pin" } },
  { name: "report", keys: ["t"], does: { kind: "content" } },
  { name: "problems", keys: ["p"], does: { kind: "problems" } },
  { name: "next-block", keys: ["tab"], does: { kind: "block" } },
  { name: "previous-block", keys: ["shift-tab"], does: { kind: "block" } },
  { name: "targets", keys: ["1"], does: { kind: "open", what: "targets" } },
  { name: "tests", keys: ["2"], does: { kind: "tests" } },
  { name: "history", keys: ["3"], does: { kind: "recent" } },
  { name: "dibs", keys: ["4"], does: { kind: "dibs" } },
  { name: "next", keys: ["j", "down"], does: { kind: "step", by: 1 } },
  { name: "previous", keys: ["k", "up"], does: { kind: "step", by: -1 } },
  { name: "next-section", keys: ["right"], does: { kind: "section", by: 1 } },
  { name: "previous-section", keys: ["left"], does: { kind: "section", by: -1 } },
  { name: "mark-test", keys: ["space"], does: { kind: "check" } },
  { name: "device", keys: ["d"], does: { kind: "open", what: "devices" } },
  { name: "runtime", keys: ["i"], does: { kind: "open", what: "runtimes" } },
  { name: "head", keys: ["h"], does: { kind: "head" } },
  { name: "only-new", keys: ["b"], does: { kind: "only-new" } },
  { name: "next-kind", keys: ["w"], does: { kind: "next-kind" } },
  { name: "rescan", keys: ["u"], does: { kind: "rescan" } },
  { name: "enter", keys: ["enter"], does: { kind: "enter" } },
  { name: "back", keys: ["escape"], does: { kind: "back" } },
  { name: "start-of-log", keys: ["g", "home"], does: { kind: "log", move: "start" } },
  { name: "end-of-log", keys: ["shift-g", "end"], does: { kind: "log", move: "end" } },
  { name: "page-up", keys: ["pageup"], does: { kind: "log", move: "page-up" } },
  { name: "page-down", keys: ["pagedown"], does: { kind: "log", move: "page-down" } },
  { name: "older-match", keys: ["n"], does: { kind: "log", move: "older-match" } },
  { name: "newer-match", keys: ["shift-n"], does: { kind: "log", move: "newer-match" } },
  { name: "older-mark", keys: ["["], does: { kind: "log", move: "older-mark" } },
  { name: "newer-mark", keys: ["]"], does: { kind: "log", move: "newer-mark" } },
  { name: "filter", keys: ["f"], does: { kind: "open", what: "filter" } },
  { name: "search", keys: ["/"], does: { kind: "open", what: "search" } },
  { name: "metadata", keys: ["v"], does: { kind: "open", what: "columns" } },
  { name: "fold-all", keys: ["e"], does: { kind: "fold-all" } },
  { name: "mark", keys: ["m"], does: { kind: "mark" } },
  { name: "clear", keys: ["c"], does: { kind: "clear" } },
  { name: "copy", keys: ["cmd-c"], does: { kind: "copy" } },
];

const BY_WORD = new Map(COMMANDS.flatMap((command) => [command.name, ...command.keys].map((word) => [word, command.does])));

/**
 * @param {string} word  A command's name, or a key as the app spells it: "j", "shift-g".
 * @returns {CommandAction | null}
 */
export function commandOf(word) {
  return BY_WORD.get(word) ?? null;
}

/** @type {ReadonlySet<CommandAction["kind"]>} */
const OUTSIDE = new Set(/** @type {const} */ (["run", "failed", "stop", "browse", "jump", "pin", "head", "enter", "copy", "quit", "help"]));

/**
 * Whether a command can change something outside the panel, at once or by the question it opens, or closes the panel or covers it with a
 * sheet. Bound to a global key it reaches every panel on screen, and only one of them may do that.
 *
 * @param {string} word
 */
export function actsOutside(word) {
  const action = commandOf(word);
  return action !== null && (OUTSIDE.has(action.kind) || (action.kind === "open" && !["filter", "search"].includes(action.what)));
}

/** @type {ReadonlySet<CommandAction["kind"]>} */
const SHOWS = new Set([
  "step",
  "section",
  "block",
  "open",
  "tests",
  "recent",
  "dibs",
  "content",
  "problems",
  "only-new",
  "next-kind",
  "help",
  "sidebar",
  "log",
  "fold-all",
]);

/** @param {string} key */
export function opensField(key) {
  const action = commandOf(key);
  return action?.kind === "open" && ["filter", "search", "targets", "devices"].includes(action.what);
}

/**
 * A key that waits until the panel can do what it asks for. `field`: it opens a text field, so what waits behind it is `text` for that field,
 * up to the `enter` that ends it.
 *
 * @typedef {{ kind: "key" | "field", keystroke: string } | { kind: "text", text: string } | { kind: "enter" }} Waiting
 */

/**
 * What a key pressed before the panel can do what it asks for waits as. Null when it may not wait: of the commands, only one that shows or
 * moves something may.
 *
 * @param {string} key
 * @param {string | undefined} char  What the key types, if anything.
 * @param {readonly Waiting[]} before  What waits already.
 * @returns {Waiting | null}
 */
export function waitsAs(key, char, before) {
  if (!before.some(({ kind }) => kind === "field")) {
    const action = commandOf(key);
    return action !== null && SHOWS.has(action.kind) ? { kind: opensField(key) ? "field" : "key", keystroke: key } : null;
  }
  if (before.some(({ kind }) => kind === "enter")) {
    return null;
  }
  if (key === "enter") {
    return { kind: "enter" };
  }
  return char !== undefined && char >= " " && !/\b(cmd|ctrl)-/.test(key) ? { kind: "text", text: char } : null;
}

/**
 * The keys that work anywhere in the app, also while the panel is closed. Each opens a small mod, since the app hands a mod's commands
 * only to its copies on screen. The repo's `keys.json` binds them.
 *
 * @type {readonly { key: string, mod: string, does: import("./errand.js").Deed, help: string }[]}
 */
export const EVERYWHERE = [
  { key: "cmd-r", mod: "collie-run", does: "run", help: "run or restart" },
  { key: "cmd-u", mod: "collie-test", does: "test", help: "run tests" },
  { key: "cmd-.", mod: "collie-stop", does: "stop", help: "stop" },
];

/** @typedef {"runs" | "dibs" | "log" | "tests" | "problems" | "empty" | "input" | "columns" | "targets" | "devices" | "runtimes" | "take" | "help"} Block  Where the keys go. "dibs" is the running list with a dib selected, "empty" the content without a run. */

/**
 * Every key by where it works, in the words of docs/parity.md. `note` is what these words leave open.
 *
 * @type {readonly { place: string, keys: readonly { keys: readonly string[], words: string, note?: string }[] }[]}
 */
export const HELP = [
  {
    place: "anywhere",
    keys: [
      { keys: ["q"], words: "quit" },
      { keys: ["?"], words: "these keys; ? or esc closes" },
      { keys: ["tab", "\u21e7tab"], words: "next block" },
      { keys: ["1"], words: "choose a target" },
      { keys: ["P"], words: "pin / unpin the target" },
      { keys: ["2"], words: "the target's tests" },
      { keys: ["3"], words: "open / fold the recent runs" },
      { keys: ["4"], words: "next dib in the list" },
      { keys: ["z"], words: "hide / show the sidebar" },
      { keys: ["j", "k", "\u2191", "\u2193"], words: "move in the focused list" },
      { keys: ["r"], words: "run, build or restart" },
      { keys: ["R"], words: "same as r" },
      { keys: ["F"], words: "rerun the failed tests" },
      { keys: ["s"], words: "stop" },
      { keys: ["o"], words: "open its port or simulator" },
      { keys: ["a"], words: "go to its terminal" },
      { keys: ["t"], words: "tests / logs" },
      { keys: ["p"], words: "problems / back" },
      { keys: ["f"], words: "filter the logs" },
      { keys: ["/"], words: "search the logs" },
      { keys: ["v"], words: "metadata columns" },
    ],
  },
  { place: "running", keys: [{ keys: ["\u2190", "\u2192"], words: "previous / next section" }] },
  {
    place: "logs",
    keys: [
      { keys: ["j", "k", "\u2191", "\u2193"], words: "move the cursor a record" },
      { keys: ["enter"], words: "expand / fold the record" },
      { keys: ["esc"], words: "back to the sidebar" },
      { keys: ["cmd-c"], words: "copy the selection, else the chosen record, also while the keys are in the lists" },
    ],
  },
  {
    place: "logs, from anywhere",
    keys: [
      { keys: ["m"], words: "add a mark" },
      { keys: ["[", "]"], words: "older / newer mark" },
      { keys: ["n", "N"], words: "older / newer match" },
      { keys: ["e"], words: "expand all / none" },
      { keys: ["c"], words: "clear" },
      { keys: ["g", "G"], words: "top / end (home end)" },
      { keys: ["pgup", "pgdn"], words: "a page up / down" },
    ],
  },
  {
    place: "tests",
    keys: [
      { keys: ["j", "k", "\u2191", "\u2193"], words: "select a test or group" },
      { keys: ["enter"], words: "open in the logs / fold" },
      { keys: ["cmd-c"], words: "copy the failure" },
      { keys: ["\u2190", "\u2192"], words: "fold / unfold" },
      { keys: ["space"], words: "mark a test or group" },
      { keys: ["r"], words: "the marked, or it, or all", note: "it: the selected test or group; all: the whole target" },
      { keys: ["esc"], words: "unmark all / back" },
    ],
  },
  {
    place: "problems",
    keys: [
      { keys: ["enter"], words: "edit at the line / fold" },
      { keys: ["\u2190", "\u2192"], words: "fold / unfold" },
      { keys: ["b"], words: "new only / all" },
      { keys: ["w"], words: "next kind" },
      { keys: ["u"], words: "rescan" },
      { keys: ["cmd-c"], words: "copy the selection or the problem, or all of a file" },
    ],
  },
  {
    place: "a selected dib",
    keys: [
      { keys: ["x"], words: "release it", note: "stops its run, deletes its simulator or database" },
      { keys: ["n"], words: "renew it for 2h" },
      { keys: ["esc"], words: "back to the run on show" },
    ],
  },
  {
    place: "simulator",
    keys: [
      { keys: ["d"], words: "pick a device" },
      { keys: ["i"], words: "pick a runtime or device" },
      { keys: ["h"], words: "head on / off" },
    ],
  },
  {
    place: "lists, prompts",
    keys: [
      { keys: ["tab", "\u21e7tab"], words: "next / previous row" },
      { keys: ["pgup", "pgdn"], words: "a page up / down" },
      { keys: ["enter"], words: "pick" },
      { keys: ["esc"], words: "close / cancel" },
      { keys: ["type"], words: "filter the targets or devices" },
      { keys: ["space"], words: "flip a metadata column" },
      { keys: ["v"], words: "close the metadata list" },
      { keys: ["y"], words: "take over a held target" },
      { keys: ["n"], words: "don't take it over" },
    ],
  },
  { place: "all of Herdr", keys: EVERYWHERE.map(({ key, help }) => ({ keys: [key], words: help })) },
];

/** @type {ReadonlyMap<string, string>} */
const KEY_CAPS = new Map([
  ["\u2190", "left"],
  ["\u2192", "right"],
  ["\u2191", "up"],
  ["\u2193", "down"],
  ["\u21e7tab", "shift-tab"],
  ["esc", "escape"],
  ["pgup", "pageup"],
  ["pgdn", "pagedown"],
]);

/**
 * @param {string} cap  A key as the help and the hints write it: "F", "esc".
 * @returns {string | null}  As the app spells it; null for "type", which is no key.
 */
export function keystrokeOf(cap) {
  return cap === "type" ? null : (KEY_CAPS.get(cap) ?? (/^[A-Z]$/.test(cap) ? `shift-${cap.toLowerCase()}` : cap));
}

const LOG = /** @type {const} */ ([
  ["/", "search"],
  ["f", "filter"],
  ["m", "mark"],
  ["n N", "match"],
  ["[ ]", "to a mark"],
  ["v", "metadata"],
  ["e", "fold all"],
  ["c", "clear"],
  ["g G", "top, end"],
  ["pgup pgdn", "page"],
]);
const MOVE = /** @type {const} */ (["j k", "move"]);
const ACT = /** @type {const} */ ([
  ["r", "run"],
  ["s", "stop"],
  ["o", "open"],
  ["a", "terminal"],
  ["tab", "next"],
]);

const TESTS = /** @type {const} */ ([
  ["j k", "select"],
  ["enter", "open in logs"],
  ["r", "run"],
  ["space", "mark"],
]);

/** @type {Record<Block, readonly (readonly [keys: string, words: string])[]>}  The keys that matter most in each block, first ones first. */
const HINTS = {
  runs: [MOVE, ["\u2190 \u2192", "section"], ["1", "target"], ...ACT, ...LOG],
  dibs: [["x", "release"], ["n", "renew 2h"], ["4", "next dib"], MOVE, ["esc", "back"], ["tab", "next"]],
  log: [MOVE, ["enter", "fold"], ["esc", "back"], ["cmd-c", "copy"], ["1", "target"], ...LOG],
  tests: [...TESTS, ["cmd-c", "copy"], ["t", "logs"], ["\u2190 \u2192", "fold"], ["esc", "back"], ["tab", "next"]],
  problems: [
    MOVE,
    ["enter", "edit"],
    ["cmd-c", "copy"],
    ["b", "new only"],
    ["w", "next kind"],
    ["u", "rescan"],
    ["\u2190 \u2192", "fold"],
    ["p", "back"],
    ["esc", "list"],
    ["pgup pgdn", "page"],
    ["g G", "top, end"],
    ["tab", "next"],
  ],
  empty: [
    ["r", "run"],
    ["1", "target"],
    ["p", "problems"],
  ],
  input: [["enter esc", "done"]],
  columns: [MOVE, ["space", "toggle"], ["esc", "close"]],
  targets: [
    ["type", "filter"],
    ["\u2191 \u2193", "move"],
    ["enter", "choose"],
    ["esc", "close"],
  ],
  devices: [
    ["type", "filter"],
    ["\u2191 \u2193", "move"],
    ["enter", "pick"],
    ["esc", "close"],
  ],
  runtimes: [MOVE, ["enter", "pick"], ["esc", "close"]],
  take: [
    ["y", "take over"],
    ["n", "cancel"],
  ],
  help: [
    ["j k", "scroll"],
    ["esc", "close"],
  ],
};

/** @type {typeof HINTS.tests} */
const HINTS_WITH_MARKS = [...TESTS, ["esc", "unmark"], ["t", "logs"], ["\u2190 \u2192", "fold"], ["tab", "next"]];

const MOST_HINTS = 6;
/** Of the bottom line: its text's size, what a boxed key and its words take beside their texts, and the gaps. */
const HINT = { size: 12, box: 12, gap: 14, key: 3 };

/** @typedef {Readonly<Partial<Record<string, string | null>>>} Doing  What some keys do now, in place of the usual. Null for nothing. */

/**
 * The most used keys of a block that fit a line, none of them cut but what the release of a dib does.
 *
 * @param {Block} block
 * @param {number} room
 * @param {boolean} sidebar  Whether it is shown: without it there is no other block to go to, and nothing to go back to.
 * @param {Doing} doing
 */
export function hintsIn(block, room, sidebar, doing) {
  const all = doing["esc"] === undefined ? HINTS[block] : HINTS_WITH_MARKS;
  const usual = all.filter(([keys]) => sidebar || (keys !== "tab" && !(keys === "esc" && isContent(block) && doing["esc"] === undefined)));
  const hints = usual.flatMap(([keys, words]) => {
    const now = doing[keys] === undefined ? words : doing[keys];
    return now === null ? [] : [/** @type {const} */ ([keys, now])];
  });
  const known = sidebar || !isContent(block) ? hints : [...hints.slice(0, 2), /** @type {const} */ (["z", "sidebar"]), ...hints.slice(2)];
  let left = room;
  const shown = [];
  for (const [keys, words] of known.slice(0, MOST_HINTS)) {
    const caps = keys.split(" ");
    left -= rowWidth(caps, { size: HINT.size, box: HINT.box, gap: HINT.key }) + HINT.key + widthOf(words, HINT.size) + HINT.gap;
    if (left < 0) {
      if (block === "dibs" && shown.length === 0) {
        shown.push({ caps, words: cut(words, HINT.size, left + widthOf(words, HINT.size)) });
      }
      break;
    }
    shown.push({ caps, words });
  }
  return shown;
}

/** @param {Block} block */
function isContent(block) {
  return block === "log" || block === "tests" || block === "problems" || block === "empty";
}
