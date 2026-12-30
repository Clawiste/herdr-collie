import { KEPT_RECORDS, RunLog } from "../core/records.js";
import { fail, ok } from "../core/result.js";
import { applyMessage } from "../core/snapshot.js";
import { callCollie } from "./collie.js";
import { callsOn, inTurns, openExecLink } from "./exec-link.js";
import { Reads } from "./reads.js";
import { TestReads } from "./test-reads.js";
import { openTcpLink } from "./tcp-link.js";

// Collie writes desktop.json up to 5 s after it starts or its config changes.
const FILE_GRACE_MS = 6000;
// A heartbeat comes every 20 s.
const SILENCE_MS = 25_000;
const LOOK_MS = 500;
const RETRY_MS = 2000;
/** The longest wait between two tries on another machine: each one that fails doubles it. */
const SLOWEST_MS = 30_000;
/** For one that does not answer: each try may leave a program there that hangs. */
const SLOWEST_UNANSWERED_MS = 300_000;
const ASK_AGAIN_MS = 10_000;
const START_LIMIT_MS = 30_000;

/**
 * @typedef {{ kind: "connecting", since: number }
 *   | { kind: "live", lastMessageAt: number }
 *   | { kind: "gone", lastTryAt: number }
 *   | { kind: "retrying", lastTryAt: number, reason: string }
 *   | { kind: "paused" }
 *   | { kind: "not-started", reason: string }
 *   | { kind: "wrong-protocol", daemon: number }} AnyConnection
 *   `paused`: the window is hidden, or no panel is open. An outage that was explained before stays as it was instead.
 *   `gone`: collie says that its daemon does not run.
 */
/**
 * What only the link to this computer can be, since it goes over collie's port.
 *
 * @typedef {{ kind: "silent", lastMessageAt: number }
 *   | { kind: "not-installed" }
 *   | { kind: "port-off" }
 *   | { kind: "refused-token" }} PortConnection
 */
/**
 * What only the link to another machine can be, since it goes through Herdr's connection to that machine and collie's program there.
 *
 * @typedef {{ kind: "unreachable", machine: string, lastTryAt: number, reason: string }
 *   | { kind: "needs-login", machine: string }
 *   | { kind: "no-answer", machine: string, since: number }
 *   | { kind: "not-found", machine: string }
 *   | { kind: "too-old", machine: string, version: string }} MachineConnection
 *   `no-answer`: a program there neither answers nor fails. `not-found`: collie is neither on PATH nor in `~/.local/bin`.
 */
/** @typedef {AnyConnection | PortConnection | MachineConnection} Connection */

/** @typedef {import("../core/result.js").Result<{ folder: string, outdated: boolean }, { kind: "not-installed" } | { kind: "failed", reason: string } | { kind: "there", outcome: import("./exec-link.js").NotDone }>} Started  `there`: on another machine. */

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
 * @property {() => ((host: import("./host.js").FlowHost) => Promise<void>) | null} takeRun
 *   What keeps the link up until this subscriber ends, when no other one runs it. Ask again and again, from a timer of the panel's own:
 *   Herdr ends what a panel starts after another one woke it together with that other one.
 * @property {() => void} wasCut
 *   To be told when a piece of this panel's code was cut off that may have been the loop's. The connection of a loop that this panel runs
 *   is dropped, and the next `takeRun` goes on from the last message that is completely stored. What was asked over it and not answered
 *   gets "closed" for an answer.
 * @property {(logs: string[]) => void} follow  Replaces the runs whose logs this panel shows.
 * @property {(folder: string, names: readonly import("./reads.js").Read[], at: number, by: import("./reads.js").WantedBy) => void} want
 *   Has collie asked about this panel's folder, unless it was asked since `at`. The answers are in `SharedLink.reads`. Another folder than
 *   before takes its place. On another machine, what the panel wants by itself first waits for a word that the daemon runs.
 * @property {(folder: string, at: number) => void} rescan
 *   Like `want` by the person for the problems, and collie reads the files again for todos.
 * @property {(tests: import("./test-reads.js").TestsOf[], at: number) => void} showTests
 *   Replaces the runs and targets whose tests this panel shows. The answers are in `SharedLink.tests`.
 * @property {(method: string, params: Record<string, unknown>, settle: Settle) => void} ask
 *   One request. `settle` is called exactly once, maybe at once, and as another panel's code: it may only store the answer.
 * @property {() => void} end
 */
