import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";

/**
 * The whole panel while it waits for collie's first answer.
 *
 * @param {import("./palette.js").Palette} palette
 */
export function connecting(palette) {
  return h_flex()
    .size_full()
    .items_center()
    .justify_center()
    .p(32)
    .bg(palette.background)
    .text_color(palette.foreground)
    .child(
      v_flex()
        .w_full()
        .max_w(360)
        .gap(8)
        .child(div().text_size(24).line_height("28px").text_color(palette.muted).child("⟳"))
        .child(div().text_size(15).font_weight(650).child("Connecting to collie…")),
    );
}
