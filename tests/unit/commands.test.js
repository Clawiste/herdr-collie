import { expect, test } from "bun:test";
import { COMMANDS, commandOf } from "../../mods/collie/core/commands.js";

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
  ["3", { kind: "tab", tab: "history" }],
  ["4", { kind: "tab", tab: "dibs" }],
  ["tab", { kind: "block", by: 1 }],
  ["shift-tab", { kind: "block", by: -1 }],
  ["left", { kind: "section", by: -1 }],
  ["right", { kind: "section", by: 1 }],
  ["r", { kind: "run" }],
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

test.each(["2", "t", "p", "?"])("the key %s waits for its ticket", (key) => {
  expect(commandOf(key)).toBeNull();
});
