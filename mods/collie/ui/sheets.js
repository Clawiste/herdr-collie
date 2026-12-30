import { div } from "gpui-kit";
import { h_flex, Input, Scrollbar, v_flex } from "gpui-base";
import { HELP, keystrokeOf } from "../core/commands.js";
import { COLUMNS } from "../core/log-view.js";
import { primaryButton, secondaryButton } from "./buttons.js";
import { colorOf, prose } from "./drawing.js";
import { keyCap, keyButton } from "./frame.js";

/** @typedef {import("../core/log-view.js").Column} Column */
/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("./palette.js").Palette} Palette */

/** @type {Record<Column, string>} */
const LABELS = { time: "Time", level: "Level", source: "Source", pid: "PID" };

const PICK_LIST = "collie-picks";
const SIM_ROW = 28;
const HELP_LIST = "collie-help-list";
/** The places whose keys mean nothing or something else once the help is closed. @type {ReadonlySet<string>} */
const UNPRESSED = new Set(["lists, prompts", "all of Herdr"]);
/** In points. */
export const HELP_LINE = 18;

/** What stays free around a sheet, and how wide the sheets are where there is room, in points. */
const MARGIN = 12;
const PICK_WIDTH = 400;
/** How much sooner than its name the facts of a row to pick give up their room. */
const FACTS_SHRINK = 1000;
const HELP_WIDTH = 880;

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
function card(id, width, palette) {
  return v_flex().id(id).w(width).max_w("100%").rounded(10).border(1).border_color(palette.border).bg(palette.popover).shadow_lg();
}

/**
 * A card that a click in it does not close.
 *
 * @param {string} id
 * @param {number} width
 * @param {Palette} palette
 */
function box(id, width, palette) {
  return card(id, width, palette).on_click((_event, cx) => {
    cx.stop_propagation();
  });
}

function centred() {
  return h_flex().absolute().inset_0().p(MARGIN).items_center().justify_center();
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
            return index === at ? row.bg(palette.selected) : row.hover((style) => style.bg(palette.hover));
          }),
        ),
    ),
  );
}

/** @param {typeof HELP[number]} section */
function linesOf({ keys }) {
  return keys.reduce((sum, { note }) => sum + (note === undefined ? 1 : 3), 2);
}

/**
 * The sections side by side, in their order and about as long as each other.
 *
 * @param {number} count
 */
function helpColumns(count) {
  const whole = HELP.reduce((sum, section) => sum + linesOf(section), 0);
  /** @type {(typeof HELP[number])[][]} */
  const columns = Array.from({ length: count }, () => []);
  let before = 0;
  for (const section of HELP) {
    const lines = linesOf(section);
    columns[Math.min(count - 1, Math.floor(((before + lines / 2) / whole) * count))]?.push(section);
    before += lines;
  }
  return columns;
}

/**
 * Every key by where it works. A click on a key closes it and does what the key does, a click anywhere else only closes it.
 *
 * @param {number} width  Of the panel.
 * @param {number} line  Where in the text the line is that the keys brought into view.
 * @param {{ close: (cx: Context) => void, key: (keystroke: string, cx: Context) => void }} actions
 * @param {import("gpui-base").ScrollHandle} scroll
 * @param {Palette} palette
 * @param {string} mono
 */
