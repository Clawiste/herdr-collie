import { div } from "gpui-kit";
import { h_flex, Input, Scrollbar, v_flex, v_virtual_list } from "gpui-base";
import { clock } from "../core/age.js";
import { firstFit, rowWidth } from "../core/layout.js";
import { hiddenLines } from "../core/log-rows.js";
import { KEPT_RECORDS } from "../core/records.js";
import { choiceButton, secondaryButton } from "./buttons.js";
import { selectedPart } from "./drawing.js";

/** @typedef {import("./palette.js").Palette} Palette */
/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("../core/log-view.js").LogView} LogView */
/** @typedef {import("../state/reducer.js").LogField} Field */
/** @typedef {import("../state/reducer.js").Content} Content */
/** @typedef {ReturnType<typeof import("../core/problems.js").problemCounts>} ProblemCounts */

const LIST = "collie-log";
/** Where a line's text starts, in points. */
export const LEFT = 28;
/** What stays free at the right for the scroll bar, in points, also in the problems. */
export const RIGHT = 14;

const ALL = "All";

/** @type {{ level: NonNullable<LogView["level"]>, label: string }[]} */
const LEVELS = [
  { level: "error", label: "Err" },
  { level: "warn", label: "Warn" },
  { level: "info", label: "Info" },
];

/** @type {{ source: NonNullable<LogView["source"]>, label: string }[]} */
const SOURCES = [
  { source: "build", label: "Build" },
  { source: "stdout", label: "Out" },
  { source: "stderr", label: "Err" },
];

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
 * The content's title line: "Logs" and, for a test run, "Report"; the problems; and how far the log's end is.
 *
 * @param {{
 *   open: Content["kind"] | null,
 *   run: { failed: number | null } | null,
 *   problems: ProblemCounts | null,
 *   below: number,
 *   focused: boolean,
 *   narrowed: LogView | null,
 * }} shown
 *   `run` is null when there is none to show. `failed` is null for what is no test run. `below` is how many lines are below the view.
 *   `narrowed` is the log's view while the tools that would show it are not there.
 * @param {number} room  The content's width.
 * @param {{
 *   open: (content: Content["kind"], cx: Context) => void,
 *   toEnd: import("./buttons.js").Press,
 *   showAll: import("./buttons.js").Press,
 * }} actions
 * @param {Palette} palette
 */
