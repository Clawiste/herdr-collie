import { div } from "gpui-kit";
import { h_flex, Scrollbar, v_flex, v_virtual_list } from "gpui-base";

/** @typedef {import("./palette.js").Palette} Palette */
/** @typedef {import("gpui-kit").Context} Context */

const LIST = "collie-log";
const LEFT = 28;
const RIGHT = 14;

/** The height of one line of the log, in points. */
export const LINE_HEIGHT = 20;

/** How many characters the hidden sample has that tells the width of one. */
export const SAMPLE_LENGTH = 100;

/**
 * @param {number} width  Of the log's area, in points.
 * @param {number} character  The width of one, in points.
 */
export function columnsIn(width, character) {
  return Math.max(8, Math.floor((width - LEFT - RIGHT) / character));
}

/**
 * The log's title line: the "Logs" tab, and how far the end is.
 *
 * @param {number} below  How many lines are below the view.
 * @param {boolean} focused
 * @param {Palette} palette
 */
export function logTitle(below, focused, palette) {
  return h_flex()
    .flex_none()
    .w_full()
    .px(14)
    .items_center()
    .border_b(1)
    .border_color(focused ? palette.accent : palette.border)
    .text_size(13)
    .line_height("18px")
    .child(div().py(7).px(2).border_b(2).border_color(palette.accent).font_weight(600).child("Logs"))
    .child(div().flex_1())
    .children(
      below > 0
        ? [
            div()
              .flex_none()
              .text_size(12)
              .text_color(palette.working)
              .child(`↑${String(below)} (G to follow)`),
          ]
        : [],
    );
}

/**
 * @param {{ rows: import("../core/log-rows.js").LogRows | null, cursor: number | null, printed: boolean }} log
 *   `cursor` is the record under the cursor, null while the log is not focused. `printed` says that the run has output.
 * @param {{
 *   press: (key: string, cx: Context) => void,
 *   scrolled: (cx: Context) => void,
 *   resized: (size: { width: number, height: number }, cx: Context) => void,
 *   measured: (width: number, cx: Context) => void,
 * }} actions  `measured` is told the width of the hidden sample.
 * @param {import("gpui-base").VirtualListScrollHandle} scroll
 * @param {Palette} palette
 * @param {string} mono
 */
export function logView({ rows, cursor, printed }, actions, scroll, palette, mono) {
  const colors = { error: palette.blocked, warn: palette.working, info: palette.foreground, debug: palette.dim };
  const area = v_flex()
    .id("collie-log-area")
    .relative()
    .flex_1()
    .w_full()
    .min_h(0)
    .overflow_hidden()
    .font_family(mono)
    .text_size(12)
    .line_height("18px")
    .on_size_change(actions.resized)
    .on_scroll_wheel((_event, cx) => {
      actions.scrolled(cx);
    })
    .child(
      h_flex()
        .id("collie-log-sample")
        .absolute()
        .opacity(0)
        .whitespace_nowrap()
        .on_size_change((size, cx) => {
          actions.measured(size.width, cx);
        })
        .child("0".repeat(SAMPLE_LENGTH)),
    );
  if (rows === null || rows.count === 0) {
    return printed ? area : area.items_center().justify_center().child(div().text_color(palette.muted).child("no output yet"));
  }
  return area
    .child(
      v_virtual_list(
        LIST,
        rows.count,
        LINE_HEIGHT,
        (index) => rows.at(index)?.key ?? String(index),
        ({ start, end }) =>
          Array.from({ length: end - start }, (_, offset) => {
            const row = rows.at(start + offset);
            const line = h_flex().w_full().h(LINE_HEIGHT).pl(LEFT).pr(RIGHT).whitespace_nowrap();
            if (row === undefined) {
              return line;
            }
            const colored = line.text_color(colors[row.level]).child(row.text);
            return row.record === cursor ? colored.bg(palette.selected) : colored;
          }),
      )
        .size_full()
        .track_scroll(scroll)
        .on_item_click(actions.press),
    )
    .child(Scrollbar.vertical(LIST).absolute().inset_0());
}
