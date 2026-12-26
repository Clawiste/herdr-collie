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
 * @param {string | null} machine  null for this computer.
 * @param {StateActions} actions
 * @returns {Notice}
 */
function notice(connection, machine, actions) {
  const there = machine === null ? "" : ` on ${machine}`;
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
      return {
        icon: "⟳",
        tint: "muted",
        title: `Connecting to collie${there}…`,
        text: null,
        short: `Reconnecting to collie${there}…`,
        actions: [],
      };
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
        title: `Collie's daemon${there} is gone`,
        text: `Showing nothing from it yet. Trying again by itself; last try ${clock(connection.lastTryAt)}. \`collie daemon\`${there} starts it.`,
        short: `Collie's daemon${there} is gone. Reconnecting…`,
        actions: [retry("Try now")],
      };
    case "retrying":
      return {
        icon: "⚠",
        tint: "working",
        title: `${machine === null ? "" : `${machine}: `}${connection.reason}`,
        text: `Showing nothing from it yet. Trying again by itself; last try ${clock(connection.lastTryAt)}.`,
        short: `${machine === null ? "" : `${machine}: `}${connection.reason}. Reconnecting…`,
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
        title: `Collie didn't start${there}`,
        text: connection.reason,
        short: `Collie didn't start${there}.`,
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
            title: `Update collie${there}`,
            text: `This panel speaks protocol ${String(PROTOCOL)} and collie${there} speaks ${String(connection.daemon)}. Update collie, then run \`collie daemon stop\` when nothing important is running.`,
            short: `Update collie${there}: it speaks protocol ${String(connection.daemon)}, this panel ${String(PROTOCOL)}.`,
            actions: [retry("Try again")],
          }
        : {
            icon: "⚠",
            tint: "working",
            title: "Update this panel",
            text: `Collie${there} speaks protocol ${String(connection.daemon)} and this panel speaks ${String(PROTOCOL)}. Update the panel by its install steps.`,
            short: `Update this panel: it speaks protocol ${String(PROTOCOL)}, collie${there} ${String(connection.daemon)}.`,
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
        text: `Herdr says: ${connection.reason}. Trying again by itself; last try ${clock(connection.lastTryAt)}.`,
        short: `Can't reach ${connection.machine}; last try ${clock(connection.lastTryAt)}.`,
        actions: [retry("Try again")],
      };
    case "needs-login":
      return {
        icon: "⇄",
        tint: "working",
        title: `${connection.machine} needs a login`,
        text: "Herdr can't log in there without you. Run this in a terminal. The panel connects by itself once you are logged in.",
        short: `${connection.machine} needs a login: run ${loginOf(connection.machine)} in a terminal.`,
        actions: [
          {
            label: "Copy the command",
            press: (cx) => {
              actions.copy(loginOf(connection.machine), cx);
            },
          },
          retry("Try again"),
        ],
      };
    case "no-answer":
      return {
        icon: "⚠",
        tint: "working",
        title: `No answer from ${connection.machine} since ${clock(connection.since)}`,
        text: "Herdr has a line to it, but collie's program there neither answers nor fails. Trying again by itself, less and less often.",
        short: `No answer from ${connection.machine} since ${clock(connection.since)}.`,
        actions: [retry("Try now")],
      };
    case "not-found":
      return {
        icon: "✗",
        tint: "blocked",
        title: `Collie wasn't found on ${connection.machine}`,
        text: "It is neither on the PATH that Herdr has there nor at `~/.local/bin/collie`. Install it there by the steps in its README, then try again.",
        short: `Collie isn't found on ${connection.machine} any more, neither on Herdr's PATH there nor in ~/.local/bin.`,
        actions: [steps(COLLIE_INSTALL), retry("Try again")],
      };
    case "too-old": {
      const version = connection.version === "" ? "Its version" : `Version ${connection.version}`;
      return {
        icon: "⚠",
        tint: "working",
        title: `Update collie on ${connection.machine}`,
        text: `${version} has no \`collie events\`, which the panel reads from. Update collie there by its install steps, then run \`collie daemon stop\` there when nothing important is running.`,
        short: `Update collie on ${connection.machine}: ${version.toLowerCase()} is too old for this panel.`,
        actions: [steps(COLLIE_INSTALL), retry("Try again")],
      };
    }
  }
}

/** @param {string} machine */
function loginOf(machine) {
  return `hc machine login ${machine}`;
}

/**
 * @param {Connection} connection
 * @returns {string[]}  What to copy, drawn as code of its own.
 */
function codeOf(connection) {
  return connection.kind === "port-off" ? [CONFIG_LINES] : connection.kind === "needs-login" ? [loginOf(connection.machine)] : [];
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
 * @param {string | null} machine  null for this computer.
 * @param {StateActions} actions
 * @param {Palette} palette
 * @param {string} mono  The font for code.
 */
export function fullPane(connection, machine, actions, palette, mono) {
  const { icon, tint, title, text, actions: buttons } = notice(connection, machine, actions);
  const code = codeOf(connection);
  if (palette.docked) {
    const said = connection.kind === "not-started" ? `${title}: ${connection.reason}` : title;
    return dimLine(said, text, palette)
      .children(code.map((lines) => div().p(8).rounded(6).bg(palette.raised).text_color(palette.foreground).font_family(mono).child(lines)))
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
  content.children(code.map((lines) => div().p(8).rounded(6).bg(palette.raised).text_size(12).font_family(mono).child(lines)));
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
 * @param {string | null} machine  null for this computer.
 * @param {number} lastUpdate  Unix milliseconds.
 * @param {StateActions} actions
 * @param {Palette} palette
 */
export function banner(connection, machine, lastUpdate, actions, palette) {
  const { icon, tint, short, actions: buttons } = notice(connection, machine, actions);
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
