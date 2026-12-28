import { choicesIn, withChoice } from "../core/errand.js";

/** @typedef {import("../core/errand.js").Choice} Choice */

/**
 * What the others see of a panel. `drawn` turns true with its first drawing; `undrawnSince` is null once it was drawn after `wake`.
 *
 * @typedef {{ machine: string | null, docked: boolean, drawn: boolean, undrawnSince: number | null, wake: () => void, state: import("../state/reducer.js").PanelState | null }} UsedPanel
 */

/**
 * The panel that the person used last, nothing when none is on screen, or that the window drew nothing in time. That answer goes to each
 * who asked, so `said` keeps them from telling the person more than once.
 *
 * @typedef {{ kind: "panel", panel: UsedPanel } | { kind: "none" } | { kind: "given-up", said: boolean }} LastUsed
 */

/** How long a window may draw nothing before it counts as hidden or stuck. A busy machine draws late too. */
export const UNDRAWN_MS = 5000;
const FRAME_MS = 20;
/**
 * How long the others get once something was drawn: a panel on screen draws within a frame or two, one in a background tab never does.
 * Looks are counted, not time: on a busy machine both the drawing and the looks come late.
 */
const LOOKS = 15;
/** A command reaches all panels at the same moment, so what asks later than this asks about another one. */
const JOIN_MS = 300;
/** Held arrow keys choose many targets in a row, and each write goes to disk and redraws every mod. */
const REST_MS = 1000;

/** @type {UsedPanel[]}  The one used last is the last. */
let panels = [];
/**
 * All panels that got the same command hold the same question, so the first answer counts for each of them, however late it wakes and
 * whatever was drawn since. `drew` holds the panels that were drawn after it was asked.
 *
 * @type {{ at: number, drew: Set<UsedPanel>, answer: LastUsed | null } | null}
 */
let question = null;
/** @type {Map<string, Choice>}  Not saved yet. */
const unsaved = new Map();
let chosenAt = 0;

/** @param {UsedPanel} panel */
export function leave(panel) {
  panels = panels.filter((each) => each !== panel);
}

/** @param {UsedPanel} panel  Opened, or used with the mouse or the keyboard. */
export function use(panel) {
  if (panels.at(-1) !== panel) {
    panels = [...panels.filter((each) => each !== panel), panel];
  }
}

/** @param {UsedPanel | undefined} panel */
function isOnScreen(panel) {
  return panel?.drawn === true && panel.undrawnSince === null;
}

/**
 * Of the panels on screen, the one that the person used last. No flag says which ones are, so they are asked to draw. Until the window
 * draws anything, nothing is known of them.
 *
 * @param {Pick<import("./host.js").FlowHost, "now" | "sleep">} host
 * @param {{ drawn: boolean }} [witness]  Something else on screen that was asked to draw. It tells a slow window from one without a panel.
 * @returns {Promise<LastUsed>}
 */
export async function lastUsed(host, witness) {
  if (panels.length === 0) {
    return { kind: "none" };
  }
  if (question === null || Math.abs(host.now() - question.at) >= JOIN_MS) {
    /** @type {NonNullable<typeof question>} */
    const asked = { at: host.now(), drew: new Set(), answer: null };
    for (const panel of panels) {
      panel.wake();
    }
    question = asked;
  }
  const joined = question;
  let looks = 0;
  await host.sleep(FRAME_MS);
  while (joined.answer === null) {
    for (const panel of panels.filter(isOnScreen)) {
      joined.drew.add(panel);
    }
    const hasDrawn = joined.drew.size > 0 || witness?.drawn === true;
    looks += hasDrawn ? 1 : 0;
    const panel = [...panels].reverse().find((each) => joined.drew.has(each));
    if (panel !== undefined && (panel === panels.at(-1) || looks === LOOKS)) {
      joined.answer = { kind: "panel", panel };
    } else if (looks === LOOKS) {
      joined.answer = { kind: "none" };
    } else if (!hasDrawn && Math.abs(host.now() - joined.at) >= UNDRAWN_MS) {
      joined.answer = { kind: "given-up", said: false };
    } else {
      await host.sleep(FRAME_MS);
    }
  }
  return joined.answer;
}

/** Whether another panel could have got the same command. */
export function isAlone() {
  return panels.length < 2;
}

/**
 * @typedef {{ read: () => unknown, write: (choices: readonly Choice[]) => void }} ChoiceStore  Survives a restart.
 */

/**
 * @param {Choice} choice
 * @param {number} now
 */
export function remember(choice, now) {
  unsaved.set(`${choice.machine ?? ""}:${choice.folder}`, choice);
  chosenAt = now;
}

/**
 * @param {ChoiceStore} store
 * @returns {readonly Choice[]}
 */
export function rememberedChoices(store) {
  return withUnsaved(choicesIn(store.read()));
}

/** @param {readonly Choice[]} stored */
function withUnsaved(stored) {
  return [...unsaved.values()].reduce(withChoice, stored);
}

/**
 * Writes what was chosen, once the person has rested on it.
 *
 * @param {ChoiceStore} store
 * @param {number} now
 */
export function saveChoices(store, now) {
  if (unsaved.size === 0 || now - chosenAt < REST_MS) {
    return;
  }
  const stored = choicesIn(store.read());
  const choices = withUnsaved(stored);
  if (choices !== stored) {
    store.write(choices);
  }
  unsaved.clear();
}
