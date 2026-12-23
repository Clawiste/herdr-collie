import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { banner, fullPane } from "./states.js";

/** How long a connection may take before the panel says that it is connecting. */
export const QUIET_CONNECTING_MS = 300;

/**
 * The whole panel.
 *
 * @param {{ connection: import("../flows/link.js").Connection, known: import("../flows/link.js").Known | null, now: number }} state
 * @param {import("./states.js").StateActions} actions
 * @param {import("./palette.js").Palette} palette
 * @param {string} mono  The font for code.
 */
export function screen({ connection, known, now }, actions, palette, mono) {
  const panel = v_flex().size_full().bg(palette.background).text_color(palette.foreground);
  const quiet = connection.kind === "connecting" && now - connection.since < QUIET_CONNECTING_MS;
  const trouble = connection.kind === "live" || connection.kind === "paused" || quiet ? null : connection;
  if (known === null) {
    return trouble === null ? panel : panel.child(fullPane(trouble, actions, palette, mono));
  }
  const runs = known.snapshot.processes.size;
  const content = h_flex()
    .flex_1()
    .min_h(0)
    .items_center()
    .justify_center()
    .child(
      div()
        .text_size(13)
        .text_color(palette.muted)
        .child(`Collie shows ${String(runs)} ${runs === 1 ? "run" : "runs"}.`),
    );
  return trouble === null ? panel.child(content) : panel.child(banner(trouble, known.at, actions, palette)).child(content.opacity(0.62));
}
