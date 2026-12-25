import { div } from "gpui-kit";
import { h_flex, Input, Scrollbar, v_flex, v_virtual_list } from "gpui-base";
import { clock } from "../core/age.js";
import { hiddenLines } from "../core/log-rows.js";
import { choiceButton, secondaryButton } from "./buttons.js";

/** @typedef {import("./palette.js").Palette} Palette */
/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("../core/log-view.js").LogView} LogView */
/** @typedef {import("../state/reducer.js").LogField} Field */
/** @typedef {import("../state/reducer.js").Content} Content */
/** @typedef {ReturnType<typeof import("../core/problems.js").problemCounts>} ProblemCounts */

const LIST = "collie-log";
const LEFT = 28;
const RIGHT = 14;

/** @type {{ level: LogView["level"], label: string }[]} */
const LEVELS = [
  { level: null, label: "All" },
  { level: "error", label: "Err" },
  { level: "warn", label: "Warn" },
  { level: "info", label: "Info" },
];

/** @type {{ source: LogView["source"], label: string }[]} */
const SOURCES = [
  { source: null, label: "All" },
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
 * }} shown
 *   `run` is null when there is none to show. `failed` is null for what is no test run. `below` is how many lines are below the view.
 * @param {{ open: (content: Content["kind"], cx: Context) => void, toEnd: import("./buttons.js").Press }} actions
 * @param {Palette} palette
 */
export function contentTitle({ open, run, problems, below, focused }, actions, palette) {
  const failed = run?.failed ?? null;
  const counts =
    problems === null
      ? []
      : [
          ...(problems.errors > 0 ? [`\u2717${String(problems.errors)}`] : []),
          ...(problems.warnings > 0 ? [`\u26a0${String(problems.warnings)}`] : []),
          ...(problems.fresh > 0 ? [`(+${String(problems.fresh)})`] : []),
        ];
  const worst = problems?.worst ?? null;
  /**
   * @param {Content["kind"]} content
   * @param {string} label
   */
  const tab = (content, label) =>
    h_flex()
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
  return h_flex()
    .flex_none()
    .w_full()
    .px(14)
    .items_center()
    .border_b(1)
    .border_color(focused ? palette.accent : palette.border)
    .text_size(13)
    .line_height("18px")
    .gap(18)
    .children(run === null ? [] : [tab("logs", "Logs")])
    .children(
      failed === null
        ? []
        : [
            tab("report", "Report").children(
              failed > 0
                ? [
                    div()
                      .text_color(palette.blocked)
                      .child(`\u2717${String(failed)}`),
                  ]
                : [],
            ),
          ],
    )
    .child(
      tab("problems", "Problems").children(
        counts.length === 0
          ? []
          : [
              div()
                .text_color(worst === null ? palette.muted : worst === "error" ? palette.blocked : palette.working)
                .child(counts.join(" ")),
            ],
      ),
    )
    .child(div().flex_1())
    .children(
      open === "logs" && below > 0
        ? [
            div()
              .id("collie-log-end")
              .flex_none()
              .cursor_pointer()
              .on_click((_event, cx) => {
                actions.toEnd(cx);
              })
              .text_size(12)
              .text_color(palette.working)
              .child(`↑${String(below)} (G to follow)`),
          ]
        : [],
    );
}

/**
 * What narrows the log down, and what it shows beside the lines.
 *
 * @param {{ view: LogView, counts: import("../core/log-rows.js").LogRows["counts"] | null, typing: Field | null }} shown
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
export function logTools({ view, counts, typing }, inputs, actions, palette, mono) {
  const colors = { error: palette.blocked, warn: palette.working, info: palette.foreground, debug: palette.dim };
  /**
   * @param {Field} field
   * @param {number} width
   */
  const input = (field, width) =>
    h_flex()
      .id(`collie-${field}`)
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
  const group = () => h_flex().flex_none().gap(4);
  return h_flex()
    .flex_none()
    .w_full()
    .flex_wrap()
    .items_center()
    .gap(10)
    .px(14)
    .py(8)
    .text_size(12)
    .line_height("18px")
    .child(
      group().children(
        LEVELS.map(({ level, label }) => {
          const count = level === null ? 0 : (counts?.[level] ?? 0);
          const look = { on: view.level === level, color: level === null ? palette.foreground : colors[level] };
          return choiceButton(`collie-level-${level ?? "all"}`, count === 0 ? label : `${label} ${String(count)}`, look, palette, (cx) => {
            actions.level(level, cx);
          });
        }),
      ),
    )
    .child(
      group().children(
        SOURCES.map(({ source, label }) =>
          choiceButton(
            `collie-source-${source ?? "all"}`,
            label,
            { on: view.source === source, color: palette.foreground },
            palette,
            (cx) => {
              actions.source(source, cx);
            },
          ),
        ),
      ),
    )
    .child(div().flex_1())
    .child(
      secondaryButton("collie-metadata", "Meta \u25be", palette, (cx) => {
        actions.open("columns", cx);
      }),
    )
    .child(group().items_center().gap(6).child(div().text_color(palette.muted).child("Search")).child(input("search", 130)))
    .child(
      typing === "filter" || view.filter !== ""
        ? group().items_center().gap(6).child(div().text_color(palette.muted).child("Filter")).child(input("filter", 180))
        : secondaryButton("collie-open-filter", "Filter", palette, (cx) => {
            actions.open("filter", cx);
          }),
    )
    .child(secondaryButton("collie-clear", "Clear", palette, actions.clear));
}

/**
 * Why there is no line to show.
 *
 * @param {{ hidesAll: boolean, cleared: boolean, printed: boolean }} log
 */
function emptyText({ hidesAll, cleared, printed }) {
  if (hidesAll) {
    return "nothing matches the filter";
  }
  if (cleared) {
    return "no output since you cleared";
  }
  return printed ? null : "no output yet";
}

/**
 * @param {{ rows: import("../core/log-rows.js").LogRows | null, page: number, cursor: number | null, cleared: boolean, printed: boolean }} log
 *   `page` is how many whole lines fit in view. `cursor` is the record or mark under the cursor, null while the log is not focused.
 *   `printed` says that the run has output.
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
export function logView({ rows, page, cursor, cleared, printed }, actions, scroll, palette, mono) {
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
  const hidesAll = rows?.hidesAll ?? false;
  if (rows === null || rows.count === 0 || hidesAll) {
    const text = emptyText({ hidesAll, cleared, printed });
    return text === null ? area : area.items_center().justify_center().child(div().text_color(palette.muted).child(text));
  }
  return area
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
            const placed = row.record === cursor ? line.bg(palette.selected) : line;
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
                return (hit || fold !== null ? placed.relative() : placed)
                  .text_color(colors[row.level])
                  .children(hit ? [div().absolute().inset_0().bg(palette.working).opacity(0.3)] : [])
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
        .w_full()
        .h(page * LINE_HEIGHT)
        .track_scroll(scroll)
        .on_item_click(actions.press),
    )
    .child(Scrollbar.vertical(LIST).absolute().inset_0());
}