export function contentTitle({ open, run, problems, below, focused, narrowed }, room, actions, palette) {
  const counts =
    problems === null
      ? []
      : [
          ...(problems.errors > 0 ? [`\u2717${String(problems.errors)}`] : []),
          ...(problems.warnings > 0 ? [`\u26a0${String(problems.warnings)}`] : []),
          ...(problems.fresh > 0 ? [`(+${String(problems.fresh)})`] : []),
        ];
  const worst = problems?.worst ?? null;
  const lost = run?.failed ? `\u2717${String(run.failed)}` : "";
  const end = open === "logs" && below > 0 ? `\u2191${String(below)}` : "";
  const tabs = [...(run === null ? [] : ["Logs"]), ...(run?.failed === null || run === null ? [] : ["Report"]), "Problems"];
  const narrowing =
    narrowed === null
      ? []
      : [
          ...LEVELS.filter(({ level }) => level === narrowed.level).map(({ label }) => ({ short: label, whole: label })),
          ...SOURCES.filter(({ source }) => source === narrowed.source).map(({ label }) => ({
            short: label,
            whole: label === "Err" ? "stderr" : label,
          })),
          ...(narrowed.filter === "" ? [] : [{ short: "filter", whole: `filter ${narrowed.filter}` }]),
          ...(narrowed.search === "" ? [] : [{ short: "search", whole: `search ${narrowed.search}` }]),
        ];
  const [first, ...others] = narrowing;
  const by = narrowing.map(({ whole }) => whole).join(" \u00b7 ");
  const all = first === undefined ? "" : `${by} \u00d7`;
  const few = first === undefined ? "" : `${first.short}${others.length === 0 ? "" : ` +${String(others.length)}`} \u00d7`;
  const { found, failed, reset, toEnd, gap } = firstFit(
    [
      { found: counts.join(" "), failed: lost, reset: all, toEnd: end === "" ? "" : `${end} (G to follow)`, gap: 18 },
      { found: counts.join(" "), failed: lost, reset: all, toEnd: end, gap: 18 },
      { found: counts.join(" "), failed: lost, reset: few, toEnd: end, gap: 18 },
      { found: counts[0] ?? "", failed: lost, reset: few, toEnd: end, gap: 12 },
      { found: "", failed: lost, reset: few, toEnd: end, gap: 10 },
      { found: "", failed: "", reset: few, toEnd: end, gap: 8 },
      { found: "", failed: "", reset: few, toEnd: end === "" ? "" : "\u2191", gap: 6 },
    ],
    (words) =>
      rowWidth([...tabs, ...[words.found, words.failed, words.reset, words.toEnd].filter((text) => text !== "")], {
        size: 13,
        box: 4,
        gap: words.gap,
      }) <=
      room - 2 * RIGHT,
  );
  /**
   * @param {Content["kind"]} content
   * @param {string} label
   */
  const tab = (content, label) => {
    const box = h_flex()
      .id(`collie-content-${content}`)
      .flex_none()
      .py(7)
      .px(2)
      .gap(5)
      .border_b(2)
      .border_color(content === open ? palette.accent : palette.background)
      .text_color(content === open ? palette.foreground : palette.muted)
      .font_weight(content === open ? 600 : 400)
      .cursor_pointer()
      .on_click((_event, cx) => {
        actions.open(content, cx);
      })
      .child(label);
    return content === open ? box : box.hover((style) => style.text_color(palette.foreground).border_color(palette.border));
  };
  return h_flex()
    .flex_none()
    .w_full()
    .px(RIGHT)
    .items_center()
    .border_b(1)
    .border_color(focused ? palette.accent : palette.border)
    .text_size(13)
    .line_height("18px")
    .gap(gap)
    .children(run === null ? [] : [tab("logs", "Logs")])
    .children(
      run === null || run.failed === null
        ? []
        : [tab("report", "Report").children(failed === "" ? [] : [div().text_color(palette.blocked).child(failed)])],
    )
    .child(
      tab("problems", "Problems").children(
        found === ""
          ? []
          : [
              div()
                .text_color(worst === null ? palette.muted : worst === "error" ? palette.blocked : palette.working)
                .child(found),
            ],
      ),
    )
    .child(div().flex_1())
    .children(
      reset === ""
        ? []
        : [
            div()
              .id("collie-show-all")
              .flex_none()
              .rounded(4)
              .cursor_pointer()
              .tooltip(`On in this log: ${by}. Click to take it off.`)
              .hover((style) => style.bg(palette.hover))
              .on_click((_event, cx) => {
                actions.showAll(cx);
              })
              .text_size(12)
              .text_color(palette.accent)
              .child(reset),
          ],
    )
    .children(
      toEnd === ""
        ? []
        : [
            div()
              .id("collie-log-end")
              .flex_none()
              .rounded(4)
              .cursor_pointer()
              .hover((style) => style.bg(palette.hover))
              .on_click((_event, cx) => {
                actions.toEnd(cx);
              })
              .text_size(12)
              .text_color(palette.working)
              .child(toEnd),
          ],
    );
}

/** Of the tools: the text's size, what a button takes beside its text, and the gaps. */
const TOOL = { size: 12, box: 20, gap: 4 };
const TOOL_GAP = 8;
const LEVELS_TO_SOURCES = 16;
const META = "Meta \u25be";
/** A field that is typed into and would be smaller than this gets the row for itself. */
const LEAST_FIELD = 90;

/**
 * How wide the chips are in their row.
 *
 * @param {readonly string[]} texts
 * @param {number} padding  At each end of a chip.
 */
function chipsWidth(texts, padding) {
  return rowWidth(texts, { ...TOOL, box: 2 * padding + 2 }) + LEVELS_TO_SOURCES - TOOL.gap;
}

const WIDEST_CHIPS = chipsWidth(
  [ALL, ...LEVELS.map(({ label }) => `${label} ${String(KEPT_RECORDS)}`), ...SOURCES.map(({ label }) => label)],
  5,
);

