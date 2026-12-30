import { h_flex } from "gpui-base";

/** @typedef {(cx: import("gpui-kit").Context, event?: import("gpui-kit").ClickEvent) => void} Press */

/**
 * @param {string} id
 * @param {string | import("gpui-kit").Element} label
 * @param {boolean} hasBorder  Without one it is as big as with one.
 * @param {Press} onPress
 */
function button(id, label, hasBorder, onPress) {
  const box = h_flex().id(id).flex_none();
  const shaped = (hasBorder ? box.px(9).py(3) : box.px(10).py(4)).items_center().rounded(6);
  return (hasBorder ? shaped.border(1) : shaped)
    .text_size(12)
    .cursor_pointer()
    .on_click((event, cx) => {
      onPress(cx, event);
    })
    .child(label);
}

/**
 * @param {string} id
 * @param {string} label
 * @param {import("./palette.js").Palette} palette
 * @param {Press} onPress
 */
export function primaryButton(id, label, palette, onPress) {
  return button(id, label, true, onPress)
    .bg(palette.accent)
    .border_color(palette.accent)
    .text_color(palette.canvas)
    .hover((style) => style.border_color(palette.foreground));
}

/**
 * A docked panel's has no border, as those of Files and Changes.
 *
 * @param {string} id
 * @param {string | import("gpui-kit").Element} label
 * @param {import("./palette.js").Palette} palette
 * @param {Press} onPress
 */
export function secondaryButton(id, label, palette, onPress) {
  const quiet = button(id, label, !palette.docked, onPress);
  return (palette.docked ? quiet : quiet.border_color(palette.input))
    .text_color(palette.foreground)
    .hover((style) => style.bg(palette.hover));
}

/**
 * A button that shows whether its choice is the one that holds.
 *
 * @param {string} id
 * @param {string} label
 * @param {{ on: boolean, color: import("gpui-kit").Color }} look
 * @param {import("./palette.js").Palette} palette
 * @param {Press} onPress
 */
export function choiceButton(id, label, { on, color }, palette, onPress) {
  if (!on) {
    return secondaryButton(id, label, palette, onPress).text_color(color);
  }
  return palette.docked
    ? button(id, label, false, onPress).bg(palette.selected).text_color(color)
    : button(id, label, true, onPress)
        .border_color(palette.accent)
        .bg(palette.selected)
        .text_color(color)
        .hover((style) => style.bg(palette.selected).border_color(palette.foreground));
}
