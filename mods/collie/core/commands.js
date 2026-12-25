/** @typedef {"targets" | "tests" | "history" | "dibs"} Tab */

/**
 * What a command does. The panel's state decides whether it can do it now.
 *
 * @typedef {{ kind: "step", by: 1 | -1 }
 *   | { kind: "section", by: 1 | -1 }
 *   | { kind: "block", by: 1 | -1 }
 *   | { kind: "tab", tab: Tab }
 *   | { kind: "open", what: "filter" | "search" | "columns" | "devices" | "runtimes" }
 *   | { kind: "run" | "failed" | "stop" | "browse" | "jump" | "content" | "problems" | "only-new" | "next-kind" | "rescan" | "head" | "enter" | "check" | "back" }
 *   | LogAction} CommandAction
 */
/**
 * What only does something once there is a log.
 *
 * @typedef {{ kind: "log", move: import("./log-rows.js").LogMove } | { kind: "fold-all" | "mark" | "clear" | "copy" }} LogAction
 */

/** @typedef {{ name: string, keys: string[], help: string, does: CommandAction }} Command */

/**
 * Every command of the panel, in the order the help names them.
 *
 * @type {readonly Command[]}
 */
export const COMMANDS = [
  { name: "run", keys: ["r"], help: "run, build or restart", does: { kind: "run" } },
  { name: "failed", keys: ["shift-f"], help: "rerun the failed tests", does: { kind: "failed" } },
  { name: "stop", keys: ["s"], help: "stop", does: { kind: "stop" } },
  { name: "open", keys: ["o"], help: "open its port or simulator", does: { kind: "browse" } },
  { name: "terminal", keys: ["a"], help: "go to the terminal that started it", does: { kind: "jump" } },
  { name: "report", keys: ["t"], help: "report or logs of a test run", does: { kind: "content" } },
  { name: "problems", keys: ["p"], help: "problems, or back", does: { kind: "problems" } },
  { name: "next-block", keys: ["tab"], help: "next block", does: { kind: "block", by: 1 } },
  { name: "previous-block", keys: ["shift-tab"], help: "previous block", does: { kind: "block", by: -1 } },
  { name: "targets", keys: ["1"], help: "targets", does: { kind: "tab", tab: "targets" } },
  { name: "tests", keys: ["2"], help: "tests", does: { kind: "tab", tab: "tests" } },
  { name: "history", keys: ["3"], help: "history", does: { kind: "tab", tab: "history" } },
  { name: "dibs", keys: ["4"], help: "dibs", does: { kind: "tab", tab: "dibs" } },
  { name: "next", keys: ["j", "down"], help: "next row or line", does: { kind: "step", by: 1 } },
  { name: "previous", keys: ["k", "up"], help: "previous row or line", does: { kind: "step", by: -1 } },
  { name: "next-section", keys: ["right"], help: "next section, or unfold tests or problems", does: { kind: "section", by: 1 } },
  { name: "previous-section", keys: ["left"], help: "previous section, or fold tests or problems", does: { kind: "section", by: -1 } },
  { name: "mark-test", keys: ["space"], help: "mark a test or a group to run", does: { kind: "check" } },
  { name: "device", keys: ["d"], help: "pick a device", does: { kind: "open", what: "devices" } },
  { name: "runtime", keys: ["i"], help: "pick a runtime or a physical device", does: { kind: "open", what: "runtimes" } },
  { name: "head", keys: ["h"], help: "simulator window on or off", does: { kind: "head" } },
  { name: "only-new", keys: ["b"], help: "new problems only, or all", does: { kind: "only-new" } },
  { name: "next-kind", keys: ["w"], help: "next kind of problem", does: { kind: "next-kind" } },
  { name: "rescan", keys: ["u"], help: "read the problems and scan the TODOs again", does: { kind: "rescan" } },
  {
    name: "enter",
    keys: ["enter"],
    help: "fold a record or a file, open a failed test, edit at a problem, or release or renew dibs",
    does: { kind: "enter" },
  },
  { name: "back", keys: ["escape"], help: "back to the list, or unmark all tests", does: { kind: "back" } },
  { name: "start-of-log", keys: ["g", "home"], help: "start of the log", does: { kind: "log", move: "start" } },
  { name: "end-of-log", keys: ["shift-g", "end"], help: "end of the log", does: { kind: "log", move: "end" } },
  { name: "page-up", keys: ["pageup"], help: "a page up", does: { kind: "log", move: "page-up" } },
  { name: "page-down", keys: ["pagedown"], help: "a page down", does: { kind: "log", move: "page-down" } },
  { name: "older-match", keys: ["n"], help: "older match", does: { kind: "log", move: "older-match" } },
  { name: "newer-match", keys: ["shift-n"], help: "newer match", does: { kind: "log", move: "newer-match" } },
  { name: "older-mark", keys: ["["], help: "older mark", does: { kind: "log", move: "older-mark" } },
  { name: "newer-mark", keys: ["]"], help: "newer mark", does: { kind: "log", move: "newer-mark" } },
  { name: "filter", keys: ["f"], help: "filter the log", does: { kind: "open", what: "filter" } },
  { name: "search", keys: ["/"], help: "search the log", does: { kind: "open", what: "search" } },
  { name: "metadata", keys: ["v"], help: "metadata columns", does: { kind: "open", what: "columns" } },
  { name: "fold-all", keys: ["e"], help: "fold or unfold every record", does: { kind: "fold-all" } },
  { name: "mark", keys: ["m"], help: "mark the end of the log", does: { kind: "mark" } },
  { name: "clear", keys: ["c"], help: "clear the log", does: { kind: "clear" } },
  { name: "copy", keys: ["cmd-c"], help: "copy the record", does: { kind: "copy" } },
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
const OUTSIDE = new Set(/** @type {const} */ (["run", "failed", "stop", "browse", "jump", "head", "enter", "copy"]));

/**
 * Whether a command can change something outside the panel, at once or by the question it opens. Bound to a global key it reaches every
 * panel on screen, and only one of them may do that.
 *
 * @param {string} word
 */
export function actsOutside(word) {
  const action = commandOf(word);
  return action !== null && (OUTSIDE.has(action.kind) || (action.kind === "open" && ["devices", "runtimes"].includes(action.what)));
}

/**
 * The keys that work anywhere in the app, also while the panel is closed. Each opens a small mod, since the app hands a mod's commands
 * only to its copies on screen. The repo's `keys.json` binds them.
 *
 * @type {readonly { key: string, mod: string, does: import("./errand.js").Deed, help: string }[]}
 */
export const EVERYWHERE = [
  { key: "cmd-r", mod: "collie-run", does: "run", help: "run, build or restart" },
  { key: "cmd-u", mod: "collie-test", does: "test", help: "run the tests" },
  { key: "cmd-.", mod: "collie-stop", does: "stop", help: "stop" },
];

/** @typedef {"runs" | Tab | "log" | "report" | "problems" | "input" | "columns" | "devices" | "runtimes" | "take" | "lease"} Block  Where the keys go. */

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

/** @type {Record<Block, readonly (readonly [keys: string, words: string])[]>}  The keys that matter most in each block, first ones first. */
export const HINTS = {
  runs: [MOVE, ["\u2190 \u2192", "section"], ...ACT, ...LOG],
  targets: [MOVE, ...ACT, ["d i h", "simulator"], ...LOG],
  tests: [
    MOVE,
    ["\u2190 \u2192", "fold"],
    ["enter", "open"],
    ["space", "mark"],
    ["r", "run it or the marked"],
    ["F", "rerun failed"],
    ["esc", "unmark all"],
    ["t", "report or logs"],
    ["tab", "next"],
    ...LOG,
  ],
  history: [MOVE, ["\u2190 \u2192", "section"], ["r", "run"], ["tab", "next"], ...LOG],
  dibs: [MOVE, ["enter", "release or renew"], ["tab", "next"]],
  log: [MOVE, ["enter", "fold"], ["esc", "back"], ["cmd-c", "copy"], ...LOG],
  report: [
    MOVE,
    ["enter", "open in logs"],
    ["r", "rerun it"],
    ["F", "rerun failed"],
    ["t", "logs"],
    ["esc", "back"],
    ["s", "stop"],
    ["tab", "next"],
  ],
  problems: [
    MOVE,
    ["enter", "edit"],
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
  input: [["enter esc", "done"]],
  columns: [MOVE, ["space", "toggle"], ["esc", "close"]],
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
  lease: [
    ["x", "release"],
    ["n", "renew 2h"],
    ["esc", "cancel"],
  ],
};