/**
 * How wide the fields are, and what room the chips have. It never goes by the counts, so that no field moves while the log grows.
 *
 * @param {import("../core/layout.js").Layout} layout
 * @param {Field | null} typing
 * @param {boolean} filters  Whether the filter's field is open.
 * @returns {{ search: number, filter: number, chips: number }}
 */
function toolsIn({ room, tools }, typing, filters) {
  const inner = room - 2 * RIGHT;
  const buttons = rowWidth([META, "Clear", ...(filters ? [] : ["Filter"])], { ...TOOL, gap: TOOL_GAP });
  const forFields = inner - buttons - (filters ? 2 : 1) * TOOL_GAP;
  const left = tools === "stacked" ? forFields : forFields - WIDEST_CHIPS - TOOL_GAP;
  const filter = filters ? Math.min(180, Math.floor(left * (typing === "search" ? 0.38 : 0.62))) : 0;
  const search = Math.min(130, left - filter);
  return { search, filter, chips: tools === "stacked" ? inner : forFields - search - filter - TOOL_GAP };
}

/** @typedef {{ id: string, label: string, count: number, on: boolean, color: import("gpui-kit").Color, press: import("./buttons.js").Press }} Chip */

/**
 * How the chips fit one row: with their counts, if those have room.
 *
 * @param {Chip[]} chips
 * @param {number} room
 */
function chipsIn(chips, room) {
  /** @param {Chip} chip */
  const counted = ({ label, count }) => (count === 0 ? label : `${label} ${String(count)}`);
  /** @param {Chip} chip */
  const bare = ({ label }) => label;
  return firstFit(
    [
      { words: counted, padding: 9 },
      { words: counted, padding: 5 },
      { words: bare, padding: 9 },
      { words: bare, padding: 5 },
      { words: bare, padding: 2 },
      { words: bare, padding: 0 },
    ],
    (look) => chipsWidth(chips.map(look.words), look.padding) <= room,
  );
}

/**
 * What narrows the log down, and what it shows beside the lines: in one row, or in two where there is less room.
 *
 * @param {{ view: LogView, counts: import("../core/log-rows.js").LogRows["counts"] | null, typing: Field | null }} shown
 * @param {import("../core/layout.js").Layout} layout
 * @param {Record<Field, import("gpui-base").InputState>} inputs
 * @param {{
 *   level: (level: LogView["level"], cx: Context) => void,
 *   source: (source: LogView["source"], cx: Context) => void,
 *   open: (what: "filter" | "columns", cx: Context) => void,
 *   clear: (cx: Context) => void,
 * }} actions
 * @param {Palette} palette
 * @param {string} mono
 */
export function logTools({ view, counts, typing }, layout, inputs, actions, palette, mono) {
  const colors = { error: palette.blocked, warn: palette.working, info: palette.foreground, debug: palette.dim };
  const isStacked = layout.tools === "stacked";
  const filters = typing === "filter" || view.filter !== "";
  const fields = toolsIn(layout, typing, filters);
  /**
   * @param {Field} field
   * @param {number} width
   */
  const input = (field, width) =>
    h_flex()
      .id(`collie-${field}`)
      .tooltip({ search: "Search the log (/)", filter: "Filter the log (f)" }[field])
      .flex_none()
      .w(width)
      .h(26)
      .px(7)
      .rounded(6)
      .border(1)
      .border_color(typing === field ? palette.accent : palette.input)
      .bg(palette.background)
      .font_family(mono)
      .child(Input.new(inputs[field]).flex_1().h_full().text_color(palette.foreground));
  /** @type {Chip[]} */
  const levels = LEVELS.map(({ level, label }) => ({
    id: `collie-level-${level}`,
    label,
    count: counts?.[level] ?? 0,
    on: view.level === level,
    color: colors[level],
    press: (cx) => {
      actions.level(level, cx);
    },
  }));
  /** @type {Chip[]} */
  const sources = SOURCES.map(({ source, label }) => ({
    id: `collie-source-${source}`,
    label,
    count: 0,
    on: view.source === source,
    color: palette.foreground,
    press: (cx) => {
      actions.source(source, cx);
    },
  }));
  /** @type {Chip} */
  const all = {
    id: "collie-all",
    label: ALL,
    count: 0,
    on: view.level === null && view.source === null,
    color: palette.foreground,
    press: (cx) => {
      actions.level(null, cx);
      actions.source(null, cx);
    },
  };
  const tools = [
    secondaryButton("collie-metadata", META, palette, (cx) => {
      actions.open("columns", cx);
    }),
    input("search", fields.search),
    filters
      ? input("filter", fields.filter)
      : secondaryButton("collie-open-filter", "Filter", palette, (cx) => {
          actions.open("filter", cx);
        }),
    secondaryButton("collie-clear", "Clear", palette, actions.clear),
  ];
  const typed = isStacked && typing !== null && fields[typing] < LEAST_FIELD ? [input(typing, layout.room - 2 * RIGHT)] : null;
  const { words, padding } = chipsIn([all, ...levels, ...sources], fields.chips);
  /** @param {Chip[]} chips */
  const group = (chips) =>
    h_flex()
      .flex_none()
      .gap(TOOL.gap)
      .children(chips.map((chip) => choiceButton(chip.id, words(chip), chip, palette, chip.press).px(padding)));
  const drawnChips = h_flex()
    .flex_none()
    .gap(LEVELS_TO_SOURCES)
    .child(group([all, ...levels]))
    .child(group(sources));
  const line = () => h_flex().flex_none().w_full().items_center().gap(TOOL_GAP);
  const box = v_flex().flex_none().w_full().gap(6).px(RIGHT).py(8).text_size(TOOL.size).line_height("18px").overflow_hidden();
  if (!isStacked) {
    return box.child(line().child(drawnChips).child(div().flex_1()).children(tools));
  }
  return box.children(layout.chrome === "whole" ? [line().child(drawnChips)] : []).child(line().children(typed ?? tools));
}

