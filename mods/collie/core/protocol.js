/** The version of collie's messages this panel understands (collie's `docs/events.md`). */
export const PROTOCOL = 1;

/**
 * A process as `collie status --json` gives it.
 *
 * @typedef {object} Process
 * @property {string} id
 */

/**
 * @typedef {object} LogRecord
 * @property {string} process  The id of the run it comes from.
 * @property {number} ts  Unix milliseconds.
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
 * @property {unknown[]} [leases]
 * @property {unknown[]} [queue]
 * @property {unknown} [builds]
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
