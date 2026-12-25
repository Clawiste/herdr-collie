import { h_flex } from "gpui-base";

/** @typedef {(cx: import("gpui-kit").Context) => void} Press */

/**
 * @param {string} id
 * @param {string} label
 * @param {Press} onPress
 */
function button(id, label, onPress) {
  return h_flex()
    .id(id)
    .flex_none()
    .px(9)
    .py(3)
    .items_center()
    .rounded(6)
    .border(1)
    .text_size(12)
    .cursor_pointer()
    .on_click((_event, cx) => {
      onPress(cx);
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
  return button(id, label, onPress).bg(palette.accent).border_color(palette.accent).text_color(palette.canvas);
}

/**
 * @param {string} id
 * @param {string} label
 * @param {import("./palette.js").Palette} palette
 * @param {Press} onPress
 */
export function secondaryButton(id, label, palette, onPress) {
  return button(id, label, onPress).border_color(palette.input).text_color(palette.foreground);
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
  const chip = secondaryButton(id, label, palette, onPress).text_color(color);
  return on ? chip.border_color(palette.accent).bg(palette.selected) : chip;
}
