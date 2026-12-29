import { div } from "gpui-kit";
import { h_flex, Scrollbar, v_flex, v_virtual_list } from "gpui-base";
import { ago } from "../core/age.js";
import { firstFit, rowWidth } from "../core/layout.js";
import { valueOf } from "../core/loaded.js";
import { columnAt, cut, printable } from "../core/log-rows.js";
import { comparison, elide, noProblems, PROBLEM_KINDS, problemFacts, wrapWords } from "../core/problems.js";
import { choiceButton, secondaryButton } from "./buttons.js";
import { rowBox, selectedPart } from "./drawing.js";
import { SAMPLE_LENGTH, selectable } from "./log.js";

/** @typedef {import("./palette.js").Palette} Palette */
/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("../core/problems.js").ProblemRow} ProblemRow */
/** @typedef {import("../core/protocol.js").ProblemKind} ProblemKind */
/** @typedef {Extract<import("../state/reducer.js").Content, { kind: "problems" }>} Shown */
/** @typedef {{ text: string, start: number }} MessageLine  `start`: where it begins in the shown message. */
/** @typedef {{ message: MessageLine[], rule: string[], beside: boolean, facts: string[] }} Details  `beside`: the rule fits after the message. */
/** @typedef {{ line: number, column: number }} MessageEnd  One end of a selection: after `column` cells of that line. */

const LIST = "collie-problems-rows";
const LINE = 18;
/** What a row's box takes beside its lines, and beside its text. */
const BOX = { height: 10, width: 28 };
/** What `rowBox` has above the text of a row, its border included. */
const BOX_TOP = { pane: 5, docked: 4 };
const GAP = 6;
const CHIP_GAP = 4;
const TOOL_GAP = 10;
const MARK = 10;
const NUMBER = 36;
const SIGN = { error: 12, warning: 12, lint: 12, todo: 38 };

/** @type {Record<ProblemKind, string>} */
const SIGNS = { error: "\u2717", warning: "\u26a0", lint: "L", todo: "TODO" };

/** @type {Record<ProblemKind, string>} */
const NAMES = { error: "\u2717", warning: "\u26a0", lint: "lint", todo: "todo" };

/** @type {WeakMap<readonly ProblemRow[], { key: string, heights: number[], details: Details | null }>}  The last list made of each rows. */
const prepared = new WeakMap();

/** @param {Palette} palette */
function colorsOf(palette) {
  return { error: palette.blocked, warning: palette.working, lint: palette.muted, todo: palette.ansi4 };
}

/**
 * @param {ProblemKind} kind
 * @param {number} count
 */
function counted(kind, count) {
  return kind === "error" || kind === "warning" ? `${NAMES[kind]}${String(count)}` : `${NAMES[kind]} ${String(count)}`;
}

/** @param {ProblemKind} kind */
function indent(kind) {
  return MARK + NUMBER + SIGN[kind] + 3 * GAP;
}

/**
 * A problem's message as the chosen row shows it.
 *
 * @param {import("../core/protocol.js").Problem} problem
 * @param {number} width  Of the list, in points.
 * @param {number} character  The width of one, in points; more than 0.
 */
export function messageOf({ kind, message }, width, character) {
  const columns = Math.max(8, Math.floor((width - BOX.width - indent(kind)) / character));
  const text = printable(message);
  /** @type {MessageLine[]} */
  const lines = [];
  let start = 0;
  for (const line of text.split("\n")) {
    for (const piece of wrapWords(line, columns)) {
      lines.push({ text: piece, start });
      const end = start + piece.length;
      const leftOutSpace = piece.trim() !== "" && text[end] === " ";
      start = leftOutSpace ? end + 1 : end;
    }
    start += 1;
  }
  return { columns, text, lines };
}

/**
 * The end of a selection that the pointer names, in the chosen problem's message.
 *
 * @param {Shown["problems"]} problems
 * @param {MessageLine[]} lines
 * @param {{ x: number, y: number }} at  From the list's corner, in points.
 * @param {number} character
 * @param {import("gpui-base").VirtualListScrollHandle} scroll
 * @param {boolean} docked
 * @returns {{ end: MessageEnd, isOver: boolean }}  `isOver`: the pointer is on a line of the message, not above or below it.
 */
