import { div } from "gpui-kit";
import { h_flex, Scrollbar, v_flex, v_virtual_list } from "gpui-base";
import { ago } from "../core/age.js";
import { leaseRow, waitingLines } from "../core/dibs.js";
import { chosenLease } from "../state/reducer.js";
import { rowBox } from "./drawing.js";

/** @typedef {import("./palette.js").Palette} Palette */
/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("../state/reducer.js").PanelState} PanelState */
/** @typedef {import("../state/reducer.js").Message} Message */

const LIST = "collie-tab-rows-dibs";
const PAIR_HEIGHT = 46;
const LINE_HEIGHT = 26;

/**
 * @typedef {{ kind: "line", text: string }
 *   | { kind: "lease", lease: import("../core/protocol.js").Lease }} TabRow
 */

const HEIGHTS = {
  line: LINE_HEIGHT,
  lease: PAIR_HEIGHT,
};

/** @type {WeakMap<object, { rows: TabRow[], heights: number[] }>} By the data they are made of, so that a redraw makes none. */
const prepared = new WeakMap();

/**
 * The rows of the dibs. Those that `reveal-row` counts come first, in the reducer's own order.
 *
 * @param {import("../core/snapshot.js").Snapshot} snapshot
 */
function listOf(snapshot) {
  const made = prepared.get(snapshot);
  if (made !== undefined) {
    return made;
  }
  /** @type {TabRow[]} */
  const rows = [
    ...snapshot.leases.map((lease) => /** @type {const} */ ({ kind: "lease", lease })),
    ...waitingLines(snapshot).map((text) => /** @type {const} */ ({ kind: "line", text })),
  ];
  const list = { rows, heights: rows.map(({ kind }) => HEIGHTS[kind]) };
  prepared.set(snapshot, list);
  return list;
}

/**
 * What a click on the row tells the panel.
 *
 * @param {TabRow | undefined} row
 * @returns {Message | null}
 */
function pressOf(row) {
  switch (row?.kind) {
    case "lease":
      return { kind: "lease-pressed", lease: row.lease.id };
    case "line":
    case undefined:
      return null;
  }
}

/**
 * @param {TabRow} row
 * @param {PanelState} state
 * @param {{ snapshot: import("../core/snapshot.js").Snapshot, focused: boolean, now: number }} shown
 * @param {Palette} palette
 */
function drawRow(row, state, { snapshot, focused, now }, palette) {
  switch (row.kind) {
    case "line":
      return div().h(LINE_HEIGHT).px(14).py(4).truncate().text_size(12).text_color(palette.muted).child(row.text);
    case "lease": {
      const { lease } = row;
      const { title, facts } = leaseRow(lease, snapshot);
      return rowBox(PAIR_HEIGHT, { selected: focused && lease.id === chosenLease(state)?.id, focused, dim: false }, palette)
        .child(
          h_flex()
            .h(18)
            .gap(7)
            .items_center()
            .child(div().min_w(0).truncate().child(title))
            .child(div().flex_1())
            .child(
              div()
                .flex_none()
                .text_size(12)
                .child(ago(now - lease.acquired_at)),
            ),
        )
        .child(div().h(18).truncate().text_size(12).text_color(palette.muted).child(facts));
    }
  }
}

/**
 * The upper part of the sidebar: the tab of the dibs and what it lists.
 *
 * @param {PanelState} state
 * @param {{ snapshot: import("../core/snapshot.js").Snapshot, focused: boolean, now: number }} shown
 * @param {{ tell: (message: Message, cx: Context) => void }} actions
 * @param {import("gpui-base").VirtualListScrollHandle} scroll
 * @param {Palette} palette
 */
export function tabs(state, shown, actions, scroll, palette) {
  const { rows, heights } = listOf(shown.snapshot);
  const held = state.leases.length > 0 ? ` ${String(state.leases.length)}` : "";
  const strip = h_flex()
    .flex_none()
    .items_center()
    .pt(8)
    .px(8)
    .pb(4)
    .border_b(1)
    .border_color(shown.focused ? palette.accent : palette.border)
    .gap(2)
    .child(
      h_flex()
        .id("collie-tab-dibs")
        .flex_none()
        .px(8)
        .py(4)
        .rounded(6)
        .text_size(12)
        .cursor_pointer()
        .on_click((_event, cx) => {
          actions.tell({ kind: "dibs-pressed" }, cx);
        })
        .child(`Dibs${held}`)
        .bg(palette.selected)
        .text_color(palette.foreground)
        .font_weight(600),
    );
  const list = v_virtual_list(
    LIST,
    rows.length,
    heights,
    (index) => {
      const press = pressOf(rows[index]);
      return press === null ? String(index) : JSON.stringify(press);
    },
    ({ start, end }) => rows.slice(start, end).map((row) => drawRow(row, state, shown, palette)),
  )
    .size_full()
    .track_scroll(scroll)
    .on_item_click((key, cx) => {
      const press = rows.map(pressOf).find((each) => each !== null && JSON.stringify(each) === key);
      if (press) {
        actions.tell(press, cx);
      }
    });
  return v_flex()
    .w_full()
    .flex_1()
    .min_h(0)
    .overflow_hidden()
    .child(strip)
    .children(
      rows.length > 0
        ? []
        : [
            v_flex()
              .id("collie-tab-remark")
              .flex_shrink(1)
              .min_h(0)
              .overflow_y_scroll()
              .px(14)
              .py(6)
              .gap(4)
              .child(div().text_size(13).line_height("18px").text_color(palette.muted).child("no dibs")),
          ],
    )
    .children(
      rows.length === 0
        ? []
        : [
            v_flex()
              .id("collie-tab-area")
              .relative()
              .w_full()
              .flex_1()
              .min_h(0)
              .overflow_hidden()
              .child(list)
              .child(Scrollbar.vertical(LIST).absolute().inset_0()),
          ],
    );
}
