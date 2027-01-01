import { expect, test } from "bun:test";
import { callsOn, inTurns, openExecLink } from "../../mods/collie/flows/exec-link.js";
import { findPlace } from "../../mods/collie/flows/place.js";
import { process } from "../support/samples.js";

/** @typedef {import("../../mods/collie/flows/host.js").ExecOutcome} ExecOutcome */
/** @typedef {{ args: string[], holder: string, on: string | null, timeout: number | undefined, at: number, answer: (outcome: ExecOutcome) => void }} Call */

const PAGE = { protocol: 1, cursor: "c1", changed: true, more: false, records: [] };
const WARNING = '{"warning":"the collie daemon runs an older build than this collie; stop it"}\nssh: slow\n';

/** @param {object} page @param {string} stderr @returns {ExecOutcome} */
const said = (page, stderr = "") => ({ kind: "exited", code: 0, stdout: `${JSON.stringify({ ...PAGE, ...page })}\n`, stderr });

async function settled() {
  for (let turn = 0; turn < 50; turn += 1) {
    await Promise.resolve();
  }
}

/**
 * A machine whose collie answers only when the test says so, with a clock that only the test moves.
 *
 * @param {{ since?: string | null, logs?: string[], calls?: import("../../mods/collie/flows/exec-link.js").Calls, clockAhead?: number, clock?: ExecOutcome | null }} options
 *   `clock`: what comes in place of the time there.
 */
function machine({ since = null, logs = [], calls = new Set(), clockAhead = 0, clock = null } = {}) {
  /** @type {{ at: number, wake: () => void }[]} */
  let timers = [];
  const around = {
    now: 1_000_000,
    /** @type {Call[]}  Of `collie events`. */
    asked: [],
    /** @type {string[]}  The other programs, as lines. */
    ran: [],
    /** @type {(line: string) => ExecOutcome | Promise<ExecOutcome>}  To a request. */
    request: () => ({ kind: "exited", code: 0, stdout: "{}", stderr: "" }),
    /** The calls that no answer came to yet. */
    out: 0,
    mostOut: 0,
    warnings: 0,
    /** Whether the link is to find out if the daemon is an older build, and what it found. */
    isDue: false,
    /** @type {(boolean | null)[]} */
    builds: [],
    /** @param {number} ms */
    async pass(ms) {
      const end = around.now + ms;
      await settled();
      for (;;) {
        const [next] = timers.filter(({ at }) => at <= end).sort((a, b) => a.at - b.at);
        if (next === undefined) {
          break;
        }
        timers = timers.filter((timer) => timer !== next);
        around.now = Math.max(around.now, next.at);
        next.wake();
        await settled();
      }
      around.now = end;
    },
    /** @returns {Call} */
    get last() {
      const call = around.asked.at(-1);
      if (call === undefined) {
        throw new Error("The link asked collie nothing.");
      }
      return call;
    },
  };
  const host = /** @type {import("../../mods/collie/flows/host.js").FlowHost} */ (
    /** @type {unknown} */ ({
      now: () => around.now,
      wait: (/** @type {Promise<unknown>} */ promise) => promise,
      apart: (/** @type {(own: unknown) => Promise<unknown>} */ work) => work(host),
      sleep: (/** @type {number} */ ms) =>
        new Promise((resolve) => {
          timers.push({
            at: around.now + ms,
            wake: () => {
              resolve(undefined);
            },
          });
        }),
      /** @type {import("../../mods/collie/flows/host.js").FlowHost["exec"]} */
      exec: (program, args, { on, timeout }) => {
        if (program === "date") {
          const seconds = Math.floor((around.now + clockAhead) / 1000);
          return Promise.resolve(clock ?? { kind: "exited", code: 0, stdout: `${String(seconds)}\n`, stderr: "" });
        }
        const own = args.slice(args.indexOf("--json") + 1);
        if (own[0] !== "events") {
          around.ran.push(own.join(" "));
          return Promise.resolve(around.request(own.join(" ")));
        }
        around.out += 1;
        around.mostOut = Math.max(around.mostOut, around.out);
        return new Promise((resolve) => {
          around.asked.push({
            args: own.slice(1),
            holder: args.find((arg) => arg.startsWith("COLLIE_HOLDER="))?.slice(14) ?? "",
            on,
            timeout,
            at: around.now,
            answer: (outcome) => {
              around.out -= 1;
              resolve(outcome);
            },
          });
        });
      },
    })
  );
  const link = openExecLink(
    host,
    "mini",
    calls,
    { since, logs, tail: 5000 },
    {
      isDue: () => around.isDue,
      tell: (outdated) => {
        around.isDue = outdated === null;
        around.builds.push(outdated);
      },
      heed: (warned) => {
        around.warnings += warned ? 1 : 0;
      },
    },
  );
  /** @type {import("../../mods/collie/flows/tcp-link.js").LinkEvent[]} */
  const events = [];
  void (async () => {
    for (;;) {
      const event = await link.next(host);
      events.push(event);
      if (event.kind === "closed" || event.kind === "failed" || event.kind === "refused") {
        return;
      }
    }
  })();
  const cursors = () => events.flatMap((event) => (event.kind === "message" ? [event.message.cursor] : []));
  return Object.assign(around, { link, events, cursors, host });
}

