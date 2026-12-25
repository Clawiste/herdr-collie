import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { COLUMNS } from "../core/log-view.js";

/** @typedef {import("../core/log-view.js").Column} Column */

/** @type {Record<Column, string>} */
const LABELS = { time: "Time", level: "Level", source: "Source", pid: "PID" };

/**
 * The list that picks which metadata the log shows.
 *
 * @param {{ at: number, columns: readonly Column[] }} shown  `at` is the row the keys are on.
 * @param {{
 *   flip: (column: Column, cx: import("gpui-kit").Context) => void,
 *   close: (cx: import("gpui-kit").Context) => void,
 * }} actions
 * @param {import("./palette.js").Palette} palette
 */
export function columnsSheet({ at, columns }, actions, palette) {
  return div()
    .id("collie-sheet")
    .absolute()
    .inset_0()
    .on_click((_event, cx) => {
      actions.close(cx);
      cx.stop_propagation();
    })
    .child(div().absolute().inset_0().bg(palette.canvas).opacity(0.6))
    .child(
      h_flex()
        .absolute()
        .inset_0()
        .p(24)
        .items_center()
        .justify_center()
        .child(
          v_flex()
            .id("collie-columns")
            .w(240)
            .py(14)
            .rounded(10)
            .border(1)
            .border_color(palette.border)
            .bg(palette.popover)
            .shadow_lg()
            .on_click((_event, cx) => {
              cx.stop_propagation();
            })
            .child(div().px(18).pb(8).text_size(15).line_height("20px").font_weight(650).child("Metadata"))
            .children(
              COLUMNS.map((column, index) => {
                const row = h_flex()
                  .id(`collie-column-${column}`)
                  .w_full()
                  .h(28)
                  .px(18)
                  .gap(10)
                  .items_center()
                  .text_size(13)
                  .cursor_pointer()
                  .on_click((_event, cx) => {
                    actions.flip(column, cx);
                    cx.stop_propagation();
                  })
                  .child(
                    div()
                      .w(14)
                      .text_color(palette.accent)
                      .child(columns.includes(column) ? "\u2713" : ""),
                  )
                  .child(LABELS[column]);
                return index === at ? row.bg(palette.selected) : row;
              }),
            ),
        ),
    );
}
