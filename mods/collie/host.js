import { exec, focused, panes, props, readTextFile, run, spaces, terminals, watchFolder, window } from "herdr";
import { connect } from "net";
import { fail, ok } from "./core/result.js";

const EXEC_TIMEOUT_MS = 30_000;
const CHARACTERS_AT_ONCE = 8192;

/** @type {Set<import("net").Socket>} */
const sockets = new Set();

// Only what is on globalThis outlives a reload of the mod.
const kept = /** @type {{ collieSockets?: Set<import("net").Socket> }} */ (globalThis);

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

/** @param {string} terminal */
export function focusTerminal(terminal) {
  run("pane.focus", { terminal });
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