/** @param {Call} call @param {string} name */
const flag = ({ args }, name) => args.filter((arg) => arg.startsWith(`--${name}=`)).map((arg) => arg.slice(name.length + 3));

test("the first call answers at once, the next one waits 20 s there, from the cursor and with the runs on show", async () => {
  const there = machine({ logs: ["web 1"] });
  await there.pass(0);
  expect(there.last.args).toEqual(["--logs=web 1", "--tail=5000", "--timeout=0ms", "--group=0ms"]);
  expect(there.last.on).toBe("mini");
  expect(there.last.timeout).toBe(20_000);
  there.last.answer(said({ cursor: "c1" }));
  await there.pass(499);
  expect(there.asked.length).toBe(1);
  await there.pass(1);
  expect(there.last.args).toEqual(["--since=c1", "--logs=web 1", "--tail=5000", "--timeout=20000ms", "--group=500ms"]);
  expect(there.last.timeout).toBe(25_000);
  expect(there.events.map(({ kind }) => kind)).toEqual(["following", "message"]);
});

test("more is asked for at once and without waiting there; after that, a call each half second", async () => {
  const there = machine();
  await there.pass(0);
  there.last.answer(said({ cursor: "c1", more: true }));
  await there.pass(0);
  expect([there.asked.length, flag(there.last, "group"), flag(there.last, "timeout")]).toEqual([2, ["0ms"], ["0ms"]]);
  expect(there.last.timeout).toBe(20_000);
  there.last.answer(said({ cursor: "c2" }));
  await there.pass(500);
  const before = there.asked.length;
  for (let step = 0; step < 100; step += 1) {
    if (there.out > 0) {
      there.last.answer(said({ cursor: `d${String(step)}` }));
    }
    await there.pass(100);
  }
  expect(there.asked.length - before).toBeGreaterThanOrEqual(18);
  expect(there.asked.length - before).toBeLessThanOrEqual(20);
});

test("quiet machine, and a run is chosen: it is asked for after 150 ms, and what the older call says later changes nothing", async () => {
  const there = machine();
  await there.pass(0);
  there.last.answer(said({ cursor: "c1" }));
  await there.pass(500);
  const old = there.last;
  there.link.follow(["ended-1"]);
  await there.pass(149);
  expect(there.last).toBe(old);
  await there.pass(1);
  expect([flag(there.last, "since"), flag(there.last, "logs"), flag(there.last, "timeout")]).toEqual([["c1"], ["ended-1"], ["3000ms"]]);
  there.last.answer(said({ cursor: "c2" }));
  await there.pass(0);
  old.answer(said({ cursor: "late" }));
  await there.pass(500);
  expect(there.cursors()).toEqual(["c1", "c2"]);
  expect(flag(there.last, "since")).toEqual(["c2"]);
  expect(flag(there.last, "timeout")).toEqual(["20000ms"]);
});

