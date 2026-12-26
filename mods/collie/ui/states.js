import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { clock } from "../core/age.js";
import { PROTOCOL } from "../core/protocol.js";
import { primaryButton, secondaryButton } from "./buttons.js";
import { prose } from "./drawing.js";

/** @typedef {import("../flows/link.js").Connection} Connection */
/** @typedef {import("./palette.js").Palette} Palette */

/**
 * @typedef {object} StateActions
 * @property {() => void} tryNow
 * @property {(url: string, cx: import("gpui-kit").Context) => void} open
 * @property {(text: string, cx: import("gpui-kit").Context) => void} copy
 */

/**
 * What the panel says while collie's data is missing or old.
 *
 * @typedef {object} Notice
 * @property {string} icon
 * @property {"muted" | "working" | "blocked"} tint
 * @property {string} title
 * @property {string | null} text  For the full pane; what stands in backticks is drawn as code.
 * @property {string} short  For the banner over data that is still shown.
 * @property {{ label: string, press: import("./buttons.js").Press }[]} actions  The first one matters most.
 */

const CONFIG_LINES = "[desktop]\nenabled = true";
const COLLIE_INSTALL = "https://github.com/Clawiste/collie#install";
const PANEL_INSTALL = "https://github.com/Clawiste/herdr-collie#install";

/**
 * @param {Exclude<Connection, { kind: "live" } | { kind: "paused" }>} connection
 * @param {StateActions} actions
 * @returns {Notice}
 */
function notice(connection, actions) {
  /** @param {string} label */
  const retry = (label) => ({
    label,
    press: () => {
      actions.tryNow();
    },
  });
  /** @param {string} url */
  const steps = (url) => ({
    label: "Install steps ↗",
    press: (/** @type {import("gpui-kit").Context} */ cx) => {
      actions.open(url, cx);
    },
  });
  switch (connection.kind) {
    case "connecting":
      return { icon: "⟳", tint: "muted", title: "Connecting to collie…", text: null, short: "Reconnecting to collie…", actions: [] };
    case "silent":
      return {
        icon: "⚠",
        tint: "working",
        title: `No word from collie since ${clock(connection.lastMessageAt)}`,
        text: "The connection was open, but nothing came over it. Trying again by itself.",
        short: `No word from collie since ${clock(connection.lastMessageAt)}. Reconnecting…`,
        actions: [retry("Try now")],
      };
    case "gone":
      return {
        icon: "⚠",
        tint: "working",
        title: "Collie's daemon is gone",
        text: `Showing nothing from it yet. Trying again by itself; last try ${clock(connection.lastTryAt)}. \`collie daemon\` starts it.`,
        short: "Collie's daemon is gone. Reconnecting…",
        actions: [retry("Try now")],
      };
    case "retrying":
      return {
        icon: "⚠",
        tint: "working",
        title: connection.reason,
        text: `Showing nothing from it yet. Trying again by itself; last try ${clock(connection.lastTryAt)}.`,
        short: `${connection.reason}. Reconnecting…`,
        actions: [retry("Try now")],
      };
    case "not-installed":
      return {
        icon: "✗",
        tint: "blocked",
        title: "Collie isn't installed",
        text: "The panel shows what collie runs, so it needs collie on this Mac. Follow the install steps in its README, then try again.",
        short: "Collie isn't installed any more.",
        actions: [steps(COLLIE_INSTALL), retry("Try again")],
      };
    case "not-started":
      return {
        icon: "✗",
        tint: "blocked",
        title: "Collie didn't start",
        text: connection.reason,
        short: "Collie didn't start.",
        actions: [retry("Try again")],
      };
    case "port-off":
      return {
        icon: "⚠",
        tint: "working",
        title: "Turn on collie's port",
        text: "The panel reads from collie's port, which is off. Add these lines to `~/.config/collie/config.toml`. The panel connects by itself once they are saved.",
        short: "Collie's port was turned off in its config.",
        actions: [
          {
            label: "Copy the lines",
            press: (cx) => {
              actions.copy(CONFIG_LINES, cx);
            },
          },
          retry("Try again"),
        ],
      };
    case "wrong-protocol":
      return connection.daemon < PROTOCOL
        ? {
            icon: "⚠",
            tint: "working",
            title: "Update collie",
            text: `This panel speaks protocol ${String(PROTOCOL)} and collie speaks ${String(connection.daemon)}. Update collie, then run \`collie daemon stop\` when nothing important is running.`,
            short: `Update collie: it speaks protocol ${String(connection.daemon)}, this panel ${String(PROTOCOL)}.`,
            actions: [retry("Try again")],
          }
        : {
            icon: "⚠",
            tint: "working",
            title: "Update this panel",
            text: `Collie speaks protocol ${String(connection.daemon)} and this panel speaks ${String(PROTOCOL)}. Update the panel by its install steps.`,
            short: `Update this panel: it speaks protocol ${String(PROTOCOL)}, collie ${String(connection.daemon)}.`,
            actions: [steps(PANEL_INSTALL), retry("Try again")],
          };
    case "refused-token":
      return {
        icon: "⚠",
        tint: "working",
        title: "Collie refused the panel's token",
        text: "The panel read `desktop.json` in collie's state folder twice, and collie took neither token. It connects by itself when that file changes.",
        short: "Collie refused the panel's token.",
        actions: [retry("Try again")],
      };
    case "unreachable":
      return {
        icon: "⇄",
        tint: "working",
        title: `Can't reach ${connection.machine}`,
        text: `Showing nothing from it yet. ${connection.reason}`,
        short: `Can't reach ${connection.machine}.`,
        actions: [retry("Try now")],
      };
  }
}

