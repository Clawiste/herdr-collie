import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { jumping, opening, starting, stopping } from "../core/actions.js";
import { ago } from "../core/age.js";
import { cut, firstFit, fitting, rowWidth, widthOf } from "../core/layout.js";
import { badge, inside, progress, quiet, waiting, who } from "../core/sections.js";
import { failuresOf, toRun } from "../state/reducer.js";
import { choiceButton, primaryButton, secondaryButton } from "./buttons.js";
import { cutText, progressBar, shortText, toneColor } from "./drawing.js";
import { runningCount } from "./frame.js";

/** @typedef {import("../core/actions.js").Subject} Subject */
/** @typedef {import("../core/layout.js").Layout} Layout */
/** @typedef {import("./palette.js").Palette} Palette */
/** @typedef {import("gpui-kit").Element} Element */

/**
 * @typedef {import("./frame.js").FrameActions & {
 *   run: import("./buttons.js").Press,
 *   slim: import("./buttons.js").Press,
 * }} HeaderActions
 *   `run` does what `r` does. `slim` has no key.
 */

/** @typedef {{ id: string, icon: string, words: string, look: "primary" | "plain" | "dim", press: import("./buttons.js").Press }} HeaderButton */
/** @typedef {{ text: string, color: import("gpui-kit").Color }} Fact */

const PADDING = 14;
const GAP = 10;
const NAME_SIZE = 16;
const FACT = { size: 13, gap: GAP };
/** Of the buttons: `box` is what one takes beside its text. */
const BUTTON = { size: 12, box: 20, gap: 6 };
const BAR = 72;
/** How much of its name a run keeps before the buttons lose their words. */
const LEAST_NAME = 160;
/** The room for the name of the machine that the panel is on. */
const MOST_MACHINE = 90;

/**
 * @param {Subject} subject
 * @param {{ machine: string | null, away: string | null, terminals: ReadonlySet<string>, start: ReturnType<typeof toRun>, failed: number, connected: boolean }} shown
 *   `machine`: where it runs. `start`: what the first button starts. `failed`: how many tests `F` would start again.
 *   `connected`: without a connection collie's program can still start a target, but nothing can be asked over the connection.
 *   `away`: the machine while it cannot be reached, so that nothing starts there either.
 * @param {HeaderActions} actions
 * @returns {HeaderButton[]}
 */
function buttonsOf(subject, { machine, away, terminals, start, failed, connected }, actions) {
  /** @param {string} keystroke */
  const press = (keystroke) => (/** @type {import("gpui-kit").Context} */ cx) => {
    actions.key(keystroke, cx);
  };
  const open = opening(subject, machine);
  /** @type {HeaderButton[]} */
  const buttons = [];
  if (start !== null) {
    const { kind, verb, label, only } = start;
    const canStart = starting(subject, only, { away }).ok;
    const plain = canStart ? "plain" : "dim";
    const isAgain = verb === "Restart" || kind === "row";
    const sign = isAgain ? "\u21bb" : "\u25b6";
    buttons.push({
      id: "collie-run-target",
      icon: kind === "marked" ? `${sign} ${String(only.length)}` : sign,
      words: `${sign} ${label}`,
      look: isAgain || !canStart ? plain : "primary",
      press: actions.run,
    });
    if (failed > 0) {
      buttons.push({ id: "collie-run-failed", icon: "\u21bb \u2717", words: "\u21bb Failed", look: plain, press: press("shift-f") });
    }
  }
  if (stopping(subject).ok) {
    buttons.push({ id: "collie-stop", icon: "\u25a0", words: "\u25a0 Stop", look: connected ? "plain" : "dim", press: press("s") });
  }
  if (open.ok) {
    const words = open.value.kind === "simulator" ? "\u2197 Open simulator" : `\u2197 Open :${String(open.value.port)}`;
    buttons.push({ id: "collie-open", icon: "\u2197", words, look: "plain", press: press("o") });
  } else if (machine !== null && subject.live?.simulator?.udid !== undefined) {
    buttons.push({ id: "collie-open", icon: "\u2197", words: `\u2197 Simulator is on ${machine}`, look: "dim", press: press("o") });
  }
  if (subject.run !== null) {
    const look = jumping(subject, machine, terminals).ok ? "plain" : "dim";
    buttons.push(
      { id: "collie-terminal", icon: "\u2192", words: "\u2192 Terminal", look, press: press("a") },
      { id: "collie-mark", icon: "\u2691", words: "\u2691 Mark", look: "plain", press: press("m") },
    );
  }
  return buttons;
}

