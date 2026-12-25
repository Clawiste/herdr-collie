import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { inside } from "../core/sections.js";
import { frame } from "./frame.js";
import { header } from "./header.js";
import { logTitle, logTools, logView } from "./log.js";
import { columnsSheet } from "./sheets.js";
import { sidebar } from "./sidebar.js";
import { banner, fullPane } from "./states.js";

/** How long a connection may take before the panel says that it is connecting. */
export const QUIET_CONNECTING_MS = 300;

/**
 * What the panel draws.
 *
 * @typedef {object} Shown
 * @property {import("../flows/link.js").Connection} connection
 * @property {import("../flows/link.js").Known | null} known
 * @property {import("../state/reducer.js").PanelState | null} state  Null until the panel knows which folder it is in.
 * @property {import("../core/log-rows.js").LogRows | null} log
 * @property {{ offset: number, height: number }} listView  Which part of the running list is in view.
 * @property {number} below  How many lines of the log are below the view.
 * @property {number} now
 */

/**
 * @typedef {import("./states.js").StateActions & Parameters<typeof sidebar>[1] & {
 *   log: Parameters<typeof logView>[1] & Parameters<typeof logTools>[2] & {
 *     mark: import("./buttons.js").Press,
 *     toEnd: import("./buttons.js").Press,
 *   },
 *   columns: Parameters<typeof columnsSheet>[1],
 * }} Actions
 */

/** @typedef {{ list: import("gpui-base").ScrollHandle, log: import("gpui-base").VirtualListScrollHandle }} Scrolls */

/** @typedef {Record<import("../state/reducer.js").Field, import("gpui-base").InputState>} Inputs */

/** @param {import("../state/reducer.js").PanelState} state */
function blockOf({ open, focus }) {
  return open === null ? focus : open.kind === "columns" ? open.kind : "input";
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
export function screen({ connection, known, state, log, listView, below, now }, actions, scrolls, inputs, palette, mono) {
  const panel = v_flex().size_full().bg(palette.background).text_color(palette.foreground);
  const quiet = connection.kind === "connecting" && now - connection.since < QUIET_CONNECTING_MS;
  const trouble = connection.kind === "live" || connection.kind === "paused" || quiet ? null : connection;
  if (known === null || state === null || scrolls === null || inputs === null) {
    return trouble === null ? panel : panel.child(fullPane(trouble, actions, palette, mono));
  }
  const { rows, chosen, focus, message, open, place, view } = state;
  const cursor = focus === "list" ? null : (log?.cursor(state.log) ?? null);
  const content =
    chosen === null
      ? [div().flex_none().px(14).py(12).text_size(13).line_height("18px").text_color(palette.muted).child("not running")]
      : [
          header({ run: chosen, here: inside(place.root, chosen.dir), snapshot: known.snapshot, now }, actions.log.mark, palette),
          logTitle(below, focus === "log", actions.log.toEnd, palette),
          logTools(
            { view, counts: log?.counts ?? null, typing: open === null || open.kind === "columns" ? null : open.kind },
            inputs,
            actions.log,
            palette,
            mono,
          ),
          logView(
            { rows: log, cursor, cleared: view.cleared > 0, printed: chosen.output_at !== null && log?.log.caughtUp !== true },
            actions.log,
            scrolls.log,
            palette,
            mono,
          ),
        ];
  const left = sidebar(
    { rows, chosen: chosen?.id ?? null, focused: focus === "list", now, view: listView },
    actions,
    scrolls.list,
    palette,
  );
  /** @type {import("./frame.js").Bottom} */
  const bottom =
    message !== null && message.until > now ? { kind: "message", text: message.text } : { kind: "keys", block: blockOf(state) };
  const whole = frame(left, content, bottom, palette, mono);
  const shown = trouble === null ? panel.child(whole) : panel.child(banner(trouble, known.at, actions, palette)).child(whole.opacity(0.62));
  return open?.kind === "columns"
    ? shown.relative().child(columnsSheet({ at: open.at, columns: view.columns }, actions.columns, palette))
    : shown;
}
