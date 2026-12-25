import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { HINTS } from "../core/commands.js";

/** @typedef {{ kind: "message", text: string } | { kind: "keys", block: import("../core/commands.js").Block, width: number }} Bottom  A width of 0 when it was not laid out yet. */
/** @typedef {(size: { width: number, height: number }, cx: import("gpui-kit").Context) => void} Resized */

const GAP = 14;
/** Less than any key and its words take, in points, so that a key is left out only where none of it would show. */
const LEAST = { box: 18, key: 6, letter: 3.5 };

/**
 * The keys of a block that a line of this width shows, the last one perhaps cut.
 *
 * @param {import("../core/commands.js").Block} block
 * @param {number} width
 */
function hintsIn(block, width) {
  let start = GAP;
  return HINTS[block].filter(([keys, words]) => {
    const shows = width === 0 || start < width;
    start += LEAST.box + keys.length * LEAST.key + words.length * LEAST.letter + GAP;
    return shows;
  });
}

/**
 * The keys of the focused block, or what the panel has to say.
 *
 * @param {Bottom} bottom
 * @param {Resized} resized
 * @param {import("./palette.js").Palette} palette
 * @param {string} mono
 */
function bottomLine(bottom, resized, palette, mono) {
  const line = h_flex()
    .id("collie-bottom-line")
    .on_size_change(resized)
    .flex_none()
    .w_full()
    .overflow_hidden()
    .gap(GAP)
    .px(GAP)
    .py(6)
    .border_t(1)
    .border_color(palette.border)
    .text_size(12)
    .line_height("18px")
    .text_color(palette.muted);
  return bottom.kind === "message"
    ? line.text_color(palette.working).child(bottom.text)
    : line.children(
        hintsIn(bottom.block, bottom.width).map(([keys, words]) =>
          h_flex()
            .flex_none()
            .gap(6)
            .items_center()
            .child(
              div().px(5).rounded(4).border(1).border_color(palette.border).font_family(mono).text_size(11).line_height("16px").child(keys),
            )
            .child(words),
        ),
      );
}

/**
 * The wide layout: the runs on the left, the chosen one beside them, the keys below.
 *
 * @param {import("gpui-kit").Element} left
 * @param {import("gpui-kit").Element[]} content  From top to bottom.
 * @param {Bottom} bottom
 * @param {Resized} resized  Told the size of the bottom line.
 * @param {import("./palette.js").Palette} palette
 * @param {string} mono
 */
export function frame(left, content, bottom, resized, palette, mono) {
  return v_flex()
    .flex_1()
    .w_full()
    .min_h(0)
    .child(h_flex().flex_1().w_full().min_h(0).items_stretch().child(left).child(v_flex().flex_1().h_full().min_w(0).children(content)))
    .child(bottomLine(bottom, resized, palette, mono));
}
