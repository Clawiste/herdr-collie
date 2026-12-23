import { exec, focused, props, readTextFile, spaces, watchFolder, window } from "herdr";
import { connect } from "net";

const EXEC_TIMEOUT_MS = 30_000;
const CHARACTERS_AT_ONCE = 8192;

/** @type {Set<import("net").Socket>} */
const sockets = new Set();

/**
 * The one adapter over the app, so everything else can be tested without it.
 */
export class Host {
  /** @param {import("gpui-kit").AsyncContext} cx  Of the task that uses this host: it does not outlive it. */
  constructor(cx) {
    /** @type {import("./flows/host.js").FlowHost["sleep"]} */
    this.sleep = (ms) => cx.sleep(ms);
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
    // Herdr leaves the sockets of a build open when it reloads the mod, and only what is on globalThis outlives the build.
    const kept = /** @type {{ collieSockets?: Set<import("net").Socket> }} */ (globalThis);
    if (kept.collieSockets !== sockets) {
      kept.collieSockets?.forEach((socket) => {
        socket.close();
      });
      kept.collieSockets = sockets;
    }
    const socket = await connect("127.0.0.1", port);
    sockets.add(socket);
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
}
