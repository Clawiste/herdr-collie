import { expect, test } from "bun:test";
import { callsOn } from "../../mods/collie/flows/exec-link.js";
import { SharedLink, sharedLink } from "../../mods/collie/flows/link.js";
import { process } from "../support/samples.js";

/** @typedef {import("../../mods/collie/flows/host.js").ExecOutcome} ExecOutcome */

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** @param {string} stdout @returns {ExecOutcome} */
const printed = (stdout) => ({ kind: "exited", code: 0, stdout, stderr: "" });
/** @param {number} code @param {string} stderr @returns {ExecOutcome} */
const refused = (code, stderr) => ({ kind: "exited", code, stdout: "", stderr });

const UNREACHABLE = /** @type {const} */ ({ kind: "not-run", reason: "unreachable", text: "mini is unreachable: timed out" });
const LOGIN = /** @type {const} */ ({ kind: "not-run", reason: "needs-login", text: "mini needs a login typed by a person" });
const GONE = refused(1, '{"error":{"code":"unavailable","message":"no daemon"}}\n');
const OLD = refused(2, "error: unrecognized subcommand 'events'\n\nUsage: collie [OPTIONS]\n");
const NO_COLLIE = refused(127, "env: collie: No such file or directory\n");

async function settled() {
  for (let turn = 0; turn < 300; turn += 1) {
    await Promise.resolve();
  }
}

/**
 * A machine whose collie writes one log, line after line, with a clock that moves only when a test says so. As in Herdr, a program that
 * was given up on runs on there, and what a closed panel started never settles.
 */
