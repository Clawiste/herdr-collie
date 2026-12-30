import { div } from "gpui-kit";
import { h_flex, Scrollbar, v_flex } from "gpui-base";
import { ago } from "../core/age.js";
import { alsoInWords, dibName, slotName } from "../core/dibs.js";
import { pastRun } from "../core/history.js";
import { firstFit, LIST_LINE, widthOf } from "../core/layout.js";
import { badge, progress, quiet, waits, who } from "../core/sections.js";
import { secondaryButton } from "./buttons.js";
import { colorOf, progressBar, rowBox, SECTION_HEIGHT, sectionRow, toneColor } from "./drawing.js";

/** @typedef {import("./palette.js").Palette} Palette */
/** @typedef {import("../core/sections.js").RunningRow} RunningRow */
/** @typedef {import("../core/protocol.js").Lease} Lease */
/** @typedef {import("../state/reducer.js").PanelState} PanelState */
/** @typedef {import("gpui-kit").Context} Context */

const LIST = "collie-running";
const TITLE_SIZE = 11;
const TITLE_PADDING = 14;
const TITLE_GAP = 10;
const END_PADDING = 6;
const DETAIL_SIZE = 12;
export const RECENT = { line: 28, run: 26 };
const DIB_GAP = 6;

/**
 * How high a row of the running list is, in points. A run, and a dib without one, take two lines beside the content and one below it.
 *
 * @param {RunningRow} row
 * @param {boolean} isWide
 */
function heightOf({ kind }, isWide) {
  switch (kind) {
    case "run":
    case "loose-dib":
      return isWide ? 46 : 26;
    case "section":
    case "slot":
    case "dib":
    case "note":
      return SECTION_HEIGHT;
    case "recent-folded":
    case "recent-open":
      return RECENT.line;
    case "recent-run":
      return RECENT.run;
  }
}

/** @type {WeakMap<RunningRow[], { owner: string | null, rows: RunningRow[], holds: Map<string, string[]> }>} By the rows they are made of, so that a redraw makes none. */
const prepared = new WeakMap();

/**
 * The rows that the running list shows. Below the content only one run has lines for what it holds: that of the selected dib, else the one on
 * show.
 *
 * @param {PanelState} state
 * @param {boolean} isWide
 * @returns {{ rows: RunningRow[], holds: ReadonlyMap<string, string[]> }}  `holds`: what the runs hold whose lines are left out, by run.
 */
export function listed({ rows, lease, chosen }, isWide) {
  if (isWide) {
    return { rows, holds: new Map() };
  }
  const selected = rows.find((row) => row.kind === "dib" && row.lease.id === lease);
  const owner = selected?.kind === "dib" ? selected.of : (chosen?.id ?? null);
  const last = prepared.get(rows);
  if (last?.owner === owner) {
    return last;
  }
  /** @type {Map<string, string[]>} */
  const holds = new Map();
  const shown = rows.filter((row) => {
    if (row.kind === "section") {
      return row.section === "held without a run";
    }
    if ((row.kind !== "slot" && row.kind !== "dib") || row.of === owner) {
      return true;
    }
    const held = row.kind === "slot" ? slotName(row) : (row.lease.simulator?.device ?? dibName(row.lease));
    holds.set(row.of, [...(holds.get(row.of) ?? []), held]);
    return false;
  });
  const made = { owner, rows: shown, holds };
  prepared.set(rows, made);
  return made;
}

/**
 * How high the running list is below the content with all its rows, in points.
 *
 * @param {PanelState} state
 */
export function wholeHeight(state) {
  const { rows } = listed(state, false);
  return LIST_LINE + rows.reduce((sum, row) => sum + heightOf(row, false), 0) + (rows.length === 0 ? 0 : END_PADDING);
}

/**
 * How many live runs are scrolled out of view.
 *
 * @param {RunningRow[]} rows
 * @param {boolean} isWide
 * @param {{ offset: number, height: number }} view  In the points the list is laid out in; a height of 0 when it was not laid out yet.
 */