test("a check asks at once beside the call that waits there, however many want one, and what it proves is up to its own start", async () => {
  const there = machine();
  await there.pass(0);
  there.last.answer(said({ cursor: "c1" }));
  await there.pass(500);
  there.link.check(there.now);
  there.link.check(there.now - 200);
  await there.pass(499);
  expect(there.asked).toHaveLength(2);
  await there.pass(1);
  expect(there.asked).toHaveLength(3);
  const check = there.last;
  expect([flag(check, "since"), flag(check, "timeout"), flag(check, "group")]).toEqual([["c1"], ["0ms"], ["0ms"]]);
  await there.pass(800);
  const later = there.now;
  there.link.check(later);
  await there.pass(1000);
  expect(there.asked).toHaveLength(3);
  check.answer(said({ cursor: "c2" }));
  await there.pass(0);
  expect(there.link.checkedAt()).toBe(check.at);
  expect(there.asked).toHaveLength(4);
  expect(flag(there.last, "timeout")).toEqual(["0ms"]);
  there.last.answer(said({ cursor: "c3" }));
  await there.pass(500);
  expect(there.link.checkedAt()).toBeGreaterThanOrEqual(later);
  expect(flag(there.last, "timeout")).toEqual(["3000ms"]);
  expect(there.mostOut).toBe(2);
});

test("three choices in a row: never more than two calls at once, and the last choice waits 3 s at most", async () => {
  const there = machine();
  await there.pass(0);
  there.last.answer(said({ cursor: "c1" }));
  await there.pass(500);
  for (const run of ["a-1", "a-2", "a-3"]) {
    there.link.follow([run]);
    await there.pass(200);
  }
  expect(there.asked.map((call) => flag(call, "logs"))).toEqual([[], [], ["a-1"]]);
  expect(there.mostOut).toBe(2);
  await there.pass(2000);
  there.last.answer(said({ cursor: "c2" }));
  await there.pass(150);
  expect(flag(there.last, "logs")).toEqual(["a-3"]);
  expect(there.mostOut).toBe(2);
});

test("going down the list asks only for the run it ends on, and a run that is followed already costs no call", async () => {
  const there = machine();
  await there.pass(0);
  there.last.answer(said({ cursor: "c1" }));
  await there.pass(500);
  for (const run of ["a-1", "a-2", "a-3"]) {
    there.link.follow([run]);
    await there.pass(100);
  }
  await there.pass(100);
  expect(there.asked.slice(2).map((call) => flag(call, "logs"))).toEqual([["a-3"]]);
  there.last.answer(said({ cursor: "c2" }));
  await there.pass(500);
  const before = there.asked.length;
  there.link.follow(["a-3"]);
  await there.pass(1000);
  expect(there.asked.length).toBe(before);
  expect(there.events.at(-1)).toEqual({ kind: "following", logs: ["a-3"] });
});

test("frozen: the calls that were left behind count for the next link too, until Herdr has given up on them", async () => {
  /** @type {import("../../mods/collie/flows/exec-link.js").Calls} */
  const calls = new Set();
  const until = 1_000_000 + 4000;
  calls.add({ until }).add({ until });
  const there = machine({ calls });
  await there.pass(3900);
  expect(there.asked.length).toBe(0);
  await there.pass(200);
  expect(there.asked.length).toBe(1);
});

test("a build of the mod that is loaded anew finds the calls that the one before it left behind", async () => {
  /** @type {unknown} */
  const anew = await import(`${import.meta.dir}/../../mods/collie/flows/exec-link.js?anew`);
  const again = /** @type {typeof import("../../mods/collie/flows/exec-link.js")} */ (anew);
  expect(again.callsOn).not.toBe(callsOn);
  expect(again.callsOn("reloaded")).toBe(callsOn("reloaded"));
  expect(callsOn("another")).not.toBe(callsOn("reloaded"));
});

