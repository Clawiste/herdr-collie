import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { cut } from "../core/layout.js";
import { tone } from "../core/sections.js";

/** @typedef {import("./palette.js").Palette} Palette */

/** The height of a section's name in the sidebar's lists, in points. */
export const SECTION_HEIGHT = 22;

/**
 * @param {"good" | "busy" | "bad" | "none"} tone
 * @param {Palette} palette
 */
export function colorOf(tone, palette) {
  return { good: palette.ansi2, busy: palette.working, bad: palette.blocked, none: palette.muted }[tone];
}

/**
 * @param {import("../core/protocol.js").Process} run
 * @param {Palette} palette
 */
export function toneColor(run, palette) {
  return colorOf(tone(run), palette);
}

/**
 * What there is room for of a line of text. When that is less than all of it, a tooltip has the whole.
 *
 * @param {string} id
 * @param {string} text
 * @param {number} size  Of the text.
 * @param {number} room
 */
export function cutText(id, text, size, room) {
  return shortText(id, cut(text, size, room), text);
}

/**
 * @param {string} id
 * @param {string} shown
 * @param {string} whole
 */
export function shortText(id, shown, whole) {
  return shown === whole ? div().child(shown) : div().id(id).tooltip(whole).child(shown);
}

/**
 * @param {number} share  From 0 to 1.
 * @param {Palette} palette
 */
export function progressBar(share, palette) {
  return div()
    .flex_none()
    .w(72)
    .h(5)
    .rounded(3)
    .bg(palette.raised)
    .child(
      div()
        .h(5)
        .w(Math.round(72 * share))
        .rounded(3)
        .bg(palette.working),
    );
}

/**
 * What marks the selected part of a line in the code font, to be drawn behind its text.
 *
 * @param {{ from: number, to: number }} columns
 * @param {number} left  Where the text starts in the line, in points.
 * @param {number} character  The width of one, in points.
 * @param {number} height  Of the line.
 * @param {Palette} palette
 */
export function selectedPart({ from, to }, left, character, height, palette) {
  return div()
    .absolute()
    .top(0)
    .left(left + from * character)
    .w((to - from) * character)
    .h(height)
    .bg(palette.accent)
    .opacity(0.35);
}

/**
 * The box of a row in the sidebar's lists.
 *
 * @param {number} height
 * @param {{ selected: boolean, focused: boolean, dim: boolean }} look  `focused`: its list has the keys.
 * @param {Palette} palette
 */
export function rowBox(height, { selected, focused, dim }, palette) {
  const box = v_flex().flex_none().h(height);
  if (!palette.docked) {
    box
      .mx(4)
      .px(9)
      .py(4)
      .rounded(6)
      .border(1)
      .border_color(selected && focused ? palette.accent : selected ? palette.selected : palette.canvas);
  } else if (selected && focused) {
    box.mx(6).px(7).py(3).rounded(7).border(1).border_color(palette.accent);
  } else {
    box.mx(6).px(8).py(4).rounded(7);
  }
  box.cursor_pointer();
  const shown = selected ? box.bg(palette.selected) : box.hover((style) => style.bg(palette.hover));
  return dim ? shown.opacity(0.8) : shown;
}

/**
 * @param {string} name
 * @param {Palette} palette
 */
export function sectionRow(name, palette) {
  return h_flex().flex_none().h(SECTION_HEIGHT).px(14).items_center().text_size(11).text_color(palette.muted).child(name);
}

/**
 * Text that wraps, a paragraph for each of its lines. What stands in backticks is drawn as code, and so are the lines of a file that a
 * TOML error quotes, such as `1 | [tasks.web`. Those do not wrap, since the `^` under one points at a place in it.
 *
 * @param {string} text
 * @param {Palette} palette
 * @param {string} mono  The font for code.
 */
export function prose(text, palette, mono) {
  const paragraphs = text.split("\n").map((line) =>
    (/^\s*\d*\s*\|/.test(line)
      ? div().w_full().truncate().font_family(mono).child(line)
      : h_flex()
          .flex_wrap()
          .gap_x(3)
          .children(
            (line.match(/`[^`]+`\S*|\S+/g) ?? []).map((word) => {
              const [, code, after] = /^`([^`]+)`(.*)$/.exec(word) ?? [];
              return code === undefined || after === undefined
                ? div().min_w(0).child(word)
                : h_flex()
                    .child(div().px(5).rounded(4).bg(palette.raised).text_color(palette.foreground).font_family(mono).child(code))
                    .child(after);
            }),
          )
    )
      .text_size(palette.docked ? 12 : 13)
      .line_height("18px")
      .text_color(palette.docked ? palette.dim : palette.muted),
  );
  const [only] = paragraphs;
  return paragraphs.length === 1 && only !== undefined ? only : v_flex().children(paragraphs);
}
