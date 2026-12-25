import { div } from "gpui-kit";
import { h_flex, Scrollbar, v_flex, v_virtual_list } from "gpui-base";
import { ago } from "../core/age.js";
import { leaseRow, waitingLines } from "../core/dibs.js";
import { pastRun } from "../core/history.js";
import { valueOf } from "../core/loaded.js";
import { noTargets } from "../core/targets.js";
import { chosenLease } from "../state/reducer.js";
import { secondaryButton } from "./buttons.js";
import { colorOf, rowBox, SECTION_HEIGHT, sectionRow } from "./drawing.js";

/** @typedef {import("./palette.js").Palette} Palette */
/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("../core/commands.js").Tab} Tab */
/** @typedef {import("../state/reducer.js").PanelState} PanelState */
/** @typedef {import("../state/reducer.js").Message} Message */

const LIST = "collie-tab-rows";
const TARGET_HEIGHT = 28;
const PAIR_HEIGHT = 46;
const LINE_HEIGHT = 26;

/** @type {readonly { tab: Tab, label: string }[]} */
const TABS = [
  { tab: "targets", label: "Targets" },
  { tab: "history", label: "History" },
  { tab: "dibs", label: "Dibs" },
];

/**
 * @typedef {{ kind: "section" | "line", text: string }
 *   | { kind: "target", row: import("../core/targets.js").TargetRow }
 *   | { kind: "past", row: Extract<import("../core/history.js").PastRow, { kind: "run" }> }
 *   | { kind: "lease", lease: import("../core/protocol.js").Lease }} TabRow
 */

const HEIGHTS = { section: SECTION_HEIGHT, line: LINE_HEIGHT, target: TARGET_HEIGHT, past: PAIR_HEIGHT, lease: PAIR_HEIGHT };

/**
 * The upper line of a row: a name that may be cut, and what stands at the right.
 *
 * @param {string} name
 * @param {string | null} note
 * @param {string} right
 * @param {Palette} palette
 */
function nameLine(name, note, right, palette) {
  return h_flex()
    .h(18)
    .gap(7)
    .items_center()
    .child(div().min_w(0).truncate().child(name))
    .children(note === null ? [] : [div().flex_none().text_color(palette.muted).child(note)])
    .child(div().flex_1())
    .child(div().flex_none().text_size(12).child(right));
}

/**
 * @param {string} text
 * @param {Palette} palette
 */
function secondLine(text, palette) {
  return div().h(18).truncate().text_size(12).text_color(palette.muted).child(text);
}

/**
 * Those that `reveal-row` counts come first, in the reducer's own order.
 *
 * @param {PanelState} state
 * @param {import("../core/snapshot.js").Snapshot} snapshot
 * @returns {TabRow[]}
 */
function rowsOf({ tab, targets, past }, snapshot) {
  switch (tab) {
    case "targets":
      return targets.map((row) => ({ kind: "target", row }));
    case "history":
      return past.map((row) => (row.kind === "section" ? { kind: "section", text: row.section } : { kind: "past", row }));
    case "dibs":
      return [
        ...snapshot.leases.map((lease) => /** @type {const} */ ({ kind: "lease", lease })),
        ...waitingLines(snapshot).map((text) => /** @type {const} */ ({ kind: "line", text })),
      ];
  }
}

/** @type {WeakMap<object, { rows: TabRow[], heights: number[] }>} By the data they are made of, so that a redraw makes none. */
const prepared = new WeakMap();

/**
 * The rows of the open tab.
 *
 * @param {PanelState} state
 * @param {import("../core/snapshot.js").Snapshot} snapshot
 */
function listOf(state, snapshot) {
  const source = { targets: state.targets, history: state.past, dibs: snapshot }[state.tab];
  const made = prepared.get(source);
  if (made !== undefined) {
    return made;
  }
  const rows = rowsOf(state, snapshot);
  const list = { rows, heights: rows.map(({ kind }) => HEIGHTS[kind]) };
  prepared.set(source, list);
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
    case "target":
      return { kind: "target-pressed", target: { name: row.row.target.name, dir: row.row.target.dir } };
    case "past":
      return { kind: "past-pressed", run: row.row.run.id };
    case "lease":
      return { kind: "lease-pressed", lease: row.lease.id };
    case "section":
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
    case "section":
      return sectionRow(row.text, palette);
    case "line":
      return div().h(LINE_HEIGHT).px(14).py(4).truncate().text_size(12).text_color(palette.muted).child(row.text);
    case "target": {
      const { target, text, tone } = row.row;
      const selected = state.aim?.name === target.name && state.aim.dir === target.dir;
      return rowBox(TARGET_HEIGHT, { selected, focused, dim: target.kind === "build" }, palette).child(
        h_flex()
          .h(18)
          .gap(7)
          .items_center()
          .child(div().flex_none().size(7).rounded_full().bg(colorOf(tone, palette)))
          .child(div().flex_1().min_w(0).truncate().child(target.name))
          .child(
            div()
              .flex_none()
              .text_size(12)
              .text_color(tone === "bad" ? palette.blocked : palette.muted)
              .child(text),
          ),
      );
    }
    case "past": {
      const { run } = row.row;
      const { note, end, facts, here } = pastRun(row.row, now);
      return rowBox(PAIR_HEIGHT, { selected: run.id === state.chosen?.id, focused, dim: !here }, palette)
        .child(nameLine(run.target, note, "", palette).child(div().flex_none().text_color(colorOf(end.tone, palette)).child(end.text)))
        .child(secondLine(facts, palette));
    }
    case "lease": {
      const { lease } = row;
      const { title, facts } = leaseRow(lease, snapshot);
      return rowBox(PAIR_HEIGHT, { selected: focused && lease.id === chosenLease(state)?.id, focused, dim: false }, palette)
        .child(nameLine(title, null, ago(now - lease.acquired_at), palette))
        .child(secondLine(facts, palette));
    }
  }
}