function world(machine = "mini") {
  /** @type {{ at: number, owner: object, wake: () => void }[]} */
  let timers = [];
  /** @type {Set<object>} */
  const closed = new Set();
  let running = {};
  const world = {
    now: 1_000_000,
    visible: true,
    /** @type {string[]} */
    lines: [],
    /** @type {ExecOutcome | "hang" | null}  What every program there gives, in place of its answer. */
    trouble: null,
    /** @type {ExecOutcome | "hang" | null}  The same for `collie events` only. */
    events: null,
    /** @type {ExecOutcome | null}  The same for the next `collie events` only. */
    nextEvents: null,
    /** How long the line takes on top, for `collie events`. */
    slow: 0,
    /** Whether a new daemon gives the next page. */
    restarted: false,
    /** @type {Set<string> | null}  Whom collie warned that its daemon is an older build: each holder once. Null while it is none. */
    warned: null,
    /** @type {{ at: number, args: string[], until: number, ended: boolean }[]}  `until`: when it is over even if nobody waits for it. */
    ran: [],
    mostOut: 0,
    /** How many `collie events` run there now, given up on or not. */
    left: 0,
    /** @param {object} panel @param {() => void} code */
    as(panel, code) {
      running = panel;
      code();
    },
    /** @param {object} panel */
    close(panel) {
      closed.add(panel);
      timers = timers.filter(({ owner }) => owner !== panel);
    },
    /** @param {string} program @param {number} since */
    count: (program, since = 0) => world.ran.filter(({ at, args }) => at >= since && args.includes(program)).length,
    /** @param {number} ms */
    async pass(ms) {
      const end = world.now + ms;
      await settled();
      for (;;) {
        const [next] = timers.filter(({ at }) => at <= end).sort((a, b) => a.at - b.at);
        if (next === undefined) {
          break;
        }
        timers = timers.filter((timer) => timer !== next);
        world.now = Math.max(world.now, next.at);
        running = next.owner;
        next.wake();
        await settled();
      }
      world.now = end;
    },
  };
  /** @param {string[]} args */
  const page = (args) => {
    const since = args.find((arg) => arg.startsWith("--since="))?.slice(8) ?? "";
    const from = /(\d+)$/.exec(since)?.[1];
    const isFollowed = args.includes("--logs=a-1");
    const place = from === undefined ? 0 : Number(from);
    const records = isFollowed ? world.lines.slice(place).map((line) => ({ process: "a-1", ts: 1, source: "stdout", line })) : [];
    const isReset = since === "" || world.restarted;
    world.restarted = false;
    return printed(
      JSON.stringify({
        protocol: 1,
        cursor: isFollowed ? `c${String(world.lines.length)}` : "c",
        reset: isReset,
        more: false,
        ...(isReset ? { processes: [process("a-1")] } : {}),
        ...(records.length > 0 ? { records } : {}),
      }),
    );
  };
  /** @param {string} program @param {string[]} args @param {number} timeout @returns {Promise<ExecOutcome>} */
  const answerOf = async (program, args, timeout) => {
    const isEvents = args.includes("events");
    const next = isEvents ? world.nextEvents : null;
    if (next !== null) {
      world.nextEvents = null;
      return next;
    }
    const answer = world.trouble ?? (isEvents ? world.events : null);
    if (answer === "hang") {
      world.left += isEvents ? 1 : 0;
      await host.sleep(timeout);
      return { kind: "not-run", reason: "timeout", text: "timed out" };
    }
    if (answer !== null) {
      return answer;
    }
    if (program === "date") {
      return printed(String(Math.floor(world.now / 1000)));
    }
    if (program === "printenv") {
      return printed("/home/ann\n");
    }
    if (!isEvents) {
      return printed(args.includes("--version") ? "collie 0.4.0\n" : '{"running":true,"socket":"/state/collie.sock"}');
    }
    if (world.slow > 0) {
      await host.sleep(world.slow);
    }
    const wait = Number(/--timeout=(\d+)ms/.exec(args.join(" "))?.[1]);
    const known = args.find((arg) => arg.startsWith("--since="))?.slice(8);
    const end = world.now + wait;
    const isQuiet = () => !world.restarted && known === (args.includes("--logs=a-1") ? `c${String(world.lines.length)}` : "c");
    while (world.now < end && isQuiet()) {
      await host.sleep(100);
      if (world.trouble !== null && world.trouble !== "hang") {
        return world.trouble;
      }
    }
    return page(args);
  };
  /** @type {import("../../mods/collie/flows/host.js").FlowHost} */
  const host = {
    exec: async (program, args, { on, timeout = 30_000 }) => {
      expect(on).toBe(machine);
      if (closed.has(running)) {
        return new Promise(() => undefined);
      }
      const wait = world.trouble === "hang" ? undefined : /--timeout=(\d+)ms/.exec(args.join(" "))?.[1];
      const call = { at: world.now, args: [program, ...args], until: world.now + Number(wait ?? timeout), ended: false };
      world.ran.push(call);
      world.mostOut = Math.max(world.mostOut, world.ran.filter(({ until, ended }) => !ended && until > world.now).length);
      const outcome = await answerOf(program, args, timeout);
      call.ended = true;
      const holder = args.find((arg) => arg.startsWith("COLLIE_HOLDER="));
      if (outcome.kind !== "exited" || outcome.code !== 0 || holder === undefined || world.warned?.has(holder) !== false) {
        return outcome;
      }
      world.warned.add(holder);
      return { ...outcome, stderr: '{"warning":"the collie daemon runs an older build than this collie; stop it"}\n' };
    },
    connect: () => Promise.reject(new Error("The port of this computer is not the other machine's.")),
    readFile: () => Promise.reject(new Error("Not this computer's file.")),
    watchFolder: () => {
      throw new Error("Herdr watches folders of this computer only.");
    },
    sleep: (ms) =>
      new Promise((resolve) => {
        if (closed.has(running)) {
          return;
        }
        timers.push({
          at: world.now + ms,
          owner: running,
          wake: () => {
            resolve(undefined);
          },
        });
      }),
    now: () => world.now,
    visible: () => world.visible,
    wait: (promise) => promise,
    apart: (work) => work(host),
  };
  return Object.assign(world, { host });
}

/** @param {ReturnType<typeof world>} around @param {SharedLink} link @param {string[]} logs */
async function open(around, link, logs = ["a-1"]) {
  const panel = {};
  const subscription = link.subscribe({ logs, wake: () => undefined });
  const tick = async () => {
    for (;;) {
      void subscription.takeRun()?.(around.host);
      await around.host.sleep(500);
    }
  };
  around.as(panel, () => void tick());
  await settled();
  return {
    /** @param {import("../../mods/collie/flows/reads.js").WantedBy} by */
    want: (by) => {
      around.as(panel, () => {
        subscription.want("/code/app", ["targets"], around.now, by);
      });
    },
    /** As at a reload of the mod: its code stops, and nothing is told. */
    leave: () => {
      around.close(panel);
    },
    end: () => {
      around.close(panel);
      around.as(panel, subscription.end);
    },
  };
}

/** @param {SharedLink} link */
const linesOf = (link) =>
  link
    .log("a-1")
    ?.records()
    .map(({ line }) => line);

async function live() {
  const around = world();
  around.lines = ["one"];
  const link = new SharedLink("mini");
  const panel = await open(around, link);
  await around.pass(SECOND);
  expect(link.connection.kind).toBe("live");
  expect(linesOf(link)).toEqual(["one"]);
  return { around, link, panel };
}

