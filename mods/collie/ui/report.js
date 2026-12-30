import { div } from "gpui-kit";
import { h_flex, Scrollbar, v_flex, v_virtual_list } from "gpui-base";
import { ago, took } from "../core/age.js";
import { failureOf } from "../core/report.js";
import { statusOf } from "../core/test-tree.js";
import { secondaryButton } from "./buttons.js";
import { colorOf, rowBox, SECTION_HEIGHT, sectionRow } from "./drawing.js";

/** @typedef {import("./palette.js").Palette} Palette */
/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("../core/protocol.js").TestResult} TestResult */
/** @typedef {import("../core/report.js").Report} Report */
/** @typedef {import("../core/test-tree.js").TestLine} TestLine */

const LIST = "collie-report-rows";
const FAILURE_HEIGHT = 50;
const TREE_HEIGHT = 28;
const SLOW_HEIGHT = 22;
/** How far each level of the test tree is moved to the right. */
const INDENT = 14;

const HEIGHTS = { failure: FAILURE_HEIGHT, section: SECTION_HEIGHT, group: TREE_HEIGHT, test: TREE_HEIGHT, slow: SLOW_HEIGHT };

/** @type {WeakMap<readonly TestLine[], number[]>} So that a redraw makes none. */
const prepared = new WeakMap();

/** @param {readonly TestLine[]} lines */
function heightsOf(lines) {
  const heights = prepared.get(lines) ?? lines.map(({ kind }) => HEIGHTS[kind]);
  prepared.set(lines, heights);
  return heights;
}

/** @param {TestResult} test */
function time({ duration_ms: ms }) {
  return typeof ms === "number" ? took(ms) : "";
}

/**
 * @param {TestLine} row
 * @param {{ picked: string | null, isOther: boolean, marked: readonly string[], focused: boolean }} shown
 *   `picked`: the key of the selected line. `marked`: the ids of the marked tests and groups.
 * @param {Palette} palette
 * @param {string} mono
 */
function drawRow(row, { picked, isOther, marked, focused }, palette, mono) {
  const look = { selected: "key" in row && row.key === picked, focused, dim: isOther };
  const mark = "key" in row && marked.includes(row.id) ? [div().flex_none().text_size(10).text_color(palette.accent).child("\u25cf")] : [];
  switch (row.kind) {
    case "section":
      return sectionRow(row.text, palette);
    case "slow":
      return h_flex()
        .h(SLOW_HEIGHT)
        .px(14)
        .gap(12)
        .items_center()
        .text_size(12)
        .opacity(isOther ? 0.8 : 1)
        .child(div().flex_none().w(48).text_right().child(time(row.test)))
        .child(div().flex_1().min_w(0).truncate().font_family(mono).child(row.name));
    case "group":
    case "test": {
      const { icon, text, tone } = statusOf(row);
      const color = colorOf(tone, palette);
      return rowBox(TREE_HEIGHT, look, palette).child(
        h_flex()
          .h(18)
          .pl(row.depth * INDENT)
          .gap(6)
          .items_center()
          .font_family(mono)
          .text_size(12)
          .children(
            row.kind === "test"
              ? []
              : [
                  div()
                    .flex_none()
                    .w(10)
                    .text_color(palette.muted)
                    .child(row.open ? "\u25be" : "\u25b8"),
                ],
          )
          .children(mark)
          .children(icon === null ? [] : [div().flex_none().text_color(color).child(icon)])
          .child(div().flex_1().min_w(0).truncate().child(row.label))
          .child(
            div()
              .flex_none()
              .text_color(row.kind === "test" ? palette.muted : color)
              .child(text),
          ),
      );
    }
    case "failure": {
      const { place, message } = failureOf(row.test, row.target.dir);
      return rowBox(FAILURE_HEIGHT, look, palette)
        .child(
          h_flex()
            .h(20)
            .gap(8)
            .items_center()
            .children(mark)
            .child(div().flex_none().w(10).text_color(palette.blocked).child("\u2717"))
            .child(div().min_w(0).truncate().font_family(mono).child(row.name))
            .child(div().flex_none().text_size(12).text_color(palette.muted).child(time(row.test))),
        )
        .child(
          h_flex()
            .h(20)
            .pl(18)
            .gap(8)
            .items_center()
            .text_size(12)
            .children(place === null ? [] : [div().min_w(0).truncate().text_color(palette.muted).child(place)])
            .child(div().flex_1().min_w(0).truncate().child(message)),
        );
    }
  }
}

/**
 * @param {Report} report
 * @param {number} now
 * @param {boolean} entersErrors  Whether `enter` opens the errors of a run that did not build.
 * @param {import("./buttons.js").Press} openErrors
 * @param {Palette} palette
 */
