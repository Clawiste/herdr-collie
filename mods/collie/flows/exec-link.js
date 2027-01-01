import { PROTOCOL } from "../core/protocol.js";
import { fail, ok } from "../core/result.js";
import { HOLDER } from "../core/sections.js";
import { callCollie, notInstalled } from "./collie.js";

/** @typedef {import("./tcp-link.js").Link} Link */
/** @typedef {import("./tcp-link.js").LinkEvent} LinkEvent */
/** @typedef {Exclude<import("./collie.js").Called, { kind: "done" }>} NotDone */
/** @typedef {import("../core/protocol.js").Message & { protocol: number }} Page  What one `collie events` prints. */
/**
 * The calls that may still run on one machine: they outlive the link that made them, since Herdr's `exec` cannot be cancelled. `until` is
 * when Herdr gives up on one, for a call whose panel closed: its end is never heard of.
 *
 * @typedef {Set<{ until: number }>} Calls
 */
/**
 * Whether the daemon there is an older build than collie's program. `isDue` while that is not sure of the daemon that answers. `tell`
 * gets the sure answer, or null when a daemon answers that nobody knows yet. `heed` gets whether any other call brought the warning.
 *
 * @typedef {{ isDue: () => boolean, tell: (outdated: boolean | null) => void, heed: (warned: boolean) => void }} Build
 */
/** @typedef {{ link: Calls, lookups: Calls }} CallsThere  `lookups`: of panels that ask about folders: which repo, and whether Tuist is used. */

// Only what is on globalThis outlives a reload of the mod, and the calls do.
const kept = /** @type {{ collieCalls?: Map<string, CallsThere> }} */ (globalThis);

const MOST_CALLS = 2;
const HEARTBEAT_MS = 20_000;
/** While an older call is still out, so that a run chosen then waits no longer than this for its turn. */
const SHORT_MS = 3000;
/** On top of what collie waits by itself: the way there and back. */
const TRAVEL_MS = 5000;
/** For a page that can be large, on a slow line. Shorter than the silence after which the link gives up by itself. */
const PAGE_MS = 20_000;
/** Going down a list of runs asks for the log of the last one only. */
const SETTLE_MS = 150;
const GROUP_MS = 500;
/** When Herdr gives up on a program that names no limit. */
const EXEC_MS = 30_000;
const REQUEST_MS = 60_000;
const CLOCK_MS = 5000;
/** Runs that ended, for a panel that wants all: Herdr takes 8 MiB from a program. */
const HISTORY = 10_000;
// A collie without `--take` says this while it reads its arguments, so before it has asked its daemon for anything.
// A machine can force colours on: then their codes stand around the words.
const TAKE_UNKNOWN = /^\S*error:\S* unexpected argument '\S*--take\S*' found$/m;

const TIMES = new Set(["since", "ended_at", "output_at", "acquired_at", "expires_at", "scanned_at", "ts"]);

/**
 * @param {string} machine
 * @returns {CallsThere}  Of this window of the app, also those of a build that a reload has replaced.
 */
export function callsOn(machine) {
  const calls = (kept.collieCalls ??= new Map());
  const there = calls.get(machine) ?? { link: new Set(), lookups: new Set() };
  calls.set(machine, there);
  return there;
}

/**
 * @param {Calls} calls
 * @param {number} now
 */
function hasRoom(calls, now) {
  for (const call of calls) {
    if (call.until <= now) {
      calls.delete(call);
    }
  }
  return calls.size < MOST_CALLS;
}

/**
 * @template T
 * @param {Pick<import("./host.js").FlowHost, "now" | "sleep">} host
 * @param {Calls} calls
 * @param {number} limit  In how many ms Herdr gives up on it.
 * @param {() => Promise<T>} call  Made once there is room for it.
 * @returns {Promise<T>}
 */
async function inTurn(host, calls, limit, call) {
  while (!hasRoom(calls, host.now())) {
    await host.sleep(SETTLE_MS);
  }
  const mine = { until: host.now() + limit };
  calls.add(mine);
  const outcome = await call();
  calls.delete(mine);
  return outcome;
}

/**
 * For steps of several programs: each one has its own time limit, so each waits for its own turn.
 *
 * @param {Pick<import("./host.js").FlowHost, "exec" | "readFile" | "now" | "sleep">} host
 * @param {Calls} calls
 * @returns {Pick<import("./host.js").FlowHost, "exec" | "readFile">}
 */