/** @type {[string, ExecOutcome, object][]} */
const ENDINGS = [
  [
    "the machine is not reached",
    { kind: "not-run", reason: "unreachable", text: "no way" },
    { kind: "failed", outcome: { reason: "unreachable", text: "no way" } },
  ],
  ["the call hangs", { kind: "not-run", reason: "timeout", text: "" }, { kind: "failed", outcome: { reason: "timeout" } }],
  [
    "the daemon is gone",
    { kind: "exited", code: 1, stdout: "", stderr: '{"error":{"code":"unavailable","message":"no daemon"}}\n' },
    { kind: "failed", outcome: { kind: "failed", error: { code: "unavailable" } } },
  ],
  [
    "the answer was cut off",
    { kind: "exited", code: 0, stdout: '{"protocol":1,"cur', stderr: "" },
    { kind: "failed", outcome: { kind: "failed", error: { message: "Its answer was cut off." } } },
  ],
  ["another protocol", said({ protocol: 2 }), { kind: "refused", daemon: 2 }],
];

test.each(ENDINGS)("%s: the link ends with that, once, and asks nothing more", async (_name, outcome, event) => {
  const there = machine();
  await there.pass(0);
  there.last.answer(said({ cursor: "c1" }));
  await there.pass(500);
  const waiting = there.asked.length;
  there.last.answer(outcome);
  await there.pass(60_000);
  expect(there.events.slice(2)).toMatchObject([event]);
  expect(there.asked.length).toBe(waiting);
  expect(await there.link.request("targets", {})).toMatchObject({ ok: false, error: { code: "closed" } });
});

test("a machine that does not even say its time is not asked for collie", async () => {
  const there = machine({ clock: { kind: "not-run", reason: "needs-login", text: "a person must log in" } });
  await there.pass(0);
  expect(there.events).toMatchObject([{ kind: "failed", outcome: { reason: "needs-login" } }]);
  expect(there.asked.length).toBe(0);
});

test("times come by this computer's clock, whichever way the other one is off; under a second is not told apart from the way there", async () => {
  for (const [clockAhead, shown] of [
    [3_600_000, 5_000_000],
    [-3_600_000, 12_200_000],
    [300, 8_600_000],
  ]) {
    const there = machine({ clockAhead: Number(clockAhead) });
    await there.pass(0);
    there.last.answer(said({ processes: [process("a-1", { since: 8_600_000, ended_at: null, port: 8_600_000 })] }));
    await there.pass(0);
    const { message } = /** @type {{ message: import("../../mods/collie/core/protocol.js").Message }} */ (there.events[1]);
    const [run] = message.processes ?? [];
    expect(Math.abs((run?.since ?? 0) - Number(shown))).toBeLessThanOrEqual(1000);
    expect([run?.ended_at, run?.port]).toEqual([null, 8_600_000]);
  }
});

test("an answer of over 256 KB, with text that is not English and a warning beside it, comes whole", async () => {
  const there = machine();
  await there.pass(0);
  const line = "kůň 馬 🐎 ".repeat(40_000);
  const records = [{ process: "a-1", seq: 1, ts: 1, stream: "stdout", line }];
  there.last.answer(said({ records }, WARNING));
  await there.pass(0);
  expect(there.events[1]).toMatchObject({ kind: "message", message: { records } });
  expect(there.warnings).toBe(1);
});

test("the warning about an older daemon counts also in an answer that came too late", async () => {
  const there = machine({ logs: ["a-1"] });
  await there.pass(0);
  there.last.answer(said({}));
  await there.pass(1000);
  const older = there.last;
  there.link.follow(["a-1", "a-2"]);
  await there.pass(1000);
  expect(there.last).not.toBe(older);
  older.answer(said({ cursor: "late" }, WARNING));
  await there.pass(0);
  expect(there.warnings).toBe(1);
  there.link.close();
  there.last.answer(said({}, WARNING));
  await there.pass(0);
  expect(there.warnings).toBe(2);
  expect(there.cursors()).toEqual(["c1"]);
});

