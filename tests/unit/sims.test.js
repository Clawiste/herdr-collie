import { expect, test } from "bun:test";
import { chosenText, deviceRows, runtimeRows, simBar } from "../../mods/collie/core/sims.js";
import { choice, process, SIMULATORS } from "../support/samples.js";

const NONE = { runtimes: [], physical: [] };
const LATER = " \u2014 applies on next run (r to restart)";
const LOADING = /** @type {const} */ ({ kind: "loading", last: null });
const READY = /** @type {const} */ ({ kind: "ready", value: SIMULATORS });

test("the bar loads until collie answered, and then says that nothing is installed", () => {
  expect(simBar(null, LOADING, null, false)).toEqual({ kind: "loading" });
  expect(simBar(null, { kind: "ready", value: NONE }, null, false)).toEqual({ kind: "none", choosable: false });
  const physical = { ...NONE, physical: SIMULATORS.physical };
  expect(simBar(null, { kind: "ready", value: physical }, null, false)).toEqual({ kind: "none", choosable: true });
});

test("the bar says why the simulators could not be read, unless it has a choice to show", () => {
  const failed = /** @type {const} */ ({ kind: "failed", last: null, error: "xcrun is missing" });
  expect(simBar(null, failed, null, false)).toEqual({ kind: "failed", error: "xcrun is missing" });
  expect(simBar(choice(), failed, null, false).kind).toBe("simulator");
});

test("the bar shows where the choice came from and whether it is installed", () => {
  expect(simBar(choice({ default: true }), LOADING, null, false)).toMatchObject({ kind: "simulator", notes: ["default"], installed: true });
  expect(simBar(choice({ template: true, installed: false }), READY, null, false)).toMatchObject({ notes: ["template"], installed: false });
});

test("the bar tells the running simulator from the chosen one", () => {
  const simulator = { name: "collie-ios", udid: "U", device: "iPhone 16", runtime: "iOS 18.6" };
  const run = process("ios-1", { simulator });
  expect(simBar(choice(), READY, run, true)).toMatchObject({
    notes: ["running: iPhone 16 \u00b7 18.6", "applies on next run (r to restart)"],
  });
  expect(simBar(choice(), READY, run, false)).toMatchObject({ notes: ["running: iPhone 16 \u00b7 18.6", "applies on next run"] });
  expect(simBar(choice(), READY, null, false)).toMatchObject({ notes: [] });
  const slim = process("ios-1", { simulator: { ...simulator, device: "iPhone 17 Pro", runtime: "iOS 26.5", slim: [] } });
  expect(simBar(choice(), READY, slim, true)).toMatchObject({ notes: ["running slim"] });
});

test("slim says what it keeps", () => {
  expect(simBar(choice({ slim: ["push", "store"] }), LOADING, null, false)).toMatchObject({
    slim: { on: true, label: "Slim on except push,store" },
  });
  expect(simBar(choice({ slim: [] }), LOADING, null, false)).toMatchObject({ slim: { on: true, label: "Slim on" } });
  expect(simBar(choice(), LOADING, null, false)).toMatchObject({ slim: { on: false, label: "Slim off" } });
});

test("a physical device takes the bar's place, with its model and state, and what runs elsewhere until the next run", () => {
  const physical = { udid: "D-1", name: "Test phone", model: "iPhone 17 Pro", state: "connected" };
  const bar = { kind: "physical", name: "Test phone", facts: "iPhone 17 Pro \u00b7 connected", notes: /** @type {string[]} */ ([]) };
  expect(simBar(choice({ physical }), READY, null, false)).toEqual(/** @type {any} */ (bar));
  const simulator = { name: "collie-ios", udid: "U", device: "iPhone 16", runtime: "iOS 18.6" };
  expect(simBar(choice({ physical }), READY, process("ios-1", { simulator }), true)).toMatchObject({
    notes: ["running: iPhone 16 \u00b7 18.6", "applies on next run (r to restart)"],
  });
});