/**
 * Why there is no line to show.
 *
 * @param {{ hidesAll: boolean, cleared: boolean, printed: boolean, ended: boolean }} log
 */
function emptyText({ hidesAll, cleared, printed, ended }) {
  if (hidesAll) {
    return "nothing matches the filter";
  }
  if (cleared) {
    return "no output since you cleared";
  }
  return printed ? null : ended ? "no output" : "no output yet";
}

/**
 * What the left button does in the log or the problems, for selecting text. Where: from the area's corner, in the window's pixels.
 *
 * @typedef {"log" | "problem"} Selectable
 * @typedef {{
 *   press: (kind: Selectable, at: { x: number, y: number }, cx: Context) => void,
 *   move: (at: { x: number, y: number }, cx: Context) => void,
 *   release: (cx: Context) => void,
 * }} DragActions
 */

/**
 * Lets text in it be selected by dragging. The handlers are on the area, since a row can have none.
 *
 * @param {ReturnType<typeof v_flex>} area
 * @param {Selectable} kind
 * @param {DragActions} drag
 */
export function selectable(area, kind, drag) {
  return area
    .on_mouse_down("left", ({ local_position }, cx) => {
      if (local_position !== undefined) {
        drag.press(kind, local_position, cx);
      }
    })
    .on_window_mouse_move(({ local_position, pressed_button }, cx) => {
      if (pressed_button === "left") {
        drag.move(local_position, cx);
      } else {
        drag.release(cx);
      }
    })
    .on_window_mouse_up("left", (_event, cx) => {
      drag.release(cx);
    });
}

/**
 * @param {{
 *   rows: import("../core/log-rows.js").LogRows | null,
 *   page: number,
 *   cursor: number | null,
 *   selected: { from: import("../core/log-rows.js").LogEnd, to: import("../core/log-rows.js").LogEnd } | null,
 *   character: number,
 *   focused: boolean,
 *   hovered: number | null,
 *   cleared: boolean,
 *   printed: boolean,
 *   ended: boolean,
 * }} log
 *   `page` is how many whole lines fit in view. `cursor` is the chosen record or mark, `focused` says that the log has the keys.
 *   `hovered` is the record or mark under the pointer. `character` is the width of one, in points.
 *   `printed` says that the run has output, `ended` that no more will come.
 * @param {{
 *   press: (key: string, cx: Context) => void,
 *   scrolled: (cx: Context) => void,
 *   resized: (size: { width: number, height: number }, cx: Context) => void,
 *   measured: (width: number, cx: Context) => void,
 *   pointed: (y: number | null, mayScroll: boolean, cx: Context) => void,
 * }} actions
 *   `measured` is told the width of the hidden sample, `pointed` how far down the area the pointer is, in the window's pixels: null once
 *   it left. `mayScroll` says that the wheel or a held button may move the list too, by the next drawing.
 * @param {DragActions} drag
 * @param {import("gpui-base").VirtualListScrollHandle} scroll
 * @param {Palette} palette
 * @param {string} mono
 */
