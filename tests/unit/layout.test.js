import { expect, test } from "bun:test";
import { cut, firstFit, fitting, layoutOf, rowWidth, searchHint, widthOf } from "../../mods/collie/core/layout.js";

const OPEN = /** @type {const} */ ({ kind: "open", height: 1000 });
const FOLDED = /** @type {const} */ ({ kind: "folded" });

test.each(
  /** @type {[number, string][]} */ ([
    [0, "wide"],
    [280, "narrow"],
    [519, "narrow"],
    [520, "medium"],
    [859, "medium"],
    [860, "wide"],
    [1400, "wide"],
  ]),
)("a panel of %d px is %s", (width, kind) => {
  expect(layoutOf(width, 800, OPEN).kind).toBe(/** @type {any} */ (kind));
});

test("the running list stands beside the content when wide and leaves it all the room when hidden", () => {
  expect(layoutOf(1400, 800, OPEN)).toMatchObject({ sidebar: 290, room: 1110 });
  expect(layoutOf(1400, 800, FOLDED)).toMatchObject({ sidebar: null, room: 1400 });
});

test.each([368, 600])("below the content of %d the running list is as high as its rows, but at most half of the panel", (width) => {
  expect(layoutOf(width, 800, { kind: "open", height: 120 })).toMatchObject({ list: 120, room: width });
  expect(layoutOf(width, 800, OPEN)).toMatchObject({ list: 400, room: width });
  expect(layoutOf(width, 800, FOLDED)).toMatchObject({ list: 30, room: width });
  expect(layoutOf(width, 800, { kind: "none" })).toMatchObject({ list: 0, room: width });
});

test("the tools stand in one row where they fit it, and in two otherwise", () => {
  expect(layoutOf(990, 800, OPEN).tools).toBe("row");
  expect(layoutOf(989, 800, OPEN).tools).toBe("stacked");
  expect(layoutOf(860, 800, FOLDED).tools).toBe("row");
});

test("a lower panel gives up its tools, then its header, and the running list below it gets less", () => {
  expect([800, 340, 270, 200].map((height) => layoutOf(1400, height, OPEN).chrome)).toEqual(["whole", "whole", "plain", "bare"]);
  const heights = [800, 500, 300, 220].map((height) => layoutOf(368, height, OPEN));
  expect(heights.map((layout) => layout.kind !== "wide" && layout.list)).toEqual([400, 250, 130, 50]);
});

test("no height leaves less than three lines of the log, down to 220 px", () => {
  /** What stands above and below the lines in each case, as contentIn counts it. */
  const taken = { whole: 104 + 36 + 78, plain: 104 + 36, bare: 42 + 36 };
  const short = [];
  for (const width of [280, 368, 519, 520, 859, 860, 1400]) {
    for (let height = 220; height <= 1200; height += 1) {
      const layout = layoutOf(width, height, OPEN);
      const below = layout.kind === "wide" ? 0 : layout.list;
      if (height - 32 - below - taken[layout.chrome] < (layout.chrome === "bare" ? 24 : 60)) {
        short.push([width, height]);
      }
    }
  }
  expect(short).toEqual([]);
});

test("a text's width grows with its size, and wide scripts count more than thin letters", () => {
  expect(widthOf("abc", 24)).toBeCloseTo(2 * widthOf("abc", 12));
  expect(widthOf("ill", 12)).toBeLessThan(widthOf("abc", 12));
  expect(widthOf("abc", 12)).toBeLessThan(widthOf("\u65e5\u672c\u8a9e", 12));
  expect(rowWidth(["abc", "abc"], { size: 12, box: 10, gap: 4 })).toBeCloseTo(2 * widthOf("abc", 12) + 24);
});

test("a text that is too wide ends with …, in any language, and never in half a letter", () => {
  expect(cut("web", 12, 100)).toBe("web");
  for (const text of [
    "feature/a-very-long-branch-name",
    "\u65e5\u672c\u8a9e\u306e\u30d7\u30ed\u30b8\u30a7\u30af\u30c8",
    "\u{1f415}".repeat(20),
  ]) {
    const short = cut(text, 12, 70);
    expect(short.endsWith("\u2026")).toBe(true);
    expect(widthOf(short, 12)).toBeLessThanOrEqual(70);
    expect(text.startsWith(short.slice(0, -1))).toBe(true);
    expect(short).not.toMatch(/\p{Surrogate}/u);
  }
});

test("a row takes texts in their order while they fit, and cuts the last one", () => {
  const look = { size: 12, gap: 10 };
  expect(fitting(["web", "main", "14:02"], look, 400)).toEqual(["web", "main", "14:02"]);
  const shown = fitting(["web", "a-very-long-branch-name", "14:02"], look, 100);
  expect(shown).toHaveLength(2);
  expect(shown[1]).toEndWith("\u2026");
});

test("only a narrow panel names its search field by the key alone", () => {
  expect([0, 250, 329, 330, 1400].map(searchHint)).toEqual(["search", "/", "/", "search", "search"]);
});

test("the first wording that fits is taken, and the last one when none does", () => {
  const wordings = /** @type {const} */ (["3 running", "3"]);
  expect(firstFit(wordings, (text) => text.length < 20)).toBe("3 running");
  expect(firstFit(wordings, (text) => text.length < 2)).toBe("3");
  expect(firstFit(wordings, () => false)).toBe("3");
});