test("a run on a physical device is told from a chosen simulator, and not from that same device", () => {
  const run = process("ios-1", { device: { name: "Test phone", udid: "D-1" } });
  expect(simBar(choice(), READY, run, true)).toMatchObject({
    notes: ["running: Test phone", "applies on next run (r to restart)"],
  });
  const physical = { udid: "D-1", name: "Test phone", model: "iPhone 17 Pro", state: "connected" };
  expect(simBar(choice({ physical }), READY, run, true)).toMatchObject({ notes: [] });
});

test("a runtime keeps the chosen device, or takes its first iPhone", () => {
  const { runtimes } = runtimeRows(SIMULATORS, choice({ device: "iPad-Pro-13" }));
  expect(runtimes.map(({ name, current, pick }) => [name, current, pick.ok && pick.value])).toEqual([
    ["iOS 26.5", true, { kind: "device", runtime: "iOS-26-5", device: "iPad-Pro-13" }],
    ["iOS 18.6", false, { kind: "device", runtime: "iOS-18-6", device: "iPhone-16" }],
  ]);
  const [bare] = runtimeRows({ runtimes: [{ id: "x", name: "iOS 27", devices: [] }], physical: [] }, null).runtimes;
  expect(bare?.pick).toEqual({ ok: false, error: "iOS 27 has no devices" });
});

test("a device that is unavailable is listed with the reason, and cannot be picked", () => {
  const [phone, pad] = runtimeRows(SIMULATORS, null).physical;
  expect(phone?.pick.ok).toBe(true);
  expect(pad).toMatchObject({
    facts: "locked: unlock it to use it",
    pick: { ok: false, error: "Lab iPad is unavailable: unlock it and bring it onto the Mac's network, or connect it by cable" },
  });
});

test("typed text narrows the devices of the chosen runtime, whatever its case, and counts them all", () => {
  const { devices, physical, total } = deviceRows(SIMULATORS, choice(), "PHONE");
  expect(devices.map(({ name }) => name)).toEqual(["iPhone 17 Pro", "iPhone 17e"]);
  expect(devices.map(({ current }) => current)).toEqual([true, false]);
  expect(physical.map(({ name }) => name)).toEqual(["Test phone"]);
  expect(total).toBe(5);
  const all = deviceRows(SIMULATORS, choice(), "");
  expect(all.devices.length + all.physical.length).toBe(5);
  expect(deviceRows(SIMULATORS, choice(), "watch")).toEqual({ devices: [], physical: [], total: 5 });
});

test("a choice whose runtime is gone lists the first runtime's devices", () => {
  const { devices } = deviceRows(SIMULATORS, choice({ runtime: "iOS-17-0" }), "");
  expect(devices.map(({ facts }) => facts)).toEqual(["iOS 26.5", "iOS 26.5", "iOS 26.5"]);
  expect(devices.some(({ current }) => current)).toBe(false);
  expect(deviceRows(NONE, null, "")).toEqual({ devices: [], physical: [], total: 0 });
});

test("a stored choice is said, with the fallback and that it waits for the next run", () => {
  const from = choice();
  const there = choice({ device: "iPhone-16", device_name: "iPhone 16", runtime: "iOS-18-6", runtime_name: "iOS 18.6" });
  expect(chosenText({ wanted: "place", from }, choice({ device: "iPhone-17e", device_name: "iPhone 17e" }), false, false)).toBe(
    "iPhone 17e \u00b7 iOS 26.5",
  );
  expect(chosenText({ wanted: "place", from }, there, true, true)).toBe(
    `iPhone 17 Pro isn't on iOS 18.6 \u2014 using iPhone 16 \u00b7 iOS 18.6${LATER}`,
  );
  expect(chosenText({ wanted: "head" }, choice({ head: true }), true, true)).toBe(`iPhone 17 Pro \u00b7 iOS 26.5 \u00b7 head on${LATER}`);
  expect(chosenText({ wanted: "head" }, choice(), true, false)).toBe(
    "iPhone 17 Pro \u00b7 iOS 26.5 \u00b7 head off \u2014 applies on next run",
  );
  expect(chosenText({ wanted: "slim" }, choice(), false, false)).toBe("iPhone 17 Pro \u00b7 iOS 26.5 \u00b7 slim off");
});