/**
 * @param {readonly HeaderButton[]} buttons
 * @param {"icon" | "words"} label
 * @param {Palette} palette
 */
function drawButtons(buttons, label, palette) {
  return h_flex()
    .flex_none()
    .gap(BUTTON.gap)
    .children(
      buttons.map((each) => {
        const make = each.look === "primary" ? primaryButton : secondaryButton;
        const button = make(each.id, each[label], palette, each.press).opacity(each.look === "dim" ? 0.5 : 1);
        return label === "words" ? button : button.tooltip(each.words.slice(2));
      }),
    );
}

/**
 * Where the target runs next.
 *
 * @param {import("../core/sims.js").SimBar} bar
 * @param {{ room: number, isNarrow: boolean, connected: boolean }} place
 * @param {HeaderActions} actions
 * @param {Palette} palette
 */
function simLine(bar, { room, isNarrow, connected }, actions, palette) {
  const line = h_flex().w_full().items_center().gap(BUTTON.gap).text_size(BUTTON.size).overflow_hidden();
  /** @param {string} text @param {number} left  The room for it. */
  const note = (text, left) => cutText("collie-sim-note", text, BUTTON.size, left).flex_1().min_w(0);
  /** @param {string} label  Of the list before a note. */
  const beside = (label) => room - rowWidth([`${label} \u25be`], BUTTON) - BUTTON.gap;
  /**
   * @param {string} id
   * @param {string} label
   * @param {string} keystroke
   */
  const list = (id, label, keystroke) =>
    secondaryButton(id, `${label} \u25be`, palette, (cx) => {
      actions.key(keystroke, cx);
    });
  const title = isNarrow ? [] : ["Simulator"];
  switch (bar.kind) {
    case "loading":
      return line.child(note("loading simulators\u2026", room));
    case "failed":
      return line.child(note(bar.error, room).text_color(palette.blocked));
    case "none": {
      const choose = isNarrow ? "Choose" : "Choose a device";
      return line
        .children(bar.choosable ? [list("collie-runtime", choose, "i")] : [])
        .child(note("no iOS runtimes installed", bar.choosable ? beside(choose) : room));
    }
    case "physical": {
      const name = cut(bar.name, BUTTON.size, room * 0.6);
      const runtimes = list("collie-runtime", name, "i");
      const left = beside(name) - title.length * (widthOf(title.join(""), BUTTON.size) + BUTTON.gap);
      return line
        .children(title)
        .child(name === bar.name ? runtimes : runtimes.tooltip(bar.name))
        .child(note([bar.facts, ...bar.notes].filter((part) => part !== "").join(" \u00b7 "), left));
    }
    case "simulator": {
      const { runtime, installed, device, head, slim, notes } = bar;
      const version = runtime.replace("iOS ", "");
      const missing = installed ? "" : " (not installed)";
      const look = firstFit(
        [
          { title, runtime: `${runtime}${missing}`, head: head ? "Head on" : "Head off", slim: slim.label },
          { title: [], runtime: version, head: "Head", slim: "Slim" },
        ],
        (words) =>
          !isNarrow &&
          rowWidth([`${words.runtime} \u25be`, `${device} \u25be`, words.head, words.slim], BUTTON) +
            widthOf(title.join(""), BUTTON.size) <=
            room,
      );
      const rest = room - rowWidth([`${look.runtime} \u25be`, " \u25be", look.head, look.slim], BUTTON);
      const dim = connected ? 1 : 0.5;
      const runtimes = list("collie-runtime", look.runtime, "i");
      const name = cut(device, BUTTON.size, rest);
      const devices = list("collie-device", name, "d");
      const left = rest - widthOf(name, BUTTON.size) - look.title.length * (widthOf(title.join(""), BUTTON.size) + BUTTON.gap) - BUTTON.gap;
      const beyond = notes.length > 0 && (isNarrow || widthOf(notes.join(" \u00b7 "), BUTTON.size) > left) ? notes : [];
      return line
        .children(look.title)
        .child(installed ? runtimes : runtimes.text_color(palette.blocked).tooltip("not installed"))
        .child(name === device && beyond.length === 0 ? devices : devices.tooltip([device, ...beyond].join(" \u00b7 ")))
        .child(
          choiceButton("collie-head", look.head, { on: head, color: palette.foreground }, palette, (cx) => {
            actions.key("h", cx);
          }).opacity(dim),
        )
        .child(choiceButton("collie-slim", look.slim, { on: slim.on, color: palette.foreground }, palette, actions.slim).opacity(dim))
        .children(notes.length === 0 || isNarrow ? [] : [note(notes.join(" \u00b7 "), left)]);
    }
  }
}

