import { choicesIn, withChoice } from "../core/errand.js";

/** @typedef {import("../core/errand.js").Choice} Choice */

/**
 * What the others see of a panel. `drawn` turns true with its first drawing; `undrawnSince` is null once it was drawn after `wake`.
 *
 * @typedef {{ machine: string | null, docked: boolean, drawn: boolean, undrawnSince: number | null, wake: () => void, state: import("../state/reducer.js").PanelState | null }} UsedPanel
 */

const FRAME_MS = 20;
/**
 * A panel on screen draws within a frame or two; one in a background tab never does. Looks are counted, not time: on a busy machine both
 * the drawing and the looks come late.
 */
const LOOKS = 15;
/** A command reaches all panels at the same moment, so what asks later than this asks about another one. */
const JOIN_MS = 300;
/** Held arrow keys choose many targets in a row, and each write goes to disk and redraws every mod. */
const REST_MS = 1000;

/** @type {UsedPanel[]}  The one used last is the last. */
const panels = [];
/**
 * All panels that got the same command hold the same question, so the first answer counts for each of them, however late it wakes and
 * whatever was drawn since.
 *
 * @type {{ at: number, answer: { panel: UsedPanel | null } | null } | null}
 */
let question = null;
/** @type {Map<string, Choice>}  Not saved yet. */
const unsaved = new Map();
let chosenAt = 0;

/** @param {UsedPanel} panel */
export function leave(panel) {
  const index = panels.indexOf(panel);
  if (index !== -1) {
    panels.splice(index, 1);
  }
}

/** @param {UsedPanel} panel  Opened, or used with the mouse or the keyboard. */
export function use(panel) {
  if (panels.at(-1) !== panel) {
    leave(panel);
    panels.push(panel);
  }
}

/** @param {UsedPanel | undefined} panel */
function isOnScreen(panel) {
  return panel?.drawn === true && panel.undrawnSince === null;
}

/**
 * Of the panels on screen, the one that the person used last. No flag says which ones are, so they are asked to draw.
 *
 * @param {Pick<import("./host.js").FlowHost, "now" | "sleep">} host
 * @returns {Promise<UsedPanel | null>}
 */
export async function lastUsed(host) {
  if (panels.length === 0) {
    return null;
  }
  if (question === null || Math.abs(host.now() - question.at) >= JOIN_MS) {
    question = { at: host.now(), answer: null };
    for (const panel of panels) {
      panel.wake();
    }
  }
  const joined = question;
  for (let looks = 0; joined.answer === null && looks < LOOKS; looks += 1) {
    await host.sleep(FRAME_MS);
    if (isOnScreen(panels.at(-1))) {
      break;
    }
  }
  joined.answer ??= { panel: [...panels].reverse().find(isOnScreen) ?? null };
  return joined.answer.panel;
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
  unsaved.clear();
  if (choices !== stored) {
    store.write(choices);
  }
}