function summaryLine(report, now, entersErrors, openErrors, palette) {
  switch (report.kind) {
    case "running":
      return div()
        .text_color(palette.working)
        .child(`\u27f3 ${String(report.done)} done \u00b7 ${String(report.failed)} failed so far \u00b7 ${ago(now - report.since)}`);
    case "unbuilt":
      return div()
        .id("collie-report-errors")
        .rounded(4)
        .cursor_pointer()
        .hover((style) => style.bg(palette.hover))
        .text_color(palette.blocked)
        .on_click((_event, cx) => {
          openErrors(cx);
        })
        .child(entersErrors ? "build failed \u2014 enter for its errors" : "build failed: see the logs (t)");
    case "none":
      return div().text_color(palette.muted).child("no test results: see the logs (t)");
    case "never":
      return div().text_color(palette.muted).child("not run \u00b7 r to run all");
    case "loading":
      return div().text_color(palette.muted).child("loading\u2026");
    case "unread":
      return div().text_color(palette.blocked).child(`couldn't read the results: ${report.error}`);
    case "results": {
      const { failed, passed, skipped, duration_ms: ms } = report.totals;
      const facts = [
        `\u2298 ${String(skipped)}`,
        ...(ms === null ? [] : [took(ms)]),
        ...(report.ended === null ? [] : [`ended ${ago(now - report.ended)} ago`]),
      ];
      /**
       * @param {string} text
       * @param {import("gpui-kit").Color} color
       */
      const count = (text, color) => div().text_size(20).line_height("26px").font_weight(700).text_color(color).child(text);
      return h_flex()
        .flex_wrap()
        .items_center()
        .gap(14)
        .child(count(`\u2717 ${String(failed)}`, failed > 0 ? palette.blocked : palette.muted))
        .child(count(`\u2713 ${String(passed)}`, palette.ansi2))
        .child(div().text_color(palette.muted).child(facts.join(" \u00b7 ")));
    }
  }
}

/**
 * What the tests of the target on show gave.
 *
 * @param {Extract<import("../state/reducer.js").Content, { kind: "tests" }> & { focused: boolean, now: number, isNarrow: boolean }} shown
 * @param {{ tell: (message: import("../state/reducer.js").Message, cx: Context) => void }} actions
 * @param {import("gpui-base").VirtualListScrollHandle} scroll
 * @param {Palette} palette
 * @param {string} mono
 */
export function reportView(
  { report, lines, picked, isOther, marked, enter, rerun, focused, now, isNarrow },
  actions,
  scroll,
  palette,
  mono,
) {
  /** @param {"open-errors" | "open-failure" | "rerun-failure" | "mark" | "unmark"} does */
  const press = (does) => (/** @type {Context} */ cx) => {
    actions.tell({ kind: "button-pressed", does }, cx);
  };
  const isMarked = picked !== null && marked.includes(picked.id);
  const read = report.kind === "results" ? report.read : "ready";
  const buttons = [
    ...(picked !== null && enter.kind === "open"
      ? [
          secondaryButton("collie-open-failure", isNarrow ? "Logs" : "Open in logs", palette, press("open-failure")).tooltip(
            `Open ${picked.name} in the logs (enter)`,
          ),
        ]
      : []),
    ...(picked === null || rerun === null
      ? []
      : [
          secondaryButton("collie-rerun-failure", isNarrow ? "\u21bb" : `\u21bb ${rerun.label}`, palette, press("rerun-failure")).tooltip(
            rerun.verb === "Restart" ? `Restart this run with only ${picked.name}` : `Run only ${picked.name} again`,
          ),
        ]),
    ...(picked === null
      ? []
      : [
          secondaryButton(
            "collie-mark-test",
            `${isMarked ? "Unmark" : "\u25cf Mark"} ${picked.kind === "group" ? "group" : "test"}`,
            palette,
            press("mark"),
          ).tooltip(isMarked ? `Take the mark off ${picked.name} (space)` : `Mark ${picked.name} for the next run (space)`),
        ]),
    ...(marked.length === 0 ? [] : [secondaryButton("collie-unmark-tests", "Unmark all", palette, press("unmark"))]),
  ];
  const head = h_flex()
    .flex_none()
    .w_full()
    .flex_wrap()
    .items_center()
    .gap(10)
    .px(14)
    .py(10)
    .text_size(13)
    .line_height("18px")
    .child(summaryLine(report, now, enter.kind === "errors" && focused, press("open-errors"), palette))
    .child(div().flex_1())
    .children(buttons.length === 0 ? [] : [h_flex().flex_wrap().items_center().gap(10).children(buttons)]);
  const said =
    read === "loading"
      ? div().text_color(palette.muted).child("loading\u2026")
      : read === "ready"
        ? null
        : div().text_color(palette.blocked).child(`couldn't read the results: ${read.error}`);
  const list = v_virtual_list(
    LIST,
    lines.length,
    heightsOf(lines),
    (index) => {
      const line = lines[index];
      return line !== undefined && "key" in line ? line.key : String(index);
    },
    ({ start, end }) =>
      lines.slice(start, end).map((line) => drawRow(line, { picked: picked?.key ?? null, isOther, marked, focused }, palette, mono)),
  )
    .size_full()
    .track_scroll(scroll)
    .on_item_click((key, cx) => {
      if (lines.some((line) => "key" in line && line.key === key)) {
        actions.tell({ kind: "test-pressed", key }, cx);
      }
    });
  return v_flex()
    .w_full()
    .flex_1()
    .min_h(0)
    .overflow_hidden()
    .child(head)
    .children(said === null ? [] : [said.flex_none().px(14).pb(8).text_size(13).line_height("18px")])
    .children(
      isOther && lines.length > 0
        ? [div().flex_none().px(14).pb(6).text_size(12).text_color(palette.muted).child("from another run:")]
        : [],
    )
    .children(
      lines.length === 0
        ? []
        : [
            v_flex()
              .id("collie-report-area")
              .relative()
              .w_full()
              .flex_1()
              .min_h(0)
              .overflow_hidden()
              .text_size(13)
              .line_height("18px")
              .opacity(typeof read === "string" ? 1 : 0.62)
              .child(list)
              .child(Scrollbar.vertical(LIST).absolute().inset_0()),
          ],
    );
}