export function inTurns(host, calls) {
  return {
    exec: (program, args, options) => inTurn(host, calls, options.timeout ?? EXEC_MS, () => host.exec(program, args, options)),
    readFile: (path, on) => inTurn(host, calls, EXEC_MS, () => host.readFile(path, on)),
  };
}

/**
 * @param {unknown} value  Of collie's JSON.
 * @param {number} ahead
 * @returns {unknown}  With each time as this computer's clock would have it.
 */
export function onOurClock(value, ahead) {
  if (ahead === 0) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((/** @type {unknown} */ each) => onOurClock(each, ahead));
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, /** @type {unknown} */ each]) => [
      key,
      typeof each === "number" && TIMES.has(key) ? each - ahead : onOurClock(each, ahead),
    ]),
  );
}

/**
 * @param {import("./host.js").FlowHost} host
 * @param {string} machine
 * @returns {Promise<import("../core/result.js").Result<number, Extract<NotDone, { kind: "not-run" }>>>}  How many ms its clock is ahead of
 *   ours; 0 when that cannot be told from the time the question took.
 */
export async function clockAhead(host, machine) {
  const asked = host.now();
  const said = await host.exec("date", ["+%s"], { on: machine, timeout: CLOCK_MS });
  if (said.kind === "not-run") {
    return fail(said);
  }
  const answered = host.now();
  const ahead = Math.round(Number(said.stdout) * 1000 + 500 - (asked + answered) / 2);
  return ok(said.code === 0 && Math.abs(ahead) > 500 + (answered - asked) / 2 ? ahead : 0);
}

/**
 * @param {string} method
 * @param {Record<string, unknown>} params  As for the port.
 * @returns {string[]}  What `collie --json` takes for the same.
 */
function argsOf(method, params) {
  const text = (/** @type {string} */ name) => String(params[name]);
  switch (method) {
    case "history":
      return ["history", "--all", "--limit", String(HISTORY)];
    case "tests":
      return "process" in params ? ["tests", `--run=${text("process")}`] : ["tests", "--", text("target")];
    case "problems":
      return ["problems", ...(params["rescan"] === true ? ["--rescan"] : [])];
    case "logs":
      return ["logs", `--since=${text("since")}`];
    case "stop":
      return ["stop", "--", text("target")];
    case "lease.release":
      return ["dibs", "release", text("id"), ...(params["take"] === true ? ["--take"] : [])];
    case "lease.renew":
      return ["dibs", "renew", text("id"), ...(params["take"] === true ? ["--take"] : [])];
    case "sim.set":
      return [
        "sims",
        "set",
        ...["device", "runtime", "physical", "slim"].flatMap((name) => (name in params ? [`--${name}=${text(name)}`] : [])),
        ...("head" in params ? [`--head=${params["head"] === true ? "on" : "off"}`] : []),
        "--",
        text("target"),
      ];
    case "pin.set":
      return ["pin", ...(params["pinned"] === true ? [] : ["--rm"]), "--", text("target")];
    default:
      return [method];
  }
}

/**
 * @param {string} method
 * @param {string} stdout
 * @returns {unknown}  What the port answers. Throws a SyntaxError when it was cut off.
 */
function resultOf(method, stdout) {
  if (method !== "logs") {
    return JSON.parse(stdout);
  }
  /** @type {unknown[]} */
  const lines = stdout
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => /** @type {unknown} */ (JSON.parse(line)));
  const end = /** @type {{ cursor?: string } | undefined} */ (lines.pop());
  return { records: lines, cursor: end?.cursor };
}

/**
 * @param {NotDone} called
 * @param {string} machine
 * @returns {import("../core/protocol.js").CollieError}
 */
function errorOf(called, machine) {
  switch (called.kind) {
    case "failed":
      return called.error;
    case "not-installed":
      return { code: "error", message: notInstalled(machine) };
    case "not-run":
      return { code: called.reason === "unreachable" || called.reason === "needs-login" ? "closed" : "error", message: called.text };
  }
}