test("a new holder's name is used only until the daemon's build is known, and again after a reset; requests keep the usual one", async () => {
  const there = machine();
  there.isDue = true;
  await there.pass(0);
  const first = there.last;
  first.answer(said({ reset: true }, WARNING));
  await there.pass(500);
  const second = there.last;
  second.answer(said({ reset: true }));
  await there.pass(500);
  const third = there.last;
  expect(third.args).toContain("--timeout=0ms");
  third.answer(said({}));
  await there.pass(500);
  expect(second.holder).toBe("herdr-collie");
  expect(there.last.holder).toBe("herdr-collie");
  expect(first.holder).toMatch(/^herdr-collie-\w+$/);
  expect(third.holder).toMatch(/^herdr-collie-\w+$/);
  expect(third.holder).not.toBe(first.holder);
  expect(there.builds).toEqual([true, null, false]);
  expect(there.warnings).toBe(0);
});

test("a look-up of several slow programs takes a place for each one, so never more than two are out, and all of them end", async () => {
  /** @type {import("../../mods/collie/flows/exec-link.js").Calls} */
  const calls = new Set();
  const there = machine();
  const { host } = there;
  let out = 0;
  let mostOut = 0;
  /** @template T @param {T} answer @returns {Promise<T>} */
  const slowly = async (answer) => {
    out += 1;
    mostOut = Math.max(mostOut, out);
    await host.sleep(25_000);
    out -= 1;
    return answer;
  };
  const slow = inTurns(
    {
      now: host.now,
      sleep: host.sleep,
      exec: (_program, _args, { cwd = "" }) => slowly({ kind: "exited", code: 0, stdout: `${cwd}\n`, stderr: "" }),
      readFile: (path) => slowly(path === "/code/.git/HEAD" ? { kind: "text", text: "ref: x\n" } : { kind: "absent" }),
    },
    calls,
  );
  /** @type {(string | undefined)[]} */
  const roots = [];
  for (const folder of ["/code/a", "/code/b", "/code/c"]) {
    void findPlace(slow, folder, "mini").then((place) => roots.push(place?.root));
  }
  await there.pass(600_000);
  expect(roots).toEqual(["/code", "/code", "/code"]);
  expect(mostOut).toBe(2);
  expect(calls.size).toBe(0);
});

test("a request is one program with each value as its own argument, and an open one fails when the link closes", async () => {
  const there = machine();
  await there.pass(0);
  const TARGET = "web $(x); rm";
  /** @type {[string, Record<string, unknown>][]} */
  const requests = [
    ["targets", {}],
    ["tests", { target: TARGET }],
    ["tests", { process: "unit 7" }],
    ["problems", { rescan: true }],
    ["stop", { target: TARGET }],
    ["lease.release", { id: 5, take: true }],
    ["lease.renew", { id: 5, take: true }],
    ["sim.set", { target: TARGET, device: "iPhone 17", head: false }],
    ["pin.set", { target: TARGET, pinned: true }],
    ["pin.set", { target: TARGET, pinned: false }],
  ];
  for (const [method, params] of requests) {
    await there.link.request(method, { cwd: "/code", ...params });
  }
  expect(there.ran).toEqual([
    "targets",
    `tests -- ${TARGET}`,
    "tests --run=unit 7",
    "problems --rescan",
    `stop -- ${TARGET}`,
    "dibs release 5 --take",
    "dibs renew 5 --take",
    `sims set --device=iPhone 17 --head=off -- ${TARGET}`,
    `pin -- ${TARGET}`,
    `pin --rm -- ${TARGET}`,
  ]);
  const open = there.link.request("targets", {});
  there.link.close();
  expect(await open).toMatchObject({ ok: false, error: { code: "closed" } });
});

test.each([
  ["unreachable", "closed"],
  ["needs-login", "closed"],
  ["timeout", "error"],
  ["not-started", "error"],
])("a request that did not run there (%s) fails as %s: only closed is asked again by itself", async (reason, code) => {
  const there = machine();
  await there.pass(0);
  there.request = () => /** @type {ExecOutcome} */ ({ kind: "not-run", reason, text: "no way" });
  expect(await there.link.request("targets", {})).toEqual({ ok: false, error: { code, message: "no way" } });
});