export function messageEnd({ rows, at }, lines, { x, y }, character, scroll, docked) {
  const row = rows[at];
  const last = lines.length - 1;
  const rowTop = at * (BOX.height + LINE);
  const line = Math.floor((y + scroll.offset().y - rowTop - (docked ? BOX_TOP.docked : BOX_TOP.pane)) / LINE);
  const isOver = line >= 0 && line <= last;
  if (row?.kind !== "problem" || line < 0) {
    return { end: { line: 0, column: 0 }, isOver };
  }
  const text = lines[Math.min(last, line)]?.text ?? "";
  const column = columnAt(text, isOver ? (x - BOX.width / 2 - indent(row.problem.kind)) / character : Infinity);
  return { end: { line: Math.min(last, line), column }, isOver };
}

/** @param {{ from: MessageEnd, to: MessageEnd }} selection  Its ends in either order. */
function inOrder({ from, to }) {
  return (from.line - to.line || from.column - to.column) <= 0 ? { first: from, last: to } : { first: to, last: from };
}

/**
 * @param {ReturnType<typeof messageOf>} message
 * @param {{ from: MessageEnd, to: MessageEnd }} selection
 * @returns {string}  The selected text as it is shown, but without the breaks that only the width made.
 */
export function selectedText({ text, lines }, selection) {
  const { first, last } = inOrder(selection);
  /** @param {MessageEnd} end */
  const offset = ({ line, column }) => {
    const { text: shown, start } = lines[line] ?? { text: "", start: text.length };
    return start + cut(shown, 0, column).length;
  };
  return text.slice(offset(first), offset(last));
}

/**
 * The rows' heights and what the chosen one shows on top. Made once for the same rows, place, width and facts.
 *
 * @param {Shown["problems"]} problems
 * @param {number} width
 * @param {number} character
 * @param {string} facts
 */
function listOf({ rows, at }, width, character, facts) {
  const key = [at, width, character, facts].join("\t");
  const made = prepared.get(rows);
  if (made?.key === key) {
    return made;
  }
  const heights = rows.map(() => BOX.height + LINE);
  const row = rows[at];
  /** @type {Details | null} */
  let details = null;
  if (row?.kind === "problem" && character > 0) {
    const { rule } = row.problem;
    const { columns, lines } = messageOf(row.problem, width, character);
    const named = rule === null ? [] : wrapWords(`(${printable(rule)})`, columns);
    const beside = named.length === 1 && wrapWords(`${lines.at(-1)?.text ?? ""} ${named[0] ?? ""}`, columns).length === 1;
    details = { message: lines, rule: named, beside, facts: wrapWords(facts, columns) };
    heights[at] = BOX.height + LINE * (lines.length + (beside ? 0 : named.length) + details.facts.length);
  }
  const list = { key, heights, details };
  prepared.set(rows, list);
  return list;
}

/**
 * Whether any of the chosen row is in view. True while that is not known.
 *
 * @param {Shown["problems"]} problems  As they were last drawn.
 * @param {import("gpui-base").VirtualListScrollHandle} scroll
 */
export function showsChosen({ rows, at }, scroll) {
  const heights = prepared.get(rows)?.heights ?? [];
  const { y } = scroll.offset();
  const { height } = scroll.viewport_size();
  const top = heights.slice(0, at).reduce((sum, each) => sum + each, 0);
  return height === 0 || heights.length === 0 || (top < y + height && top + (heights[at] ?? 0) > y);
}

/**
 * @param {Extract<ProblemRow, { kind: "file" }>} row
 * @param {{ selected: boolean, focused: boolean }} look
 * @param {number} columns
 * @param {Palette} palette
 */
