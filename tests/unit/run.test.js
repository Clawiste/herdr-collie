import { expect, test } from "bun:test";
import { runTarget } from "../../mods/collie/flows/run.js";
import { process } from "../support/samples.js";

// cspell:ignore příliš žluťoučký

const WEB = { name: "web $(x)", dir: "/code/app", only: [] };
const WARNING = '{"warning":"the collie daemon runs an older build than this collie; stop it"}\n';

const READY = "\n<collie-shell ready>\n";

/** @typedef {Awaited<ReturnType<import("../../mods/collie/flows/host.js").FlowHost["exec"]>>} Outcome */

/**
 * @param {Outcome} outcome
 * @param {{ shell?: string, asked?: Outcome, inShell?: Outcome }} [person]  `asked`: how the question for their shell ends. `inShell`: how
 *   a call through it ends.
 */
function hostWith(outcome, { shell = "", asked = exited(0, `${shell}\n`), inShell = outcome } = {}) {
  /** @type {unknown[][]} */
  const calls = [];
  /** @type {import("../../mods/collie/flows/host.js").FlowHost["exec"]} */
  const exec = (program, args, options) => {
    if (program === "printenv") {
      return Promise.resolve(asked);
    }
    calls.push([program, args, options]);
    return Promise.resolve(program === "/bin/sh" ? inShell : outcome);
  };
  return { host: { exec }, calls };
}

/** @param {number} code @param {string} stdout @param {string} stderr */
function exited(code, stdout, stderr = "") {
  return { kind: /** @type {const} */ ("exited"), code, stdout, stderr };
}

test("the target's name is its own argument, in the target's folder, and only a yes sends --take", async () => {
  const { host, calls } = hostWith(exited(0, JSON.stringify(process("web-1"))));
  await runTarget(host, null, WEB, false);
  await runTarget(host, null, WEB, true);
  const sent = calls.map(([, args]) => /** @type {string[]} */ (args).slice(/** @type {string[]} */ (args).indexOf("collie")));
  expect(sent).toEqual([
    ["collie", "--json", "run", "web $(x)"],
    ["collie", "--json", "run", "--take", "web $(x)"],
  ]);
  expect(calls[0]?.[2]).toMatchObject({ cwd: "/code/app", timeout: 600_000 });
});

test("each test to run is one argument together with its --only, however it is written", async () => {
  const { host, calls } = hostWith(exited(0, JSON.stringify(process("unit-1"))));
  await runTarget(host, null, { name: "unit", dir: "/code/app", only: ["-parser::it works; rm x", "příliš žluťoučký"] }, false);
  const args = /** @type {string[]} */ (calls[0]?.[1]);
  expect(args.slice(args.indexOf("collie"))).toEqual([
    "collie",
    "--json",
    "run",
    "unit",
    "--only=-parser::it works; rm x",
    "--only=příliš žluťoučký",
  ]);
});

/** @type {[string, Parameters<typeof hostWith>[0], object][]} */
const OUTCOMES = [
  ["a run", exited(0, '{"id":"web-1","target":"web"}'), { ran: { kind: "started", run: { id: "web-1" } }, outdated: false }],
  ["a print this version does not know", exited(0, "ok"), { ran: { kind: "started", run: null } }],
  ["the warning of an older daemon", exited(0, "{}", WARNING), { outdated: true }],
  [
    "a held target",
    exited(1, "", '{"error":{"code":"held","message":"web is held by you"}}'),
    { ran: { kind: "held", refusal: "web is held by you" } },
  ],
  ["a failure", exited(1, "", '{"error":{"code":"config","message":"no target web"}}'), { ran: { kind: "failed", text: "no target web" } }],
  ["no collie", exited(127, "", "env: collie: No such file"), { ran: { kind: "failed", text: "collie is not installed" } }],
  ["a run that outlasts the panel's program", { kind: "not-run", reason: "timeout", text: "" }, { ran: { kind: "timeout" } }],
];

test.each(OUTCOMES)("%s", async (_name, outcome, result) => {
  expect(await runTarget(hostWith(outcome).host, null, WEB, false)).toMatchObject(result);
});

const STARTED = exited(0, JSON.stringify(process("web-1")));

