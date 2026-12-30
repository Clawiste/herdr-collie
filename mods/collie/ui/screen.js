import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { leaseRow } from "../core/dibs.js";
import { layoutOf } from "../core/layout.js";
import { valueOf } from "../core/loaded.js";
import { problemCounts } from "../core/problems.js";
import { simBar } from "../core/sims.js";
import { noTargets } from "../core/targets.js";
import { failedIn } from "../core/test-tree.js";
import { blockOf, contentOf, failuresOf, simRows, subject, testsOn, toRun } from "../state/reducer.js";
import { bottomLine, frame } from "./frame.js";
import { header } from "./header.js";
import { contentTitle, logTools, logView } from "./log.js";
import { problemsView } from "./problems.js";
import { reportView } from "./report.js";
import { columnsSheet, helpSheet, questionSheet, simSheet } from "./sheets.js";
import { sidebar } from "./sidebar.js";
import { banner, dimLine, emptyPane, fullPane, outdatedBanner } from "./states.js";
import { tabs } from "./tabs.js";

/** @typedef {import("../state/reducer.js").PanelState} PanelState */

/** How long a connection may take before the panel says that it is connecting. */
export const QUIET_CONNECTING_MS = 300;

/** What a banner of one line takes, in points. */
const BANNER = 44;

/** The height of a docked panel's header, in points: that of Herdr's Files and Changes. */
const DOCK_HEADER = 32;

/**
 * What the person selected by dragging, from where the drag began to where it ended.
 *
 * @typedef {{ kind: "log", rows: import("../core/log-rows.js").LogRows, from: import("../core/log-rows.js").LogEnd, to: import("../core/log-rows.js").LogEnd }
 *   | { kind: "problem", key: string, columns: number, from: import("./problems.js").MessageEnd, to: import("./problems.js").MessageEnd }} Selection
 *   Its ends count only in those `rows`, and in the message of the problem with that `key` while it is wrapped at so many `columns`.
 */

/**
 * What the panel draws.
 *
 * @typedef {object} Shown
 * @property {import("../flows/link.js").Connection} connection
 * @property {string | null} machine  The one it is a connection to; null for this computer.
 * @property {boolean} outdated  Whether collie warned about the daemon that answers.
 * @property {import("../flows/link.js").Known | null} known
 * @property {PanelState | null} state  Null until the panel knows which folder it is in.
 * @property {import("../core/log-rows.js").LogRows | null} log
 * @property {{ offset: number, height: number }} listView  Which part of the running list is in view.
 * @property {number} page  How many whole lines of the log fit in view.
 * @property {number} below  How many lines of the log are below the view.
 * @property {number | null} hovered  The record or mark under the pointer, in the log.
 * @property {Selection | null} selection
 * @property {number} width  Of the panel, in points; 0 until it is laid out.
 * @property {number} height  The same.
 * @property {number} helpLine  Where in the help the line is that the keys brought into view, in points.
 * @property {{ width: number, character: number }} cells  Of the problems' list and of one character in it, in points; 0 until laid out.
 * @property {string | null} dock  The folder a docked panel is in, "" while it has none; null for any other panel.
 * @property {number} now
 */

/**
 * @typedef {import("./states.js").StateActions & Parameters<typeof sidebar>[2] & Parameters<typeof tabs>[3] & {
 *   problems: Parameters<typeof problemsView>[1]["problems"],
 *   drag: import("./log.js").DragActions,
 *   log: Parameters<typeof logView>[1] & Parameters<typeof logTools>[3] & { toEnd: import("./buttons.js").Press },
 *   header: import("./header.js").HeaderActions,
 *   columns: Parameters<typeof columnsSheet>[1],
 *   sheet: Parameters<typeof questionSheet>[1] & Parameters<typeof simSheet>[2],
 *   resized: import("./frame.js").Resized,
 * }} Actions
 */

