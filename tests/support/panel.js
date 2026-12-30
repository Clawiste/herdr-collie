import { searchHint } from "../../mods/collie/core/layout.js";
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
    pointed: nothing,
    level: nothing,
    source: nothing,
    open: nothing,
    clear: nothing,
    toEnd: nothing,
  },
  problems: { press: nothing, resized: nothing },
  drag: { press: nothing, move: nothing, release: nothing },
  columns: { flip: nothing, close: nothing },
  tell: nothing,
  lookAgain: nothing,
  resized: nothing,
  header: { key: nothing, frame: nothing, run: nothing, slim: nothing },
  sheet: { key: nothing, pick: nothing, close: nothing },
};

/**
 * What collie said, and the panel's state after it.
 *
 * @param {import("../../mods/collie/core/protocol.js").Process[]} runs
 * @param {Partial<import("../../mods/collie/core/snapshot.js").Snapshot>} others
 * @param {Partial<{ targets: import("../../mods/collie/core/protocol.js").Target[], history: import("../../mods/collie/core/protocol.js").Process[], sims: import("../../mods/collie/core/protocol.js").Simulators, problems: import("../../mods/collie/flows/reads.js").FolderReads["problems"] }>} read
 */
export function knowing(runs, others = {}, read = {}) {
  const snapshot = { processes: new Map(runs.map((run) => [run.id, run])), leases: [], queue: [], builds: null, ...others };
  const { processes, leases } = snapshot;
  const empty = initialState(
    { folder: "/code/app", root: "/code/app", repo: "/code/app/.git" },
    0,
    ["time", "level", "source"],
    true,
    null,
  );
  const said = reduce(empty, { kind: "processes", processes, leases, terminals: new Set(), completeAt: AT }).state;
  /** @type {import("../../mods/collie/flows/reads.js").FolderReads} */
  const reads = {
    targets: { kind: "ready", value: read.targets ?? [] },
    history: { kind: "ready", value: read.history ?? [] },
    sims: { kind: "ready", value: read.sims ?? { runtimes: [], physical: [] } },
    problems: read.problems ?? { kind: "idle" },
  };
  return { known: { snapshot, cursor: "c1", at: AT }, state: reduce(said, { kind: "reads", reads }).state };
}

/** @param {Partial<Shown>} shown  Live and knowing nothing where it says nothing. */
export function drawPanel({ dock = null, ...shown }) {
  const list = () => /** @type {import("gpui-base").VirtualListScrollHandle} */ (/** @type {unknown} */ (new Scroll()));
  const box = () => /** @type {import("gpui-base").ScrollHandle} */ (/** @type {unknown} */ (new Scroll()));
  return drawn(
    screen(
      {
        connection: { kind: "live", lastMessageAt: AT },
        machine: null,
        outdated: false,
        known: null,
        state: null,
        log: null,
        listView: { offset: 0, height: 0 },
        page: 10,
        below: 0,
        hovered: null,
        selection: null,
        width: 0,
        height: 0,
        helpLine: 0,
        cells: { width: 0, character: 0 },
        now: AT,
        dock,
        ...shown,
      },
      ACTIONS,
      {
        list: box(),
        log: list(),
        report: list(),
        problems: list(),
        tabs: { history: list(), dibs: list() },
        sims: box(),
        help: box(),
      },
      {
        filter: InputState.new({ placeholder: "level=warn text" }),
        search: InputState.new({ placeholder: searchHint(shown.width ?? 0) }),
        target: InputState.new({ placeholder: "Type to search" }),
        device: InputState.new({ placeholder: "type to filter" }),
      },
      paletteOf(THEME, dock !== null),
      "JetBrains Mono",
    ),
  );
}