// Herdr 0.1.21 can abort when a function kept elsewhere captures a waiting task's own variable that leads to what wakes the task.
function bell() {
  let ring = () => undefined;
  return {
    ring: () => {
      ring();
    },
    next: () =>
      new Promise((resolve) => {
        ring = () => {
          resolve(undefined);
        };
      }),
  };
}

/**
 * The link to collie on another machine: one short `collie events` after the other. Collie's own socket is all it needs there.
 *
 * @param {import("./host.js").FlowHost} host
 * @param {string} machine
 * @param {Calls} calls  Of that machine, shared by all its links.
 * @param {{ since: string | null, logs: string[], tail: number }} from
 * @param {Build} build
 * @returns {Link}
 */
export function openExecLink(host, machine, calls, from, build) {
  /** @type {number | null}  How many ms the machine's clock is ahead of ours; null before it was asked. */
  let ahead = null;
  const { ring, next: rung } = bell();
  /** @type {LinkEvent[]} */
  const events = [];
  /** @type {Set<(answer: import("./tcp-link.js").Answer<unknown>) => void>} */
  const waiting = new Set();
  let { since, logs } = from;
  let closed = false;
  let more = false;
  /** @type {string[] | null}  The runs that `since` has a place in; null before collie's first word. */
  let placed = null;
  /** @type {{ logs: string[], at: number, isAtOnce: boolean, done: Promise<void> } | null}  Only this call's answer counts; any other that is out was left behind. */
  let current = null;
  /** The newest `at` of `check`, and when the newest call started that collie answered. */
  let checkFrom = 0;
  let checkedAt = 0;
  let resets = 0;
  /** @type {number | null} */
  let unansweredSince = null;
  /** Not before this may a call start: after a choice, and so that a busy machine gets about two a second. */
  let notBefore = 0;

  /** @param {string[]} runs */
  const covers = (runs) => logs.every((run) => runs.includes(run));

  const needsCheck = () => checkFrom > checkedAt;

  const close = () => {
    closed = true;
    for (const answer of waiting) {
      answer(fail({ code: "closed", message: "The connection to collie closed before the answer came." }));
    }
    waiting.clear();
    ring();
  };

  /**
   * @param {{ logs: string[], at: number }} asked
   * @param {import("./collie.js").Called} called
   * @param {boolean} tellsBuild
   */
  const take = (asked, called, tellsBuild) => {
    if (called.kind !== "done") {
      close();
      events.push({ kind: "failed", outcome: called });
      return;
    }
    /** @type {unknown} */
    let page;
    try {
      page = JSON.parse(called.stdout);
    } catch {
      close();
      events.push({
        kind: "failed",
        outcome: { kind: "failed", error: { code: "error", message: "Its answer was cut off." }, outdated: false },
      });
      return;
    }
    const message = /** @type {Page} */ (page);
    if (message.protocol !== PROTOCOL) {
      const error = { code: "protocol", message: `Collie speaks protocol ${String(message.protocol)}.` };
      close();
      events.push({ kind: "refused", error, daemon: message.protocol });
      return;
    }
    if (tellsBuild) {
      build.tell(called.outdated);
    } else if (message.reset) {
      build.tell(null);
    }
    resets += message.reset ? 1 : 0;
    ({ cursor: since, more } = message);
    placed = asked.logs;
    checkedAt = asked.at;
    events.push(
      { kind: "following", logs: asked.logs },
      { kind: "message", message: /** @type {Page} */ (onOurClock(message, ahead ?? 0)) },
    );
  };

  const start = () => {
    const now = host.now();
    const isFirst = placed === null;
    // An older cursor may hold a place in a run whose records are gone. A call that does not name that run drops the place.
    const asked = isFirst && since !== null ? from.logs : logs;
    const tellsBuild = build.isDue();
    const isAtOnce = isFirst || more || tellsBuild || needsCheck();
    const wait = isAtOnce ? 0 : [...calls].some(({ until }) => until > now) ? SHORT_MS : HEARTBEAT_MS;
    const timeout = isAtOnce ? PAGE_MS : wait + TRAVEL_MS;
    // Collie's program warns each holder once per build of its daemon, and does not say which build that is. Only a name it never saw
    // gets a sure answer.
    const holder = tellsBuild ? `${HOLDER}-${Math.random().toString(36).slice(2)}` : HOLDER;
    const mine = { logs: asked, at: now, isAtOnce, done: Promise.resolve() };
    current = mine;
    unansweredSince ??= now;
    notBefore = now + GROUP_MS;
    const args = [
      "events",
      ...(since === null ? [] : [`--since=${since}`]),
      ...asked.map((run) => `--logs=${run}`),
      `--tail=${String(from.tail)}`,
      `--timeout=${String(wait)}ms`,
      `--group=${String(isAtOnce ? 0 : GROUP_MS)}ms`,
    ];
    mine.done = host.apart(async (own) => {
      const called = await callCollie(inTurns(own, calls), args, { on: machine, timeout }, holder);
      const isCurrent = current === mine;
      current = isCurrent ? null : current;
      if (called.kind !== "not-run") {
        unansweredSince = current?.at ?? null;
      }
      if ((called.kind === "done" || called.kind === "failed") && !(isCurrent && tellsBuild)) {
        build.heed(called.outdated);
      }
      if (isCurrent && !closed) {
        take(mine, called, tellsBuild);
      }
    });
  };

  /** @returns {number | null}  In how many ms a call may start; null when none is due. */
  const due = () => {
    const now = host.now();
    if (current !== null && (placed === null || (covers(current.logs) && (current.isAtOnce || !needsCheck())))) {
      return null;
    }
    const isUrgent = more && current === null;
    return Math.max(isUrgent ? 0 : notBefore - now, hasRoom(calls, now) ? 0 : SETTLE_MS);
  };

  return {
    async next(own) {
      if (ahead === null) {
        const clock = await inTurn(own, calls, CLOCK_MS, () => {
          unansweredSince = host.now();
          return clockAhead(own, machine);
        });
        unansweredSince = null;
        ahead = clock.ok ? clock.value : 0;
        if (!clock.ok) {
          close();
          return { kind: "failed", outcome: clock.error };
        }
      }
      for (;;) {
        const event = events.shift();
        if (event !== undefined) {
          return event;
        }
        if (closed) {
          return { kind: "closed", reason: "The panel closed the connection." };
        }
        const wait = due();
        if (wait !== null && wait <= 0) {
          start();
        }
        const { done } = current ?? { done: null };
        const slept = wait !== null && wait > 0 ? [own.apart((sleeping) => sleeping.sleep(wait))] : [];
        await own.wait(Promise.race([rung(), ...(done === null ? [] : [done]), ...slept]));
      }
    },
    follow(wanted) {
      logs = wanted;
      if (placed !== null && covers(placed) && (current === null || covers(current.logs))) {
        events.push({ kind: "following", logs: placed });
      } else if (placed !== null) {
        notBefore = host.now() + SETTLE_MS;
      }
      ring();
    },
    request: (method, params) =>
      new Promise((resolve) => {
        if (closed) {
          resolve(fail({ code: "closed", message: "There is no connection to collie." }));
          return;
        }
        waiting.add(resolve);
        const { cwd } = params;
        const at = { on: machine, timeout: REQUEST_MS, ...(typeof cwd === "string" ? { cwd } : {}) };
        const before = resets;
        void host.apart(async (own) => {
          let called = await callCollie(own, argsOf(method, params), at);
          if (called.kind === "failed" && TAKE_UNKNOWN.test(called.error.message) && waiting.has(resolve)) {
            // Collie gives ids again after a restart, so by now the same one could be another dib's.
            if (resets !== before) {
              waiting.delete(resolve);
              resolve(fail({ code: "closed", message: "There is no connection to collie." }));
              return;
            }
            called = await callCollie(own, argsOf(method, { ...params, take: false }), at);
          }
          if (called.kind === "done" || called.kind === "failed") {
            build.heed(called.outdated);
          }
          if (!waiting.delete(resolve)) {
            return;
          }
          if (called.kind !== "done") {
            resolve(fail(errorOf(called, machine)));
            return;
          }
          try {
            resolve(ok(onOurClock(resultOf(method, called.stdout), ahead ?? 0)));
          } catch {
            resolve(fail({ code: "error", message: "Collie's answer was cut off." }));
          }
        });
      }),
    // Collie's program does not say it.
    built: () => null,
    askedAt: () => unansweredSince,
    check(at) {
      checkFrom = Math.max(checkFrom, at);
      ring();
    },
    checkedAt: () => checkedAt,
    close,
  };
}
