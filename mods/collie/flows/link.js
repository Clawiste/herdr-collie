import { KEPT_RECORDS, RunLog } from "../core/records.js";
import { fail, ok } from "../core/result.js";
import { applyMessage } from "../core/snapshot.js";
import { openTcpLink } from "./tcp-link.js";

// Collie takes a pane's id before COLLIE_HOLDER as who asks. Herdr may have been started from a terminal, whose ids are not the
// panel's, so they are dropped, and the panel's CLI calls and its requests over the port share one holder.
const AS_PANEL = ["-u", "HERDR_PANE_ID", "-u", "HC_TERMINAL_ID", "-u", "CLAUDE_CODE_SESSION_ID", "COLLIE_HOLDER=herdr-collie", "collie"];
// What env exits with when the program is not on PATH (POSIX).
const NOT_FOUND = 127;

// Collie writes desktop.json up to 5 s after it starts or its config changes.
const FILE_GRACE_MS = 6000;
// A heartbeat comes every 20 s.
const SILENCE_MS = 25_000;
const LOOK_MS = 500;
const RETRY_MS = 2000;
const ASK_AGAIN_MS = 10_000;
const START_LIMIT_MS = 30_000;

/**
 * @typedef {{ kind: "connecting", since: number }
 *   | { kind: "live", lastMessageAt: number }
 *   | { kind: "silent", lastMessageAt: number }
 *   | { kind: "gone", lastTryAt: number }
 *   | { kind: "retrying", lastTryAt: number, reason: string }
 *   | { kind: "paused" }
 *   | { kind: "not-installed" }
 *   | { kind: "not-started", reason: string }
 *   | { kind: "port-off" }
 *   | { kind: "wrong-protocol", daemon: number }
 *   | { kind: "refused-token" }
 *   | { kind: "unreachable", machine: string, lastTryAt: number, reason: string }} Connection
 *   `paused`: the window is hidden, or no panel is open. `gone`: collie says that its daemon does not run.
 *   `port-off` is only for this computer, `unreachable` only for another one.
 */

/** @typedef {import("../core/result.js").Result<string, { kind: "not-installed" } | { kind: "failed", reason: string }>} Started */

/**
 * @typedef {{ kind: "none" }
 *   | { kind: "failed", shown: Connection }
 *   | { kind: "running", folder: string }} Start
 *   `none`: collie has not answered. Herdr ends every task when the last panel closes, and an answer that comes later is lost.
 *   `folder` is collie's state folder.
 */

/** @typedef {{ snapshot: import("../core/snapshot.js").Snapshot, cursor: string, at: number }} Known */

/**
 * @typedef {object} Subscription
 * @property {((host: import("./host.js").FlowHost) => Promise<void>) | null} run
 *   Keeps the link up until the last subscriber ends. Only the first subscriber gets it, and must run it in a task that outlives its panel.
 * @property {(logs: string[]) => void} follow  Replaces the runs whose logs this panel shows.
 * @property {() => void} end
 */

/**
 * @param {string} stderr  Of a collie call with `--json`.
 * @returns {import("../core/protocol.js").CollieError}
 */
function errorOf(stderr) {
  const line = stderr.split("\n").find((text) => text.startsWith('{"error":'));
  const asItIs = { code: "error", message: stderr.trim() };
  if (line === undefined) {
    return asItIs;
  }
  try {
    /** @type {unknown} */
    const value = JSON.parse(line);
    const { error } = /** @type {{ error: Partial<import("../core/protocol.js").CollieError> | null }} */ (value);
    return typeof error?.code === "string" && typeof error.message === "string" ? { code: error.code, message: error.message } : asItIs;
  } catch {
    return asItIs;
  }
}

/**
 * Makes sure collie's daemon runs: it starts one when none does and leaves a
 * running one alone.
 *
 * @param {Pick<import("./host.js").FlowHost, "exec">} host
 * @param {string | null} machine  null for this computer.
 * @returns {Promise<Started>}  The daemon's state folder on that machine.
 */
