import {
  closeOverlay,
  exec,
  focused,
  keys as bindings,
  layout,
  notify,
  openOverlay,
  panes,
  props,
  readTextFile,
  run,
  setShared,
  shared,
  spaces,
  terminals,
  watchFolder,
  window,
} from "herdr";
import { connect } from "net";
import { dockColumn, isDockOpen, locationOf } from "./core/dock.js";
import { errandIn } from "./core/errand.js";
import { fail, ok } from "./core/result.js";

/** Under this name every mod sees the targets last chosen. */
const CHOICES_KEY = "collie.targets";
/** Those of the question and the list themselves: a dialog that is wider would show them off its middle. */
const ASK_WIDTH = 440;
const PICK_WIDTH = 400;
const EXEC_TIMEOUT_MS = 30_000;
const CHARACTERS_AT_ONCE = 8192;

/** @type {Set<import("net").Socket>} */
const sockets = new Set();

// Only what is on globalThis outlives a reload of the mod.
const kept = /** @type {{ collieSockets?: Set<import("net").Socket>, collieKeys?: Keys }} */ (globalThis);

/**
 * What a reload must not forget of the keys that work anywhere. Herdr opens each copy again with what it was opened for, and a run that
 * was started must not be started a second time.
 *
 * @typedef {{ begun: Map<string, string | null>, pressed: Map<string, number> }} Keys
 *   `begun`: each unseen copy by its overlay, with the start or stop that collie was already asked for. `pressed`: when each key was
 *   last pressed.
 */
export const keys = (kept.collieKeys ??= { begun: new Map(), pressed: new Map() });

/**
 * Herdr 0.1.21 lets the tasks of the build that it loaded first run on after a reload. Two builds would close each other's
 * connections for ever, so the older one waits here for good.
 *
 * @returns {Promise<void>}
 */
async function haltIfReplaced() {
  if (kept.collieSockets !== sockets) {
    await new Promise(() => undefined);
  }
}

/**
 * @param {string} key
 * @returns {string | null}  What `save` kept under that name, also before a restart.
 */