export function logView(log, actions, drag, scroll, palette, mono) {
  const { rows, page, cursor, selected, character, focused, hovered, cleared, printed, ended } = log;
  const colors = { error: palette.blocked, warn: palette.working, info: palette.foreground, debug: palette.dim };
  const area = selectable(v_flex(), "log", drag)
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
    .on_scroll_wheel(({ local_position }, cx) => {
      if (local_position !== undefined) {
        actions.pointed(local_position.y, true, cx);
      }
      actions.scrolled(cx);
    })
    .on_mouse_move(({ local_position, pressed_button }, cx) => {
      actions.pointed(local_position.y, pressed_button !== undefined, cx);
    })
    .on_hover((isOver, cx) => {
      if (!isOver) {
        actions.pointed(null, false, cx);
      }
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
  const hidesAll = rows?.hidesAll ?? false;
  if (rows === null || rows.count === 0 || hidesAll) {
    const text = emptyText({ hidesAll, cleared, printed, ended });
    return text === null ? area : area.items_center().justify_center().child(div().text_color(palette.muted).child(text));
  }
  return area
    .justify_end()
    .child(
      v_virtual_list(
        LIST,
        rows.count,
        LINE_HEIGHT,
        (index) => {
          const row = rows.at(index);
          return row === undefined ? String(index) : `${String(row.record)}:${String(row.part)}`;
        },
        ({ start, end }) =>
          Array.from({ length: end - start }, (_, offset) => {
            const row = rows.at(start + offset);
            const line = h_flex().w_full().h(LINE_HEIGHT).pl(LEFT).pr(RIGHT).whitespace_nowrap();
            if (row === undefined) {
              return line;
            }
            // No `.hover` here: Herdr 0.1.21 shows it late, unless something else redraws the window.
            const placed = row.record === cursor ? line.bg(palette.selected) : row.record === hovered ? line.bg(palette.hover) : line;
            if (row.record === cursor && focused) {
              placed.relative().child(div().absolute().top(0).left(0).w(2).h(LINE_HEIGHT).bg(palette.accent));
            }
            switch (row.kind) {
              case "metadata":
                return placed.text_size(11).text_color(palette.muted).child(rows.metadata(row.of));
              case "mark":
                return placed
                  .pl(RIGHT)
                  .gap(8)
                  .items_center()
                  .text_size(11)
                  .text_color(palette.accent)
                  .child(div().flex_1().h(1).bg(palette.accent))
                  .child(`\u2691 ${clock(row.ts).slice(0, 5)}`)
                  .child(div().flex_1().h(1).bg(palette.accent));
              case "text": {
                const { fold, hit, part } = row;
                const marked = selected === null ? null : rows.marked(selected, start + offset);
                return (hit || fold !== null || marked !== null ? placed.relative() : placed)
                  .text_color(hit ? palette.foreground : colors[row.level])
                  .children(hit ? [div().absolute().inset_0().bg(palette.working).opacity(0.3)] : [])
                  .children(marked === null ? [] : [selectedPart(marked, LEFT, character, LINE_HEIGHT, palette)])
                  .children(
                    fold !== null && part === 0
                      ? [
                          div()
                            .absolute()
                            .left(RIGHT)
                            .text_color(palette.muted)
                            .child(fold.open ? "\u25be" : "\u25b8"),
                        ]
                      : [],
                  )
                  .child(row.text)
                  .children(fold !== null && fold.hidden > 0 ? [div().text_color(palette.muted).child(hiddenLines(fold.hidden))] : []);
              }
            }
          }),
      )
        .flex_none()
        .w_full()
        .h(page * LINE_HEIGHT)
        .track_scroll(scroll)
        .on_item_click(actions.press),
    )
    .child(Scrollbar.vertical(LIST).absolute().inset_0());
}
