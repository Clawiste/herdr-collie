import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { leaseRow } from "../core/dibs.js";
import { valueOf } from "../core/loaded.js";
import { problemCounts } from "../core/problems.js";
import { simBar } from "../core/sims.js";
import { noTargets } from "../core/targets.js";
import { isTestRun } from "../core/report.js";
import { blockOf, contentOf, simRows, subject } from "../state/reducer.js";
import { frame } from "./frame.js";
import { header } from "./header.js";
import { contentTitle, logTools, logView } from "./log.js";
import { problemsView } from "./problems.js";
import { reportView } from "./report.js";
import { columnsSheet, questionSheet, simSheet } from "./sheets.js";
import { sidebar } from "./sidebar.js";
import { banner, emptyPane, fullPane, outdatedBanner } from "./states.js";
import { tabs } from "./tabs.js";

/** @typedef {import("../state/reducer.js").PanelState} PanelState */

/** How long a connection may take before the panel says that it is connecting. */
export const QUIET_CONNECTING_MS = 300;

/**
 * What the panel draws.
 *
 * @typedef {object} Shown
 * @property {import("../flows/link.js").Connection} connection
 * @property {boolean} outdated  Whether collie warned about the daemon that answers.
 * @property {import("../flows/link.js").Known | null} known
 * @property {PanelState | null} state  Null until the panel knows which folder it is in.
 * @property {import("../core/log-rows.js").LogRows | null} log
 * @property {{ offset: number, height: number }} listView  Which part of the running list is in view.
 * @property {number} page  How many whole lines of the log fit in view.
 * @property {number} below  How many lines of the log are below the view.
 * @property {number} width  Of the panel, in points; 0 until it is laid out.
 * @property {{ width: number, character: number }} cells  Of the problems' list and of one character in it, in points; 0 until laid out.
 * @property {number} now
 */

/**
 * @typedef {import("./states.js").StateActions & Parameters<typeof sidebar>[1] & Parameters<typeof tabs>[2] & {
 *   problems: Parameters<typeof problemsView>[1]["problems"],
 *   log: Parameters<typeof logView>[1] & Parameters<typeof logTools>[2] & { toEnd: import("./buttons.js").Press },
 *   header: import("./header.js").HeaderActions,
 *   columns: Parameters<typeof columnsSheet>[1],
 *   sheet: Parameters<typeof questionSheet>[1] & Parameters<typeof simSheet>[1],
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
 * What lies over the panel.
 *
 * @param {PanelState} state
 * @param {{ snapshot: import("../core/snapshot.js").Snapshot, chosen: ReturnType<typeof subject>, bar: ReturnType<typeof simBar> | null }} shown
 * @param {Actions} actions
 * @param {Scrolls} scrolls
 * @param {Inputs} inputs
 * @param {import("./palette.js").Palette} palette
 */
function sheet(state, { snapshot, chosen, bar }, actions, scrolls, inputs, palette) {
  const { open, view, reads, leases } = state;
  switch (open?.kind) {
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
    case "devices": {
      const missing =
        open.kind === "runtimes" || valueOf(reads.sims)?.runtimes.length === 0
          ? "no iOS runtimes installed"
          : `no device matching "${open.text}"${bar?.kind === "simulator" ? ` on ${bar.runtime}` : ""}`;
      return simSheet(
        {
          title: open.kind === "runtimes" ? "Runtime" : "Device",
          at: open.at,
          list: simRows(state, chosen, open),
          input: open.kind === "devices" ? inputs.device : null,
          empty: missing,
        },
        actions.sheet,
        scrolls.sims,
        palette,
      );
    }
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
  { connection, outdated, known, state, log, listView, page, below, width, cells, now },
  actions,
  scrolls,
  inputs,
  palette,
  mono,
) {
  const panel = v_flex().size_full().bg(palette.background).text_color(palette.foreground);
  const quiet = connection.kind === "connecting" && now - connection.since < QUIET_CONNECTING_MS;
  const trouble = connection.kind === "live" || connection.kind === "paused" || quiet ? null : connection;
  if (known === null || state === null || scrolls === null || inputs === null) {
    return trouble === null ? panel : panel.child(fullPane(trouble, actions, palette, mono));
  }
  const { snapshot } = known;
  const { rows, message, open, view, tab } = state;
  const banners = trouble !== null ? [banner(trouble, known.at, actions, palette)] : outdated ? [outdatedBanner(palette)] : [];
  const why = nothing(state);
  if (why !== null) {
    return panel.children(banners).child(emptyPane(why, actions.lookAgain, palette, mono));
  }
  const block = blockOf(state);
  const cursor = state.focus === "log" ? (log?.cursor(state.log) ?? null) : null;
  const chosen = subject(state);
  const run = chosen?.run ?? null;
  const sim = chosen?.target?.sim;
  const bar = sim === undefined ? null : simBar(sim, state.reads.sims, chosen?.live ?? null);
  const shown = contentOf(state);
  const focused = state.focus === "log";
  const problems = valueOf(state.reads.problems);
  const content = [
    chosen === null
      ? div().flex_none().px(14).py(12).text_size(13).line_height("18px").text_color(palette.muted).child("not running")
      : header(chosen, { state, snapshot, bar, now }, actions.header, palette),
    contentTitle(
      {
        open: shown?.kind ?? null,
        run: run === null ? null : { failed: isTestRun(run) ? (run.tests?.failed ?? 0) : null },
        problems: problems === null ? null : problemCounts(problems),
        below,
        focused,
      },
      {
        open: (to, cx) => {
          actions.tell({ kind: "content-pressed", content: to }, cx);
        },
        toEnd: actions.log.toEnd,
      },
      palette,
    ),
    ...(shown?.kind === "problems" ? [problemsView({ ...shown, focused, now, ...cells }, actions, scrolls.problems, palette, mono)] : []),
    ...(shown?.kind === "report" ? [reportView({ ...shown, focused, now }, actions, scrolls.report, palette, mono)] : []),
    ...(run === null || shown?.kind !== "logs"
      ? []
      : [
          logTools(
            { view, counts: log?.counts ?? null, typing: open?.kind === "filter" || open?.kind === "search" ? open.kind : null },
            inputs,
            actions.log,
            palette,
            mono,
          ),
          logView(
            { rows: log, page, cursor, cleared: view.cleared > 0, printed: run.output_at !== null && log?.log.caughtUp !== true },
            actions.log,
            scrolls.log,
            palette,
            mono,
          ),
        ]),
  ];
  const left = sidebar(
    { rows, chosen: run?.id ?? null, focused: block === "runs", now, view: listView },
    actions,
    tabs(state, { snapshot, focused: block === tab, now }, actions, scrolls.tabs[tab], palette),
    scrolls.list,
    palette,
  );
  /** @type {import("./frame.js").Bottom} */
  const bottom = message !== null && message.until > now ? { kind: "message", text: message.text } : { kind: "keys", block, width };
  const whole = frame(left, content, bottom, actions.resized, palette, mono);
  const drawn = panel.children(banners).child(trouble === null ? whole : whole.opacity(0.62));
  const over = sheet(state, { snapshot, chosen, bar }, actions, scrolls, inputs, palette);
  return over === null ? drawn : drawn.relative().child(over);
}