test("live without this computer's port or files; idle it makes one call each 20 s, and a line comes at the next look", async () => {
  const { around, link } = await live();
  const since = around.now;
  await around.pass(2 * MINUTE);
  expect(around.count("events", since)).toBeLessThanOrEqual(6);
  expect(around.count("daemon")).toBe(1);
  around.lines.push("two");
  await around.pass(SECOND);
  expect(linesOf(link)).toEqual(["one", "two"]);
});

test("not reached: what is known stays, tries slow down to one each 30 s, and once back no line is lost or doubled", async () => {
  const { around, link } = await live();
  around.trouble = UNREACHABLE;
  await around.pass(SECOND);
  expect(link.connection).toMatchObject({ kind: "unreachable", machine: "mini", reason: "mini is unreachable: timed out" });
  expect(link.known?.snapshot.processes.has("a-1")).toBe(true);
  const since = around.now;
  await around.pass(10 * MINUTE);
  expect(around.ran.filter(({ at }) => at >= since).length).toBeLessThanOrEqual(25);
  expect(around.ran.filter(({ at }) => at >= around.now - 2 * MINUTE).length).toBeGreaterThanOrEqual(3);
  around.lines.push("two", "three");
  around.trouble = null;
  await around.pass(31 * SECOND);
  expect(link.connection.kind).toBe("live");
  expect(linesOf(link)).toEqual(["one", "two", "three"]);
  expect(around.count("daemon")).toBe(1);
});

test("the mod is loaded anew while it waits there, and a run is chosen: never more than two calls are out", async () => {
  const around = world();
  /** @type {import("../../mods/collie/flows/exec-link.js").Calls} */
  const calls = new Set();
  const first = await open(around, new SharedLink("mini", calls), []);
  await around.pass(2 * SECOND);
  first.leave();
  const link = new SharedLink("mini", calls);
  await open(around, link, []);
  await around.pass(2 * SECOND);
  expect(link.connection.kind).toBe("live");
  await open(around, link, ["a-1"]);
  await around.pass(5 * SECOND);
  expect(around.count("--logs=a-1")).toBeGreaterThan(0);
  expect(around.mostOut).toBe(2);
});

test("the link that the panels share counts its calls where a mod that is loaded anew finds them", async () => {
  const around = world("shared-mini");
  const { end } = await open(around, sharedLink("shared-mini"));
  await around.pass(2 * SECOND);
  expect(callsOn("shared-mini").link.size).toBe(1);
  expect(callsOn("shared-mini").lookups.size).toBe(0);
  end();
  await around.pass(30 * SECOND);
});

test("frozen, and the mod is loaded anew every few seconds: never more than two programs hang there", async () => {
  const around = world();
  around.trouble = "hang";
  /** @type {import("../../mods/collie/flows/exec-link.js").Calls} */
  const calls = new Set();
  for (let build = 0; build < 20; build += 1) {
    const { leave } = await open(around, new SharedLink("mini", calls));
    await around.pass(3 * SECOND);
    leave();
  }
  expect(around.mostOut).toBe(2);
  around.trouble = null;
  const link = new SharedLink("mini", calls);
  await open(around, link);
  await around.pass(35 * SECOND);
  expect(link.connection.kind).toBe("live");
});

test("a cursor that collie refuses is dropped, and all is asked for again at once, without a word about trouble", async () => {
  const { around, link } = await live();
  around.nextEvents = refused(1, '{"error":{"code":"bad_request","message":"not a cursor"}}\n');
  around.lines.push("two");
  /** @type {Set<string>} */
  const kinds = new Set();
  for (let step = 0; step < 20; step += 1) {
    await around.pass(100);
    kinds.add(link.connection.kind);
  }
  expect([...kinds].filter((kind) => kind !== "live" && kind !== "connecting")).toEqual([]);
  expect(around.nextEvents).toBeNull();
  expect(link.connection.kind).toBe("live");
  expect(linesOf(link)).toEqual(["one", "two"]);
});

/** Who asked for `collie events`, each name once. @param {ReturnType<typeof world>} around */
const askers = (around) =>
  new Set(around.ran.flatMap(({ args }) => (args.includes("events") ? args.filter((arg) => arg.startsWith("COLLIE_HOLDER=")) : [])));

test("an older daemon: the mod that is loaded anew says so too, though collie warned the panel before", async () => {
  const around = world();
  around.warned = new Set();
  const first = new SharedLink("mini");
  const { leave } = await open(around, first);
  await around.pass(SECOND);
  expect(first.outdated).toBe(true);
  leave();
  await around.pass(30 * SECOND);
  const link = new SharedLink("mini");
  await open(around, link);
  await around.pass(SECOND);
  expect(link.outdated).toBe(true);
});

