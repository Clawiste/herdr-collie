/** The version of collie's messages this panel understands (collie's `docs/events.md`). */
export const PROTOCOL = 1;

/**
 * How far a build is. `total` can be behind `done` while collie only estimates it.
 *
 * @typedef {object} Progress
 * @property {number} done
 * @property {number | null} [total]
 * @property {string} [unit]
 * @property {boolean} [estimated]
 * @property {{ started: number, total: number }} [targets]
 */

/**
 * A process as `collie status --json` gives it. Times are Unix milliseconds.
 *
 * @typedef {object} Process
 * @property {string} id
 * @property {string} target
 * @property {string} kind  "server", "app", "build", "test", "task" or "exec".
 * @property {string} dir
 * @property {string} worktree  The top folder of the git worktree that `dir` is in, else `dir`.
 * @property {"queued" | "building" | "running" | "exited" | "crashed" | "timed-out" | "stopped"} state
 * @property {number | null} code
 * @property {number | null} signal
 * @property {number | null} [pid]
 * @property {string} holder
 * @property {string | null} agent
 * @property {number | null} port
 * @property {{ name: string } | null} simulator
 * @property {{ name: string, udid: string } | null} device
 * @property {number} since
 * @property {number | null} ended_at
 * @property {number | null} output_at  When it last printed.
 * @property {string} scope  "build-only" for a run that only builds.
 * @property {boolean} blocked  It waits for another program's lock.
 * @property {boolean} awaits_slot
 * @property {{ name: string, id: string | null } | null} remote  The machine that runs it; no id while it is being sent there.
 * @property {Progress | null} [progress]
 */

/**
 * @typedef {object} Lease
 * @property {string} holder
 * @property {string | null} agent
 * @property {{ name: string, udid: string } | null} [device]
 */

/**
 * The build slots, here and on the machine that collie forwards builds to.
 *
 * @typedef {object} Builds
 * @property {number} cap
 * @property {string[]} running
 * @property {string | null} short_of  "CPU", "memory" or "CPU and memory".
 * @property {{ host: string, error?: string | null, cap?: number, running?: number, queued?: number } | null} [remote]
 */

/**
 * @typedef {object} LogRecord
 * @property {string} process  The id of the run it comes from.
 * @property {number} ts  Unix milliseconds.
 * @property {"error" | "warn" | "info" | "debug"} [level]
 * @property {"build" | "stdout" | "stderr"} [source]
 * @property {string} line
 */

/**
 * What changed since the last message. A key without news is absent.
 *
 * @typedef {object} Message
 * @property {string} cursor
 * @property {boolean} reset  Forget what you had: everything comes again.
 * @property {boolean} more
 * @property {Process[]} [processes]
 * @property {string[]} [gone]
 * @property {Lease[]} [leases]
 * @property {unknown[]} [queue]
 * @property {Builds} [builds]
 * @property {LogRecord[]} [records]
 */

/** @typedef {{ code: string, message: string }} CollieError */

/**
 * One line of collie's, or an answer joined from its parts.
 *
 * @typedef {{ kind: "message", message: Message }
 *   | { kind: "answer", id: number, result: import("./result.js").Result<unknown, CollieError> }
 *   | { kind: "error", error: CollieError, protocol: number | null }} Frame
 *   An `error` names no request: a refused hello, which carries the daemon's protocol, or a request line collie could not read.
 */

/**
 * @param {{ token: string, since: string | null, logs: string[], tail: number }} hello
 * @returns {string}
 */
export function helloLine({ token, since, logs, tail }) {
  return `${JSON.stringify({ protocol: PROTOCOL, token, ...(since === null ? {} : { since }), logs, log_group_ms: 500, tail })}\n`;
}

/** Turns what comes over the wire, cut anywhere, into frames. */
export class FrameReader {
  #rest = "";
  /** @type {Map<number, string>} */
  #parts = new Map();

  /**
   * @param {string} text
   * @returns {Frame[]}  Throws a SyntaxError on a line that is not JSON.
   */
  push(text) {
    const lines = text.split("\n");
    lines[0] = this.#rest + (lines[0] ?? "");
    this.#rest = lines.pop() ?? "";
    return lines.flatMap((line) => this.#frame(line));
  }

  /**
   * @param {string} line
   * @returns {Frame[]}
   */
  #frame(line) {
    /** @type {unknown} */
    const parsed = JSON.parse(line);
    const value =
      /** @type {Message | { id: number, part: string, more: boolean } | { id: number, result: unknown } | { id: number | null, error: CollieError, protocol?: number }} */ (
        parsed
      );
    if ("cursor" in value) {
      return [{ kind: "message", message: value }];
    }
    if ("part" in value) {
      const joined = (this.#parts.get(value.id) ?? "") + value.part;
      if (value.more) {
        this.#parts.set(value.id, joined);
        return [];
      }
      this.#parts.delete(value.id);
      return this.#frame(joined);
    }
    if ("result" in value) {
      return [{ kind: "answer", id: value.id, result: { ok: true, value: value.result } }];
    }
    return value.id === null
      ? [{ kind: "error", error: value.error, protocol: value.protocol ?? null }]
      : [{ kind: "answer", id: value.id, result: { ok: false, error: value.error } }];
  }
}
