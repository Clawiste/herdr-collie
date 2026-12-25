import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";

/** @typedef {{ kind: "message", text: string } | { kind: "keys", block: "list" | "log" | "input" | "columns" }} Bottom */

const ANYWHERE = [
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
];

const HINTS = {
  list: [["j k", "move"], ...ANYWHERE],
  log: [["j k", "move"], ["enter", "fold"], ["esc", "back"], ["cmd-c", "copy"], ...ANYWHERE],
  input: [["enter esc", "done"]],
  columns: [
    ["j k", "move"],
    ["space", "toggle"],
    ["esc", "close"],
  ],
};

/**
 * The keys of the focused block, or what the panel has to say.
 *
 * @param {Bottom} bottom
 * @param {import("./palette.js").Palette} palette
 * @param {string} mono
 */
function bottomLine(bottom, palette, mono) {
  const line = h_flex()
    .flex_none()
    .w_full()
    .overflow_hidden()
    .gap(14)
    .px(14)
    .py(6)
    .border_t(1)
    .border_color(palette.border)
    .text_size(12)
    .line_height("18px")
    .text_color(palette.muted);
  return bottom.kind === "message"
    ? line.text_color(palette.working).child(bottom.text)
    : line.children(
        HINTS[bottom.block].map(([keys = "", words = ""]) =>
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
 * @param {import("./palette.js").Palette} palette
 * @param {string} mono
 */
export function frame(left, content, bottom, palette, mono) {
  return v_flex()
    .flex_1()
    .w_full()
    .min_h(0)
    .child(h_flex().flex_1().w_full().min_h(0).items_stretch().child(left).child(v_flex().flex_1().h_full().min_w(0).children(content)))
    .child(bottomLine(bottom, palette, mono));
}