/**
 * Which row to put at the top so that another one is in view.
 *
 * @param {PanelState} state
 * @param {import("../core/snapshot.js").Snapshot} snapshot
 * @param {number} row
 * @param {{ offset: number, height: number }} view  A height of 0 when it was not laid out yet.
 * @returns {number | null}  Null when it is in view already.
 */
export function topFor(state, snapshot, row, { offset, height }) {
  const { heights } = listOf(state, snapshot);
  const start = heights.slice(0, row).reduce((sum, each) => sum + each, 0);
  const end = start + (heights[row] ?? 0);
  if (height === 0 || start < offset) {
    return row;
  }
  if (end <= offset + height) {
    return null;
  }
  let top = row;
  for (let room = height - (heights[row] ?? 0) - (heights[top - 1] ?? Infinity); room >= 0; room -= heights[top - 1] ?? Infinity) {
    top -= 1;
  }
  return top;
}

/**
 * What the open tab says when it has no row, or beside the ones it had before a mistake.
 *
 * @param {PanelState} state
 * @param {number} count
 * @returns {{ title: string | null, text: string, isError: boolean } | null}
 */
function remark({ tab, reads, place, tuist }, count) {
  if (tab === "dibs") {
    return count === 0 ? { title: null, text: "no dibs", isError: false } : null;
  }
  const read = reads[tab];
  if (read.kind === "failed") {
    const said = tab === "targets" ? noTargets(place.folder, read.error, null) : { title: null, text: read.error, isError: true };
    return count > 0 && said.text === read.error ? { ...said, title: null } : said;
  }
  if (count > 0) {
    return null;
  }
  if (valueOf(/** @type {import("../core/loaded.js").Loaded<unknown>} */ (read)) === null) {
    return { title: null, text: "loading\u2026", isError: false };
  }
  return tab === "targets" ? noTargets(place.folder, null, tuist) : { title: null, text: "no ended runs", isError: false };
}

/**
 * The upper part of the sidebar: the tabs and what the open one lists.
 *
 * @param {PanelState} state
 * @param {{ snapshot: import("../core/snapshot.js").Snapshot, focused: boolean, now: number }} shown
 * @param {{ tell: (message: Message, cx: Context) => void, lookAgain: (cx: Context) => void }} actions
 * @param {import("gpui-base").VirtualListScrollHandle} scroll
 * @param {Palette} palette
 */
export function tabs(state, shown, actions, scroll, palette) {
  const { rows, heights } = listOf(state, shown.snapshot);
  const said = remark(state, rows.length);
  const strip = h_flex()
    .flex_none()
    .items_center()
    .pt(8)
    .px(8)
    .pb(4)
    .gap(2)
    .children(
      TABS.map(({ tab, label }) => {
        const count = tab === "dibs" && state.leases.length > 0 ? ` ${String(state.leases.length)}` : "";
        const box = h_flex()
          .id(`collie-tab-${tab}`)
          .flex_none()
          .px(8)
          .py(4)
          .rounded(6)
          .text_size(12)
          .cursor_pointer()
          .on_click((_event, cx) => {
            actions.tell({ kind: "tab-pressed", tab }, cx);
          })
          .child(`${label}${count}`);
        return tab === state.tab
          ? box.bg(palette.selected).text_color(palette.foreground).font_weight(600)
          : box.text_color(palette.muted).hover((style) => style.bg(palette.hover));
      }),
    )
    .children(state.tab === "targets" ? [div().flex_1(), secondaryButton("collie-look-again", "\u21bb", palette, actions.lookAgain)] : []);
  const id = `${LIST}-${state.tab}`;
  const list = v_virtual_list(
    id,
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
      said === null
        ? []
        : [
            v_flex()
              .flex_none()
              .px(14)
              .py(6)
              .gap(4)
              .children(
                said.title === null
                  ? []
                  : [
                      div()
                        .text_color(said.isError ? palette.blocked : palette.foreground)
                        .child(said.title),
                    ],
              )
              .child(
                div()
                  .text_size(13)
                  .line_height("18px")
                  .text_color(palette.muted)
                  .child(said.isError ? said.text : said.text.replaceAll("`", "")),
              ),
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
              .child(Scrollbar.vertical(id).absolute().inset_0()),
          ],
    );
}