test("through the shell, what comes from outside is an argument, and the script is always the same", async () => {
  const { host, calls } = hostWith(STARTED, { shell: "/opt/my shells/zsh" });
  await runTarget(host, null, WEB, false);
  await runTarget(host, "mini", { name: "-b 'c'", dir: "/code/b", only: ["d e"] }, true);
  const [first, second] = calls.map(([program, args]) => [program, .../** @type {string[]} */ (args)]);
  expect(first?.slice(0, 2)).toEqual(["/bin/sh", "-c"]);
  expect(second?.[2]).toBe(String(first?.[2]));
  expect(first?.slice(3, 6)).toEqual(["sh", "10", "/opt/my shells/zsh"]);
  expect(first?.slice(-4)).toEqual(["collie", "--json", "run", "web $(x)"]);
  expect(second?.slice(-6)).toEqual(["collie", "--json", "run", "--take", "-b 'c'", "--only=d e"]);
  expect(calls[1]?.[2]).toEqual({ on: "mini", cwd: "/code/b", timeout: 600_000 });
});

test("what the shell's files print is no answer of collie", async () => {
  const inShell = exited(
    0,
    `{"id":"no","target":"noise"}${READY}${STARTED.stdout}\nbye`,
    `{"warning":"an older build of my prompt"}\n${READY}`,
  );
  expect(await runTarget(hostWith(STARTED, { shell: "/bin/zsh", inShell }).host, null, WEB, false)).toMatchObject({
    ran: { kind: "started", run: { id: "web-1" } },
    outdated: false,
  });
});

/** @type {[string, Outcome, number, object][]} */
const SHELL_ENDS = [
  ["did not finish", exited(1, "", "\n<collie-shell 137>\n"), 2, { kind: "started", without: { shell: "zsh", why: "late" } }],
  ["ended", exited(1, "hi", "oh\n<collie-shell 0>\n"), 2, { kind: "started", without: { shell: "zsh", why: "ended" } }],
  [
    "hangs for ever",
    exited(1, "", "\n<collie-shell stuck>\n"),
    1,
    { kind: "failed", text: "did not start web $(x): zsh hangs and could not be ended" },
  ],
  ["was ended as it got ready", exited(137, ""), 1, { kind: "timeout" }],
  ["was ready and collie was ended", exited(137, READY, READY), 1, { kind: "timeout" }],
  ["was ready when the time of the whole call was over", { kind: "not-run", reason: "timeout", text: "" }, 1, { kind: "timeout" }],
  [
    "was ready and collie refused",
    exited(1, READY, `${READY}{"error":{"code":"config","message":"no"}}`),
    1,
    { kind: "failed", text: "no" },
  ],
];

test.each(SHELL_ENDS)("a shell that %s: collie is never asked twice", async (_name, inShell, count, ran) => {
  const { host, calls } = hostWith(STARTED, { shell: "/bin/zsh", inShell });
  expect((await runTarget(host, null, WEB, false)).ran).toMatchObject(ran);
  expect(calls).toHaveLength(count);
});

/** @type {[string, Outcome][]} */
const UNASKED = [
  ["took too long", { kind: "not-run", reason: "timeout", text: "" }],
  ["did not start", { kind: "not-run", reason: "not-started", text: "no" }],
  ["found no printenv", exited(127, "")],
];

test.each(UNASKED)("a question for the shell that %s is told, and the target starts without it", async (_name, asked) => {
  const { host, calls } = hostWith(STARTED, { asked });
  expect((await runTarget(host, null, WEB, false)).ran).toMatchObject({ kind: "started", without: { why: "unasked" } });
  expect(calls.map(([program]) => program)).toEqual(["env"]);
});

test("a person without a shell is no failed question", async () => {
  const { host } = hostWith(STARTED, { asked: exited(1, "") });
  expect((await runTarget(host, null, WEB, false)).ran).toEqual({ kind: "started", run: process("web-1") });
});

/** @type {[string, Outcome, object][]} */
const THEN = [
  ["times out", { kind: "not-run", reason: "timeout", text: "" }, { kind: "timeout" }],
  ["fails", exited(1, "", '{"error":{"code":"error","message":"no PORT"}}'), { kind: "failed", text: "no PORT" }],
];

test.each(THEN)("a start without the shell that then %s keeps the reason", async (_name, outcome, ran) => {
  const { host } = hostWith(outcome, { shell: "/bin/zsh", inShell: exited(1, "", "\n<collie-shell 137>\n") });
  expect((await runTarget(host, null, WEB, false)).ran).toMatchObject({ ...ran, without: { shell: "zsh", why: "late" } });
});

test("a machine that cannot watch a shell starts the target as before, and says nothing", async () => {
  const { host, calls } = hostWith(STARTED, { shell: "/bin/bash", inShell: exited(1, "", "\n<collie-shell none>\n") });
  expect((await runTarget(host, null, WEB, false)).ran).toEqual({ kind: "started", run: process("web-1") });
  expect(calls.map(([program]) => program)).toEqual(["/bin/sh", "env"]);
});