/**
 * @typedef {object} Scrolls
 * @property {import("gpui-base").ScrollHandle} list
 * @property {import("gpui-base").VirtualListScrollHandle} log
 * @property {import("gpui-base").VirtualListScrollHandle} report
 * @property {import("gpui-base").VirtualListScrollHandle} problems
 * @property {Record<import("../core/commands.js").Tab, import("gpui-base").VirtualListScrollHandle>} tabs
 * @property {import("gpui-base").ScrollHandle} sims
 * @property {import("gpui-base").ScrollHandle} help
 */

/** @typedef {Record<import("../state/reducer.js").Field, import("gpui-base").InputState>} Inputs */

/**
 * Why the panel has nothing at all to show, once collie said so.
 *
 * @param {PanelState} state
 */
function nothing({ rows, past, leases, chosen, place, tuist, problemsFrom, reads: { targets, history } }) {
  if (chosen !== null || problemsFrom !== null || rows.length > 0 || past.length > 0 || leases.length > 0) {
    return null;
  }
  if (history.kind !== "ready" && history.kind !== "failed") {
    return null;
  }
  if (targets.kind === "failed") {
    return targets.last?.length ? null : noTargets(place.folder, targets.error, null);
  }
  return valueOf(targets)?.length === 0 ? noTargets(place.folder, null, tuist) : null;
}

/**
 * Why a list of simulators has no row.
 *
 * @param {PanelState["reads"]} reads
 * @param {Extract<import("../state/reducer.js").Open, { kind: "runtimes" | "devices" }>} open
 * @param {ReturnType<typeof simBar> | null} bar
 */
function noSims({ sims, targets }, open, bar) {
  const known = valueOf(sims);
  if (known === null && sims.kind === "failed") {
    return sims.error;
  }
  if (known === null || valueOf(targets) === null) {
    return "loading simulators\u2026";
  }
  return open.kind === "runtimes" || known.runtimes.length === 0
    ? "no iOS runtimes installed"
    : `no device matching "${open.text}"${bar?.kind === "simulator" ? ` on ${bar.runtime}` : ""}`;
}

/**
 * What lies over the panel.
 *
 * @param {PanelState} state
 * @param {{
 *   snapshot: import("../core/snapshot.js").Snapshot,
 *   chosen: ReturnType<typeof subject>,
 *   bar: ReturnType<typeof simBar> | null,
 *   layout: import("../core/layout.js").Layout,
 *   width: number,
 *   helpLine: number,
 * }} shown
 * @param {Actions} actions
 * @param {Scrolls} scrolls
 * @param {Inputs} inputs
 * @param {import("./palette.js").Palette} palette
 * @param {string} mono
 */
function sheet(state, { snapshot, chosen, bar, layout, width, helpLine }, actions, scrolls, inputs, palette, mono) {
  const { open, view, reads, leases } = state;
  switch (open?.kind) {
    case "help":
      return helpSheet(width, helpLine, actions.sheet, scrolls.help, palette, mono);
    case "columns":
      return columnsSheet({ at: open.at, columns: view.columns }, actions.columns, palette);
    case "take":
      return questionSheet(
        {
          title: open.question.title,
          text: open.question.text,
          answers: [
            { label: "Cancel", key: "n", main: false },
            { label: "Take over", key: "y", main: true },
          ],
        },
        actions.sheet,
        palette,
      );
    case "lease": {
      const lease = leases.find(({ id }) => id === open.lease);
      if (lease === undefined) {
        return null;
      }
      const { title, facts } = leaseRow(lease, snapshot);
      return questionSheet(
        {
          title: `dibs ${String(lease.id)}`,
          text: `${title} \u00b7 ${facts}`,
          answers: [
            { label: "Cancel", key: "escape", main: false },
            { label: "Renew 2h", key: "n", main: false },
            { label: "Release", key: "x", main: false },
          ],
        },
        actions.sheet,
        palette,
      );
    }
    case "runtimes":
    case "devices":
      return simSheet(
        {
          title: open.kind === "runtimes" ? "Runtime" : "Device",
          at: open.at,
          list: simRows(state, chosen, open),
          input: open.kind === "devices" ? inputs.device : null,
          empty: noSims(reads, open, bar),
        },
        layout,
        actions.sheet,
        scrolls.sims,
        palette,
      );
    case "filter":
    case "search":
    case undefined:
      return null;
  }
}