export async function startDaemon(host, machine) {
  const outcome = await host.exec("env", [...AS_PANEL, "--json", "daemon"], { on: machine, timeout: START_LIMIT_MS });
  if (outcome.kind === "not-run") {
    return fail({ kind: "failed", reason: outcome.text });
  }
  if (outcome.code === NOT_FOUND) {
    return fail({ kind: "not-installed" });
  }
  if (outcome.code !== 0) {
    return fail({ kind: "failed", reason: errorOf(outcome.stderr).message });
  }
  const folder = /"socket":\s*"(\/[^"]*)\/[^/"]+"/.exec(outcome.stdout)?.[1];
  return folder === undefined ? fail({ kind: "failed", reason: outcome.stdout.trim() }) : ok(folder);
}

/** @type {Map<string | null, SharedLink>} */
const links = new Map();

/**
 * @param {string | null} machine  null for this computer.
 * @returns {SharedLink}  The one link every panel of the window shares for that machine.
 */
export function sharedLink(machine) {
  const link = links.get(machine) ?? new SharedLink(machine);
  links.set(machine, link);
  return link;
}

/** @typedef {{ port: number, token: string, text: string }} Endpoint */

/** What collie last said on one machine, and the connection it says it over. */
export class SharedLink {
  /** @type {Connection} */
  connection = { kind: "paused" };
  /** @type {Known | null}  Outlives the connection. */
  known = null;

  #machine;
  /** @type {Start}  Outlives the panels, so that a reopened one does not ask collie again once it answered. */
  #start = { kind: "none" };
  /** @type {Set<{ logs: string[], wake: () => void }>} */
  #subscribers = new Set();
  /** @type {import("./tcp-link.js").Link | null} */
  #link = null;
  /** @type {Map<string, RunLog>} */
  #runLogs = new Map();
  /** @type {string | null}  The run whose log a panel showed last: its records stay. */
  #lastShown = null;
  /** @type {ReadonlyMap<string, RunLog>}  The runs `known.cursor` holds a place in, and the log that ends at that place. */
  #placed = new Map();
  /** Tells a run loop that another one has taken over. */
  #turn = 0;
  /** @type {() => void} */
  #skipWait = () => undefined;
  #asked = false;
  /** @type {ReturnType<import("./host.js").FlowHost["watchFolder"]> | null}  On collie's state folder, while its daemon is said not to answer. */
  #watch = null;
  #wokenAt = 0;
  #news = false;

  /** @param {string | null} machine */
  constructor(machine) {
    this.#machine = machine;
  }

  /**
   * @param {string} run
   * @returns {RunLog | null}  Null when no panel follows it.
   */
  log(run) {
    return this.#runLogs.get(run) ?? null;
  }

  /**
   * @param {{ logs: string[], wake: () => void }} panel  `wake` is called when there is something new to draw.
   * @returns {Subscription}
   */
  subscribe(panel) {
    const subscriber = { ...panel };
    const first = this.#subscribers.size === 0;
    this.#subscribers.add(subscriber);
    if (first) {
      this.#turn += 1;
    }
    const turn = this.#turn;
    this.#follow();
    return {
      run: first ? (host) => this.#run(host, () => turn === this.#turn) : null,
      follow: (logs) => {
        subscriber.logs = logs;
        this.#follow();
      },
      end: () => {
        this.#subscribers.delete(subscriber);
        if (this.#subscribers.size === 0) {
          this.#turn += 1;
          this.#link?.close();
          this.#link = null;
          this.#endWatch();
          this.connection = { kind: "paused" };
        }
        this.#follow();
      },
    };
  }

  /** The person asks not to wait for the next try. */
  tryNow() {
    this.#asked = true;
    this.#skipWait();
  }

  #shown() {
    return [...new Set([...this.#subscribers].flatMap(({ logs }) => logs))];
  }

  #follow() {
    const shown = this.#shown();
    const missing = shown.filter((run) => !this.#runLogs.has(run));
    const dropped = [...this.#runLogs.keys()].filter((run) => !shown.includes(run));
    this.#lastShown = shown.at(-1) ?? this.#lastShown;
    for (const run of dropped) {
      if (run !== this.#lastShown) {
        this.#runLogs.delete(run);
      }
    }
    for (const run of missing) {
      this.#runLogs.set(run, new RunLog());
    }
    this.#link?.follow(shown);
  }

  /** @param {Connection} connection */
  #set(connection) {
    if (connection.kind !== "gone" && connection.kind !== "retrying") {
      this.#endWatch();
    }
    this.connection = connection;
    this.#wake();
  }

  #endWatch() {
    const watch = this.#watch;
    this.#watch = null;
    watch?.cancel();
  }

  #wake() {
    this.#news = false;
    for (const { wake } of this.#subscribers) {
      wake();
    }
  }

