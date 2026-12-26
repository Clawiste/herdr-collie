import { expect, test } from "bun:test";
import { callCollie, notInstalled } from "../../mods/collie/flows/collie.js";

const HOME_COLLIE = "/home/ann/.local/bin/collie";

/**
 * A machine with collie in the given places; its programs start as Herdr's core starts them there.
 *
 * @param {string[]} places  What `env` finds.
 */
function machineWith(places) {
  /** @type {string[]} */
  const ran = [];
  /** @type {import("../../mods/collie/flows/host.js").FlowHost["exec"]} */
  const exec = (program, args) => {
    const name = program === "env" ? (args.find((arg) => /(^|\/)collie$/.test(arg)) ?? "") : program;
    ran.push(name);
    const [code, stdout] = name === "printenv" ? [0, "/home/ann\n"] : places.includes(name) ? [0, "{}"] : [127, ""];
    return Promise.resolve({ kind: /** @type {const} */ ("exited"), code, stdout, stderr: "" });
  };
  return { host: { exec }, ran, places };
}

test("collie that is not on PATH there is found in the home folder, once: the next call goes straight to it", async () => {
  const { host, ran } = machineWith([HOME_COLLIE]);
  expect(await callCollie(host, ["targets"], { on: "found-1" })).toMatchObject({ kind: "done" });
  expect(ran).toEqual(["collie", "printenv", HOME_COLLIE]);
  await callCollie(host, ["targets"], { on: "found-1" });
  expect(ran.slice(3)).toEqual([HOME_COLLIE]);
});

test("what worked on one machine is not taken for another one", async () => {
  await callCollie(machineWith([HOME_COLLIE]).host, ["targets"], { on: "found-2" });
  const other = machineWith(["collie"]);
  await callCollie(other.host, ["targets"], { on: "found-3" });
  expect(other.ran).toEqual(["collie"]);
});

test("collie that moved from the home folder to PATH is found in the same call", async () => {
  const there = machineWith([HOME_COLLIE]);
  await callCollie(there.host, ["targets"], { on: "found-4" });
  there.places.splice(0, 1, "collie");
  there.ran.length = 0;
  expect(await callCollie(there.host, ["targets"], { on: "found-4" })).toMatchObject({ kind: "done" });
  expect(there.ran).toEqual([HOME_COLLIE, "collie"]);
  await callCollie(there.host, ["targets"], { on: "found-4" });
  expect(there.ran.slice(2)).toEqual(["collie"]);
});

test("collie that is gone from every place is not installed", async () => {
  const there = machineWith([HOME_COLLIE]);
  await callCollie(there.host, ["targets"], { on: "found-5" });
  there.places.splice(0, 1);
  expect(await callCollie(there.host, ["targets"], { on: "found-5" })).toEqual({ kind: "not-installed" });
});

test("on this computer nothing else is tried, and the text for another machine names both places", async () => {
  const { host, ran } = machineWith([HOME_COLLIE]);
  expect(await callCollie(host, ["targets"], { on: null })).toEqual({ kind: "not-installed" });
  expect(ran).toEqual(["collie"]);
  expect(notInstalled(null)).toBe("collie is not installed");
  expect(notInstalled("mini")).toBe("collie was not found on mini, neither on Herdr's PATH there nor at ~/.local/bin/collie");
});
