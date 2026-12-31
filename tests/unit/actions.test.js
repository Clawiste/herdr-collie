import { expect, test } from "bun:test";
import {
  choosing,
  jumping,
  newestRun,
  opening,
  pinning,
  starting,
  stopping,
  subjectOf,
  takeOver,
  urlThere,
} from "../../mods/collie/core/actions.js";
import { choice, process, target } from "../support/samples.js";

const MINUTE = 60_000;
const ENDED = { state: /** @type {const} */ ("exited"), code: 0, ended_at: 2 };
const PHONE = { udid: "D-1", name: "Test phone", state: "connected" };

/** @param {import("../../mods/collie/core/protocol.js").Process | null} run @param {Partial<import("../../mods/collie/core/protocol.js").Target>} different */
function of(run, different = {}) {
  const web = target("web", different);
  const live = run?.ended_at === null ? run : null;
  return { name: web.name, dir: web.dir, kind: web.kind, run, live, replaces: live !== null, target: web };
}

test("a target runs, builds or restarts, by its kind and whether it is live", () => {
  /** @param {ReturnType<typeof of>} subject */
  const verb = (subject) => {
    const start = starting(subject, [], null);
    return start.ok ? start.value.verb : start.error;
  };
  expect(verb(of(null))).toBe("Run");
  expect(verb(of(null, { kind: "build" }))).toBe("Build");
  expect(verb(of(process("web-1")))).toBe("Restart");
  expect(verb(of(process("web-1", ENDED)))).toBe("Run");
  expect(verb(of(process("web-1", ENDED), { kind: "build" }))).toBe("Build");
});

test("nothing starts on a machine that cannot be reached", () => {
  expect(starting(of(null), [], { away: "macmini" })).toEqual({ ok: false, error: "can't start web: macmini can't be reached" });
});

test("an exec run cannot be run again", () => {
  const run = process("cargo test-2", { kind: "exec" });
  const subject = { name: "cargo test", dir: "/code/app", kind: "exec", run, live: run, replaces: true, target: null };
  expect(starting(subject, [], { away: null })).toEqual({
    ok: false,
    error: "An exec run cannot be run again: cargo test has no target. Run its command again with collie exec.",
  });
});

test("what a start would stop is the target's live full run, whichever run is on show", () => {
  const web = target("web");
  /** @param {import("../../mods/collie/core/protocol.js").Process} run @param {...import("../../mods/collie/core/protocol.js").Process} others */
  const start = (run, ...others) => {
    const subject = subjectOf(run, null, [web], new Map([run, ...others].map((each) => [each.id, each])));
    const asked = subject && starting(subject, [], { away: null });
    return asked?.ok ? asked.value.verb : asked?.error;
  };
  const ended = process("web-1", ENDED);
  const build = process("web-2", { scope: "build-only" });
  const full = process("web-3", { state: "queued" });
  const refused = "this run of web has ended: a newer one is live";
  expect(start(ended, full)).toBe(refused);
  expect(start(ended, build)).toBe("Run");
  expect(start(ended, process("web-4", { dir: "/code/fix" }))).toBe("Run");
  expect(start(build)).toBe("Run");
  expect(start(build, full)).toBe("Restart");
  expect(start(full, build)).toBe("Restart");
});

test("only a live run stops, and by its id", () => {
  expect(stopping(of(process("web-7")))).toEqual({ ok: true, value: { id: "web-7", name: "web", dir: "/code/app" } });
  expect(stopping(of(process("web-7", ENDED)))).toEqual({ ok: false, error: "this run of web has ended" });
  expect(stopping(of(null))).toEqual({ ok: false, error: "web is not running" });
});

test("a port opens before a simulator, and an ended run's simulator does not open", () => {
  const simulator = { name: "collie-web", udid: "A B" };
  expect(opening(of(process("web-1", { port: 8080, simulator })), null)).toEqual({
    ok: true,
    value: { kind: "port", port: 8080, url: "http://localhost:8080" },
  });
  expect(opening(of(process("web-1", { simulator })), null)).toEqual({
    ok: true,
    value: { kind: "simulator", name: "collie-web", url: "devices://device/open?id=A%20B" },
  });
  const nothing = { ok: /** @type {const} */ (false), error: "web has no port or running simulator" };
  expect(opening(of(process("web-1", { ...ENDED, simulator })), null)).toEqual(nothing);
  expect(opening(of(process("web-1")), null)).toEqual(nothing);
  expect(opening(of(null), null)).toEqual(nothing);
});

test("a jump needs a terminal that is still there, and says which of the reasons it is", () => {
  const open = new Set(["t7"]);
  expect(jumping(of(process("web-1", { terminal: "t7" })), null, open)).toEqual({ ok: true, value: "t7" });
  expect(jumping(of(process("web-1", { terminal: "t8" })), null, open)).toEqual({
    ok: false,
    error: "the terminal that started web is gone",
  });
  expect(jumping(of(process("web-1")), null, open)).toEqual({ ok: false, error: "collie does not know which terminal started web" });
  const elsewhere = process("web-1", { remote: { name: "macmini", id: null } });
  expect(jumping(of(elsewhere), null, open)).toEqual({
    ok: false,
    error: "web runs on macmini, which does not say which terminal started it",
  });
});

