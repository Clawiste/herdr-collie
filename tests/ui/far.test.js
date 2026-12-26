import { expect, test } from "bun:test";
import { AT, drawPanel, knowing } from "../support/panel.js";
import { process } from "../support/samples.js";

const MINUTE = 60_000;
const LONG = "build-machine-in-the-cellar";
const SERVER = knowing([process("web-1", { port: 8080, since: AT - 12 * MINUTE, output_at: AT })]);
const APP = knowing([process("app-1", { since: AT - 12 * MINUTE, output_at: AT, simulator: { name: "collie-app", udid: "U-1" } })]);
const DOCK = { dock: "/code/app", width: 368, height: 800, cells: { width: 328, character: 7 } };

/** @param {Partial<Parameters<typeof drawPanel>[0]>} shown */
function far(shown) {
  return drawPanel({ machine: "macmini", width: 1200, height: 800, ...shown });
}

test("the header names the machine that the panel is on, and none on this computer", () => {
  const panel = far(SERVER);
  expect(panel).toContain("macmini");
  expect(panel).toMatchSnapshot();
  expect(far({ ...SERVER, machine: null })).not.toContain("macmini");
});

test("a machine's long name is cut in the header, with the whole one in a tooltip", () => {
  const panel = far({ ...SERVER, machine: LONG });
  expect(panel).toMatch(/id\("collie-machine"\)/);
  expect(panel).toContain(LONG);
  expect(far(SERVER)).not.toContain('id("collie-machine")');
});

test("the right-hand panel names the machine before its folder", () => {
  const panel = far({ ...SERVER, ...DOCK });
  expect(panel).toContain("macmini · app");
  expect(panel).toMatchSnapshot();
});

test.each([1200, 368])("the simulator button says at %d that the simulator is on the other machine", (width) => {
  expect(far({ ...APP, width })).toContain("is on macmini");
  expect(far({ ...APP, width, machine: null })).not.toContain("is on macmini");
});
