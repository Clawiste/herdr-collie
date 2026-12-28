import { expect, test } from "bun:test";
import { reduce } from "../../mods/collie/state/reducer.js";
import { AT, drawPanel, knowing } from "../support/panel.js";
import { problem, problems, process } from "../support/samples.js";

/** @typedef {import("../../mods/collie/state/reducer.js").Message} Message */
/** @typedef {import("../../mods/collie/flows/reads.js").FolderReads["problems"]} Read */

const MINUTE = 60_000;
const BUILT = [{ target: "app", process: "app-1", cursor: "at-1", ended_at: AT - MINUTE }];
const ITEMS = [
  problem("Sources/CartView.swift", 12, { kind: "warning", message: "variable 'cart' was never mutated", new: true, sources: BUILT }),
  problem("Sources/CartView.swift", 41, { new: true, sources: BUILT }),
  problem("src/money.rs", 90, { kind: "lint", rule: "clippy::float_cmp", message: "strict comparison of `f32`", sources: BUILT }),
  problem("src/cart.rs", 3, { kind: "todo", tag: "TODO", message: "read the tax rate from the config", new: null }),
];
const KNOWN = problems(ITEMS, {
  base: { ref: "origin/main", builds: { app: { ended_at: AT - 180 * MINUTE, added: { error: 1 }, fixed: { warning: 2 } }, core: null } },
  scan: { scanned_at: AT - 2 * MINUTE, error: null },
});
/** @type {Read} */
const READY = { kind: "ready", value: KNOWN };

/** @param {string} keystroke @returns {Message} */
function key(keystroke) {
  return { kind: "key", keystroke };
}

/** @param {Read} read @param {Message[]} messages */
function drawing(read, ...messages) {
  const { known, state } = knowing([process("web-1"), process("app-2", { since: 2 })], {}, { problems: read });
  return drawPanel({
    known,
    state: [key("p"), ...messages].reduce((last, message) => reduce(last, message).state, state),
    cells: { width: 700, character: 7 },
  });
}

test("the list, dim where its target is built again", () => {
  const all = drawing(READY);
  expect(all).toContain('"All 4"');
  expect(all).toContain('"New +2"');
  expect(all).toContain('"src/money.rs"');
  expect(all).toMatchSnapshot();
});

test("only the new ones, against main", () => {
  const fresh = drawing(READY, key("b"));
  expect(fresh).toContain("no main build of core: their warnings aren't compared");
  expect(fresh).toContain("\u00b7 main built 3h0m ago");
  expect(fresh).not.toContain("src/money.rs");
  expect(fresh).toMatchSnapshot();
});

test("one kind", () => {
  const lints = drawing(READY, { kind: "problem-kind-pressed", of: "lint" }, key("right"));
  expect(lints).toContain('"(clippy::float_cmp)"');
  expect(lints).toContain('"L"');
  expect(lints).not.toContain("CartView");
  expect(lints).toMatchSnapshot();
});

test("a folded file and a chosen problem", () => {
  expect(drawing(READY, key("left"))).toMatchSnapshot();
  const chosen = drawing(READY, key("j"), key("j"));
  expect(chosen).toContain("app build 1m ago");
  expect(chosen).toContain("new on this branch");
  expect(chosen).not.toContain("collie-open-problem");
  expect(chosen).toMatchSnapshot();
});

test("a long message is there in full, and its row is as high as that", () => {
  const message = `${"needs `Cart` to be `Send` ".repeat(24)}end`;
  const chosen = drawing({ kind: "ready", value: problems([problem("a.rs", 1, { message, rule: "E0277" })]) }, key("j"));
  const [, rows = ""] = /v_virtual_list\(\[(.*?)\]\)/.exec(chosen.slice(chosen.indexOf("collie-problems-area"))) ?? [];
  expect(Number(rows.split(" ")[1])).toBeGreaterThan(100);
  expect(chosen).toMatch(/end"/);
});

test("the name of the view counts in the colour of the worst", () => {
  const value = problems([problem("a.rs", 1, { kind: "warning", new: true })]);
  expect(drawing({ kind: "ready", value })).toMatch(/"Problems"\n +div text_color\("#working"\)\n +"⚠1 \(\+1\)"/);
  const old = problems([problem("a.rs", 1)]);
  expect(drawing({ kind: "ready", value: old })).toMatch(/"Problems"\n +div text_color\("#muted"\)\n +"✗1"/);
});

test("todos are being read", () => {
  const first = drawing({ kind: "loading", last: null });
  expect(first).toContain('"Todo \u2026"');
  expect(first).toContain("no builds in this worktree yet");
  const again = drawing({ kind: "loading", last: KNOWN });
  expect(again).toContain('"Todo \u2026"');
  expect(again).toContain("CartView");
  expect(again).toMatchSnapshot();
});

test("nothing to show says why", () => {
  const never = problems([], { base: { ref: "origin/main", builds: {} } });
  expect(drawing({ kind: "ready", value: never })).toMatchSnapshot();
  expect(drawing({ kind: "ready", value: problems([problem("a.rs", 1)]) }, key("b"))).toContain('"nothing new on this branch"');
  expect(drawing({ kind: "ready", value: problems([]) })).toContain('"no problems"');
});

test("a scan that failed says so in every view", () => {
  const value = { ...KNOWN, scan: { scanned_at: null, error: "git ls-files failed" } };
  expect(drawing({ kind: "ready", value })).toContain("TODO scan off: git ls-files failed");
  expect(drawing({ kind: "ready", value }, key("b"))).toContain("TODO scan off: git ls-files failed");
});

test("a failed read keeps the rows, dim, and says why", () => {
  const failed = drawing({ kind: "failed", last: KNOWN, error: "the database is locked" });
  expect(failed).toContain("couldn't read the problems: the database is locked");
  expect(failed).toContain("CartView");
  expect(failed).toContain("opacity(0.62)");
  expect(failed).toMatchSnapshot();
});
