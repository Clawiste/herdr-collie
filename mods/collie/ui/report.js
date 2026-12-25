import { div } from "gpui-kit";
import { h_flex, Scrollbar, v_flex, v_virtual_list } from "gpui-base";
import { ago, took } from "../core/age.js";
import { failureOf } from "../core/report.js";
import { secondaryButton } from "./buttons.js";
import { rowBox, SECTION_HEIGHT, sectionRow } from "./drawing.js";

/** @typedef {import("./palette.js").Palette} Palette */
/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("../core/protocol.js").TestResult} TestResult */
/** @typedef {import("../core/report.js").Report} Report */
/** @typedef {Extract<Report, { kind: "results" }>} Results */

const LIST = "collie-report-rows";
const FAILURE_HEIGHT = 50;
const SLOW_HEIGHT = 22;

/** @typedef {{ kind: "failure", test: TestResult } | { kind: "section", text: string } | { kind: "slow", test: TestResult }} Row */

const HEIGHTS = { failure: FAILURE_HEIGHT, section: SECTION_HEIGHT, slow: SLOW_HEIGHT };

/** @type {WeakMap<object, { rows: Row[], heights: number[] }>} By the failures they are made of, so that a redraw makes none. */
const prepared = new WeakMap();

/**
 * The failures come first, so a failure's place is its row.
 *
 * @param {Pick<Results, "failures" | "slowest">} results
 */
function listOf({ failures, slowest }) {
  const made = prepared.get(failures);
  if (made !== undefined) {
    return made;
  }
  /** @type {Row[]} */
  const rows = [
    ...failures.map((test) => /** @type {const} */ ({ kind: "failure", test })),
    ...(slowest.length === 0 ? [] : [/** @type {const} */ ({ kind: "section", text: "SLOWEST" })]),
    ...slowest.map((test) => /** @type {const} */ ({ kind: "slow", test })),
  ];
  const list = { rows, heights: rows.map(({ kind }) => HEIGHTS[kind]) };
  prepared.set(failures, list);
  return list;
}

/** @param {TestResult} test */
function time({ duration_ms: ms }) {
  return typeof ms === "number" ? took(ms) : "";
}

/**
 * @param {Row} row
 * @param {{ selected: boolean, focused: boolean }} look
 * @param {Palette} palette
 * @param {string} mono
 */
function drawRow(row, look, palette, mono) {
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
        .child(div().flex_none().w(48).text_right().child(time(row.test)))
        .child(div().flex_1().min_w(0).truncate().font_family(mono).child(row.test.name));
    case "failure": {
      const { place, message } = failureOf(row.test);
      return rowBox(FAILURE_HEIGHT, { ...look, dim: false }, palette)
        .child(
          h_flex()
            .h(20)
            .gap(8)
            .items_center()
            .child(div().flex_none().w(10).text_color(palette.blocked).child("\u2717"))
            .child(div().min_w(0).truncate().font_family(mono).child(row.test.name))
            .child(div().flex_none().text_size(12).text_color(palette.muted).child(time(row.test))),
        )
        .child(
          h_flex()
            .h(20)
            .pl(18)
            .gap(8)
            .items_center()
            .text_size(12)
            .children(place === null ? [] : [div().flex_none().text_color(palette.muted).child(place)])
            .child(div().flex_1().min_w(0).truncate().child(message)),
        );
    }
  }
}

/**
 * @param {Report} report
 * @param {number} now
 * @param {import("./buttons.js").Press} openErrors
 * @param {Palette} palette
 */
function summaryLine(report, now, openErrors, palette) {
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
        .child("build failed \u2014 enter for its errors");
    case "none":
      return div().text_color(palette.muted).child("no test results: see the logs (t)");
    case "results": {
      const { failed, passed, skipped, duration_ms: ms } = report.totals;
      const facts = [`\u2298 ${String(skipped)}`, ...(ms === null ? [] : [took(ms)]), `ended ${ago(now - report.ended)} ago`];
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
 * What a test run gave.
 *
 * @param {{ report: Report, at: number, focused: boolean, now: number, isNarrow: boolean }} shown  `at` is the chosen failure's place.
 * @param {{ tell: (message: import("../state/reducer.js").Message, cx: Context) => void }} actions
 * @param {import("gpui-base").VirtualListScrollHandle} scroll
 * @param {Palette} palette
 * @param {string} mono
 */
export function reportView({ report, at, focused, now, isNarrow }, actions, scroll, palette, mono) {
  /** @param {"open-failure" | "rerun-failure"} does */
  const press = (does) => (/** @type {Context} */ cx) => {
    actions.tell({ kind: "button-pressed", does }, cx);
  };
  const { rows, heights } = report.kind === "results" ? listOf(report) : { rows: [], heights: [] };
  const read = report.kind === "results" ? report.read : "ready";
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
    .child(summaryLine(report, now, press("open-failure"), palette))
    .child(div().flex_1())
    .children(
      rows[0]?.kind === "failure"
        ? [
            secondaryButton("collie-open-failure", isNarrow ? "Logs" : "Open in logs", palette, press("open-failure")).tooltip(
              "Open the failure in the logs (enter)",
            ),
            secondaryButton("collie-rerun-failure", isNarrow ? "\u21bb" : "\u21bb Rerun", palette, press("rerun-failure")).tooltip(
              "Run this test again (r)",
            ),
          ]
        : [],
    );
  const said =
    read === "loading"
      ? div().text_color(palette.muted).child("loading\u2026")
      : read === "ready"
        ? null
        : div().text_color(palette.blocked).child(`couldn't read the results: ${read.error}`);
  const list = v_virtual_list(
    LIST,
    rows.length,
    heights,
    (index) => String(index),
    ({ start, end }) =>
      rows
        .slice(start, end)
        .map((row, index) => drawRow(row, { selected: row.kind === "failure" && start + index === at, focused }, palette, mono)),
  )
    .size_full()
    .track_scroll(scroll)
    .on_item_click((key, cx) => {
      if (rows[Number(key)]?.kind === "failure") {
        actions.tell({ kind: "failure-pressed", at: Number(key) }, cx);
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
      rows.length === 0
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
