import { FrameReader, helloLine } from "../core/protocol.js";
import { fail, ok } from "../core/result.js";
import { HOLDER } from "../core/sections.js";

/** @typedef {import("../core/protocol.js").CollieError} CollieError */
/**
 * @template T
 * @typedef {import("../core/result.js").Result<T, CollieError>} Answer
 */
/**
 * @typedef {{ kind: "message", message: import("../core/protocol.js").Message }
 *   | { kind: "following", logs: string[] }
 *   | { kind: "refused", error: CollieError, daemon: number }
 *   | { kind: "failed", outcome: import("./exec-link.js").NotDone }
 *   | { kind: "closed", reason: string }} LinkEvent
 *   `following`: from here on the messages hold the records of these runs. Only the link to another machine has `failed`, after which it is
 *   closed.
 */
/**
 * @typedef {object} Link
 * @property {() => Promise<LinkEvent>} next  One call at a time. It also brings the answers in, so keep calling it.
 * @property {(logs: string[]) => void} follow
 * @property {(method: string, params: Record<string, unknown>) => Promise<Answer<unknown>>} request
 * @property {() => number | null} built  When the daemon that answers was built; null before its first answer, and always on another machine.
 * @property {() => number | null} askedAt  Since when it waits for collie to say something; null while nothing is asked.
 * @property {() => void} close
 */

const REQUEST_LIMIT = 256 * 1024;

/**
 * @param {import("./host.js").FlowHost} host
 * @param {{ port: number, token: string }} endpoint
 * @param {{ since: string | null, logs: string[], tail: number }} from
 * @returns {Promise<import("../core/result.js").Result<Link, string>>}  Fails with the reason nothing listens there.
 */
export async function openTcpLink(host, { port, token }, from) {
  /** @type {import("./host.js").Socket} */
  let socket;
  try {
    socket = await host.connect(port);
  } catch (error) {
    return fail(String(error));
  }
  const reader = new FrameReader();
  /** @type {LinkEvent[]} */
  const events = [];
  /** @type {Map<number, (answer: Answer<unknown>) => void>} */
  const waiting = new Map();
  let lastId = 0;
  let closed = false;
  /** @type {number | null} */
  let built = null;
  let written = Promise.resolve();

  const close = () => {
    if (!closed) {
      closed = true;
      socket.close();
      for (const answer of waiting.values()) {
        answer(fail({ code: "closed", message: "The connection to collie closed before the answer came." }));
      }
      waiting.clear();
    }
  };
  /** @param {string} text */
  const write = (text) => {
    // Herdr may send writes that are under way together in another order.
    // One that fails means the connection is gone, which the read then says.
    written = written.then(() => socket.write(text)).catch(() => undefined);
  };
  /**
   * @param {string} method
   * @param {Record<string, unknown>} params
   * @param {(answer: Answer<unknown>) => void} settle  Runs before the frames that came after the answer are read.
   */
  const send = (method, params, settle) => {
    lastId += 1;
    const line = JSON.stringify({ id: lastId, method, params: { ...params, holder: HOLDER, terminal: null } });
    // Collie counts bytes, and three is the most a UTF-16 unit takes.
    if (line.length * 3 >= REQUEST_LIMIT) {
      settle(fail({ code: "bad_request", message: "The request is too long to send." }));
    } else if (closed) {
      settle(fail({ code: "closed", message: "There is no connection to collie." }));
    } else {
      waiting.set(lastId, settle);
      write(`${line}\n`);
    }
  };

  write(helloLine({ token, ...from }));
  const openedAt = host.now();
  return ok({
    async next() {
      for (;;) {
        const event = events.shift();
        if (event !== undefined) {
          return event;
        }
        try {
          const text = await socket.read();
          if (text === null) {
            close();
            return { kind: "closed", reason: "Collie closed the connection." };
          }
          for (const frame of reader.push(text)) {
            if (frame.kind === "message") {
              events.push(frame);
            } else if (frame.kind === "answer") {
              built = frame.built ?? built;
              waiting.get(frame.id)?.(frame.result);
              waiting.delete(frame.id);
            } else if (frame.protocol !== null) {
              events.push({ kind: "refused", error: frame.error, daemon: frame.protocol });
            }
          }
        } catch (error) {
          close();
          return { kind: "closed", reason: String(error) };
        }
      }
    },
    follow(logs) {
      send("follow", { logs }, ({ ok: followed }) => {
        if (followed) {
          events.push({ kind: "following", logs });
        }
      });
    },
    request: (method, params) =>
      new Promise((resolve) => {
        send(method, params, resolve);
      }),
    built: () => built,
    askedAt: () => openedAt,
    close,
  });
}