/**
 * The whole panel.
 *
 * @param {Shown} shown
 * @param {Actions} actions
 * @param {Scrolls | null} scrolls  Null before the panel is set up.
 * @param {Inputs | null} inputs
 * @param {import("./palette.js").Palette} palette
 * @param {string} mono  The font for code.
 */
export function screen(
  {
    connection,
    machine,
    outdated,
    known,
    state,
    log,
    listView,
    page,
    below,
    hovered,
    selection,
    width,
    height,
    helpLine,
    cells,
    dock,
    now,
  },
  actions,
  scrolls,
  inputs,
  palette,
  mono,
) {
  const panel = v_flex().id("collie-panel").on_size_change(actions.resized).size_full();
  if (dock === null) {
    panel.bg(palette.background).text_color(palette.foreground);
  } else {
    const folder = dock.split("/").filter(Boolean).at(-1) ?? dock;
    panel
      .text_color(palette.foreground)
      .min_h(0)
      .overflow_hidden()
      .text_size(13)
      .child(
        h_flex()
          .h(DOCK_HEADER)
          .flex_none()
          .px(14)
          .gap(8)
          .items_center()
          .text_size(12.5)
          .child(div().font_medium().child("Collie"))
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .text_right()
              .text_color(palette.dim)
              .child(machine === null ? folder : `${machine} \u00b7 ${folder}`),
          ),
      );
  }
  const quiet = connection.kind === "connecting" && now - connection.since < QUIET_CONNECTING_MS;
  const trouble = connection.kind === "live" || connection.kind === "paused" || quiet ? null : connection;
  /** What a docked panel says while it waits for the first answer. */
  const waits = dock === "" ? "No folder" : trouble === null || trouble.kind === "connecting" ? "Loading\u2026" : null;
  if (state === null || scrolls === null || inputs === null) {
    return dock !== null && waits !== null
      ? panel.child(dimLine(waits, palette))
      : trouble === null
        ? panel
        : panel.child(fullPane(trouble, machine, actions, palette, mono));
  }
  const { rows, message, open, view, tab } = state;
  /** @type {import("./frame.js").Bottom | null} */
  const said = message !== null && message.until > now ? { kind: "message", text: message.text } : null;
  /** @param {import("gpui-kit").Element[]} content  All there is above the bottom line. */
  const alone = (content) => {
    const place = { room: layoutOf(width, height, false).room, sidebar: false };
    const drawn = panel.children(content).child(bottomLine(said ?? { kind: "none" }, place, actions.header, palette, mono));
    return open?.kind === "help" ? drawn.relative().child(helpSheet(width, helpLine, actions.sheet, scrolls.help, palette, mono)) : drawn;
  };
  if (known === null && dock !== null && waits !== null) {
    return alone([dimLine(waits, palette)]);
  }
  if (known === null) {
    return alone([trouble === null ? div().flex_1() : fullPane(trouble, machine, actions, palette, mono)]);
  }
  const { snapshot } = known;
  const banners = trouble !== null ? [banner(trouble, machine, known.at, actions, palette)] : outdated ? [outdatedBanner(palette)] : [];
  const why = nothing(state);
  if (why !== null) {
    return alone([...banners, emptyPane(why, actions.lookAgain, palette, mono)]);
  }
  const layout = layoutOf(
    width,
    height === 0 ? 0 : Math.max(1, height - (dock === null ? 0 : DOCK_HEADER) - BANNER * banners.length),
    state.sidebar,
  );
  const block = blockOf(state);
  const focused = state.focus === "log" || !state.sidebar;
  const cursor = log?.cursor(state.log) ?? null;
  const chosen = subject(state);
  const run = chosen?.run ?? null;
  const sim = chosen?.target?.sim;
  const bar = sim === undefined ? null : simBar(sim, state.reads.sims, chosen?.live ?? null);
  const shown = contentOf(state);
  const tests = testsOn(state);
  const problems = valueOf(state.reads.problems);
  const typing = open?.kind === "filter" || open?.kind === "search" ? open.kind : null;
  const content = [
    header(chosen, { state, machine, snapshot, bar, connected: trouble === null, now }, layout, actions.header, palette),
    contentTitle(
      {
        open: shown?.kind ?? null,
        hasLogs: run !== null || tests !== null,
        lost: tests === null ? null : tests.run === null ? failuresOf(state).length : (tests.run.tests?.failed ?? 0),
        problems: problems === null ? null : problemCounts(problems),
        below,
        focused,
        narrowed: run !== null && shown?.kind === "logs" && layout.chrome !== "whole" ? view : null,
      },
      layout.room,
      {
        open: (to, cx) => {
          actions.tell({ kind: "content-pressed", content: to }, cx);
        },
        toEnd: actions.log.toEnd,
        showAll: (cx) => {
          actions.tell({ kind: "all-pressed" }, cx);
        },
      },
      palette,
    ),
    ...(shown?.kind === "problems"
      ? [
          problemsView(
            { ...shown, focused, now, room: layout.room, ...cells, selected: selection?.kind === "problem" ? selection : null },
            actions,
            scrolls.problems,
            palette,
            mono,
          ),
        ]
      : []),
    ...(shown?.kind === "tests"
      ? [reportView({ ...shown, focused, now, isNarrow: layout.kind === "narrow" }, actions, scrolls.report, palette, mono)]
      : []),
    ...(run === null || shown?.kind !== "logs"
      ? []
      : [
          ...(layout.chrome === "whole" || typing !== null
            ? [logTools({ view, counts: log?.counts ?? null, typing }, layout, inputs, actions.log, palette, mono)]
            : []),
          logView(
            {
              rows: log,
              page,
              cursor,
              selected: selection?.kind === "log" ? selection : null,
              character: cells.character,
              focused,
              hovered,
              cleared: view.cleared > 0,
              printed: run.output_at !== null && log?.log.caughtUp !== true,
              ended: run.ended_at !== null,
            },
            actions.log,
            actions.drag,
            scrolls.log,
            palette,
            mono,
          ),
        ]),
  ];
  const lists = state.sidebar
    ? sidebar(
        { rows, chosen: run?.id ?? null, focused: block === "runs", now, view: listView },
        layout,
        actions,
        tabs(state, { snapshot, focused: block === tab, now }, layout, actions, scrolls.tabs[tab], palette, mono),
        scrolls.list,
        palette,
      )
    : null;
  const start = toRun(state);
  const r = start === null ? null : start.label.toLowerCase();
  const doing =
    block !== "tests" || shown?.kind !== "tests"
      ? { r }
      : {
          r,
          enter: { fold: "fold", open: "open in logs", errors: "open in logs", refuse: null }[shown.enter.kind],
          "cmd-c": failedIn(shown.picked) === null ? null : "copy",
          ...(shown.marked.length > 0 ? { esc: "unmark" } : {}),
        };
  /** @type {import("./frame.js").Bottom} */
  const bottom =
    said ??
    (lists === null && layout.kind === "narrow"
      ? { kind: "running", count: rows.filter(({ kind }) => kind === "run").length }
      : { kind: "keys", block, doing });
  const whole = frame(layout, lists, content, bottom, actions.header, palette, mono);
  const drawn = panel.children(banners).child(trouble === null ? whole : whole.opacity(0.62));
  const over = sheet(state, { snapshot, chosen, bar, layout, width, helpLine }, actions, scrolls, inputs, palette, mono);
  return over === null ? drawn : drawn.relative().child(over);
}
