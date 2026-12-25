import { expect, test } from "bun:test";
import { runTarget } from "../../mods/collie/flows/run.js";
import { process } from "../support/samples.js";

// cspell:ignore příliš žluťoučký

const WEB = { name: "web $(x)", dir: "/code/app", only: [] };
const WARNING = '{"warning":"the collie daemon runs an older build than this collie; stop it"}\n';

/** @param {Awaited<ReturnType<import("../../mods/collie/flows/host.js").FlowHost["exec"]>>} outcome */
function hostWith(outcome) {
  /** @type {unknown[][]} */
  const calls = [];
  /** @type {import("../../mods/collie/flows/host.js").FlowHost["exec"]} */
  const exec = (program, args, options) => {
    calls.push([program, args, options]);
    return Promise.resolve(outcome);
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