/**
 * What is said of a run in one line, the most important first.
 *
 * @param {import("../core/protocol.js").Process} run
 * @param {import("../core/snapshot.js").Snapshot} snapshot
 * @param {number} now
 * @param {Palette} palette
 * @returns {{ state: Fact, share: number | null, more: Fact[], since: string, attention: Fact | null }}
 *   `attention` is what matters more than the state where there is room for one of them only.
 */
function factsOf(run, snapshot, now, palette) {
  const made = progress(run);
  const silent = quiet(run, now);
  const waits = run.ended_at === null ? waiting(run, snapshot) : null;
  const since = run.ended_at === null ? `up ${ago(now - run.since)}` : `took ${ago(run.ended_at - run.since)}`;
  const color = toneColor(run, palette);
  return {
    state: { text: badge(run), color },
    share: made?.share ?? null,
    more: [
      ...(made === null ? [] : [{ text: made.text, color: palette.muted }]),
      ...(silent === null ? [] : [{ text: silent, color: palette.working }]),
      { text: [...(run.scope === "build-only" ? ["build only"] : []), who(run), since].join(" \u00b7 "), color: palette.muted },
      ...(waits === null ? [] : [{ text: waits, color: palette.working }]),
    ],
    since,
    attention:
      (waits ?? silent) === null
        ? made === null
          ? null
          : { text: made.text, color }
        : { text: waits ?? silent ?? "", color: palette.working },
  };
}

/** @param {Fact[]} facts  @param {number} room */
function drawFacts(facts, room) {
  const whole = facts.map(({ text }) => text);
  const texts = fitting(whole, FACT, room);
  return facts.slice(0, texts.length).map(({ text, color }, index) => {
    const said = index === texts.length - 1 ? whole.slice(index).join(" \u00b7 ") : text;
    return shortText(`collie-fact-${String(index)}`, texts[index] ?? "", said)
      .flex_none()
      .text_color(color);
  });
}

/**
 * What the chosen run or target is, and what can be done with it.
 *
 * @param {Subject | null} subject  Null while nothing is chosen.
 * @param {{
 *   state: import("../state/reducer.js").PanelState,
 *   machine: string | null,
 *   snapshot: import("../core/snapshot.js").Snapshot,
 *   bar: import("../core/sims.js").SimBar | null,
 *   connected: boolean,
 *   now: number,
 * }} shown  `machine` is null for this computer, `bar` for what needs no simulator.
 * @param {Layout} layout
 * @param {HeaderActions} actions
 * @param {Palette} palette
 */
