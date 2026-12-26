import { expect, test } from "bun:test";
import { dockColumn, isDockOpen, locationOf } from "../../mods/collie/core/dock.js";

/** @typedef {import("../../mods/collie/core/dock.js").LayoutPart} LayoutPart */

const SPACES = [
  { active: false, folder: "/code/other", machine: null },
  { active: true, folder: "/code/space", machine: "mini" },
];
const FOCUSED = { pane: "p1", terminal: "t1", cwd: "/code/focused" };
const COLLIE = { id: "collie", type: "block", content: { mod: "collie", props: { bare: true } } };
const FILES = { id: "files", type: "block", content: { mod: "files", props: { bare: true } } };

test.each(
  /** @type {[string, Parameters<typeof locationOf>[1], Parameters<typeof locationOf>[2], ReturnType<typeof locationOf>][]} */ ([
    ["the focused pane's own folder", FOCUSED, [{ pane: "p1", cwd: "/code/pane" }], { folder: "/code/pane", machine: "mini" }],
    ["what the focus says, when the pane has none", FOCUSED, [{ pane: "p1", cwd: null }], { folder: "/code/focused", machine: "mini" }],
    ["not another pane's", FOCUSED, [{ pane: "p2", cwd: "/code/pane" }], { folder: "/code/focused", machine: "mini" }],
    ["the space's, when neither has one", { ...FOCUSED, cwd: null }, [], { folder: "/code/space", machine: "mini" }],
    ["the space's, when nothing is focused", null, [], { folder: "/code/space", machine: "mini" }],
    ["a terminal of the layout is on this computer", { ...FOCUSED, pane: null }, [], { folder: "/code/focused", machine: null }],
    [
      "or on the machine that its name begins with",
      { ...FOCUSED, pane: null, terminal: "far/t7" },
      [],
      { folder: "/code/focused", machine: "far" },
    ],
  ]),
)("the folder of a docked panel: %s", (_name, focused, panes, expected) => {
  expect(locationOf(SPACES, focused, panes)).toEqual(expected);
});

test("a space without a folder, with a pane without one, gives none", () => {
  expect(locationOf([{ active: true, folder: null, machine: null }], { ...FOCUSED, cwd: null }, [])).toBeNull();
});

/** Herdr's own layout around the panel. @param {{ hidden?: boolean, active?: string, children?: LayoutPart[] }} changes @returns {LayoutPart} */
function main({ hidden = false, active = "collie", children = [FILES, COLLIE] } = {}) {
  const body = { id: "panel-body", type: "stack", active, children };
  return {
    type: "row",
    children: [
      { id: "main", type: "stack", children: [] },
      { id: "panel", type: "column", hidden, children: [body] },
    ],
  };
}

test.each(
  /** @type {[string, LayoutPart, boolean][]} */ ([
    ["on show", main(), true],
    ["its column hidden", main({ hidden: true }), false],
    ["behind Files", main({ active: "files" }), false],
    ["the first of a stack that names no active child", { type: "stack", children: [COLLIE, FILES] }, true],
    ["the second of one", { type: "stack", children: [FILES, COLLIE] }, false],
    ["a plain panel in the layout is not the docked one", main({ children: [{ ...COLLIE, content: { mod: "collie" } }] }), true],
    ["a layout of an unknown shape", {}, true],
  ]),
)("whether the layout shows the docked panel: %s", (_name, layout, open) => {
  expect(isDockOpen(layout)).toBe(open);
});

test("hiding the docked panel hides its whole column, and nothing that shows more than it", () => {
  expect(dockColumn(main())).toBe("panel");
  expect(dockColumn({ id: "sheet", type: "row", children: [FILES, COLLIE] })).toBe("collie");
  expect(dockColumn({ id: "all", type: "stack", children: [FILES, COLLIE] })).toBeNull();
  expect(dockColumn({})).toBeNull();
});
