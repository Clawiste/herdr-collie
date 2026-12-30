import { div } from "gpui-kit";
import { h_flex, Scrollbar, v_flex } from "gpui-base";
import { ago } from "../core/age.js";
import { pastRun } from "../core/history.js";
import { firstFit, widthOf } from "../core/layout.js";
import { badge, progress, quiet, who } from "../core/sections.js";
import { colorOf, progressBar, rowBox, SECTION_HEIGHT, sectionRow, toneColor } from "./drawing.js";

/** @typedef {import("./palette.js").Palette} Palette */
/** @typedef {import("../core/sections.js").RunningRow} RunningRow */

const LIST = "collie-running";
/** How high each row of the running list is, in points. */
export const HEIGHTS = { section: SECTION_HEIGHT, run: 46, "recent-folded": 28, "recent-open": 28, "recent-run": 26 };
const TITLE_SIZE = 11;
const TITLE_PADDING = 14;
const TITLE_GAP = 10;

/**
 * How many live runs are scrolled out of view.
 *
 * @param {RunningRow[]} rows
 * @param {{ offset: number, height: number }} view  In the points the list is laid out in; a height of 0 when it was not laid out yet.
 */
export function outOfView(rows, { offset, height }) {
  let above = 0;
  let below = 0;
  let start = 0;
  for (const row of rows) {
    const end = start + HEIGHTS[row.kind];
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
 * How wide the running list is.
 *
 * @param {import("../core/layout.js").Layout} layout
 */
function runningWidth(layout) {
  switch (layout.kind) {
    case "wide":
      return layout.sidebar ?? 0;
    case "medium":
      return Math.round(layout.room * 0.45);
    case "narrow":
      return layout.room;
  }
}

/**
 * @param {{ rows: RunningRow[], chosen: string | null, focused: boolean, now: number, view: { offset: number, height: number } }} list
 * @param {import("../core/layout.js").Layout} layout
 * @param {{
 *   choose: (run: string, cx: import("gpui-kit").Context) => void,
 *   scrolled: (cx: import("gpui-kit").Context) => void,
 *   tell: (message: import("../state/reducer.js").Message, cx: import("gpui-kit").Context) => void,
 * }} actions
 * @param {import("gpui-kit").Element} tabs  What stands above the running list, or beside it.
 * @param {import("gpui-base").ScrollHandle} scroll
 * @param {Palette} palette
 */
export function sidebar({ rows, chosen, focused, now, view }, layout, actions, tabs, scroll, palette) {
  const count = rows.filter(({ kind }) => kind === "run").length;
  const title = count === 0 ? "RUNNING" : `RUNNING · ${String(count)}`;
  const { above, below } = outOfView(rows, view);
  const more = [...(above > 0 ? [`↑ ${String(above)}`] : []), ...(below > 0 ? [`↓ ${String(below)} more`] : [])].join("  ");
  const room = runningWidth(layout) - 2 * TITLE_PADDING - TITLE_GAP - widthOf(title, TITLE_SIZE);
  const outside = firstFit(
    [more, more.replace(" more", "").replaceAll(/([↑↓]) /g, "$1"), ""],
    (words) => widthOf(words, TITLE_SIZE) <= room,
  );
  const children = rows.map((row) => {
    if (row.kind === "section") {
      return sectionRow(row.section, palette);
    }
    if (row.kind === "recent-folded" || row.kind === "recent-open") {
      const isOpen = row.kind === "recent-open";
      const line = h_flex()
        .id("collie-recent")
        .flex_1()
        .min_w(0)
        .h_full()
        .gap(8)
        .items_center()
        .cursor_pointer()
        .on_click((_event, cx) => {
          actions.tell({ kind: "recent-pressed" }, cx);
        })
        .hover((style) => style.text_color(palette.foreground))
        .child(
          div()
            .flex_none()
            .text_size(TITLE_SIZE)
            .font_weight(600)
            .child(`${isOpen ? "▾" : "▸"} RECENT`),
        );
      const box = h_flex().flex_none().h(HEIGHTS[row.kind]).px(TITLE_PADDING).items_center().text_size(12).text_color(palette.muted);
      if (layout.kind === "wide" && count > 0) {
        box.mt(8);
      }
      if (isOpen) {
        return box.child(line).children(
          row.hasMore
            ? [
                div()
                  .id("collie-recent-more")
                  .flex_none()
                  .text_size(TITLE_SIZE)
                  .cursor_pointer()
                  .on_click((_event, cx) => {
                    actions.tell({ kind: "more-pressed" }, cx);
                  })
                  .hover((style) => style.text_color(palette.foreground))
                  .child("↓ more"),
              ]
            : [],
        );
      }
      const { run, elsewhere } = row.last;
      const { end, age } = pastRun(run, now);
      return box.child(
        line
          .child(
            div()
              .min_w(0)
              .truncate()
              .child(`${layout.kind === "wide" ? "" : "last: "}${run.target}${elsewhere === null ? "" : ` ${elsewhere}`}`),
          )
          .child(
            h_flex()
              .flex_none()
              .child(
                div()
                  .text_color(end.tone === "bad" ? palette.blocked : palette.muted)
                  .child(end.text),
              )
              .child(` · ${age}`),
          ),
      );
    }
    if (row.kind === "recent-run") {
      const { run, elsewhere } = row;
      const { note, end, age } = pastRun(run, now);
      return rowBox(HEIGHTS[row.kind], { selected: run.id === chosen, focused, dim: false }, palette)
        .py(0)
        .justify_center()
        .id(`collie-run-${run.id}`)
        .on_click((_event, cx) => {
          actions.choose(run.id, cx);
        })
        .child(
          h_flex()
            .h(18)
            .gap(8)
            .items_center()
            .child(div().flex_none().size(7).rounded_full().bg(colorOf(end.tone, palette)))
            .child(div().min_w(0).truncate().child(run.target))
            .children(
              [elsewhere, note].flatMap((text) => (text === null ? [] : [div().min_w(0).truncate().text_color(palette.muted).child(text)])),
            )
            .child(div().flex_1())
            .child(
              div()
                .flex_none()
                .text_size(12)
                .text_color(end.tone === "bad" ? palette.blocked : palette.muted)
                .child(end.text),
            )
            .child(h_flex().flex_none().min_w(34).justify_end().text_size(12).text_color(palette.muted).child(age)),
        );
    }
    const { run } = row;
    const silent = quiet(run, now);
    return rowBox(HEIGHTS.run, { selected: run.id === chosen, focused, dim: false }, palette)
      .id(`collie-run-${run.id}`)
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
  });
  const list = v_flex()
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
    .child(Scrollbar.vertical(LIST).absolute().inset_0());
  const block = v_flex()
    .id("collie-running-block")
    .flex_none()
    .min_h(0)
    .pb(6)
    .border_color(focused ? palette.accent : palette.border)
    .child(
      h_flex()
        .flex_none()
        .px(TITLE_PADDING)
        .pt(8)
        .pb(4)
        .text_size(TITLE_SIZE)
        .text_color(palette.muted)
        .child(div().flex_1().font_weight(600).child(title))
        .child(div().flex_none().child(outside)),
    )
    .children(count === 0 ? [div().flex_none().px(14).pb(6).text_color(palette.dim).child("nothing running")] : [])
    .children(rows.length === 0 ? [] : [list]);
  const box = (layout.kind === "medium" ? h_flex().items_stretch() : v_flex()).flex_none().overflow_hidden();
  if (!palette.docked) {
    box.bg(palette.canvas);
  }
  box.border_color(palette.border).text_size(13).line_height("18px");
  switch (layout.kind) {
    case "wide":
      return box
        .w(layout.sidebar ?? 0)
        .h_full()
        .border_r(1)
        .child(tabs)
        .child(block.w_full().max_h("40%").border_t(1));
    case "medium":
      return box
        .w_full()
        .h(layout.lists ?? 0)
        .border_b(1)
        .child(v_flex().flex_1().h_full().min_w(0).child(tabs))
        .children(rows.length === 0 ? [] : [block.w(runningWidth(layout)).h_full().border_l(1)]);
    case "narrow":
      return box
        .w_full()
        .h(layout.lists ?? 0)
        .border_b(1)
        .child(tabs)
        .child(block.w_full().max_h("50%").border_t(1));
  }
}
