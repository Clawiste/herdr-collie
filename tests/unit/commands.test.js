import { expect, test } from "bun:test";
import { actsOutside, COMMANDS, commandOf, EVERYWHERE } from "../../mods/collie/core/commands.js";

test("no name and no key means two things, and each command says what it is for", () => {
  const words = COMMANDS.flatMap(({ name, keys }) => [...new Set([name, ...keys])]);
  expect(words).toHaveLength(new Set(words).size);
  expect(COMMANDS.filter(({ help }) => help.trim() === "")).toEqual([]);
});

test("a command answers to its name and to each of its keys", () => {
  for (const { name, keys, does } of COMMANDS) {
    expect([name, ...keys].map(commandOf)).toEqual([name, ...keys].map(() => does));
  }
  expect(commandOf("nothing")).toBeNull();
});

/** @type {[string, object][]} */
const KEYS = [
  ["1", { kind: "tab", tab: "targets" }],
  ["2", { kind: "tab", tab: "tests" }],
  ["3", { kind: "tab", tab: "history" }],
  ["4", { kind: "tab", tab: "dibs" }],
  ["tab", { kind: "block", by: 1 }],
  ["shift-tab", { kind: "block", by: -1 }],
  ["left", { kind: "section", by: -1 }],
  ["right", { kind: "section", by: 1 }],
  ["r", { kind: "run" }],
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

test("the key ? waits for its ticket", () => {
  expect(commandOf("?")).toBeNull();
});

test("the repo's keys.json binds every key that works everywhere, and nothing else but the panel's own", async () => {
  /** @type {unknown} */
  const bound = await Bun.file(new URL("../../keys.json", import.meta.url)).json();
  expect(bound).toEqual({
    global: { "cmd-j": "mod.open:collie", ...Object.fromEntries(EVERYWHERE.map(({ key, mod }) => [key, `mod.open:${mod}`])) },
  });
});

test("only a command that can start, stop or open something outside the panel is one panel's alone", () => {
  expect(COMMANDS.map(({ name }) => name).filter(actsOutside)).toEqual([
    "run",
    "failed",
    "stop",
    "open",
    "terminal",
    "device",
    "runtime",
    "head",
    "enter",
    "copy",
  ]);
});