  /**
   * @param {import("./host.js").FlowHost} host
   * @param {number} ms
   */
  async #wait(host, ms) {
    await Promise.race([
      host.sleep(ms),
      new Promise((resolve) => {
        this.#skipWait = () => {
          resolve(undefined);
        };
      }),
    ]);
  }

  /**
   * @param {import("./host.js").FlowHost} host
   * @param {() => boolean} mine  False once the last panel has closed.
   */
  async #run(host, mine) {
    this.#set({ kind: "connecting", since: host.now() });
    while (this.#start.kind !== "running") {
      if (this.#start.kind === "failed") {
        this.#set(this.#start.shown);
        await this.#untilAsked(host, mine);
        if (!mine()) {
          return;
        }
        this.#start = { kind: "none" };
        this.#set({ kind: "connecting", since: host.now() });
      } else {
        const started = await startDaemon(host, this.#machine);
        if (!mine()) {
          return;
        }
        if (started.ok) {
          this.#start = { kind: "running", folder: started.value };
        } else if (started.error.kind === "not-installed") {
          this.#start = { kind: "failed", shown: started.error };
        } else {
          const { reason } = started.error;
          this.#start = {
            kind: "failed",
            shown:
              this.#machine === null
                ? { kind: "not-started", reason }
                : { kind: "unreachable", machine: this.#machine, lastTryAt: host.now(), reason },
          };
        }
      }
    }
    const { folder } = this.#start;
    while (this.#machine !== null && mine()) {
      const reason = "This version of the panel shows only the collie on this computer.";
      this.#set({ kind: "unreachable", machine: this.#machine, lastTryAt: host.now(), reason });
      await this.#untilAsked(host, mine);
    }

    /**
     * Why there is no connection, and from when collie may be asked about it.
     *
     * @type {{ kind: "unexplained" | "explained", by: "missing" | "dead", askFrom: number } | null}
     */
    let outage = null;
    /** @type {{ kind: "token-once" } | { kind: "final", file: string } | null} */
    let refusal = null;
    while (mine()) {
      if (this.#wasAsked()) {
        this.#asked = false;
        outage = outage && { kind: "unexplained", by: outage.by, askFrom: 0 };
        refusal = null;
      }
      if (!host.visible()) {
        await this.#pause(host, mine);
        if (outage !== null && (this.connection.kind === "gone" || this.connection.kind === "retrying")) {
          outage = { kind: "unexplained", by: outage.by, askFrom: outage.askFrom };
        }
        continue;
      }
      const endpoint = await this.#endpoint(host, folder);
      if (!mine()) {
        return;
      }
      if (refusal?.kind === "final" && refusal.file === endpoint?.text) {
        await this.#wait(host, RETRY_MS);
        continue;
      }
      const outcome = endpoint === null ? /** @type {const} */ ({ kind: "missing" }) : await this.#session(host, mine, endpoint);
      if (!mine()) {
        return;
      }
      const tokenRefusedBefore = refusal?.kind === "token-once";
      refusal = null;
      if (outcome.kind !== "missing" && outcome.kind !== "dead") {
        outage = null;
        this.#endWatch();
      }
      switch (outcome.kind) {
        case "asked":
        case "hidden":
          break;
        case "lost":
          if (this.connection.kind === "live") {
            this.#set({ kind: "connecting", since: host.now() });
          }
          await this.#wait(host, LOOK_MS);
          break;
        case "refused":
          if (outcome.error.code === "protocol") {
            refusal = endpoint && { kind: "final", file: endpoint.text };
            this.#set({ kind: "wrong-protocol", daemon: outcome.daemon });
          } else if (outcome.error.code === "bad_token" && tokenRefusedBefore) {
            refusal = endpoint && { kind: "final", file: endpoint.text };
            this.#set({ kind: "refused-token" });
          } else if (outcome.error.code === "bad_token") {
            refusal = { kind: "token-once" };
            await this.#wait(host, LOOK_MS);
          } else if (this.known === null) {
            this.#set({ kind: "retrying", lastTryAt: host.now(), reason: `Collie refused the panel: ${outcome.error.message}` });
            await this.#wait(host, RETRY_MS);
          } else {
            this.known = null;
            this.#placed = new Map();
            this.#set({ kind: "connecting", since: host.now() });
          }
          break;
        case "missing":
        case "dead": {
          const by = outcome.kind;
          if (outage?.by !== by) {
            const askFrom = by === "missing" ? host.now() + FILE_GRACE_MS : host.now();
            outage = { kind: "unexplained", by, askFrom: Math.max(outage?.askFrom ?? 0, askFrom) };
          }
          const ask = outage.kind === "unexplained" && host.now() >= outage.askFrom;
          if (ask) {
            outage = { kind: "explained", by, askFrom: host.now() + ASK_AGAIN_MS };
          }
          const unanswered = this.connection.kind === "gone" || this.connection.kind === "retrying";
          if (this.#machine === null && this.#watch === null && outage.kind === "explained" && (ask || unanswered)) {
            const watch = host.watchFolder(folder);
            this.#watch = watch;
            watch.then(
              (changed) => {
                if (this.#watch !== watch) {
                  return;
                }
                this.#watch = null;
                // Herdr settles a watch with no paths when it ends it, which is not a change.
                if (changed.length > 0 && outage?.kind === "explained") {
                  outage = { kind: "unexplained", by: outage.by, askFrom: Math.max(outage.askFrom, host.now() + FILE_GRACE_MS) };
                }
              },
              () => {
                if (this.#watch === watch) {
                  this.#watch = null;
                }
              },
            );
          }
          if (ask) {
            const found = await this.#diagnose(host);
            const now = await this.#endpoint(host, folder);
            if (!mine()) {
              return;
            }
            if (now?.text !== endpoint?.text) {
              outage = { ...outage, kind: "unexplained" };
              break;
            }
            if (found.kind !== "gone" && found.kind !== "retrying") {
              outage = { ...outage, kind: "explained" };
            }
            this.#set(found);
          } else if (this.connection.kind === "gone" || this.connection.kind === "retrying") {
            this.#set({ ...this.connection, lastTryAt: host.now() });
          } else if (by === "missing" && outage.kind === "unexplained") {
            await this.#wait(host, LOOK_MS);
            break;
          }
          await this.#wait(host, RETRY_MS);
          break;
        }
      }
    }
  }

  /**
   * @param {import("./host.js").FlowHost} host
   * @param {() => boolean} mine
   */
  async #untilAsked(host, mine) {
    this.#asked = false;
    while (mine() && !this.#wasAsked()) {
      await this.#wait(host, RETRY_MS);
    }
    if (mine()) {
      this.#asked = false;
    }
  }

  #wasAsked() {
    return this.#asked;
  }

  /**
   * @param {import("./host.js").FlowHost} host
   * @param {() => boolean} mine
   */
  async #pause(host, mine) {
    const before = this.connection;
    this.#set({ kind: "paused" });
    while (mine() && !host.visible()) {
      await this.#wait(host, LOOK_MS);
    }
    if (mine()) {
      this.#set(before.kind === "live" || before.kind === "connecting" ? { kind: "connecting", since: host.now() } : before);
    }
  }

  /**
   * @param {import("./host.js").FlowHost} host
   * @param {string} folder
   * @returns {Promise<Endpoint | null>}
   */
  async #endpoint(host, folder) {
    const text = await host.readFile(`${folder}/desktop.json`, this.#machine);
    if (text === null) {
      return null;
    }
    try {
      /** @type {unknown} */
      const value = JSON.parse(text);
      const { port, token } = /** @type {{ port: number, token: string }} */ (value);
      return { port, token, text };
    } catch {
      return null;
    }
  }

  /**
   * Why nothing answers on the port: asks collie's own socket.
   *
   * @param {import("./host.js").FlowHost} host
   * @returns {Promise<Connection>}
   */
  async #diagnose(host) {
    const outcome = await host.exec("env", [...AS_PANEL, "--json", "events"], { on: this.#machine });
    if (outcome.kind === "exited" && outcome.code === 0) {
      return { kind: "port-off" };
    }
    if (outcome.kind === "exited" && outcome.code === NOT_FOUND) {
      return { kind: "not-installed" };
    }
    const error = outcome.kind === "exited" ? errorOf(outcome.stderr) : { code: "error", message: outcome.text };
    return error.code === "unavailable"
      ? { kind: "gone", lastTryAt: host.now() }
      : { kind: "retrying", lastTryAt: host.now(), reason: `Collie doesn't answer: ${error.message}` };
  }

  /**
   * One connection, from its hello until it ends.
   *
   * @param {import("./host.js").FlowHost} host
   * @param {() => boolean} mine
   * @param {Endpoint} endpoint
   * @returns {Promise<{ kind: "dead" } | { kind: "lost" } | { kind: "hidden" } | { kind: "asked" } | Extract<import("./tcp-link.js").LinkEvent, { kind: "refused" }>>}
   *   `dead`: nothing there spoke as collie does. `asked`: the person did not want to wait for the first word.
   */
  async #session(host, mine, endpoint) {
    // A run without a place is followed only after the hello, so that collie starts at its newest records.
    let following = new Map([...this.#placed].filter(([run, log]) => this.#shown().includes(run) && this.#runLogs.get(run) === log));
    const opened = await openTcpLink(host, endpoint, {
      since: this.known?.cursor ?? null,
      logs: [...following.keys()],
      tail: KEPT_RECORDS,
    });
    if (!opened.ok) {
      return { kind: "dead" };
    }
    const link = opened.value;
    if (!mine()) {
      link.close();
      return { kind: "lost" };
    }
    this.#link = link;
    link.follow(this.#shown());
    const openedAt = host.now();
    /** @type {number | null} */
    let heardAt = null;
    let look = this.#wait(host, LOOK_MS);
    let next = link.next();
    for (;;) {
      const event = await Promise.race([next, look.then(() => null)]);
      if (!mine()) {
        link.close();
        return { kind: "lost" };
      }
      if (event === null) {
        look = this.#wait(host, LOOK_MS);
        const silent = host.now() - (heardAt ?? openedAt) >= SILENCE_MS;
        const asked = heardAt === null && this.#wasAsked();
        if (silent || asked || !host.visible()) {
          this.#link = null;
          link.close();
          if (!host.visible()) {
            return { kind: "hidden" };
          }
          if (asked) {
            return { kind: "asked" };
          }
          if (this.connection.kind !== "silent") {
            this.#set({ kind: "silent", lastMessageAt: heardAt ?? this.known?.at ?? openedAt });
          }
          return { kind: "lost" };
        }
        this.#beat(host);
        continue;
      }
      next = link.next();
      switch (event.kind) {
        case "closed":
          this.#link = null;
          return { kind: heardAt === null ? "dead" : "lost" };
        case "refused":
          this.#link = null;
          link.close();
          return event;
        case "following":
          following = new Map(event.logs.map((run) => [run, following.get(run) ?? new RunLog()]));
          this.#show(following);
          heardAt = host.now();
          if (this.known !== null && this.connection.kind !== "live") {
            this.#set({ kind: "live", lastMessageAt: this.known.at });
          }
          break;
        case "message":
          heardAt = host.now();
          if (event.message.reset) {
            this.#runLogs.clear();
            following = new Map([...following.keys()].map((run) => [run, new RunLog()]));
            this.#show(following);
          }
          for (const record of event.message.records ?? []) {
            following.get(record.process)?.append(record);
          }
          this.#placed = following;
          this.#receive(host, event.message);
          break;
      }
    }
  }

  /** @param {ReadonlyMap<string, RunLog>} following */
  #show(following) {
    for (const run of this.#shown()) {
      this.#runLogs.set(run, following.get(run) ?? new RunLog());
    }
  }

  /**
   * @param {import("./host.js").FlowHost} host
   * @param {import("../core/protocol.js").Message} message
   */
  #receive(host, message) {
    const at = host.now();
    this.known = { snapshot: applyMessage(this.known?.snapshot ?? null, message), cursor: message.cursor, at };
    const { processes, gone, leases, queue, builds, records, more } = message;
    this.#news ||= message.reset || [processes, gone, leases, queue, builds, records].some((part) => part !== undefined);
    if (this.connection.kind === "live") {
      this.connection = { kind: "live", lastMessageAt: at };
      if (!more) {
        this.#beat(host);
      }
    } else {
      this.#set({ kind: "live", lastMessageAt: at });
    }
  }

  /** @param {import("./host.js").FlowHost} host */
  #beat(host) {
    if (this.#news && host.now() - this.#wokenAt >= LOOK_MS) {
      this.#wokenAt = host.now();
      this.#wake();
    }
  }
}
