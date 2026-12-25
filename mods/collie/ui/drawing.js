import { div } from "gpui-kit";
import { tone } from "../core/sections.js";

/**
 * @param {import("../core/protocol.js").Process} run
 * @param {import("./palette.js").Palette} palette
 */
export function toneColor(run, palette) {
  return { good: palette.ansi2, busy: palette.working, bad: palette.blocked, none: palette.muted }[tone(run)];
}

/**
 * @param {number} share  From 0 to 1.
 * @param {import("./palette.js").Palette} palette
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