function fileRow({ path, counts, targets, unfolded }, look, columns, palette) {
  const colors = colorsOf(palette);
  const parts = PROBLEM_KINDS.filter((kind) => counts[kind] > 0).map((kind) => ({ kind, text: counted(kind, counts[kind]) }));
  const from = targets.length > 1 ? elide(printable(targets.join(", ")), Math.max(8, Math.floor(columns / 3))) : "";
  const taken = parts.reduce((sum, { text }) => sum + text.length + 1, from.length + 4);
  return rowBox(BOX.height + LINE, { ...look, dim: false }, palette).child(
    h_flex()
      .h(LINE)
      .gap(8)
      .items_center()
      .whitespace_nowrap()
      .child(
        div()
          .flex_none()
          .w(MARK)
          .text_color(palette.muted)
          .child(unfolded ? "\u25be" : "\u25b8"),
      )
      .child(
        div()
          .flex_1()
          .min_w(0)
          .overflow_hidden()
          .font_weight(600)
          .child(path === "" ? "(no file)" : elide(printable(path), Math.max(8, columns - taken))),
      )
      .children(parts.map(({ kind, text }) => div().flex_none().text_color(colors[kind]).child(text)))
      .children(from === "" ? [] : [div().flex_none().text_color(palette.muted).child(from)]),
  );
}

/**
 * @param {Extract<ProblemRow, { kind: "problem" }>} row
 * @param {{ selected: boolean, focused: boolean, dim: boolean }} look
 * @param {number} height
 * @param {Details | null} details  Null for a row that is not the chosen one.
 * @param {{ from: MessageEnd, to: MessageEnd } | null} selected  What of its message is.
 * @param {number} character
 * @param {Palette} palette
 */
function problemRow({ problem, label }, look, height, details, selected, character, palette) {
  const { kind, line, rule, tag } = problem;
  const span = selected === null ? null : inOrder(selected);
  /** @param {string} text @param {number} index */
  const marked = (text, index) => {
    if (span === null || index < span.first.line || index > span.last.line) {
      return [];
    }
    const from = index === span.first.line ? span.first.column : 0;
    const to = index === span.last.line ? span.last.column : columnAt(text, Infinity);
    return from < to ? [selectedPart({ from, to }, 0, character, LINE, palette)] : [];
  };
  /** @param {string} text */
  const muted = (text) => div().h(LINE).text_color(palette.muted).child(text);
  const text =
    details === null
      ? h_flex()
          .flex_1()
          .min_w(0)
          .gap(8)
          .child(div().min_w(0).truncate().child(label))
          .children(rule === null ? [] : [div().flex_none().max_w("40%").truncate().text_color(palette.muted).child(`(${rule})`)])
      : v_flex()
          .flex_1()
          .min_w(0)
          .children(
            details.message.map(({ text }, index) => {
              const part = marked(text, index);
              return (part.length === 0 ? h_flex() : h_flex().relative())
                .h(LINE)
                .children(part)
                .child(text)
                .children(details.beside && index === details.message.length - 1 ? [muted(`\u00a0${details.rule.join("")}`)] : []);
            }),
          )
          .children(details.beside ? [] : details.rule.map(muted))
          .children(details.facts.map(muted));
  return rowBox(height, look, palette).child(
    h_flex()
      .items_start()
      .gap(GAP)
      .whitespace_nowrap()
      .child(
        div()
          .flex_none()
          .w(MARK)
          .text_color(palette.ansi2)
          .child(problem.new === true ? "+" : ""),
      )
      .child(
        div()
          .flex_none()
          .w(NUMBER)
          .text_right()
          .text_color(palette.muted)
          .child(line === null ? "" : String(line)),
      )
      .child(
        div()
          .flex_none()
          .w(SIGN[kind])
          .text_color(colorsOf(palette)[kind])
          .child(kind === "todo" ? (tag ?? SIGNS.todo) : SIGNS[kind]),
      )
      .child(text),
  );
}

/**
 * How this branch compares, and what is missing for that.
 *
 * @param {import("../core/protocol.js").Problems | null} answer
 * @param {boolean} onlyNew
 * @param {number} now
 * @param {Palette} palette
 */