/** @type {ExecOutcome}  What collie 0.2.0 prints. */
const NO_TAKE = {
  kind: "exited",
  code: 2,
  stdout: "",
  stderr: `error: unexpected argument '--take' found

  tip: to pass '--take' as a value, use '-- --take'

Usage: collie dibs release <ID>

For more information, try '--help'.
`,
};

const [RED, YELLOW, PLAIN] = ["\u001b[31m", "\u001b[33m", "\u001b[0m"];

/** @type {ExecOutcome}  The same where colours are forced on. */
const NO_TAKE_IN_COLOUR = {
  kind: "exited",
  code: 2,
  stdout: "",
  stderr: `${RED}error:${PLAIN} unexpected argument '${YELLOW}--take${PLAIN}' found\n\nUsage: collie dibs release <ID>\n`,
};

test.each([
  ["release", "", NO_TAKE],
  ["renew", "", NO_TAKE],
  ["release", " in colour", NO_TAKE_IN_COLOUR],
])("a collie that does not know --take is asked to %s without it%s, and its answer counts", async (verb, _how, unknown) => {
  const there = machine();
  await there.pass(0);
  there.request = (line) =>
    line.endsWith("--take") ? unknown : { kind: "exited", code: 1, stdout: "", stderr: '{"error":{"code":"held","message":"not yours"}}' };
  expect(await there.link.request(`lease.${verb}`, { id: 5, take: true })).toEqual({
    ok: false,
    error: { code: "held", message: "not yours" },
  });
  expect(there.ran).toEqual([`dibs ${verb} 5 --take`, `dibs ${verb} 5`]);
});

test.each(
  /** @type {[string, ExecOutcome][]} */ ([
    ["was refused", { kind: "exited", code: 1, stdout: "", stderr: '{"error":{"code":"held","message":"pass --take to take it over"}}' }],
    ["found another mistake", { kind: "exited", code: 2, stdout: "", stderr: "error: unexpected argument '--json' found\n" }],
    ["was ended", { kind: "exited", code: 137, stdout: "", stderr: "" }],
    ["answered half", { kind: "exited", code: 0, stdout: '{"released":[', stderr: "" }],
    ["took too long", { kind: "not-run", reason: "timeout", text: "no answer" }],
    ["lost the line", { kind: "not-run", reason: "unreachable", text: "no route" }],
  ]),
)("a release that %s is not sent again", async (_what, outcome) => {
  const there = machine();
  await there.pass(0);
  there.request = () => outcome;
  expect(await there.link.request("lease.release", { id: 5, take: true })).toMatchObject({ ok: false });
  expect(there.ran).toEqual(["dibs release 5 --take"]);
});

test.each(
  /** @type {[string, string, (there: ReturnType<typeof machine>) => void][]} */ ([
    [
      "the link closed",
      "closed before the answer",
      ({ link }) => {
        link.close();
      },
    ],
    [
      "collie was started again",
      "There is no connection",
      ({ last }) => {
        last.answer(said({ cursor: "c2", reset: true }));
      },
    ],
  ]),
)("when %s meanwhile, a release that collie did not know is not sent again: its id may be another dib's", async (_when, text, happens) => {
  const there = machine();
  await there.pass(0);
  there.last.answer(said({ reset: true }));
  await there.pass(600);
  /** @type {(outcome: ExecOutcome) => void} */
  let answer = () => undefined;
  there.request = () =>
    new Promise((resolve) => {
      answer = resolve;
    });
  const released = there.link.request("lease.release", { id: 5, take: true });
  await there.pass(0);
  happens(there);
  await there.pass(0);
  answer(NO_TAKE);
  const result = await released;
  expect(result).toMatchObject({ ok: false, error: { code: "closed" } });
  expect(result.ok ? "" : result.error.message).toContain(text);
  await there.pass(1000);
  expect(there.ran).toEqual(["dibs release 5 --take"]);
});