/** @typedef {import("./reads.js").Settle} Settle */
/** @typedef {{ logs: string[], folder: string | null, tests: import("./test-reads.js").TestsOf[], wake: () => void }} Subscriber */

/**
 * Makes sure collie's daemon runs: it starts one when none does and leaves a
 * running one alone.
 *
 * @param {Pick<import("./host.js").FlowHost, "exec">} host
 * @param {string | null} machine  null for this computer.
 * @returns {Promise<Started>}  The daemon's state folder on that machine, and whether collie warned that the daemon is an older build.
 */
export async function startDaemon(host, machine) {
  const called = await callCollie(host, ["daemon"], { on: machine, timeout: START_LIMIT_MS });
  if (machine !== null && called.kind !== "done") {
    return fail({ kind: "there", outcome: called });
  }
  switch (called.kind) {
    case "not-installed":
      return fail({ kind: "not-installed" });
    case "not-run":
      return fail({ kind: "failed", reason: called.text });
    case "failed":
      return fail({ kind: "failed", reason: called.error.message });
    case "done": {
      const folder = /"socket":\s*"(\/[^"]*)\/[^/"]+"/.exec(called.stdout)?.[1];
      return folder === undefined ? fail({ kind: "failed", reason: called.stdout.trim() }) : ok({ folder, outdated: called.outdated });
    }
  }
}

/**
 * @param {Connection} connection
 * @param {number} failures  In a row.
 * @returns {number | null}  In how many ms to try again by itself; null when only a person can change something.
 */
function retryIn({ kind }, failures) {
  return kind === "not-found" || kind === "not-started" || kind === "too-old" || kind === "wrong-protocol"
    ? null
    : Math.min(RETRY_MS * 2 ** (failures - 1), kind === "no-answer" ? SLOWEST_UNANSWERED_MS : SLOWEST_MS);
}

/** @type {Map<string | null, SharedLink>} */
const links = new Map();

/**
 * @param {string | null} machine  null for this computer.
 * @returns {SharedLink}  The one link every panel of the window shares for that machine.
 */