function notes(answer, onlyNew, now, palette) {
  if (answer === null) {
    return [];
  }
  const compared = onlyNew ? comparison(answer) : null;
  const { error } = answer.scan;
  const against =
    compared === null || compared.builtAt === null
      ? []
      : [
          h_flex()
            .flex_wrap()
            .gap_x(5)
            .child(`vs ${compared.base}:`)
            .children(
              compared.parts.length === 0
                ? ["same"]
                : compared.parts.map(({ sign, kind, count }) =>
                    div()
                      .text_color(sign === "+" ? palette.blocked : palette.ansi2)
                      .child(`${sign}${String(count)}${SIGNS[kind]}`),
                  ),
            )
            .child(`\u00b7 ${compared.base} built ${ago(now - compared.builtAt)} ago`),
        ];
  const missing =
    compared === null || compared.missing.length === 0
      ? []
      : [div().child(`no ${compared.base} build of ${compared.missing.join(", ")}: their warnings aren't compared`)];
  return [...against, ...missing, ...(error === null ? [] : [div().child(`TODO scan off: ${error}`)])];
}

/**
 * The errors, warnings, lints and todos of the panel's worktree.
 *
 * @param {Shown & { focused: boolean, now: number, room: number, width: number, character: number,
 *   selected: { from: MessageEnd, to: MessageEnd } | null }} shown
 *   `room` is the content's width; `width` that of the list, and `character` that of one, in points, 0 until they are laid out.
 *   `selected` is a part of the chosen problem's message.
 * @param {{
 *   tell: (message: import("../state/reducer.js").Message, cx: Context) => void,
 *   problems: { press: (key: string, cx: Context) => void, resized: (size: { width: number, height: number }, cx: Context) => void },
 *   drag: import("./log.js").DragActions,
 *   log: { measured: (width: number, cx: Context) => void },
 * }} actions  `measured` is told the width of the hidden sample.
 * @param {import("gpui-base").VirtualListScrollHandle} scroll
 * @param {Palette} palette
 * @param {string} mono
 */
