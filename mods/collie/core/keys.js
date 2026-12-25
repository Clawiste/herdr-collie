/** @typedef {{ kind: "step", by: 1 | -1 } | { kind: "log", move: import("./log-rows.js").LogMove }} KeyAction */

/** @type {Record<string, KeyAction>} */
const KEYS = {
  j: { kind: "step", by: 1 },
  down: { kind: "step", by: 1 },
  k: { kind: "step", by: -1 },
  up: { kind: "step", by: -1 },
  g: { kind: "log", move: "start" },
  home: { kind: "log", move: "start" },
  "shift-g": { kind: "log", move: "end" },
  end: { kind: "log", move: "end" },
  pageup: { kind: "log", move: "page-up" },
  pagedown: { kind: "log", move: "page-down" },
};

/**
 * @param {string} keystroke  As the app spells a chord: "j", "shift-g".
 * @returns {KeyAction | null}
 */
export function keyAction(keystroke) {
  return Object.hasOwn(KEYS, keystroke) ? (KEYS[keystroke] ?? null) : null;
}