export function header(subject, { state, machine, snapshot, bar, connected, now }, layout, actions, palette) {
  const isNarrow = layout.kind === "narrow";
  const isBare = layout.chrome === "bare";
  const running = state.rows.filter(({ kind }) => kind === "run").length;
  const hasCount = layout.kind === "wide" && layout.sidebar === null;
  const at = machine === null || palette.docked ? "" : cut(machine, FACT.size, MOST_MACHINE);
  const menu = [
    ...(hasCount ? [runningCount("collie-running", running, actions, palette)] : []),
    ...(at === ""
      ? []
      : [
          shortText("collie-machine", at, machine ?? "")
            .flex_none()
            .text_color(palette.dim),
        ]),
  ];
  const menuWidth =
    (hasCount ? widthOf(`\u27f3 ${String(running)} running  `, FACT.size) + GAP : 0) + (at === "" ? 0 : widthOf(at, FACT.size) + GAP);
  const box = v_flex()
    .flex_none()
    .w_full()
    .gap(isNarrow ? 6 : 8)
    .px(PADDING)
    .py(isBare ? 7 : isNarrow ? 9 : 12)
    .border_b(1)
    .border_color(palette.border)
    .text_size(FACT.size)
    .line_height("18px")
    .text_color(palette.muted);
  const line = () => h_flex().w_full().items_center().gap(GAP).overflow_hidden();
  const nameSize = palette.docked ? 13 : NAME_SIZE;
  const pinned = subject?.target?.pinned;
  const star = pinned === undefined ? [] : [pinned ? "\u2605" : "\u2606"];
  /** @param {string} text */
  const nameButton = (text) =>
    secondaryButton(
      "collie-name",
      h_flex()
        .min_w(0)
        .gap(BUTTON.gap)
        .items_center()
        .children(
          star.map((mark) =>
            div()
              .flex_none()
              .text_size(nameSize)
              .text_color(pinned === true ? palette.working : palette.muted)
              .child(mark),
          ),
        )
        .child(
          div()
            .min_w(0)
            .truncate()
            .text_size(nameSize)
            .font_weight(palette.docked ? 500 : 650)
            .child(text),
        )
        .child(div().flex_none().text_color(palette.muted).child("\u25be")),
      palette,
      (cx) => {
        actions.frame("targets", cx);
      },
    )
      .flex_shrink(1)
      .min_w(0)
      .tooltip("Choose a target (1)");
  if (subject === null) {
    return box.child(line().children(menu).child(nameButton("choose a target")).child("not running"));
  }
  const { dir, run, live } = subject;
  const room = layout.room - 2 * PADDING;
  const isLost = run?.ended_at === null && live === null;
  const facts = run === null || isLost ? null : factsOf(run, snapshot, now, palette);
  const place = inside(state.place.root, dir) ? [] : [{ text: dir, color: palette.dim }];
  /** @type {Fact} */
  const idle = { text: "not running", color: palette.muted };
  const name = nameButton(subject.name);
  const buttons = buttonsOf(
    subject,
    {
      machine,
      away: state.away,
      terminals: state.terminals,
      start: toRun(state),
      failed: failuresOf(state).length,
      connected,
    },
    actions,
  );
  const width = {
    icon: rowWidth(
      buttons.map(({ icon }) => icon),
      BUTTON,
    ),
    words: rowWidth(
      buttons.map(({ words }) => words),
      BUTTON,
    ),
  };
  const sim = bar === null || isBare ? [] : [simLine(bar, { room, isNarrow, connected }, actions, palette)];
  if (isNarrow && !isBare) {
    const said = facts?.attention ?? facts?.state ?? idle;
    const left = room - width.icon - GAP;
    const where = place.map(({ text }) => text);
    const whole = (facts === null || run === null ? where : [who(run), facts.since, ...where]).join(" \u00b7 ");
    const since =
      facts === null || run === null
        ? whole
        : firstFit([whole, `${who(run)} \u00b7 ${facts.since}`, facts.since, ""], (text) => widthOf(text, FACT.size) <= left);
    return box
      .child(
        line()
          .children(menu)
          .child(name)
          .child(
            cutText("collie-fact-0", said.text, FACT.size, (room - menuWidth) / 2)
              .flex_none()
              .text_color(said.color),
          ),
      )
      .child(
        line()
          .child(
            shortText("collie-fact-1", cut(since, FACT.size, left), whole)
              .flex_1()
              .min_w(0),
          )
          .child(drawButtons(buttons, "icon", palette)),
      )
      .children(sim);
  }
  const all = [...(facts === null ? [idle] : [facts.state, ...facts.more]), ...place];
  const barOf = facts?.share === null || facts?.share === undefined ? [] : [progressBar(facts.share, palette)];
  const barWidth = barOf.length * (BAR + GAP);
  const nameWidth =
    star.reduce((sum, mark) => sum + widthOf(mark, nameSize) + BUTTON.gap, 0) +
    widthOf(subject.name, nameSize) +
    rowWidth(["\u25be"], BUTTON) +
    BUTTON.gap;
  const factsWidth =
    barWidth +
    rowWidth(
      all.map(({ text }) => text),
      { ...FACT, box: 0 },
    );
  /** @param {number} left */
  const said = (left) => {
    const [first, ...rest] = drawFacts(all, left - barWidth);
    return [...(first === undefined ? [] : [first]), ...barOf, ...rest];
  };
  if (!isBare && menuWidth + nameWidth + GAP + factsWidth + GAP + width.words <= room) {
    return box
      .child(
        line()
          .children(menu)
          .child(name)
          .children(said(room))
          .child(div().flex_1())
          .child(drawButtons(buttons, "words", palette)),
      )
      .children(sim);
  }
  const label = menuWidth + Math.min(nameWidth, LEAST_NAME) + GAP + width.words <= room ? "words" : "icon";
  const top = line()
    .children(menu)
    .child(name)
    .child(div().flex_1())
    .child(drawButtons(buttons, label, palette));
  return isBare
    ? box.child(top)
    : box
        .child(top)
        .child(line().children(said(room)))
        .children(sim);
}