export function helpSheet(width, line, actions, scroll, palette, mono) {
  const room = width === 0 ? HELP_WIDTH : Math.min(HELP_WIDTH, width - 2 * MARGIN);
  const columns = helpColumns(room >= 780 ? 3 : room >= 500 ? 2 : 1);
  return backdrop(actions.close, palette).child(
    centred().child(
      card("collie-help-sheet", HELP_WIDTH, palette)
        .max_h("100%")
        .overflow_hidden()
        .child(
          h_flex()
            .flex_none()
            .items_center()
            .px(18)
            .py(10)
            .border_b(1)
            .border_color(palette.border)
            .child(div().flex_1().text_size(15).line_height("20px").font_weight(650).child("Keys"))
            .child(
              secondaryButton("collie-help-close", "Close  esc", palette, (cx) => {
                actions.close(cx);
                cx.stop_propagation();
              }),
            ),
        )
        .child(
          v_flex()
            .relative()
            .flex_shrink(1)
            .min_h(0)
            .child(
              h_flex()
                .id(HELP_LIST)
                .relative()
                .w_full()
                .min_h(0)
                .items_start()
                .gap(24)
                .px(18)
                .py(12)
                .overflow_y_scroll()
                .track_scroll(scroll)
                .text_size(12)
                .line_height("18px")
                // Herdr scrolls a plain list only to one of its children, and here a child is a whole column.
                .child(div().absolute().top(line).left(0).w(1).h(HELP_LINE))
                .children(
                  columns.map((sections) =>
                    v_flex()
                      .flex_1()
                      .min_w(0)
                      .gap(12)
                      .children(
                        sections.map(({ place, keys }) =>
                          v_flex()
                            .w_full()
                            .gap(4)
                            .child(div().text_size(11).font_weight(600).text_color(palette.muted).child(place.toUpperCase()))
                            .children(
                              keys.map(({ keys: caps, words, note }) =>
                                h_flex()
                                  .w_full()
                                  .items_start()
                                  .gap(8)
                                  .child(
                                    h_flex()
                                      .flex_none()
                                      .w(88)
                                      .gap(3)
                                      .children(
                                        caps.map((cap) => {
                                          const keystroke = keystrokeOf(cap);
                                          return keystroke === null || cap === "?" || UNPRESSED.has(place)
                                            ? keyCap(cap, palette, mono)
                                            : keyButton(`collie-help-${place}-${cap}`, cap, palette, mono, (cx) => {
                                                actions.close(cx);
                                                actions.key(keystroke, cx);
                                                cx.stop_propagation();
                                              });
                                        }),
                                      ),
                                  )
                                  .child(
                                    v_flex()
                                      .flex_1()
                                      .min_w(0)
                                      .child(words)
                                      .children(note === undefined ? [] : [div().text_color(palette.muted).child(note)]),
                                  ),
                              ),
                            ),
                        ),
                      ),
                  ),
                ),
            )
            .child(Scrollbar.vertical(HELP_LIST).absolute().inset_0()),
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
        .flex_wrap()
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
  return backdrop(actions.close, palette).child(
    centred().child(questionBox(question, actions.key, palette).max_h("100%").overflow_y_scroll()),
  );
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
 * The targets, or the runtimes or devices to run on: simulators first, then what is plugged in.
 *
 * @param {{
 *   title: string,
 *   at: number | null,
 *   list: PickList,
 *   input: import("gpui-base").InputState | null,
 *   empty: string,
 *   targets?: { note: { title: string | null, text: string, isError: boolean } | null, top: number, mono: string },
 * }} shown  `input` narrows the list down. `targets`: only for the list of targets. `note`: why it has no row, or old ones. `top`: how far
 *   down the panel it stands, in points.
 * @param {import("../core/layout.js").Layout} layout
 * @param {{ pick: (at: number, cx: Context) => void, close: (cx: Context) => void }} actions
 * @param {import("gpui-base").ScrollHandle} scroll
 * @param {Palette} palette
 */
export function simSheet(shown, layout, actions, scroll, palette) {
  const list = pickBox(shown, actions.pick, scroll, palette);
  const left = layout.kind === "wide" ? (layout.sidebar ?? 0) : 0;
  // Below the header's button where there is room for both, over everything elsewhere.
  const place =
    layout.chrome === "bare" || (layout.kind !== "wide" && shown.targets === undefined)
      ? centred()
      : centred()
          .items_start()
          .justify_start()
          .pt(shown.targets?.top ?? 92)
          .pl(left + (shown.targets === undefined ? Math.min(190, layout.room - PICK_WIDTH - MARGIN) : MARGIN));
  return backdrop(actions.close, palette).child(place.child(list));
}

/** @typedef {Pick<ReturnType<typeof import("../state/reducer.js").simRows>, "split" | "total"> & {
 *   rows: { id: string, name: string, facts: string, current: boolean, pick: { ok: boolean }, tone?: Parameters<typeof colorOf>[0], star?: { on: boolean, press: (cx: Context) => void } }[] }} PickList
 *   `tone`: of the dot before the name; without one there is no dot. `star`: of a target that can be pinned. */

/**
 * A list to pick one row from: those from `split` on are under their own title.
 *
 * @param {Parameters<typeof simSheet>[0]} shown
 * @param {(at: number, cx: Context) => void} onPick
 * @param {import("gpui-base").ScrollHandle} scroll
 * @param {Palette} palette
 */
export function pickBox({ title, at, list, input, empty, targets }, onPick, scroll, palette) {
  const { rows, split, total } = list;
  const drawn = rows.map(({ id, name, facts, current, pick, tone, star }, index) => {
    const line = h_flex().id(`collie-pick-${id}`).flex_none().h(SIM_ROW);
    const row = (
      targets === undefined ? line.w_full().px(12) : (star === undefined ? line.mx(4).px(10) : line.mx(4).pl(6).pr(10)).rounded(6)
    )
      .gap(star === undefined ? 8 : 6)
      .items_center()
      .text_size(13)
      .cursor_pointer()
      .on_click((_event, cx) => {
        onPick(index, cx);
        cx.stop_propagation();
      })
      .children(
        star === undefined
          ? []
          : [
              h_flex()
                .id(`collie-star-${id}`)
                .flex_none()
                .size(22)
                .items_center()
                .justify_center()
                .rounded(4)
                .text_size(14)
                .text_color(star.on ? palette.working : palette.muted)
                .hover((style) => style.bg(palette.raised))
                .on_click((_event, cx) => {
                  star.press(cx);
                  cx.stop_propagation();
                })
                .tooltip(star.on ? "Unpin" : "Pin")
                .child(star.on ? "\u2605" : "\u2606"),
            ],
      )
      .children(tone === undefined ? [] : [div().flex_none().size(7).rounded_full().bg(colorOf(tone, palette))])
      .child(div().min_w(0).truncate().text_color(palette.foreground).child(name))
      .children(current ? [div().flex_none().text_color(palette.accent).child("\u2022")] : [])
      .child(div().flex_1())
      .child(
        div()
          .min_w(0)
          .flex_shrink(FACTS_SHRINK)
          .truncate()
          .text_size(12)
          .text_color(tone === "bad" ? palette.blocked : palette.muted)
          .child(facts),
      );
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
  const shown = split === 0 && targets === undefined ? [div().px(12).py(8).text_size(13).text_color(palette.muted).child(empty)] : [];
  return box("collie-pick-list", PICK_WIDTH, palette)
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
        .child(
          targets === undefined
            ? div().flex_none().font_weight(600).child(title)
            : div().flex_none().text_size(12).text_color(palette.muted).child(title),
        )
        .child(
          input === null
            ? div().flex_1()
            : h_flex()
                .id(targets === undefined ? "collie-device-input" : "collie-target-input")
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
            .child(input === null ? String(total) : `${String(rows.length)} of ${String(total)}`),
        ),
    )
    .children(
      targets === undefined || targets.note === null
        ? []
        : [
            v_flex()
              .id("collie-target-note")
              .flex_none()
              .max_h("50%")
              .overflow_y_scroll()
              .px(12)
              .py(8)
              .gap(4)
              .children(
                targets.note.title === null
                  ? []
                  : [
                      div()
                        .text_color(targets.note.isError ? palette.blocked : palette.foreground)
                        .child(targets.note.title),
                    ],
              )
              .child(prose(targets.note.text, palette, targets.mono)),
          ],
    )
    .child(
      v_flex()
        .relative()
        .flex_shrink(1)
        .min_h(0)
        .child(
          v_flex()
            .id(PICK_LIST)
            .w_full()
            .min_h(0)
            .py(4)
            .overflow_y_scroll()
            .track_scroll(scroll)
            .children([...drawn.slice(0, split), ...shown, ...(rows.length > split ? [physical, ...drawn.slice(split)] : [])]),
        )
        .child(Scrollbar.vertical(PICK_LIST).absolute().inset_0()),
    )
    .children(
      targets === undefined
        ? []
        : [
            h_flex()
              .flex_none()
              .px(12)
              .py(7)
              .gap(6)
              .items_center()
              .border_t(1)
              .border_color(palette.border)
              .text_size(12)
              .text_color(palette.muted)
              .child(keyCap("enter", palette, targets.mono))
              .child("choose")
              .child(keyCap("esc", palette, targets.mono).ml(8))
              .child("close"),
          ],
    );
}
