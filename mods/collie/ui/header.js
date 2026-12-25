import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { jumping, opening, starting, stopping } from "../core/actions.js";
import { ago } from "../core/age.js";
import { badge, inside, progress, quiet, waiting, who } from "../core/sections.js";
import { markedIn } from "../core/test-tree.js";
import { failuresOf } from "../state/reducer.js";
import { choiceButton, primaryButton, secondaryButton } from "./buttons.js";
import { progressBar, toneColor } from "./drawing.js";

/** @typedef {import("../core/actions.js").Subject} Subject */
/** @typedef {import("./palette.js").Palette} Palette */

/**
 * @typedef {object} HeaderActions
 * @property {(keystroke: string, cx: import("gpui-kit").Context) => void} key  Each button does what its key does.
 * @property {import("./buttons.js").Press} run  Runs the target or its marked tests, wherever the keys are; `r` may run a single test.
 * @property {import("./buttons.js").Press} slim  It has no key.
 */

/**
 * @param {Subject} subject
 * @param {{ terminals: ReadonlySet<string>, marked: readonly string[], failed: number }} shown
 *   `marked`: what is marked of the subject's tests. `failed`: how many tests of its run could run again.
 * @param {HeaderActions} actions
 * @param {Palette} palette
 */
function buttons(subject, { terminals, marked, failed }, actions, palette) {
  /** @param {string} keystroke */
  const press = (keystroke) => (/** @type {import("gpui-kit").Context} */ cx) => {
    actions.key(keystroke, cx);
  };
  const start = starting(subject, marked);
  const open = opening(subject);
  return [
    ...(!start.ok
      ? []
      : marked.length > 0
        ? [primaryButton("collie-run-target", `\u25b6 Run ${String(marked.length)} marked`, palette, actions.run)]
        : start.value.verb === "Restart"
          ? [secondaryButton("collie-run-target", "\u21bb Restart", palette, actions.run)]
          : [primaryButton("collie-run-target", `\u25b6 ${start.value.verb}`, palette, actions.run)]),
    ...(start.ok && failed > 0 ? [secondaryButton("collie-run-failed", "\u21bb Failed", palette, press("shift-f"))] : []),
    ...(stopping(subject).ok ? [secondaryButton("collie-stop", "\u25a0 Stop", palette, press("s"))] : []),
    ...(open.ok
      ? [
          secondaryButton(
            "collie-open",
            open.value.kind === "port" ? `\u2197 Open :${String(open.value.port)}` : "\u2197 Open simulator",
            palette,
            press("o"),
          ),
        ]
      : []),
    ...(subject.run === null
      ? []
      : [
          secondaryButton("collie-terminal", "\u2192 Terminal", palette, press("a")).opacity(jumping(subject, terminals).ok ? 1 : 0.5),
          secondaryButton("collie-mark", "\u2691 Mark", palette, press("m")),
        ]),
  ];
}

/**
 * Where the target runs next.
 *
 * @param {import("../core/sims.js").SimBar} bar
 * @param {HeaderActions} actions
 * @param {Palette} palette
 */
function simLine(bar, actions, palette) {
  const line = h_flex().w_full().flex_wrap().items_center().gap(8).text_size(12).child("Simulator");
  /**
   * @param {string} id
   * @param {string} label
   * @param {string} keystroke
   */
  const list = (id, label, keystroke) =>
    secondaryButton(id, `${label} \u25be`, palette, (cx) => {
      actions.key(keystroke, cx);
    });
  switch (bar.kind) {
    case "loading":
      return line.child("loading simulators\u2026");
    case "failed":
      return line.child(div().text_color(palette.blocked).child(bar.error));
    case "none":
      return line.child("no iOS runtimes installed").children(bar.choosable ? [list("collie-runtime", "Choose a device", "i")] : []);
    case "physical":
      return line.child(list("collie-runtime", bar.name, "i")).child([bar.facts, ...bar.notes].join(" \u00b7 "));
    case "simulator":
      return line
        .child(
          bar.installed
            ? list("collie-runtime", bar.runtime, "i")
            : list("collie-runtime", `${bar.runtime} (not installed)`, "i").text_color(palette.blocked),
        )
        .child(list("collie-device", bar.device, "d"))
        .child(
          choiceButton("collie-head", bar.head ? "Head on" : "Head off", { on: bar.head, color: palette.foreground }, palette, (cx) => {
            actions.key("h", cx);
          }),
        )
        .child(choiceButton("collie-slim", bar.slim.label, { on: bar.slim.on, color: palette.foreground }, palette, actions.slim))
        .children(bar.notes.length === 0 ? [] : [div().child(bar.notes.join(" \u00b7 "))]);
  }
}

/**
 * @param {import("../core/protocol.js").Process} run
 * @param {import("../core/snapshot.js").Snapshot} snapshot
 * @param {number} now
 * @param {Palette} palette
 */
function facts(run, snapshot, now, palette) {
  const made = progress(run);
  const silent = quiet(run, now);
  const waits = run.ended_at === null ? waiting(run, snapshot) : null;
  const words = [
    ...(run.scope === "build-only" ? ["build only"] : []),
    who(run),
    run.ended_at === null ? `up ${ago(now - run.since)}` : `took ${ago(run.ended_at - run.since)}`,
  ];
  return [
    div().text_color(toneColor(run, palette)).child(badge(run)),
    ...(made?.share === null || made?.share === undefined ? [] : [progressBar(made.share, palette)]),
    ...(made === null ? [] : [div().child(made.text)]),
    ...(silent === null ? [] : [div().text_color(palette.working).child(silent)]),
    div().child(words.join(" \u00b7 ")),
    ...(waits === null ? [] : [div().text_color(palette.working).child(waits)]),
  ];
}

/**
 * What the chosen run or target is, and what can be done with it.
 *
 * @param {Subject} subject
 * @param {{
 *   state: import("../state/reducer.js").PanelState,
 *   snapshot: import("../core/snapshot.js").Snapshot,
 *   bar: import("../core/sims.js").SimBar | null,
 *   now: number,
 * }} shown  `bar` is null for what needs no simulator.
 * @param {HeaderActions} actions
 * @param {Palette} palette
 */
export function header(subject, { state, snapshot, bar, now }, actions, palette) {
  const { name, dir, run, live } = subject;
  const lost = run?.ended_at === null && live === null;
  const first = h_flex()
    .w_full()
    .flex_wrap()
    .items_center()
    .gap(10)
    .child(div().text_size(16).font_weight(650).text_color(palette.foreground).child(name))
    .children(run === null || lost ? [div().child("not running")] : facts(run, snapshot, now, palette))
    .children(inside(state.place.root, dir) ? [] : [div().text_color(palette.dim).child(dir)])
    .child(
      h_flex()
        .flex_grow(1)
        .justify_end()
        .gap(10)
        .children(
          buttons(
            subject,
            { terminals: state.terminals, marked: markedIn(state.marks, subject), failed: failuresOf(state).length },
            actions,
            palette,
          ),
        ),
    );
  return v_flex()
    .flex_none()
    .w_full()
    .gap(8)
    .px(14)
    .py(12)
    .border_b(1)
    .border_color(palette.border)
    .text_size(13)
    .line_height("18px")
    .text_color(palette.muted)
    .child(first)
    .children(bar === null ? [] : [simLine(bar, actions, palette)]);
}
