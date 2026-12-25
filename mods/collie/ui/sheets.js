import { div } from "gpui-kit";
import { h_flex, Input, Scrollbar, v_flex } from "gpui-base";
import { COLUMNS } from "../core/log-view.js";
import { primaryButton, secondaryButton } from "./buttons.js";
import { SIDEBAR } from "./drawing.js";

/** @typedef {import("../core/log-view.js").Column} Column */
/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("./palette.js").Palette} Palette */

/** @type {Record<Column, string>} */
const LABELS = { time: "Time", level: "Level", source: "Source", pid: "PID" };

const SIM_LIST = "collie-sims";
const SIM_ROW = 28;

/**
 * What lies over the panel: a click beside the sheet closes it.
 *
 * @param {(cx: Context) => void} close
 * @param {Palette} palette
 */
function backdrop(close, palette) {
  return div()
    .id("collie-sheet")
    .absolute()
    .inset_0()
    .on_click((_event, cx) => {
      close(cx);
      cx.stop_propagation();
    })
    .child(div().absolute().inset_0().bg(palette.canvas).opacity(0.6));
}

/**
 * @param {string} id
 * @param {number} width
 * @param {Palette} palette
 */
function box(id, width, palette) {
  return v_flex()
    .id(id)
    .w(width)
    .rounded(10)
    .border(1)
    .border_color(palette.border)
    .bg(palette.popover)
    .shadow_lg()
    .on_click((_event, cx) => {
      cx.stop_propagation();
    });
}

function centred() {
  return h_flex().absolute().inset_0().p(24).items_center().justify_center();
}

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
  return backdrop(actions.close, palette).child(
    centred().child(
      box("collie-columns", 240, palette)
        .py(14)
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

/**
 * A question with what "yes" does. Closing it in any other way does nothing.
 *
 * @typedef {{ title: string, text: string, answers: readonly { label: string, key: string, main: boolean }[] }} Question
 */

/**
 * @param {Question} question
 * @param {(keystroke: string, cx: Context) => void} onKey
 * @param {Palette} palette
 */
export function questionBox({ title, text, answers }, onKey, palette) {
  return box("collie-question", 440, palette)
    .px(20)
    .py(18)
    .gap(8)
    .child(div().text_size(15).line_height("20px").font_weight(650).child(title))
    .child(div().text_size(13).line_height("18px").text_color(palette.muted).child(text))
    .child(
      h_flex()
        .mt(8)
        .gap(8)
        .justify_end()
        .children(
          answers.map(({ label, key, main }) =>
            (main ? primaryButton : secondaryButton)(
              `collie-answer-${key}`,
              `${label}  ${key === "escape" ? "esc" : key}`,
              palette,
              (cx) => {
                onKey(key, cx);
                cx.stop_propagation();
              },
            ),
          ),
        ),
    );
}

/**
 * @param {Question} question
 * @param {{ key: (keystroke: string, cx: Context) => void, close: (cx: Context) => void }} actions
 * @param {Palette} palette
 */
export function questionSheet(question, actions, palette) {
  return backdrop(actions.close, palette).child(centred().child(questionBox(question, actions.key, palette)));
}

/**
 * Which child of the list a row is: the title of the physical devices is one too, and so is the text in place of the simulators.
 *
 * @param {{ split: number }} list
 * @param {number} at
 */
export function simChild({ split }, at) {
  return at < split ? at : at + (split === 0 ? 2 : 1);
}

/**
 * The runtimes or devices to run on, simulators first, then what is plugged in.
 *
 * @param {{
 *   title: string,
 *   at: number,
 *   list: PickList,
 *   input: import("gpui-base").InputState | null,
 *   empty: string,
 * }} shown  `input` narrows the list down.
 * @param {{ pick: (at: number, cx: Context) => void, close: (cx: Context) => void }} actions
 * @param {import("gpui-base").ScrollHandle} scroll
 * @param {Palette} palette
 */
export function simSheet(shown, actions, scroll, palette) {
  return backdrop(actions.close, palette).child(
    h_flex()
      .absolute()
      .inset_0()
      .items_start()
      .pt(92)
      .pb(24)
      .child(div().w(SIDEBAR.width).max_w(SIDEBAR.most).flex_none())
      .child(div().w(190).min_w(0).flex_shrink(1))
      .child(pickBox(shown, actions.pick, scroll, palette)),
  );
}

/** @typedef {Pick<ReturnType<typeof import("../state/reducer.js").simRows>, "split" | "total"> & {
 *   rows: { id: string, name: string, facts: string, current: boolean, pick: { ok: boolean } }[] }} PickList */

/**
 * A list to pick one row from: those from `split` on are under their own title.
 *
 * @param {Parameters<typeof simSheet>[0]} shown
 * @param {(at: number, cx: Context) => void} onPick
 * @param {import("gpui-base").ScrollHandle} scroll
 * @param {Palette} palette
 */
export function pickBox({ title, at, list, input, empty }, onPick, scroll, palette) {
  const { rows, split, total } = list;
  const drawn = rows.map(({ id, name, facts, current, pick }, index) => {
    const row = h_flex()
      .id(`collie-sim-${id}`)
      .flex_none()
      .w_full()
      .h(SIM_ROW)
      .px(12)
      .gap(8)
      .items_center()
      .text_size(13)
      .cursor_pointer()
      .on_click((_event, cx) => {
        onPick(index, cx);
        cx.stop_propagation();
      })
      .child(div().flex_none().text_color(palette.foreground).child(name))
      .children(current ? [div().flex_none().text_color(palette.accent).child("\u2022")] : [])
      .child(div().flex_1())
      .child(div().min_w(0).truncate().text_size(12).text_color(palette.muted).child(facts));
    const placed = index === at ? row.bg(palette.selected) : row.hover((style) => style.bg(palette.hover));
    return pick.ok ? placed : placed.opacity(0.6);
  });
  const physical = h_flex()
    .flex_none()
    .h(SIM_ROW)
    .px(12)
    .items_center()
    .text_size(11)
    .font_weight(600)
    .text_color(palette.muted)
    .child("PHYSICAL DEVICES");
  const shown = split === 0 ? [div().px(12).py(8).text_size(13).text_color(palette.muted).child(empty)] : [];
  return box("collie-sim-list", 400, palette)
    .flex_none()
    .max_h("100%")
    .overflow_hidden()
    .child(
      h_flex()
        .flex_none()
        .px(12)
        .py(10)
        .gap(8)
        .items_center()
        .border_b(1)
        .border_color(palette.border)
        .text_size(13)
        .child(div().flex_none().font_weight(600).child(title))
        .child(
          input === null
            ? div().flex_1()
            : h_flex()
                .id("collie-device-input")
                .flex_1()
                .h(26)
                .px(7)
                .rounded(6)
                .border(1)
                .border_color(palette.accent)
                .bg(palette.background)
                .child(Input.new(input).flex_1().h_full().text_color(palette.foreground)),
        )
        .child(
          div()
            .flex_none()
            .text_size(12)
            .text_color(palette.muted)
            .child(input === null ? String(total) : `${String(split)} of ${String(total)}`),
        ),
    )
    .child(
      v_flex()
        .relative()
        .flex_shrink(1)
        .min_h(0)
        .child(
          v_flex()
            .id(SIM_LIST)
            .w_full()
            .min_h(0)
            .py(4)
            .overflow_y_scroll()
            .track_scroll(scroll)
            .children([...drawn.slice(0, split), ...shown, ...(rows.length > split ? [physical, ...drawn.slice(split)] : [])]),
        )
        .child(Scrollbar.vertical(SIM_LIST).absolute().inset_0()),
    );
}