test("an older daemon: what is said stays over a restart of the same build, and ends with a daemon that is none", async () => {
  const around = world();
  around.warned = new Set();
  const link = new SharedLink("mini");
  await open(around, link);
  await around.pass(SECOND);
  around.restarted = true;
  for (let step = 0; step < 30; step += 1) {
    await around.pass(100);
    expect(link.outdated).toBe(true);
  }
  around.warned = null;
  around.restarted = true;
  await around.pass(2 * SECOND);
  expect(link.outdated).toBe(false);
  expect(around.count("daemon")).toBe(1);
});

test("an older daemon: a dropped line loses nothing and costs no new name", async () => {
  const around = world();
  around.warned = new Set();
  const link = new SharedLink("mini");
  await open(around, link);
  await around.pass(SECOND);
  for (let drop = 0; drop < 3; drop += 1) {
    around.trouble = UNREACHABLE;
    await around.pass(5 * SECOND);
    around.trouble = null;
    await around.pass(MINUTE);
    expect(link.connection.kind).toBe("live");
    expect(link.outdated).toBe(true);
  }
  expect(askers(around).size).toBe(2);
});

test("an older daemon: when only the panel that asked closes before the answer, the next one finds out", async () => {
  const around = world();
  around.warned = new Set();
  const link = new SharedLink("mini");
  await around.host.exec("env", ["COLLIE_HOLDER=herdr-collie", "collie", "--json", "daemon"], { on: "mini" });
  around.events = "hang";
  const { end } = await open(around, link);
  await around.pass(2 * SECOND);
  end();
  around.events = null;
  const told = askers(around);
  expect(told.size).toBe(1);
  around.warned = new Set([...around.warned, ...told]);
  await open(around, link);
  await around.pass(40 * SECOND);
  expect(link.connection.kind).toBe("live");
  expect(link.outdated).toBe(true);
});

test("an older daemon: a program that was updated under it is noticed at the next call", async () => {
  const { around, link } = await live();
  expect(link.outdated).toBe(false);
  around.warned = new Set();
  await around.pass(25 * SECOND);
  expect(link.outdated).toBe(true);
});

test("a new connection behind two calls that hang: no answer is said only 25 s after its own call went out", async () => {
  const around = world();
  /** @type {import("../../mods/collie/flows/exec-link.js").Calls} */
  const calls = new Set();
  const link = new SharedLink("mini", calls);
  const { end } = await open(around, link);
  await around.pass(SECOND);
  end();
  await around.pass(30 * SECOND);
  calls.add({ until: around.now + 24 * SECOND }).add({ until: around.now + 24 * SECOND });
  around.lines.push("one");
  await open(around, link);
  const since = around.now;
  /** @type {Set<string>} */
  const kinds = new Set();
  for (let step = 0; step < 230; step += 1) {
    await around.pass(100);
    kinds.add(link.connection.kind);
  }
  expect(around.count("events", since)).toBe(0);
  around.slow = 10 * SECOND;
  for (let step = 0; step < 150; step += 1) {
    await around.pass(100);
    kinds.add(link.connection.kind);
  }
  expect([...kinds].sort()).toEqual(["connecting", "live"]);
  expect(linesOf(link)).toEqual(["one"]);
});

test("Try again does not wait for the next try", async () => {
  const { around, link } = await live();
  around.trouble = UNREACHABLE;
  await around.pass(5 * MINUTE);
  around.trouble = null;
  await around.pass(0);
  expect(link.connection.kind).toBe("unreachable");
  link.tryNow();
  await around.pass(SECOND);
  expect(link.connection.kind).toBe("live");
});

test("frozen: it is said within half a minute, and in an hour few calls pile up there", async () => {
  const { around, link } = await live();
  around.trouble = "hang";
  await around.pass(50 * SECOND);
  expect(link.connection).toMatchObject({ kind: "no-answer", machine: "mini" });
  await around.pass(60 * MINUTE);
  expect(around.left).toBeLessThanOrEqual(2);
  expect(around.ran.length).toBeLessThan(40);
  around.lines.push("two");
  around.trouble = null;
  link.tryNow();
  await around.pass(6 * SECOND);
  expect(link.connection.kind).toBe("live");
  expect(linesOf(link)).toEqual(["one", "two"]);
});