test("on another machine a port keeps its machine, a simulator there does not open, and a jump takes the terminal's name with it", () => {
  const simulator = { name: "collie-web", udid: "A" };
  expect(opening(of(process("web-1", { port: 8080, simulator })), "mini")).toEqual({
    ok: true,
    value: { kind: "port-there", port: 8080, machine: "mini" },
  });
  expect(opening(of(process("web-1", { simulator })), "mini")).toEqual({
    ok: false,
    error: "collie-web is on mini: it can't be opened from here",
  });
  const run = of(process("web-1", { terminal: "t7" }));
  expect(jumping(run, "mini", new Set(["t7", "mini/t7"]))).toEqual({ ok: true, value: "mini/t7" });
  expect(jumping(run, "mini", new Set(["t7"]))).toEqual({ ok: false, error: "the terminal that started web is gone" });
});

/** @type {[string | null, string | null][]} */
const HOSTS = [
  ["mini.example", "http://mini.example:80"],
  ["ann@mini.example", "http://mini.example:80"],
  ["192.0.2.7", "http://192.0.2.7:80"],
  ["ann@2001:db8::7", "http://[2001:db8::7]:80"],
  ["[2001:db8::7]", "http://[2001:db8::7]:80"],
  [null, "http://attic:80"],
  ["mini.example/x?y", "http://attic:80"],
  ["mini:22", "http://attic:80"],
];

test.each(HOSTS)("the host %p of a machine gives %p", (host, url) => {
  expect(urlThere([host, "attic"], 80)).toBe(url);
});

test("a machine without a name for a browser has no address", () => {
  expect(urlThere([null, "Ann's attic"], 80)).toBeNull();
});

test("a simulator is chosen only for a target that has one; a physical device has no runtime, window or slim", () => {
  const sim = choice();
  expect(choosing(of(null, { sim }), "simulator")).toMatchObject({ ok: true, value: { sim } });
  expect(choosing(of(null), "destination")).toEqual({ ok: false, error: "web uses no simulator" });
  const physical = of(null, { sim: choice({ physical: PHONE }) });
  expect(choosing(physical, "simulator")).toEqual({ ok: false, error: "web runs on Test phone, not on a simulator" });
  expect(choosing(physical, "destination").ok).toBe(true);
});

test("a target is shown by its newest run, but not by a build while it runs", () => {
  const server = process("web-1", { since: 1 });
  const build = process("web-2", { since: 2, scope: "build-only" });
  expect(newestRun([server, build], target("web"))).toBe(server);
  expect(newestRun([{ ...server, ...ENDED }, build], target("web"))).toBe(build);
  expect(newestRun([process("web-3", { dir: "/code/fix" })], target("web"))).toBeNull();
});

test("a run on show brings its target along when this folder has it", () => {
  const run = process("web-1");
  const known = new Map([[run.id, run]]);
  expect(subjectOf(run, null, [target("web", { dir: "/code/fix" })], known)?.target).toBeNull();
  expect(subjectOf(run, null, [target("web")], known)).toMatchObject({ target: target("web"), live: run });
  expect(subjectOf(null, null, [], known)).toBeNull();
});

test("a run that collie lost without an end does not run any more: nothing stops, restarts or opens", () => {
  const run = process("web-1", { port: 8080, simulator: { name: "collie-web", udid: "A" } });
  const lost = subjectOf(run, null, [target("web")], new Map());
  if (lost === null) {
    throw new Error("The run stays on show.");
  }
  expect(lost).toMatchObject({ run, live: null });
  expect(starting(lost, [], { away: null })).toMatchObject({ value: { verb: "Run" } });
  expect(stopping(lost)).toEqual({ ok: false, error: "web is not running" });
  expect(opening(lost, null).ok).toBe(false);
});

const START = /** @type {const} */ ({ verb: "Run", name: "web", dir: "/code/app", only: [] });

test("the take-over question names who holds the target, where and for how long", () => {
  const held = process("web-1", { holder: "claude:12", agent: "reviewer", since: 0 });
  const from = { root: "/code/app", now: 12 * MINUTE };
  expect(takeOver(START, "", [held], from)).toEqual({
    start: START,
    title: "Take over web?",
    text: "claude:12 (reviewer) has been running it for 12 minutes. Taking over stops their process.",
  });
  expect(takeOver(START, "", [held], { root: "/code/fix", now: MINUTE }).text).toBe(
    "claude:12 (reviewer) in app has been running it for a minute. Taking over stops their process.",
  );
});

test("a pin goes to the other state; without the field collie has no pins, and without a target there is nothing to pin", () => {
  const web = target("web", { pinned: false });
  const api = target("api", { pinned: true });
  expect(pinning(web)).toEqual({ ok: true, value: { target: web, pinned: true } });
  expect(pinning(api)).toEqual({ ok: true, value: { target: api, pinned: false } });
  expect(pinning(target("web"))).toEqual({ ok: false, error: "pins need a newer collie" });
  expect(pinning(null)).toEqual({ ok: false, error: "only a target of this folder can be pinned" });
});

test("without a run in sight, the question says what collie said, without its flag", () => {
  const refusal = "web is held by claude:12; pass --take to take it over";
  const ended = process("web-1", ENDED);
  expect(takeOver(START, refusal, [ended], { root: "/code/app", now: 0 }).text).toBe(
    "web is held by claude:12. Taking over stops what runs there.",
  );
});

test("the question names the run that would be stopped, not a build beside it or a run of the panel's own", () => {
  const build = process("web-3", { holder: "claude:9", scope: "build-only", since: 0 });
  const own = process("web-2", { since: 0 });
  const server = process("web-1", { holder: "claude:12", since: 0 });
  expect(takeOver(START, "", [build, own, server], { root: "/code/app", now: MINUTE }).text).toStartWith("claude:12 has been running it");
});
