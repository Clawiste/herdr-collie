import { expect, test } from "bun:test";
import { actsOutside, COMMANDS, commandOf, EVERYWHERE, HELP, hintsIn, keystrokeOf, waitsAs } from "../../mods/collie/core/commands.js";

test("no name and no key means two things", () => {
  const words = COMMANDS.flatMap(({ name, keys }) => [...new Set([name, ...keys])]);
  expect(words).toHaveLength(new Set(words).size);
});

/** @param {string} cell  Of the spec's table of keys: "`j`/`k` `↑`/`↓`" or "type". */
function capsOf(cell) {
  return cell.startsWith("`") ? [...cell.matchAll(/`([^`]+)`/g)].map(([, cap]) => String(cap)) : [cell];
}

const SPEC = (await Bun.file(new URL("../../docs/parity.md", import.meta.url)).text())
  .split("\n")
  .filter((line) => /^\| K\d+ /.test(line))
  .map((line) => {
    const [, , place = "", keys = "", words = "", panel = ""] = line.split("|").map((cell) => cell.trim());
    const said = words === "\u2013" ? panel.replace("**new**: ", "") : words;
    return `${place}: ${capsOf(keys).join(" ")}: ${said.replaceAll("`", "")}`;
  });
const HELPED = HELP.flatMap(({ place, keys }) => keys.map(({ keys: caps, words }) => `${place}: ${caps.join(" ")}: ${words}`));

test("the help has every key of docs/parity.md once, with the same words, and no other", () => {
  expect(SPEC).toHaveLength(64);
  expect([...HELPED].sort()).toEqual([...SPEC].sort());
});

test("every command has a key in the help", () => {
  const helped = new Set(HELP.flatMap(({ keys }) => keys.flatMap(({ keys: caps }) => caps.map(keystrokeOf))));
  expect(COMMANDS.filter(({ keys }) => !keys.some((key) => helped.has(key)))).toEqual([]);
});

test("every key of the help that the whole panel knows has a command", () => {
  const known = HELP.filter(({ place }) => !["all of Herdr", "lists, prompts", "a selected dib"].includes(place));
  const keys = known.flatMap(({ keys }) => keys.flatMap(({ keys: caps }) => caps.map((cap) => keystrokeOf(cap) ?? cap)));
  expect(keys.filter((key) => commandOf(key) === null)).toEqual([]);
});

test("the help says what r runs in the tests", () => {
  const tests = HELP.find(({ place }) => place === "tests");
  expect(tests?.keys.find(({ keys }) => keys.includes("r"))?.note).toBe("it: the selected test or group; all: the whole target");
});

test("the bottom line takes as many keys as fit whole, and never tells of one that does nothing", () => {
  const caps = (/** @type {number} */ room, /** @type {boolean} */ sidebar) =>
    hintsIn("log", room, sidebar, {}).map(({ caps: keys }) => keys.join(" "));
  expect(caps(1000, true)).toEqual(["j k", "enter", "esc", "cmd-c", "1", "/"]);
  expect(caps(1000, false)).toEqual(["j k", "enter", "z", "cmd-c", "1", "/"]);
  expect(caps(200, true)).toEqual(["j k", "enter"]);
  expect(caps(20, true)).toEqual([]);
});

test("the bottom line begins with what x does to a selected dib, and cuts that when there is no room for all of it", () => {
  const said = (/** @type {number} */ room) =>
    hintsIn("dibs", room, true, { x: "release, stops ios-app, deletes the simulator" }).map(
      ({ caps, words }) => `${caps.join(" ")} ${words}`,
    );
  expect(said(1000).slice(0, 3)).toEqual(["x release, stops ios-app, deletes the simulator", "n renew 2h", "4 next dib"]);
  expect(said(200)).toHaveLength(1);
  expect(said(200)[0]).toMatch(/^x release, stops ios-app.*\u2026$/);
});

test("the bottom line says what a key does now, and leaves out one that does nothing now", () => {
  const said = (/** @type {boolean} */ sidebar, /** @type {import("../../mods/collie/core/commands.js").Doing} */ doing) =>
    hintsIn("tests", 1000, sidebar, doing).map(({ caps, words }) => `${caps.join(" ")} ${words}`);
  expect(said(true, {})).toEqual(["j k select", "enter open in logs", "r run", "space mark", "cmd-c copy", "t logs"]);
  expect(said(true, { enter: null, "cmd-c": null })).toEqual([
    "j k select",
    "r run",
    "space mark",
    "t logs",
    "\u2190 \u2192 fold",
    "esc back",
  ]);
  expect(said(false, {})).toEqual(["j k select", "enter open in logs", "z sidebar", "r run", "space mark", "cmd-c copy"]);
  const doing = { enter: null, r: "restart with 2 marked", esc: "unmark" };
  expect(said(true, doing)).toEqual(["j k select", "r restart with 2 marked", "space mark", "esc unmark", "t logs", "\u2190 \u2192 fold"]);
  expect(said(false, { ...doing, enter: "fold" })).toContain("esc unmark");
});

test("a command answers to its name and to each of its keys", () => {
  for (const { name, keys, does } of COMMANDS) {
    expect([name, ...keys].map(commandOf)).toEqual([name, ...keys].map(() => does));
  }
  expect(commandOf("nothing")).toBeNull();
});

/** @type {[string, object][]} */
const KEYS = [
  ["q", { kind: "quit" }],
  ["?", { kind: "help" }],
  ["z", { kind: "sidebar" }],
  ["1", { kind: "open", what: "targets" }],
  ["2", { kind: "tests" }],
  ["3", { kind: "recent" }],
  ["4", { kind: "dibs" }],
  ["tab", { kind: "block" }],
  ["shift-tab", { kind: "block" }],
  ["left", { kind: "section", by: -1 }],
  ["right", { kind: "section", by: 1 }],
  ["r", { kind: "run" }],
  ["shift-r", { kind: "run" }],
  ["shift-f", { kind: "failed" }],
  ["space", { kind: "check" }],
  ["t", { kind: "content" }],
  ["p", { kind: "problems" }],
  ["b", { kind: "only-new" }],
  ["w", { kind: "next-kind" }],
  ["u", { kind: "rescan" }],
  ["s", { kind: "stop" }],
  ["o", { kind: "browse" }],
  ["a", { kind: "jump" }],
  ["h", { kind: "head" }],
  ["d", { kind: "open", what: "devices" }],
  ["i", { kind: "open", what: "runtimes" }],
];

test.each(KEYS)("the key %s keeps its meaning", (key, does) => {
  expect(commandOf(key)).toEqual(/** @type {any} */ (does));
});

test("the repo's keys.json binds every key that works everywhere, and nothing else but the panel's own", async () => {
  /** @type {unknown} */
  const bound = await Bun.file(new URL("../../keys.json", import.meta.url)).json();
  expect(bound).toEqual({
    global: { "cmd-j": "mod.open:collie", ...Object.fromEntries(EVERYWHERE.map(({ key, mod }) => [key, `mod.open:${mod}`])) },
  });
});

test("a key that starts, stops, marks or opens something never waits for the panel, and behind one that opens a text field it is text", () => {
  expect(COMMANDS.map(({ name }) => name).filter((name) => waitsAs(name, undefined, []) === null)).toEqual([
    "quit",
    "run",
    "failed",
    "stop",
    "open",
    "terminal",
    "pin",
    "mark-test",
    "head",
    "rescan",
    "enter",
    "back",
    "mark",
    "clear",
    "copy",
  ]);
  expect(waitsAs("x", "x", [])).toBeNull();
  expect(["f", "/", "d", "i", "v", "?", "j"].filter((key) => waitsAs(key, key, [])?.kind === "field")).toEqual(["f", "/", "d"]);
  const field = /** @type {const} */ ({ kind: "field", keystroke: "/" });
  expect(waitsAs("r", "r", [{ kind: "key", keystroke: "4" }])).toBeNull();
  expect(waitsAs("r", "r", [field])).toEqual({ kind: "text", text: "r" });
  expect(waitsAs("shift-r", "R", [field])).toEqual({ kind: "text", text: "R" });
  expect(waitsAs("space", " ", [field])).toEqual({ kind: "text", text: " " });
  expect(waitsAs("-", "-", [field])).toEqual({ kind: "text", text: "-" });
  expect(waitsAs("enter", undefined, [field])).toEqual({ kind: "enter" });
  expect(waitsAs("r", "r", [field, { kind: "enter" }])).toBeNull();
  expect(waitsAs("tab", "\t", [field])).toBeNull();
  expect(waitsAs("cmd-c", "c", [field])).toBeNull();
  expect(waitsAs("down", undefined, [field])).toBeNull();
});

test("only a command that closes or covers the panel, or can start, stop or open something outside it, is one panel's alone", () => {
  expect(COMMANDS.map(({ name }) => name).filter(actsOutside)).toEqual([
    "quit",
    "help",
    "run",
    "failed",
    "stop",
    "open",
    "terminal",
    "pin",
    "targets",
    "device",
    "runtime",
    "head",
    "enter",
    "metadata",
    "copy",
  ]);
});
