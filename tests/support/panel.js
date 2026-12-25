import { initialState, reduce } from "../../mods/collie/state/reducer.js";
import { paletteOf } from "../../mods/collie/ui/palette.js";
import { screen } from "../../mods/collie/ui/screen.js";
import { InputState } from "gpui-base";
import { drawn, Scroll } from "./kit.js";
import { THEME } from "./samples.js";

/** @typedef {Parameters<typeof screen>[0]} Shown */

/** When the panel is drawn, and when collie last spoke. */
export const AT = new Date(2026, 0, 2, 14, 2, 11).getTime();

const nothing = () => undefined;
const ACTIONS = {
  tryNow: nothing,
  open: nothing,
  copy: nothing,
  choose: nothing,
  scrolled: nothing,
  log: {
    press: nothing,
    scrolled: nothing,
    resized: nothing,
    measured: nothing,
    level: nothing,
    source: nothing,
    open: nothing,
    clear: nothing,
    mark: nothing,
    toEnd: nothing,
  },
  columns: { flip: nothing, close: nothing },
};

/**
 * What collie said, and the panel's state after it.
 *
 * @param {import("../../mods/collie/core/protocol.js").Process[]} runs
 * @param {Partial<import("../../mods/collie/core/snapshot.js").Snapshot>} others
 */
export function knowing(runs, others = {}) {
  const processes = new Map(runs.map((run) => [run.id, run]));
  return {
    known: { snapshot: { processes, leases: [], queue: [], builds: null, ...others }, cursor: "c1", at: AT },
    state: reduce(initialState({ root: "/code/app", repo: "/code/app/.git" }, 0, ["time", "level", "source"]), {
      kind: "processes",
      processes,
      completeAt: AT,
    }).state,
  };
}

/** @param {Partial<Shown>} shown  Live and knowing nothing where it says nothing. */
export function drawPanel(shown) {
  const list = /** @type {import("gpui-base").ScrollHandle} */ (/** @type {unknown} */ (new Scroll()));
  const log = /** @type {import("gpui-base").VirtualListScrollHandle} */ (/** @type {unknown} */ (new Scroll()));
  return drawn(
    screen(
      {
        connection: { kind: "live", lastMessageAt: AT },
        known: null,
        state: null,
        log: null,
        listView: { offset: 0, height: 0 },
        below: 0,
        now: AT,
        ...shown,
      },
      ACTIONS,
      { list, log },
      { filter: InputState.new({ placeholder: "level=warn text" }), search: InputState.new({ placeholder: "" }) },
      paletteOf(THEME),
      "JetBrains Mono",
    ),
  );
}