export function outOfView(rows, isWide, { offset, height }) {
  let above = 0;
  let below = 0;
  let start = 0;
  for (const row of rows) {
    const end = start + heightOf(row, isWide);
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
 * Whether the person sees a dib's row, by its middle, as `outOfView` tells it for the runs.
 *
 * @param {RunningRow[]} rows
 * @param {boolean} isWide
 * @param {number} lease
 * @param {{ offset: number, height: number }} view
 * @returns {{ kind: "in-view" } | { kind: "no-room" } | { kind: "out-of-view", at: number, name: string }}
 */
export function placeOfDib(rows, isWide, lease, { offset, height }) {
  let start = 0;
  for (const [at, row] of rows.entries()) {
    const own = heightOf(row, isWide);
    if ("lease" in row && row.lease.id === lease) {
      const middle = start + own / 2;
      if (height < own) {
        return { kind: "no-room" };
      }
      return middle >= offset && middle <= offset + height ? { kind: "in-view" } : { kind: "out-of-view", at, name: dibName(row.lease) };
    }
    start += own;
  }
  return { kind: "no-room" };
}

/**
 * Which row to scroll to for a run: its last line about what it holds, when that brings the run into view as well, else its own.
 *
 * @param {RunningRow[]} rows
 * @param {boolean} isWide
 * @param {string} run
 * @param {{ offset: number, height: number }} view
 * @returns {number}  -1 when the run has no row.
 */
export function rowOfRun(rows, isWide, run, { offset, height }) {
  const at = rows.findIndex((row) => "run" in row && row.run.id === run);
  const last = rows.reduce((found, row, index) => ("of" in row && row.of === run ? index : found), -1);
  /** @param {RunningRow[]} some */
  const heightOfAll = (some) => some.reduce((sum, row) => sum + heightOf(row, isWide), 0);
  if (last > at && heightOfAll(rows.slice(0, at)) >= offset && heightOfAll(rows.slice(at, last + 1)) <= height) {
    return last;
  }
  return at === 1 && rows[0]?.kind === "section" ? 0 : at;
}

/**
 * @param {RunningRow & { kind: "run" }} row
 * @param {boolean} isWide
 * @param {Palette} palette
 */
function details({ run, section }, isWide, palette) {
  const made = progress(run);
  const waiting = waits(run);
  const isObvious = isWide && made !== null && run.state === "building" && run.remote === null;
  const state = [...(waiting !== null || isObvious ? [] : [badge(run)]), ...(made === null ? [] : [made.text])];
  const words = [
    ...(state.length === 0 ? [] : [state.join(isWide ? " · " : " ")]),
    ...(run.kind === "exec" ? ["exec"] : []),
    ...(run.scope === "build-only" ? ["build only"] : []),
    ...(who(run) === "you" ? [] : [who(run)]),
    ...(section === "yours" || section === "agents" ? [] : [run.dir.slice(run.dir.lastIndexOf("/") + 1)]),
  ].join(" · ");
  const share = made?.share ?? null;
  return h_flex()
    .h(18)
    .gap(DIB_GAP)
    .items_center()
    .text_size(DETAIL_SIZE)
    .text_color(palette.muted)
    .children(share === null || !isWide ? [] : [progressBar(share, palette)])
    .children(waiting === null ? [] : [div().min_w(0).truncate().text_color(palette.working).child(`\u2026 ${waiting}`)])
    .child(
      div()
        .flex_1()
        .min_w(0)
        .truncate()
        .child(waiting === null || words === "" ? words : `· ${words}`),
    );
}

/**
 * @param {Lease} lease
 * @param {PanelState} state
 * @param {{ tell: (message: import("../state/reducer.js").Message, cx: Context) => void }} actions
 * @param {Palette} palette
 */
function dibButtons(lease, state, actions, palette) {
  if (lease.id !== state.lease) {
    return [];
  }
  const also = alsoInWords(lease, state.processes.values());
  /** @param {"renew-pressed" | "release-pressed"} kind @returns {import("./buttons.js").Press} */
  const press = (kind) => (cx, event) => {
    const isRestOfDoubleClick = event !== undefined && event.click_count > 1;
    if (!isRestOfDoubleClick) {
      actions.tell({ kind, lease: lease.id }, cx);
    }
  };
  return [
    secondaryButton("collie-renew", "Renew 2h", palette, press("renew-pressed")).tooltip("Renew it for 2h (n)"),
    secondaryButton("collie-release", "Release", palette, press("release-pressed")).tooltip(["Release it (x)", ...also].join(" · ")),
  ].map((button) => button.px(7).py(1).rounded(5).text_size(11).line_height("14px"));
}

/**
 * The running list, beside the content or below it. Below it, its own line folds it.
 *
 * @param {PanelState} state
 * @param {{ focused: import("../core/commands.js").Block, now: number, view: { offset: number, height: number } }} shown  `focused`: the block with the keys.
 * @param {import("../core/layout.js").Layout} layout
 * @param {{
 *   choose: (run: string, cx: Context) => void,
 *   scrolled: (cx: Context) => void,
 *   tell: (message: import("../state/reducer.js").Message, cx: Context) => void,
 *   header: import("./frame.js").FrameActions,
 * }} actions
 * @param {import("gpui-base").ScrollHandle} scroll
 * @param {Palette} palette
 */
export function sidebar(state, { focused, now, view }, layout, actions, scroll, palette) {
  const isWide = layout.kind === "wide";
  const width = layout.kind === "wide" ? (layout.sidebar ?? 0) : layout.room;
  const chosen = state.chosen?.id ?? null;
  const { rows, holds } = listed(state, isWide);
  const runs = rows.flatMap((row) => (row.kind === "run" ? [row.run] : []));
  const queued = runs.filter((run) => run.state === "queued").length;
  const title = `${isWide ? "" : state.sidebar ? "▾ " : "▸ "}RUNNING${runs.length === 0 ? "" : ` · ${String(runs.length)}`}`;
  const note = isWide || (runs.length > 0 && queued === 0) ? "" : runs.length === 0 ? "nothing running" : `${String(queued)} waiting`;
  const { above, below } = state.sidebar ? outOfView(rows, isWide, view) : { above: 0, below: 0 };
  const more = [...(above > 0 ? [`↑ ${String(above)}`] : []), ...(below > 0 ? [`↓ ${String(below)} more`] : [])].join("  ");
  const room = width - 2 * TITLE_PADDING - 2 * TITLE_GAP - widthOf(title, TITLE_SIZE) - widthOf(note, DETAIL_SIZE);
  const outside = firstFit(
    [more, more.replace(" more", "").replaceAll(/([↑↓]) /g, "$1"), ""],
    (words) => widthOf(words, TITLE_SIZE) <= room,
  );
  /** @param {string} text */
  const muted = (text) => div().min_w(0).truncate().text_size(DETAIL_SIZE).text_color(palette.muted).child(text);
  const children = rows.map((row, index) => {
    if (row.kind === "section") {
      return sectionRow(row.section, palette);
    }
    if (row.kind === "note") {
      return h_flex().flex_none().h(SECTION_HEIGHT).px(TITLE_PADDING).items_center().child(muted(row.text));
    }
    if (row.kind === "slot" || row.kind === "dib") {
      const text = row.kind === "slot" ? slotName(row) : dibName(row.lease);
      const line = h_flex()
        .flex_none()
        .h(SECTION_HEIGHT)
        .ml(24)
        .mr(4)
        .pl(8)
        .pr(6)
        .gap(DIB_GAP)
        .items_center()
        .rounded(5)
        .text_size(DETAIL_SIZE)
        .child(
          h_flex()
            .flex_1()
            .min_w(0)
            .gap(4)
            .child(div().flex_none().text_color(palette.muted).child("holds"))
            .child(
              row.kind === "dib" && row.lease.id === state.lease
                ? div().id("collie-dib-name").min_w(0).truncate().child(text).tooltip(text)
                : div().min_w(0).truncate().child(text),
            ),
        );
      if (row.kind === "slot") {
        return line;
      }
      const { lease } = row;
      line
        .id(`collie-dib-${String(lease.id)}-${row.of}`)
        .cursor_pointer()
        .on_click((_event, cx) => {
          actions.tell({ kind: "lease-pressed", lease: lease.id }, cx);
        });
      return lease.id === state.lease
        ? line
            .border(1)
            .border_color(focused === "dibs" ? palette.accent : palette.selected)
            .bg(palette.selected)
            .children(dibButtons(lease, state, actions, palette))
        : line.hover((style) => style.bg(palette.hover));
    }
    if (row.kind === "loose-dib") {
      const { lease } = row;
      const text = dibName(lease);
      const since = ago(now - lease.acquired_at);
      const isSelected = lease.id === state.lease;
      const name = isSelected
        ? div()
            .id("collie-dib-name")
            .min_w(0)
            .truncate()
            .child(text)
            .tooltip([text, who(lease), since].join(" · "))
        : div().min_w(0).truncate().child(text);
      const isShort = isSelected && layout.kind === "narrow";
      const box = rowBox(heightOf(row, isWide), { selected: isSelected, focused: focused === "dibs", dim: false }, palette)
        .id(`collie-dib-${String(lease.id)}`)
        .on_click((_event, cx) => {
          actions.tell({ kind: "lease-pressed", lease: lease.id }, cx);
        });
      const line = h_flex().h(18).gap(8).items_center();
      return isWide
        ? box.child(line.child(name.flex_1()).child(muted(since).flex_none())).child(
            h_flex()
              .h(18)
              .gap(DIB_GAP)
              .items_center()
              .child(muted(who(lease)).flex_1())
              .children(dibButtons(lease, state, actions, palette)),
          )
        : box
            .py(0)
            .justify_center()
            .child(
              line
                .child(div().flex_none().size(7).rounded_full().bg(palette.muted))
                .child(isShort ? name.flex_1() : name)
                .children(isShort ? [] : [muted(who(lease)).flex_1()])
                .children(dibButtons(lease, state, actions, palette))
                .children(isShort ? [] : [muted(since).flex_none()]),
            );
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
      const box = h_flex()
        .flex_none()
        .h(heightOf(row, isWide))
        .px(TITLE_PADDING)
        .items_center()
        .text_size(DETAIL_SIZE)
        .text_color(palette.muted);
      if (isWide && index > 0) {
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
              .child(`${isWide ? "" : "last: "}${run.target}${elsewhere === null ? "" : ` ${elsewhere}`}`),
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
    const { run } = row;
    const box = rowBox(heightOf(row, isWide), { selected: run.id === chosen, focused: focused === "runs", dim: false }, palette)
      .id(`collie-run-${run.id}`)
      .on_click((_event, cx) => {
        actions.choose(run.id, cx);
      });
    if (row.kind === "recent-run") {
      const { note: scope, end, age } = pastRun(run, now);
      return box
        .py(0)
        .justify_center()
        .child(
          h_flex()
            .h(18)
            .gap(8)
            .items_center()
            .child(div().flex_none().size(7).rounded_full().bg(colorOf(end.tone, palette)))
            .child(div().min_w(0).truncate().child(run.target))
            .children(
              [row.elsewhere, scope].flatMap((text) =>
                text === null ? [] : [div().min_w(0).truncate().text_color(palette.muted).child(text)],
              ),
            )
            .child(div().flex_1())
            .child(
              div()
                .flex_none()
                .text_size(DETAIL_SIZE)
                .text_color(end.tone === "bad" ? palette.blocked : palette.muted)
                .child(end.text),
            )
            .child(h_flex().flex_none().min_w(34).justify_end().text_size(DETAIL_SIZE).text_color(palette.muted).child(age)),
        );
    }
    const silent = quiet(run, now);
    const dot = div()
      .flex_none()
      .size(7)
      .rounded_full()
      .bg(run.state === "queued" ? palette.muted : toneColor(run, palette));
    const age = div()
      .flex_none()
      .text_size(DETAIL_SIZE)
      .text_color(silent === null ? palette.muted : palette.working)
      .child(silent ?? ago(now - run.since));
    if (isWide) {
      return box
        .child(h_flex().h(18).gap(7).items_center().child(dot).child(div().flex_1().min_w(0).truncate().child(run.target)).child(age))
        .child(details(row, isWide, palette).pl(14));
    }
    const held = layout.kind === "medium" ? (holds.get(run.id) ?? []) : [];
    return box
      .py(0)
      .justify_center()
      .child(
        h_flex()
          .h(18)
          .gap(8)
          .items_center()
          .child(dot)
          .child(div().min_w(0).truncate().child(run.target))
          .child(details(row, isWide, palette).flex_1().min_w(0))
          .children(held.length === 0 ? [] : [muted(held.join(", "))])
          .child(
            h_flex()
              .flex_none()
              .min_w(layout.kind === "medium" ? 64 : 34)
              .justify_end()
              .child(age),
          ),
      );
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
  const line = h_flex()
    .id("collie-running-line")
    .flex_none()
    .px(TITLE_PADDING)
    .gap(TITLE_GAP)
    .items_center()
    .text_size(TITLE_SIZE)
    .text_color(palette.muted)
    .child(div().flex_none().font_weight(600).child(title))
    .child(
      div()
        .flex_1()
        .text_size(DETAIL_SIZE)
        .text_color(runs.length === 0 ? palette.dim : palette.working)
        .child(note),
    )
    .child(div().flex_none().child(outside));
  const box = v_flex().id("collie-running-block").flex_none().overflow_hidden().text_size(13).line_height("18px");
  if (!palette.docked) {
    box.bg(palette.canvas);
  }
  if (layout.kind === "wide") {
    return box
      .w(width)
      .h_full()
      .pb(END_PADDING)
      .border_r(1)
      .border_color(palette.border)
      .child(line.pt(8).pb(4))
      .children(runs.length === 0 ? [div().flex_none().px(TITLE_PADDING).pb(6).text_color(palette.dim).child("nothing running")] : [])
      .children(rows.length === 0 ? [] : [list]);
  }
  return box
    .w_full()
    .h(layout.list)
    .border_t(1)
    .border_color(focused === "runs" || focused === "dibs" ? palette.accent : palette.border)
    .child(
      line
        .h(LIST_LINE - 1)
        .cursor_pointer()
        .tooltip(state.sidebar ? "Fold the running list (z)" : "Unfold the running list (z)")
        .hover((style) => style.text_color(palette.foreground))
        .on_click((_event, cx) => {
          actions.header.frame("sidebar", cx);
        }),
    )
    .children(rows.length === 0 || !state.sidebar ? [] : [list]);
}