export function sharedLink(machine) {
  const link = links.get(machine) ?? new SharedLink(machine, machine === null ? new Set() : callsOn(machine).link);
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
  /** When collie last had nothing more to say than what is in `known`; 0 before. */
  completeAt = 0;
  #complete = false;
  /** @type {number | null}  When the daemon was built that collie warned about: it is older than collie's program. Kept by the panel. */
  outdatedBuild = null;
  /** @type {number | null} */
  #built = null;
  /** Collie warned before the panel knew which daemon it talks to. */
  #warned = false;

  #machine;
  #calls;
  /** What is known of the daemon on the other machine. While it is not sure, the banner stays as it was. */
  #buildThere = { outdated: false, isSure: false };
  /** @type {Start}  Outlives the panels, so that a reopened one does not ask collie again once it answered. */
  #start = { kind: "none" };
  /** @type {Set<Subscriber>} */
  #subscribers = new Set();
  /** @type {import("./tcp-link.js").Link | null} */
  #link = null;
  /** @type {{ socket: import("./host.js").Socket | null }}  Of the newest connection, also while `#link` does not have it yet. */
  #held = { socket: null };
  /** @type {Map<string, RunLog>} */
  #runLogs = new Map();
  /** @type {string | null}  The run whose log a panel showed last: its records stay. */
  #lastShown = null;
  /** @type {ReadonlyMap<string, { log: RunLog, end: number }>}  The runs `known.cursor` holds a place in, and up to which record that is. */
  #placed = new Map();
  /** @type {{ by: Subscriber } | null}  One run of the loop, and whose panel runs it. Herdr ends the loop with that panel. */
  #runner = null;
  /** @type {import("./host.js").FlowHost | null}  Of the run that `#link` belongs to. */
  #host = null;
  /** @type {Set<{ settle: Settle }>}  Asked over `#link` and not completely dealt with. */
  #unsettled = new Set();
  #asked = false;
  /** Collie sends the logs of other runs than the panels show. */
  #followsOthers = false;
  /** @type {ReturnType<import("./host.js").FlowHost["watchFolder"]> | null}  On collie's state folder, while its daemon is said not to answer. */
  #watch = null;
  #reads = new Reads();
  #tests = new TestReads();
  /** @type {Set<{ count: number }>} */
  #keepers = new Set();
  #left = 0;
  /** @type {{ method: string, params: Record<string, unknown>, settle: Settle }[]}  Not sent yet: only the panel that runs the loop writes. */
  #questions = [];
  #wokenAt = 0;
  #news = false;

  /**
   * @param {string | null} machine
   * @param {import("./exec-link.js").Calls} calls  That may still run on that machine.
   */
  constructor(machine, calls = new Set()) {
    this.#machine = machine;
    this.#calls = calls;
  }

  /** Whether `known` is what collie knows at this moment. */
  get current() {
    return this.connection.kind === "live" && this.#complete;
  }

  /**
   * @param {string} run
   * @returns {RunLog | null}  Null when no panel follows it.
   */
  log(run) {
    return this.#runLogs.get(run) ?? null;
  }

  /** Whether the daemon that answers is the one collie warned about. */
  get outdated() {
    return this.#buildThere.outdated || (this.#built !== null && this.#built === this.outdatedBuild);
  }

  /** @param {boolean} warned  Whether a call of collie's program did: it does so once per daemon. */
  heedWarning(warned) {
    if (this.#machine !== null) {
      if (warned && !this.#buildThere.outdated) {
        this.#buildThere = { outdated: true, isSure: false };
        this.#news = true;
      }
      return;
    }
    this.#warned ||= warned;
    if (this.#warned && this.#built !== null) {
      this.#warned = false;
      this.outdatedBuild = this.#built;
    }
  }

  /** @param {string} folder */
  reads(folder) {
    return this.#reads.of(folder);
  }

  /** What was read of the tests that the panels show, by `testsKey`. */
  get tests() {
    return this.#tests.results;
  }

  /**
   * @param {string} folder
   * @param {{ name: string, dir: string }} target
   * @param {Parameters<Reads["choose"]>[2]} choice  What collie stored for it.
   * @param {number} at  Unix milliseconds.
   */
  choose(folder, target, choice, at) {
    this.#reads.choose(folder, target, choice, at);
    this.#wake();
  }

  /**
   * @param {number} count  Of how many folders, and of how many runs and targets, the last answers stay once no panel is on them: a panel
   *   that goes from folder to folder sees them at once when it comes back. Of several panels that ask, the largest count holds.
   * @returns {() => void}  Ends it for the panel that asked.
   */
  keepLeft(count) {
    const keeper = { count };
    const settle = () => {
      this.#left = Math.max(0, ...[...this.#keepers].map((each) => each.count));
      this.#keepReads();
      this.#showTests(0);
    };
    this.#keepers.add(keeper);
    settle();
    return () => {
      this.#keepers.delete(keeper);
      settle();
    };
  }

  #keepReads() {
    this.#reads.keep(new Set([...this.#subscribers].flatMap(({ folder }) => folder ?? [])), this.#left);
  }

  /**
   * @param {{ logs: string[], wake: () => void }} panel  `wake` is called when there is something new to draw.
   * @returns {Subscription}
   */
  subscribe(panel) {
    /** @type {Subscriber} */
    const subscriber = { ...panel, folder: null, tests: [] };
    // Only the panel that runs the loop says it to collie: a write ends with the panel that starts it, and later ones wait for it.
    const showOthers = () => {
      this.#keepShown();
      this.#followsOthers = true;
    };
    /** @param {string} folder */
    const moveTo = (folder) => {
      if (subscriber.folder !== folder) {
        subscriber.folder = folder;
        this.#keepReads();
      }
    };
    // As `showOthers` does. The subscriber comes last: cut off after it, nobody would have what ends it.
    for (const run of panel.logs) {
      if (!this.#runLogs.has(run)) {
        this.#runLogs.set(run, new RunLog());
      }
    }
    this.#lastShown = panel.logs.at(-1) ?? this.#lastShown;
    this.#followsOthers = true;
    /** @type {Subscription} */
    const subscription = {
      takeRun: () => {
        if (this.#runner !== null || !this.#subscribers.has(subscriber)) {
          return null;
        }
        const turn = { by: subscriber };
        this.#runner = turn;
        return (host) => this.#run(host, () => this.#runner === turn);
      },
      wasCut: () => {
        if (this.#runner?.by === subscriber) {
          this.#letGo();
          if (this.connection.kind === "live") {
            this.connection = { kind: "connecting", since: this.#host?.now() ?? 0 };
          }
          this.#wake();
          this.#runner = null;
        }
      },
      follow: (logs) => {
        subscriber.logs = logs;
        if (this.#runner?.by === subscriber) {
          this.#follow();
        } else {
          showOthers();
        }
      },
      want: (folder, names, at, by) => {
        moveTo(folder);
        for (const name of names) {
          this.#reads.want(folder, name, at, by);
        }
        if (names.includes("targets")) {
          this.#tests.wantAll(at, by);
        }
        if (this.#runner?.by === subscriber) {
          this.#sendReads(at);
        }
      },
      rescan: (folder, at) => {
        moveTo(folder);
        this.#reads.rescan(folder, at, "person");
        if (this.#runner?.by === subscriber) {
          this.#sendReads(at);
        }
      },
      showTests: (tests, at) => {
        subscriber.tests = tests;
        this.#showTests(at);
        if (this.#runner?.by === subscriber) {
          this.#sendReads(at);
        }
      },
      ask: (method, params, settle) => {
        this.#questions.push({ method, params, settle });
        if (this.#runner?.by === subscriber || this.connection.kind !== "live") {
          this.#send();
        }
      },
      end: () => {
        this.#subscribers.delete(subscriber);
        this.#keepReads();
        this.#showTests(0);
        if (this.#subscribers.size === 0) {
          this.#asked = false;
        }
        if (this.#runner?.by === subscriber) {
          this.#letGo();
          const { kind } = this.connection;
          if (this.#subscribers.size === 0 ? !this.#isExplained() : kind === "live" || kind === "connecting") {
            this.connection = { kind: "paused" };
          }
          this.#send();
          this.#wake();
          this.#runner = null;
        }
        showOthers();
      },
    };
    this.#subscribers.add(subscriber);
    return subscription;
  }

  /** The person asks not to wait for the next try. */
  tryNow() {
    this.#asked = true;
  }

  /**
   * Ends this run of the loop, also one that was cut off: the next one starts at the last message that is completely stored. This can be
   * cut off too, and is then done again, so whoever calls it gives `#runner` up as the last thing.
   */
  #letGo() {
    this.#link?.close();
    this.#held.socket?.close();
    this.#link = null;
    this.#endWatch();
    // Each may have been sent: never twice.
    this.#questions = this.#questions.filter((question) => !this.#unsettled.has(question));
    for (const question of [...this.#unsettled]) {
      this.#settle(question, fail({ code: "closed", message: "The connection to collie closed before the answer came." }));
    }
  }

  /**
   * @param {{ settle: Settle }} question
   * @param {Parameters<Settle>[0]} answer
   */
  #settle(question, answer) {
    const rest = new Set([...this.#unsettled].filter((each) => each !== question));
    question.settle(answer);
    // No call: cut off at one, the question would be answered twice.
    this.#unsettled = rest;
  }

  /** Without a connection the questions fail. */
  #send() {
    const link = this.connection.kind === "live" ? this.#link : null;
    for (let [question] = this.#questions; question !== undefined; [question] = this.#questions) {
      if (link === null) {
        const rest = this.#questions.slice(1);
        question.settle(fail({ code: "closed", message: "There is no connection to collie." }));
        this.#questions = rest;
      } else {
        this.#unsettled.add(question);
        this.#questions.shift();
        this.#request(link, question);
      }
    }
  }

  /**
   * @param {import("./tcp-link.js").Link} link
   * @param {{ method: string, params: Record<string, unknown>, settle: Settle }} question
   */
  #request(link, question) {
    this.#unsettled.add(question);
    void this.#host?.apart(async (own) => {
      const answer = await own.wait(link.request(question.method, question.params));
      if (this.#unsettled.has(question)) {
        this.#settle(question, answer);
      }
    });
  }

  /** @param {number} at  Unix milliseconds. */
  #showTests(at) {
    this.#tests.show(
      [...this.#subscribers].flatMap(({ tests }) => tests),
      at,
      this.#left,
    );
  }

  /** @param {number} at  Unix milliseconds. Without a connection the reads wait on, and so do those that a check has to come before. */
  #sendReads(at) {
    const link = this.connection.kind === "live" ? this.#link : null;
    if (link !== null) {
      /** @type {(method: string, params: Record<string, unknown>, settle: Settle) => void} */
      const ask = (method, params, settle) => {
        this.#request(link, { method, params, settle });
      };
      const changed = () => {
        this.#wake();
      };
      const checkedAt = link.checkedAt();
      const heldBack = Math.max(this.#reads.send(ask, changed, at, checkedAt), this.#tests.send(ask, changed, at, checkedAt));
      if (heldBack > 0) {
        link.check(heldBack);
      }
    }
  }

  #shown() {
    return [...new Set([...this.#subscribers].flatMap(({ logs }) => logs))];
  }

  #follow() {
    this.#followsOthers = false;
    this.#keepShown();
    this.#link?.follow(this.#shown());
  }

  #keepShown() {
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
  }

  /** @param {Connection} connection */
  #set(connection) {
    if (connection.kind !== "gone" && connection.kind !== "retrying") {
      this.#endWatch();
    }
    this.connection = connection;
    this.#send();
    this.#wake();
  }

  #endWatch() {
    this.#watch?.cancel();
    this.#watch = null;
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
    const end = host.now() + ms;
    // Looks by itself: Herdr counts what a task starts as the panel's that woke it, and ends it with that panel.
    while (!this.#wasAsked() && host.now() < end) {
      await host.sleep(Math.min(LOOK_MS, end - host.now()));
    }
  }

  /**
   * @param {import("./host.js").FlowHost} host
   * @param {() => boolean} mine  False once the panel that runs this loop has closed.
   */
  async #run(host, mine) {
    this.#host = host;
    if (this.connection.kind === "paused") {
      this.#set({ kind: "connecting", since: host.now() });
    }
    let failures = 0;
    while (this.#start.kind !== "running") {
      if (this.#machine !== null && !host.visible()) {
        await this.#pause(host, mine);
        if (!mine()) {
          return;
        }
      } else if (this.#start.kind === "failed") {
        const { shown } = this.#start;
        this.#set(shown);
        failures += 1;
        const ms = this.#machine === null ? null : retryIn(shown, failures);
        await (ms === null ? this.#untilAsked(host, mine) : this.#wait(host, ms));
        if (!mine()) {
          return;
        }
        this.#start = { kind: "none" };
        if (ms === null || this.#wasAsked()) {
          this.#asked = false;
          failures = 0;
          this.#set({ kind: "connecting", since: host.now() });
        }
      } else {
        const started = await startDaemon(this.#machine === null ? host : inTurns(host, this.#calls), this.#machine);
        if (!mine()) {
          return;
        }
        if (started.ok) {
          this.#start = { kind: "running", folder: started.value.folder };
          this.heedWarning(started.value.outdated);
        } else if (started.error.kind === "not-installed") {
          this.#start = { kind: "failed", shown: started.error };
        } else if (started.error.kind === "failed") {
          this.#start = { kind: "failed", shown: { kind: "not-started", reason: started.error.reason } };
        } else {
          const { outcome } = started.error;
          const shown = await this.#explain(host, outcome);
          if (!mine()) {
            return;
          }
          this.#start = {
            kind: "failed",
            shown: outcome.kind === "failed" && shown.kind !== "too-old" ? { kind: "not-started", reason: outcome.error.message } : shown,
          };
        }
      }
    }
    const { folder } = this.#start;
    if (this.#machine !== null) {
      await this.#runThere(host, mine, this.#machine);
      return;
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
        case "failed":
        case "lost":
          if (this.connection.kind === "live") {
            this.#set({ kind: "connecting", since: host.now() });
          }
          await this.#wait(host, LOOK_MS);
          break;
        case "silent":
          if (this.connection.kind !== "silent") {
            this.#set({ kind: "silent", lastMessageAt: outcome.since });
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
            const placed = new Map();
            this.known = null;
            this.#placed = placed;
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
          if (this.#watch === null && outage.kind === "explained" && (ask || unanswered)) {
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
   * The loop for another machine, once collie runs there.
   *
   * @param {import("./host.js").FlowHost} host
   * @param {() => boolean} mine
   * @param {string} machine
   */
  async #runThere(host, mine, machine) {
    let failures = 0;
    while (mine()) {
      if (this.#wasAsked()) {
        this.#asked = false;
        failures = 0;
      }
      if (!host.visible()) {
        await this.#pause(host, mine);
        continue;
      }
      const outcome = await this.#session(host, mine, machine);
      if (!mine()) {
        return;
      }
      const wasLive = this.connection.kind === "live";
      failures = wasLive ? 1 : failures + 1;
      switch (outcome.kind) {
        case "asked":
        case "hidden":
          failures = 0;
          break;
        case "dead":
        case "lost":
          await this.#wait(host, LOOK_MS);
          break;
        case "silent":
          await this.#retry(host, mine, { kind: "no-answer", machine, since: outcome.since }, failures);
          break;
        case "refused":
          await this.#retry(host, mine, { kind: "wrong-protocol", daemon: outcome.daemon }, failures);
          break;
        case "failed": {
          const { outcome: called } = outcome;
          if (called.kind === "failed" && called.error.code === "bad_request" && this.known !== null) {
            const placed = new Map();
            this.known = null;
            this.#placed = placed;
            this.#set({ kind: "connecting", since: host.now() });
            failures = 0;
            break;
          }
          // Herdr lost the line during the call and may have it again already.
          if (wasLive && called.kind === "not-run" && called.reason === "not-started") {
            this.#set({ kind: "connecting", since: host.now() });
            await this.#wait(host, LOOK_MS);
          } else {
            const shown = await this.#explain(host, called);
            if (!mine()) {
              return;
            }
            await this.#retry(host, mine, shown, failures);
          }
          break;
        }
      }
    }
  }

  /**
   * @param {import("./host.js").FlowHost} host
   * @param {() => boolean} mine
   * @param {Connection} shown  Why there is no connection.
   * @param {number} failures  In a row.
   */
  async #retry(host, mine, shown, failures) {
    this.#set(shown);
    const ms = retryIn(shown, failures);
    await (ms === null ? this.#untilAsked(host, mine) : this.#wait(host, ms));
  }

  /**
   * Why a call of collie's program on another machine brought nothing.
   *
   * @param {import("./host.js").FlowHost} host
   * @param {import("./exec-link.js").NotDone} called
   * @returns {Promise<Connection>}
   */
  async #explain(host, called) {
    const machine = this.#machine ?? "";
    const at = host.now();
    switch (called.kind) {
      case "not-installed":
        return { kind: "not-found", machine };
      case "failed": {
        const { code, message } = called.error;
        if (message.includes("unrecognized subcommand")) {
          const said = await callCollie(inTurns(host, this.#calls), ["--version"], { on: machine });
          return { kind: "too-old", machine, version: said.kind === "done" ? said.stdout.trim().replace(/^collie /, "") : "" };
        }
        return code === "unavailable"
          ? { kind: "gone", lastTryAt: at }
          : { kind: "retrying", lastTryAt: at, reason: `Collie doesn't answer: ${message}` };
      }
      case "not-run":
        switch (called.reason) {
          case "unreachable":
            return { kind: "unreachable", machine, lastTryAt: at, reason: called.text };
          case "needs-login":
            return { kind: "needs-login", machine };
          case "timeout":
            return { kind: "no-answer", machine, since: this.known?.at ?? at };
          case "not-started":
            return { kind: "retrying", lastTryAt: at, reason: `Collie doesn't answer: ${called.text}` };
        }
    }
  }

  /**
   * @param {import("./host.js").FlowHost} host
   * @param {() => boolean} mine
   */
  async #untilAsked(host, mine) {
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

  /** Whether it is known why there is no connection. */
  #isExplained() {
    const { kind } = this.connection;
    return kind !== "live" && kind !== "connecting" && kind !== "silent" && kind !== "paused";
  }

  /**
   * @param {import("./host.js").FlowHost} host
   * @param {() => boolean} mine
   */
  async #pause(host, mine) {
    const before = this.connection;
    const explained = this.#isExplained();
    if (explained) {
      this.#endWatch();
    } else {
      this.#set({ kind: "paused" });
    }
    while (mine() && !host.visible()) {
      await host.sleep(LOOK_MS);
    }
    if (mine() && !explained) {
      this.#set(before.kind === "live" || before.kind === "connecting" ? { kind: "connecting", since: host.now() } : before);
    }
  }

  /**
   * @param {import("./host.js").FlowHost} host
   * @param {string} folder
   * @returns {Promise<Endpoint | null>}
   */
  async #endpoint(host, folder) {
    const read = await host.readFile(`${folder}/desktop.json`, this.#machine);
    if (read.kind !== "text") {
      return null;
    }
    const { text } = read;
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
    const called = await callCollie(host, ["events"], { on: this.#machine });
    if (called.kind === "not-installed") {
      return called;
    }
    if (called.kind !== "not-run") {
      this.heedWarning(called.outdated);
    }
    if (called.kind === "done") {
      return { kind: "port-off" };
    }
    const error = called.kind === "failed" ? called.error : { code: "error", message: called.text };
    return error.code === "unavailable"
      ? { kind: "gone", lastTryAt: host.now() }
      : { kind: "retrying", lastTryAt: host.now(), reason: `Collie doesn't answer: ${error.message}` };
  }

  /**
   * One connection, from its hello until it ends.
   *
   * @param {import("./host.js").FlowHost} host
   * @param {() => boolean} mine
   * @param {Endpoint | string} to  Collie's port here, or another machine.
   * @returns {Promise<{ kind: "dead" } | { kind: "lost" } | { kind: "silent", since: number } | { kind: "hidden" } | { kind: "asked" } | Extract<import("./tcp-link.js").LinkEvent, { kind: "refused" | "failed" }>>}
   *   `dead`: nothing there spoke as collie does. `asked`: the person did not want to wait for the first word.
   */
  async #session(host, mine, to) {
    // A run without a place is followed only after the hello, so that collie starts at its newest records.
    /** @type {Map<string, RunLog>} */
    let following = new Map();
    for (const [run, place] of this.#placed) {
      if (this.#shown().includes(run) && this.#runLogs.get(run) === place.log) {
        if (place.log.added > place.end) {
          // Herdr cut the loop off in the middle of a message: collie sends all of it again.
          place.log = place.log.upTo(place.end);
          this.#runLogs.set(run, place.log);
        }
        following.set(run, place.log);
      }
    }
    const from = { since: this.known?.cursor ?? null, logs: [...following.keys()], tail: KEPT_RECORDS };
    /** @type {import("./exec-link.js").Build} */
    const build = {
      isDue: () => !this.#buildThere.isSure,
      tell: (outdated) => {
        this.#news ||= outdated !== null && outdated !== this.#buildThere.outdated;
        this.#buildThere = { outdated: outdated ?? this.#buildThere.outdated, isSure: outdated !== null };
      },
      heed: (warned) => {
        this.heedWarning(warned);
      },
    };
    const held = { socket: null };
    this.#held = held;
    const opened = typeof to === "string" ? ok(openExecLink(host, to, this.#calls, from, build)) : await openTcpLink(host, to, from, held);
    if (!opened.ok) {
      return { kind: "dead" };
    }
    const link = opened.value;
    if (!mine()) {
      link.close();
      return { kind: "lost" };
    }
    this.#link = link;
    this.#built = null;
    this.#complete = false;
    this.#reads.wantAll(host.now());
    this.#tests.wantAll(host.now(), "panel");
    this.#follow();
    const openedAt = host.now();
    /** @type {number | null} */
    let heardAt = null;
    const lookSoon = () => host.apart((own) => own.sleep(LOOK_MS)).then(() => null);
    const readNext = () => host.apart((own) => link.next(own));
    let look = lookSoon();
    let next = readNext();
    for (;;) {
      // The look comes first: in a flood there is always a next message.
      const event = await host.wait(Promise.race([look, next]));
      if (!mine()) {
        link.close();
        return { kind: "lost" };
      }
      if (event === null) {
        look = lookSoon();
        const askedAt = link.askedAt();
        const silent = askedAt !== null && host.now() - Math.max(heardAt ?? openedAt, askedAt) >= SILENCE_MS;
        const asked = heardAt === null && this.#wasAsked();
        if (silent || asked || !host.visible()) {
          link.close();
          this.#link = null;
          if (!host.visible()) {
            return { kind: "hidden" };
          }
          if (asked) {
            return { kind: "asked" };
          }
          return { kind: "silent", since: heardAt ?? this.known?.at ?? openedAt };
        }
        if (this.#followsOthers) {
          this.#follow();
        }
        this.#send();
        this.#sendReads(host.now());
        this.#beat(host);
        continue;
      }
      switch (event.kind) {
        case "closed":
          this.#link = null;
          return { kind: heardAt === null ? "dead" : "lost" };
        case "refused":
        case "failed":
          link.close();
          this.#link = null;
          return event;
        case "following":
          following = new Map(event.logs.map((run) => [run, following.get(run) ?? new RunLog()]));
          this.#show(following);
          heardAt = host.now();
          this.#built = link.built();
          this.heedWarning(false);
          if (this.known !== null && this.connection.kind !== "live") {
            this.#set({ kind: "live", lastMessageAt: this.known.at });
            this.#sendReads(heardAt);
          }
          break;
        case "message":
          heardAt = host.now();
          for (const record of event.message.records ?? []) {
            following.get(record.process)?.append(record);
          }
          if (!event.message.more) {
            for (const log of following.values()) {
              this.#news ||= !log.caughtUp;
              log.caughtUp = true;
            }
          }
          this.#receive(host, event.message, following);
          if (this.#machine !== null) {
            this.#sendReads(heardAt);
          }
          break;
      }
      // Only now: a check that this event asked for goes with the link's next question.
      next = readNext();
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
   * @param {ReadonlyMap<string, RunLog>} following  With the records of the message.
   */
  #receive(host, message, following) {
    const at = host.now();
    const last = this.known?.snapshot.processes;
    const { processes, gone, leases, queue, builds, records, more } = message;
    const stateChanged = gone !== undefined || processes?.some(({ id, state }) => last?.get(id)?.state !== state) === true;
    const readsAsked = this.connection.kind === "live";
    if (readsAsked && message.reset) {
      this.#reads.wantAll(at);
      this.#tests.wantAll(at, "panel");
    } else if (readsAsked && last !== undefined) {
      this.#reads.heed(last, message, at);
      this.#tests.heed(last, message, at);
    }
    const known = { snapshot: applyMessage(this.known?.snapshot ?? null, message), cursor: message.cursor, at };
    const placed = new Map([...following].map(([run, log]) => [run, { log, end: log.added }]));
    // Nothing between these two: Herdr can cut code off only at a call or a loop, and then a place would not be the cursor's.
    this.known = known;
    this.#placed = placed;
    this.completeAt = more ? this.completeAt : at;
    this.#complete = !more;
    this.#news ||= message.reset || [processes, gone, leases, queue, builds, records].some((part) => part !== undefined);
    if (this.connection.kind === "live") {
      this.connection = { kind: "live", lastMessageAt: at };
      if (stateChanged) {
        this.#wokenAt = at;
        this.#wake();
      } else if (!more) {
        this.#beat(host);
      }
    } else {
      this.#set({ kind: "live", lastMessageAt: at });
      this.#sendReads(at);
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