/**
 * How a docked panel says that it has nothing to show: one line, as Files and Changes do.
 *
 * @param {string} title
 * @param {string | null} text  For the tooltip.
 * @param {Palette} palette
 */
export function dimLine(title, text, palette) {
  const line = div().id("collie-dim-line").w_full().truncate().child(title);
  return v_flex()
    .flex_1()
    .w_full()
    .min_h(0)
    .overflow_hidden()
    .p(14)
    .gap(8)
    .text_size(12)
    .text_color(palette.dim)
    .child(text === null ? line : line.tooltip(text.replaceAll("`", "")));
}

/**
 * The whole panel, while there is nothing of collie's to show.
 *
 * @param {Exclude<Connection, { kind: "live" } | { kind: "paused" }>} connection
 * @param {StateActions} actions
 * @param {Palette} palette
 * @param {string} mono  The font for code.
 */
export function fullPane(connection, actions, palette, mono) {
  const { icon, tint, title, text, actions: buttons } = notice(connection, actions);
  if (palette.docked) {
    const said = connection.kind === "not-started" ? `${title}: ${connection.reason}` : title;
    return dimLine(said, text, palette)
      .children(
        connection.kind === "port-off"
          ? [div().p(8).rounded(6).bg(palette.raised).text_color(palette.foreground).font_family(mono).child(CONFIG_LINES)]
          : [],
      )
      .children(
        buttons.length === 0
          ? []
          : [
              h_flex()
                .flex_wrap()
                .gap(8)
                .children(
                  buttons.map(({ label, press }, index) => secondaryButton(`collie-state-${String(index)}`, label, palette, press)),
                ),
            ],
      );
  }
  const content = v_flex()
    .w_full()
    .max_w(360)
    .gap(8)
    .child(div().text_size(24).line_height("28px").text_color(palette[tint]).child(icon))
    .child(div().text_size(15).font_weight(650).child(title));
  if (text !== null) {
    content.child(prose(text, palette, mono));
  }
  if (connection.kind === "port-off") {
    content.child(div().p(8).rounded(6).bg(palette.raised).text_size(12).font_family(mono).child(CONFIG_LINES));
  }
  if (buttons.length > 0) {
    content.child(
      h_flex()
        .flex_wrap()
        .items_center()
        .gap(8)
        .mt(6)
        .children(
          buttons.map(({ label, press }, index) =>
            (buttons.length > 1 && index === 0 ? primaryButton : secondaryButton)(`collie-state-${String(index)}`, label, palette, press),
          ),
        ),
    );
  }
  return h_flex().flex_1().w_full().min_h(0).overflow_hidden().items_center().justify_center().p(32).child(content);
}

/**
 * Over the last known data, when it may be old.
 *
 * @param {Exclude<Connection, { kind: "live" } | { kind: "paused" }>} connection
 * @param {number} lastUpdate  Unix milliseconds.
 * @param {StateActions} actions
 * @param {Palette} palette
 */
export function banner(connection, lastUpdate, actions, palette) {
  const { icon, tint, short, actions: buttons } = notice(connection, actions);
  const text = connection.kind === "silent" ? short : `${short} Last update ${clock(lastUpdate)}.`;
  return strip(icon, palette[tint], text, palette).children(
    buttons.map(({ label, press }, index) => secondaryButton(`collie-banner-${String(index)}`, label, palette, press)),
  );
}

/**
 * While collie's program is newer than the daemon that answers.
 *
 * @param {Palette} palette
 */
export function outdatedBanner(palette) {
  return strip("\u26a0", palette.working, "the daemon is an older build", palette);
}

/**
 * The folder has no target and nothing is chosen.
 *
 * @param {ReturnType<typeof import("../core/targets.js").noTargets>} why
 * @param {import("./buttons.js").Press} lookAgain
 * @param {Palette} palette
 * @param {string} mono
 */
export function emptyPane({ title, text, isError }, lookAgain, palette, mono) {
  if (palette.docked) {
    return dimLine(title, text, palette).child(
      h_flex().child(secondaryButton("collie-empty-look-again", "\u21bb Look again", palette, lookAgain)),
    );
  }
  return h_flex()
    .flex_1()
    .w_full()
    .min_h(0)
    .overflow_hidden()
    .items_center()
    .justify_center()
    .p(32)
    .child(
      v_flex()
        .w_full()
        .max_w(360)
        .gap(8)
        .child(
          div()
            .text_size(24)
            .line_height("28px")
            .text_color(isError ? palette.blocked : palette.muted)
            .child(isError ? "\u2717" : "\u25cb"),
        )
        .child(div().text_size(15).font_weight(650).child(title))
        .child(prose(text, palette, mono))
        .child(
          h_flex()
            .mt(6)
            .child(secondaryButton("collie-empty-look-again", "\u21bb Look again", palette, lookAgain)),
        ),
    );
}

/**
 * @param {string} icon
 * @param {import("gpui-kit").Color} color
 * @param {string} text
 * @param {Palette} palette
 */
function strip(icon, color, text, palette) {
  return h_flex()
    .flex_none()
    .w_full()
    .flex_wrap()
    .items_center()
    .gap(8)
    .px(14)
    .py(8)
    .bg(palette.raised)
    .border_b(1)
    .border_color(palette.working)
    .text_size(13)
    .line_height("18px")
    .child(div().flex_none().text_color(color).child(icon))
    .child(div().flex_1().min_w(170).child(text));
}