export function load(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * @param {string} key
 * @param {string} value
 * @returns {import("./core/result.js").Result<null, string>}
 */
export function save(key, value) {
  try {
    localStorage.setItem(key, value);
    return ok(null);
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
}

/**
 * @param {ReadonlySet<string>} last
 * @returns {ReadonlySet<string>}  Those the app has now; `last` itself when they are the same.
 */
export function terminalNames(last) {
  const names = terminals().map(({ address }) => String(address));
  return names.length === last.size && names.every((name) => last.has(name)) ? last : new Set(names);
}

/**
 * The targets last chosen, by folder. Not in `localStorage`: each copy of a mod has its own there, and a copy that a global key opens
 * must see what a panel chose.
 *
 * @type {import("./flows/used.js").ChoiceStore}
 */
export const choiceStore = {
  read: () => shared(CHOICES_KEY),
  write: (choices) => {
    setShared(CHOICES_KEY, choices);
  },
};

/** What opens a copy that nobody sees: as a window it leaves the keyboard where it is. */
const UNSEEN = /** @type {const} */ ({ kind: "window", width: 1, height: 1, at: { x: 0, y: 0 } });

/** @param {import("./core/errand.js").Errand} errand */
export function openErrand(errand) {
  const width = errand.does === "ask" ? ASK_WIDTH : errand.does === "pick" ? PICK_WIDTH : null;
  openOverlay({ mod: "collie", props: errand, frame: "none", ...(width === null ? UNSEEN : { kind: "dialog", width }) });
}

/** @param {{ title: string, body?: string, level: "info" | "success" | "warning" | "error" }} message */
export function tell(message) {
  notify(message);
}

/** @returns {{ id: string, close: () => void } | null}  The overlay this copy is in. `close` also works from code that runs later. */
export function ownOverlay() {
  /** @type {unknown} */
  const given = props();
  if (typeof given !== "object" || given === null || !("overlay" in given) || typeof given.overlay !== "string") {
    return null;
  }
  const { overlay } = given;
  return {
    id: overlay,
    close: () => {
      closeOverlay(overlay);
    },
  };
}

/**
 * The panels in the tab on show. Herdr tells no panel which of them it is.
 *
 * @returns {readonly { pane: string, focused: boolean }[]}
 */
export function panelPanes() {
  const tab = focused()?.tab;
  return panes().filter((pane) => pane.mod === "collie" && pane.tab === tab);
}

/** @param {string} pane */
export function closePane(pane) {
  run("pane.close", { pane });
}

/** @returns {string | null}  The person's key for closing Herdr's focused pane; null when they have none. */
export function closePaneKey() {
  return bindings().find(({ section, action }) => section === "global" && action === "pane.close")?.keys ?? null;
}

/** @returns {boolean}  Whether this copy is a block of the layout beside Herdr's Files and Changes, and so in no pane. */
export function isDocked() {
  /** @type {unknown} */
  const given = props();
  return typeof given === "object" && given !== null && "bare" in given && given.bare === true;
}

/** @returns {import("./core/dock.js").Location | null}  Where the focused pane is; null when nothing there has a folder. */
export function location() {
  return locationOf(spaces(), focused(), panes());
}

/** Whether the layout shows the docked panel. False too while its column shows another block. */
export function isDockShown() {
  return isDockOpen(/** @type {import("./core/dock.js").LayoutPart} */ (layout()));
}

/** @returns {boolean}  Whether the column of the docked panel could be hidden, as the buttons over it do. */
export function hideDock() {
  const id = dockColumn(/** @type {import("./core/dock.js").LayoutPart} */ (layout()));
  if (id !== null) {
    run("layout.hide", { id });
  }
  return id !== null;
}

/** @returns {import("./core/errand.js").Errand | null}  What this copy was opened for; null for a panel. */
export function ownErrand() {
  return errandIn(props());
}

/** @param {string} terminal */
export function focusTerminal(terminal) {
  run("pane.focus", { terminal });
}

/**
 * Runs a program in a split to the right.
 *
 * @param {string[]} argv
 * @param {string} folder
 */
export function openTerminal(argv, folder) {
  run("terminal.open", { argv, folder, place: "right" });
}

/**
 * The one adapter over the app, so everything else can be tested without it.
 */
export class Host {
  /** @param {import("gpui-kit").AsyncContext} cx  Of the task that uses this host: it does not outlive it. */
  constructor(cx) {
    /** @type {import("./flows/host.js").FlowHost["sleep"]} */
    this.sleep = async (ms) => {
      await cx.sleep(ms);
      await haltIfReplaced();
    };
  }

  /** Takes over from the build before a reload, whose sockets Herdr leaves open. */
  takeOver() {
    if (kept.collieSockets !== sockets) {
      kept.collieSockets?.forEach((socket) => {
        socket.close();
      });
      kept.collieSockets = sockets;
    }
  }

  /** @type {import("./flows/host.js").FlowHost["exec"]} */
  exec = async (program, args, { on, cwd, timeout = EXEC_TIMEOUT_MS }) => {
    await haltIfReplaced();
    const started = Date.now();
    try {
      const { code, stdout, stderr } = await exec(program, args, { on, timeout, ...(cwd === undefined ? {} : { cwd }) });
      return { kind: "exited", code, stdout, stderr };
    } catch (error) {
      return {
        kind: "not-run",
        // The app rejects with text only, so the time that passed tells a timeout from a program that never started.
        reason: Date.now() - started >= timeout ? "timeout" : "not-started",
        text: error instanceof Error ? error.message : String(error),
      };
    }
  };

  /** @type {import("./flows/host.js").FlowHost["connect"]} */
  connect = async (port) => {
    await haltIfReplaced();
    const socket = await connect("127.0.0.1", port);
    sockets.add(socket);
    if (kept.collieSockets !== sockets) {
      socket.close();
    }
    await haltIfReplaced();
    return {
      write: (text) => socket.write(text),
      read: async () => {
        const bytes = await socket.read();
        if (bytes === null) {
          return null;
        }
        let text = "";
        for (let start = 0; start < bytes.length; start += CHARACTERS_AT_ONCE) {
          text += String.fromCharCode(...bytes.subarray(start, start + CHARACTERS_AT_ONCE));
        }
        return text;
      },
      close: () => {
        sockets.delete(socket);
        socket.close();
      },
    };
  };

  /** @type {import("./flows/host.js").FlowHost["readFile"]} */
  readFile = async (path, on) => {
    try {
      return await readTextFile(path, { on });
    } catch {
      return null;
    }
  };

  /** @type {import("./flows/host.js").FlowHost["watchFolder"]} */
  watchFolder = (path) => watchFolder(path);

  now = () => Date.now();

  visible = () => window()?.visible === true;

  /** @returns {string | null}  The machine the panel was opened for, else the focused space's; null for this computer. */
  machine() {
    /** @type {unknown} */
    const given = props();
    if (typeof given === "object" && given !== null && "machine" in given) {
      return typeof given.machine === "string" ? given.machine : null;
    }
    const space = focused()?.space;
    return spaces().find(({ id }) => id === space)?.machine ?? null;
  }

  /** Heads the panel's pane with "Collie". A copy cannot tell which pane is its own, so every one without a name gets it. */
  namePanes() {
    for (const { mod, name, pane } of panes()) {
      if (mod === "collie" && name === null) {
        run("pane.rename", { pane, name: "Collie" });
      }
    }
  }

  /** @returns {string}  The folder the panel was opened for, else the focused one. */
  folder() {
    /** @type {unknown} */
    const given = props();
    if (typeof given === "object" && given !== null && "cwd" in given && typeof given.cwd === "string") {
      return given.cwd;
    }
    const at = focused();
    const space = spaces().find(({ id }) => id === at?.space);
    const beside = panes().find(({ tab, cwd }) => tab === at?.tab && cwd !== null);
    return at?.cwd ?? beside?.cwd ?? space?.folder ?? "";
  }
}