/** @type {[string, ExecOutcome, ExecOutcome | null, object, boolean][]}  Whether it is tried again by itself. */
const TROUBLES = [
  ["a login is needed", LOGIN, null, { kind: "needs-login", machine: "mini" }, true],
  ["collie is not there", NO_COLLIE, null, { kind: "not-found", machine: "mini" }, false],
  ["its collie has no events", OLD, OLD, { kind: "too-old", machine: "mini", version: "0.4.0" }, false],
  [
    "another protocol",
    printed('{"protocol":2,"cursor":"c"}'),
    printed('{"protocol":2,"cursor":"c"}'),
    { kind: "wrong-protocol", daemon: 2 },
    false,
  ],
  ["its daemon is gone", GONE, GONE, { kind: "gone" }, true],
];

test.each(TROUBLES)(
  "%s: that is said, with the known data, and after a cure the panel is back",
  async (_name, all, events, shown, byItself) => {
    const { around, link } = await live();
    around.events = events;
    around.trouble = events === null ? all : null;
    await around.pass(25 * SECOND);
    expect(link.connection).toMatchObject(shown);
    expect(linesOf(link)).toEqual(["one"]);
    around.events = null;
    around.trouble = null;
    const since = around.now;
    await around.pass(MINUTE);
    expect(link.connection.kind === "live").toBe(byItself);
    expect(around.ran.some(({ at }) => at >= since)).toBe(byItself);
    link.tryNow();
    await around.pass(3 * SECOND);
    expect(link.connection.kind).toBe("live");
  },
);

test("a machine that could not be reached when the panel opened starts collie once it can", async () => {
  const around = world();
  around.trouble = UNREACHABLE;
  const link = new SharedLink("mini");
  await open(around, link);
  await around.pass(MINUTE);
  expect(link.connection.kind).toBe("unreachable");
  around.trouble = null;
  await around.pass(31 * SECOND);
  expect(link.connection.kind).toBe("live");
});

test("a hidden window asks nothing there, and shown again it goes on from the same place", async () => {
  const { around, link } = await live();
  around.visible = false;
  await around.pass(SECOND);
  const since = around.now;
  await around.pass(10 * MINUTE);
  expect(around.ran.filter(({ at }) => at >= since)).toEqual([]);
  around.lines.push("two");
  around.visible = true;
  await around.pass(2 * SECOND);
  expect(link.connection.kind).toBe("live");
  expect(linesOf(link)).toEqual(["one", "two"]);
});

test("the panel that keeps the link up closes: the other one goes on from the same place, and never more than two calls are out", async () => {
  const { around, link, panel } = await live();
  await open(around, link);
  await around.pass(SECOND);
  panel.end();
  around.lines.push("two");
  await around.pass(2 * SECOND);
  expect(link.connection.kind).toBe("live");
  expect(linesOf(link)).toEqual(["one", "two"]);
  expect(around.count("daemon")).toBe(1);
});

test("what the panel reads by itself waits for one check for all, which comes at once and not after 20 s", async () => {
  const { around, panel } = await live();
  await around.pass(2 * SECOND);
  const since = around.now;
  panel.want("panel");
  panel.want("panel");
  expect(around.count("targets", since)).toBe(0);
  await around.pass(200);
  const asked = around.ran.filter(({ at }) => at >= since).map(({ args }) => args);
  expect(asked.map((args) => args.includes("events"))).toEqual([true, false]);
  expect(asked[0]).toContain("--timeout=0ms");
  expect(asked[1]).toContain("targets");
  await around.pass(MINUTE);
  expect(around.count("targets", since)).toBe(1);
  expect(around.count("--timeout=0ms", since)).toBe(1);
});

test("somebody stopped collie there: the check says so and the panel's read stays back, so nothing starts it again", async () => {
  const { around, link, panel } = await live();
  await around.pass(2 * SECOND);
  const since = around.now;
  around.events = GONE;
  panel.want("panel");
  await around.pass(200);
  expect(link.connection.kind).toBe("gone");
  await around.pass(MINUTE);
  const others = around.ran.filter(({ at, args }) => at >= since && args.includes("--json") && !args.includes("events"));
  expect(others).toEqual([]);
  around.events = null;
  await around.pass(31 * SECOND);
  expect(link.connection.kind).toBe("live");
  expect(around.count("targets", since)).toBeGreaterThan(0);
  expect(around.count("daemon")).toBe(1);
});

test("what the person's key reads waits for no check", async () => {
  const { around, panel } = await live();
  await around.pass(2 * SECOND);
  const since = around.now;
  panel.want("person");
  await around.pass(0);
  expect(around.count("targets", since)).toBe(1);
  expect(around.count("events", since)).toBe(0);
});

test("with the last panel closed nothing is asked any more", async () => {
  const { around, link, panel } = await live();
  panel.end();
  const since = around.now;
  await around.pass(5 * MINUTE);
  expect(around.ran.filter(({ at }) => at >= since)).toEqual([]);
  expect(link.connection.kind).toBe("paused");
});