export function problemsView(shown, actions, scroll, palette, mono) {
  const { read, problems, rebuilding, focused, now, room, width, character, selected } = shown;
  const { view, rows, at } = problems;
  const answer = valueOf(read);
  const colors = colorsOf(palette);
  /** @param {import("../state/reducer.js").Message} message */
  const tells = (message) => (/** @type {Context} */ cx) => {
    actions.tell(message, cx);
  };
  const chosen = rows[at];
  const problem = chosen?.kind === "problem" ? chosen.problem : null;
  const added = answer?.new_totals ?? null;
  const all = answer === null ? "All" : `All ${String(answer.items.length)}`;
  const fresh = added === null ? [] : [`New +${String(PROBLEM_KINDS.reduce((sum, kind) => sum + added[kind], 0))}`];
  const kinds = PROBLEM_KINDS.map((kind) => {
    const count = kind === "todo" && read.kind === "loading" ? "\u2026" : String(answer?.totals[kind] ?? 0);
    return { kind, text: `${{ ...NAMES, lint: "Lint", todo: "Todo" }[kind]} ${count}` };
  });
  const words = kinds.map(({ text }) => text);
  const inner = room - BOX.width;
  const {
    rows: toolRows,
    padding,
    rescan,
  } = firstFit(
    [
      { rows: 1, padding: 9, rescan: "\u21bb Rescan" },
      { rows: 1, padding: 9, rescan: "\u21bb" },
      { rows: 2, padding: 9, rescan: "\u21bb Rescan" },
      { rows: 2, padding: 5, rescan: "\u21bb" },
      { rows: 2, padding: 2, rescan: "\u21bb" },
    ],
    (look) => {
      const chips = { size: 12, box: 2 * look.padding + 2, gap: CHIP_GAP };
      const first = rowWidth([all, ...fresh], chips) + TOOL_GAP + rowWidth([look.rescan], { ...chips, box: 20 });
      const second = rowWidth(words, chips);
      return look.rows === 1 ? first + TOOL_GAP + second <= inner : Math.max(first, second) <= inner;
    },
  );
  const group = () => h_flex().flex_none().gap(CHIP_GAP);
  const which = group()
    .child(
      choiceButton(
        "collie-problems-all",
        all,
        { on: !view.onlyNew, color: palette.foreground },
        palette,
        tells({ kind: "only-new-pressed", on: false }),
      ).px(padding),
    )
    .children(
      fresh.map((label) =>
        choiceButton(
          "collie-problems-new",
          label,
          { on: view.onlyNew, color: palette.foreground },
          palette,
          tells({ kind: "only-new-pressed", on: true }),
        ).px(padding),
      ),
    );
  const ofKind = group().children(
    kinds.map(({ kind, text }) =>
      choiceButton(
        `collie-problems-${kind}`,
        text,
        { on: view.kind === kind, color: kind === "todo" && (answer?.scan.error ?? null) !== null ? palette.dim : colors[kind] },
        palette,
        tells({ kind: "problem-kind-pressed", of: kind }),
      ).px(padding),
    ),
  );
  const again = secondaryButton("collie-rescan", rescan, palette, tells({ kind: "button-pressed", does: "rescan" })).tooltip("Rescan (u)");
  const line = () => h_flex().w_full().items_center().gap(TOOL_GAP);
  const tools = v_flex()
    .flex_none()
    .w_full()
    .gap(6)
    .px(14)
    .py(8)
    .text_size(12)
    .line_height("18px")
    .overflow_hidden()
    .children(
      toolRows === 1
        ? [line().child(which).child(ofKind).child(div().flex_1()).child(again)]
        : [line().child(which).child(div().flex_1()).child(again), line().child(ofKind)],
    );
  const said = read.kind === "failed" ? [div().text_color(palette.blocked).child(`couldn't read the problems: ${read.error}`)] : [];
  const lines = [...said, ...notes(answer, view.onlyNew, now, palette)];
  const area = selectable(v_flex(), "problem", actions.drag)
    .id("collie-problems-area")
    .relative()
    .w_full()
    .flex_1()
    .min_h(0)
    .overflow_hidden()
    .font_family(mono)
    .text_size(12)
    .line_height("18px")
    .opacity(read.kind === "failed" ? 0.62 : 1)
    .on_size_change(actions.problems.resized)
    .child(
      h_flex()
        .id("collie-problems-sample")
        .absolute()
        .opacity(0)
        .whitespace_nowrap()
        .on_size_change((size, cx) => {
          actions.log.measured(size.width, cx);
        })
        .child("0".repeat(SAMPLE_LENGTH)),
    );
  const facts = problem === null ? "" : printable(problemFacts(problem, answer?.scan.scanned_at ?? null, now));
  const { heights, details } = listOf(problems, width, character, facts);
  const columns = character === 0 ? 0 : Math.floor((width - BOX.width) / character);
  const empty = answer === null && read.kind === "failed" ? null : noProblems(answer, view.onlyNew);
  return v_flex()
    .w_full()
    .flex_1()
    .min_h(0)
    .overflow_hidden()
    .child(tools)
    .children(
      lines.length === 0
        ? []
        : [v_flex().flex_none().px(14).pb(8).gap(2).text_size(12).line_height("18px").text_color(palette.muted).children(lines)],
    )
    .child(
      rows.length === 0
        ? area
            .items_center()
            .justify_center()
            .children(empty === null ? [] : [div().max_w_full().px(14).text_center().text_color(palette.muted).child(empty)])
        : area
            .child(
              v_virtual_list(
                LIST,
                rows.length,
                heights,
                (index) => rows[index]?.key ?? String(index),
                ({ start, end }) =>
                  rows.slice(start, end).map((row, offset) => {
                    const index = start + offset;
                    const look = { selected: index === at, focused };
                    if (row.kind === "file") {
                      return fileRow(row, look, columns, palette);
                    }
                    const { sources } = row.problem;
                    const dim = sources !== "scan" && sources[0] !== undefined && rebuilding.has(sources[0].target);
                    const isChosen = index === at;
                    const height = heights[index] ?? 0;
                    return problemRow(
                      row,
                      { ...look, dim },
                      height,
                      isChosen ? details : null,
                      isChosen ? selected : null,
                      character,
                      palette,
                    );
                  }),
              )
                .size_full()
                .track_scroll(scroll)
                .on_item_click(actions.problems.press),
            )
            .child(Scrollbar.vertical(LIST).absolute().inset_0()),
    );
}
