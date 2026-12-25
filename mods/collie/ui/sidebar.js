import { div } from "gpui-kit";
import { h_flex, Scrollbar, v_flex } from "gpui-base";
import { ago } from "../core/age.js";
import { badge, progress, quiet, who } from "../core/sections.js";
import { progressBar, toneColor } from "./drawing.js";

/** @typedef {import("./palette.js").Palette} Palette */
/** @typedef {import("../core/sections.js").RunningRow} RunningRow */

const LIST = "collie-running";
const SECTION_HEIGHT = 22;
const RUN_HEIGHT = 46;

/**
 * How many runs are scrolled out of view.
 *
 * @param {RunningRow[]} rows
 * @param {{ offset: number, height: number }} view  In the points the list is laid out in; a height of 0 when it was not laid out yet.
 */
export function outOfView(rows, { offset, height }) {
  let above = 0;
  let below = 0;
  let start = 0;
  for (const row of rows) {
    const end = start + (row.kind === "run" ? RUN_HEIGHT : SECTION_HEIGHT);
    if (row.kind === "run" && height > 0) {
      const middle = (start + end) / 2;
      above += middle < offset ? 1 : 0;
      below += middle > offset + height ? 1 : 0;
    }
    start = end;
  }
  return { above, below };
}

/**
 * @param {RunningRow & { kind: "run" }} row
 * @param {Palette} palette
 */
function details({ run, section }, palette) {
  const made = progress(run);
  const words = [
    ...(made !== null && run.state === "building" && run.remote === null && !run.blocked ? [] : [badge(run)]),
    ...(made === null ? [] : [made.text]),
    ...(run.kind === "exec" ? ["exec"] : []),
    ...(run.scope === "build-only" ? ["build only"] : []),
    ...(who(run) === "you" ? [] : [who(run)]),
    ...(section === "yours" || section === "agents" ? [] : [run.dir.slice(run.dir.lastIndexOf("/") + 1)]),
  ];
  const text = div().flex_1().min_w(0).truncate().child(words.join(" · "));
  const line = h_flex().h(18).pl(14).gap(6).items_center().text_size(12).text_color(palette.muted);
  return made?.share === null || made?.share === undefined ? line.child(text) : line.child(progressBar(made.share, palette)).child(text);
}

/**
 * @param {{ rows: RunningRow[], chosen: string | null, focused: boolean, now: number, view: { offset: number, height: number } }} list
 * @param {{ choose: (run: string, cx: import("gpui-kit").Context) => void, scrolled: (cx: import("gpui-kit").Context) => void }} actions
 * @param {import("gpui-base").ScrollHandle} scroll
 * @param {Palette} palette
 */
export function sidebar({ rows, chosen, focused, now, view }, actions, scroll, palette) {
  const count = rows.filter(({ kind }) => kind === "run").length;
  const { above, below } = outOfView(rows, view);
  const outside = [...(above > 0 ? [`↑ ${String(above)}`] : []), ...(below > 0 ? [`↓ ${String(below)} more`] : [])].join("  ");
  const children = rows.map((row) => {
    if (row.kind === "section") {
      return h_flex().flex_none().h(SECTION_HEIGHT).px(14).items_center().text_size(11).text_color(palette.muted).child(row.section);
    }
    const { run } = row;
    const selected = run.id === chosen;
    const silent = quiet(run, now);
    const box = v_flex()
      .id(`collie-run-${run.id}`)
      .flex_none()
      .h(RUN_HEIGHT)
      .mx(4)
      .px(9)
      .py(4)
      .rounded(6)
      .border(1)
      .border_color(selected && focused ? palette.accent : selected ? palette.selected : palette.canvas)
      .cursor_pointer()
      .on_click((_event, cx) => {
        actions.choose(run.id, cx);
      })
      .child(
        h_flex()
          .h(18)
          .gap(7)
          .items_center()
          .child(div().flex_none().size(7).rounded_full().bg(toneColor(run, palette)))
          .child(div().flex_1().min_w(0).truncate().child(run.target))
          .child(
            div()
              .flex_none()
              .text_size(12)
              .text_color(silent === null ? palette.muted : palette.working)
              .child(silent ?? ago(now - run.since)),
          ),
      )
      .child(details(row, palette));
    return selected ? box.bg(palette.selected) : box.hover((style) => style.bg(palette.hover));
  });
  return v_flex()
    .w(290)
    .max_w("40%")
    .h_full()
    .flex_none()
    .justify_end()
    .bg(palette.canvas)
    .border_r(1)
    .border_color(palette.border)
    .text_size(13)
    .line_height("18px")
    .child(
      v_flex()
        .id("collie-running-block")
        .w_full()
        .max_h("40%")
        .min_h(0)
        .pb(6)
        .border_t(1)
        .border_color(focused ? palette.accent : palette.border)
        .child(
          h_flex()
            .flex_none()
            .px(14)
            .pt(8)
            .pb(4)
            .text_size(11)
            .text_color(palette.muted)
            .child(
              div()
                .flex_1()
                .font_weight(600)
                .child(count === 0 ? "RUNNING" : `RUNNING · ${String(count)}`),
            )
            .child(div().flex_none().child(outside)),
        )
        .child(
          rows.length === 0
            ? div().px(14).pb(6).text_color(palette.dim).child("nothing running")
            : v_flex()
                .relative()
                .flex_shrink(1)
                .min_h(0)
                .child(
                  v_flex()
                    .id(LIST)
                    .w_full()
                    .min_h(0)
                    .overflow_y_scroll()
                    .track_scroll(scroll)
                    .on_scroll_wheel((_event, cx) => {
                      actions.scrolled(cx);
                    })
                    .on_size_change((_size, cx) => {
                      actions.scrolled(cx);
                    })
                    .children(children),
                )
                .child(Scrollbar.vertical(LIST).absolute().inset_0()),
        ),
    );
}
