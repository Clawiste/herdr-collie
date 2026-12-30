import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { hintsIn, keystrokeOf } from "../core/commands.js";
import { cutText } from "./drawing.js";

/** @typedef {import("../core/layout.js").Layout} Layout */
/**
 * @typedef {{ kind: "message", text: string } | { kind: "keys", block: import("../core/commands.js").Block, doing: import("../core/commands.js").Doing } | { kind: "running", count: number } | { kind: "none" }} Bottom
 *   `running`: how many runs there are, for a narrow panel that hides its lists. `none`: there is nothing that the keys could work on.
 */
/** @typedef {(size: { width: number, height: number }, cx: import("gpui-kit").Context) => void} Resized */
/**
 * @typedef {{
 *   key: (keystroke: string, cx: import("gpui-kit").Context) => void,
 *   frame: (does: "quit" | "help" | "sidebar" | "targets", cx: import("gpui-kit").Context) => void,
 * }} FrameActions
 *   `key`: does what the key does. `frame`: the same, but also while something is open that takes the keys.
 */

const PADDING = 14;
const GAP = 14;
const TEXT_SIZE = 12;
const HELP_AND_QUIT_WIDTH = 96;

/**
 * @param {string} cap
 * @param {import("./palette.js").Palette} palette
 * @param {string} mono
 */
export function keyCap(cap, palette, mono) {
  return div()
    .flex_none()
    .px(5)
    .rounded(4)
    .border(1)
    .border_color(palette.border)
    .font_family(mono)
    .text_size(11)
    .line_height("16px")
    .child(cap);
}

/**
 * @param {string} id
 * @param {string} cap
 * @param {import("./palette.js").Palette} palette
 * @param {string} mono
 * @param {import("./buttons.js").Press} press  What the key does.
 */
export function keyButton(id, cap, palette, mono, press) {
  return keyCap(cap, palette, mono)
    .id(id)
    .cursor_pointer()
    .hover((style) => style.bg(palette.hover).text_color(palette.foreground))
    .on_click((_event, cx) => {
      press(cx);
    });
}

/**
 * How many runs there are, which also shows the hidden lists.
 *
 * @param {string} id
 * @param {number} count
 * @param {FrameActions} actions
 * @param {import("./palette.js").Palette} palette
 */
export function runningCount(id, count, actions, palette) {
  return div()
    .id(id)
    .flex_none()
    .rounded(4)
    .cursor_pointer()
    .text_color(count > 0 ? palette.ansi2 : palette.dim)
    .hover((style) => style.bg(palette.hover))
    .on_click((_event, cx) => {
      actions.frame("sidebar", cx);
    })
    .child(count > 0 ? `\u27f3 ${String(count)} running` : "nothing running");
}

/**
 * @param {Bottom} bottom
 * @param {{ room: number, sidebar: boolean }} place
 * @param {FrameActions} actions
 * @param {import("./palette.js").Palette} palette
 * @param {string} mono
 */
function bottomStart(bottom, { room, sidebar }, actions, palette, mono) {
  switch (bottom.kind) {
    case "message":
      return [cutText("collie-message", bottom.text, TEXT_SIZE, room).text_color(palette.working)];
    case "none":
      return [];
    case "running":
      return [runningCount("collie-running", bottom.count, actions, palette)];
    case "keys":
      return hintsIn(bottom.block, room, sidebar, bottom.doing).map(({ caps, words }) =>
        h_flex()
          .flex_none()
          .gap(3)
          .items_center()
          .children(
            caps.map((cap) => {
              const keystroke = bottom.block === "input" ? null : keystrokeOf(cap);
              return keystroke === null
                ? keyCap(cap, palette, mono)
                : keyButton(`collie-hint-${cap}`, cap, palette, mono, (cx) => {
                    actions.key(keystroke, cx);
                  });
            }),
          )
          .child(div().pl(3).child(words)),
      );
  }
}

/**
 * The keys of the focused block, or what the panel has to say, and at its end the help and the way out.
 *
 * @param {Bottom} bottom
 * @param {{ room: number, sidebar: boolean }} place
 * @param {FrameActions} actions
 * @param {import("./palette.js").Palette} palette
 * @param {string} mono
 */
export function bottomLine(bottom, { room, sidebar }, actions, palette, mono) {
  const line = h_flex()
    .id("collie-bottom-line")
    .flex_none()
    .w_full()
    .overflow_hidden()
    .gap(GAP)
    .px(PADDING)
    .py(6)
    .border_t(1)
    .border_color(palette.border)
    .text_size(TEXT_SIZE)
    .line_height("18px")
    .text_color(palette.muted)
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .overflow_hidden()
        .gap(GAP)
        .children(bottomStart(bottom, { room: room - 2 * PADDING - HELP_AND_QUIT_WIDTH, sidebar }, actions, palette, mono)),
    )
    .child(
      h_flex()
        .id("collie-help")
        .flex_none()
        .gap(6)
        .items_center()
        .rounded(4)
        .cursor_pointer()
        .hover((style) => style.bg(palette.hover).text_color(palette.foreground))
        .on_click((_event, cx) => {
          actions.frame("help", cx);
        })
        .child(keyCap("?", palette, mono))
        .child("keys"),
    );
  return palette.docked
    ? line
    : line.child(
        div()
          .id("collie-quit")
          .flex_none()
          .px(4)
          .rounded(4)
          .cursor_pointer()
          .tooltip("Close the panel (q)")
          .hover((style) => style.bg(palette.hover).text_color(palette.foreground))
          .on_click((_event, cx) => {
            actions.frame("quit", cx);
          })
          .child("\u00d7"),
      );
}

/**
 * The lists beside the content or above it, and the bottom line.
 *
 * @param {Layout} layout
 * @param {import("gpui-kit").Element | null} lists  Null while they are hidden.
 * @param {import("gpui-kit").Element[]} content  From top to bottom.
 * @param {Bottom} bottom
 * @param {FrameActions} actions
 * @param {import("./palette.js").Palette} palette
 * @param {string} mono
 */
export function frame(layout, lists, content, bottom, actions, palette, mono) {
  const isWide = layout.kind === "wide";
  const body = isWide ? h_flex().items_stretch() : v_flex();
  const rest = v_flex().flex_1().min_w(0).min_h(0).overflow_hidden().children(content);
  const room = layout.kind === "wide" ? layout.room + (layout.sidebar ?? 0) : layout.room;
  return v_flex()
    .flex_1()
    .w_full()
    .min_h(0)
    .child(
      body
        .flex_1()
        .w_full()
        .min_h(0)
        .children(lists === null ? [] : [lists])
        .child(isWide ? rest.h_full() : rest.w_full()),
    )
    .child(bottomLine(bottom, { room, sidebar: lists !== null }, actions, palette, mono));
}
