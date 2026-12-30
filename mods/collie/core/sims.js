import { valueOf } from "./loaded.js";
import { fail, ok } from "./result.js";

/** @typedef {import("./protocol.js").Process} Process */
/** @typedef {import("./protocol.js").SimChoice} SimChoice */
/** @typedef {import("./protocol.js").PhysicalDevice} PhysicalDevice */
/** @typedef {import("./protocol.js").Simulators} Simulators */
/** @typedef {import("./protocol.js").Runtime} Runtime */

/**
 * The simulator line of a target.
 *
 * @typedef {{ kind: "loading" }
 *   | { kind: "failed", error: string }
 *   | { kind: "none", choosable: boolean }
 *   | { kind: "physical", name: string, facts: string, notes: string[] }
 *   | { kind: "simulator", runtime: string, installed: boolean, device: string, notes: string[], head: boolean, slim: { on: boolean, label: string } }} SimBar
 *   `none`: no iOS runtime is installed; `choosable` when there is a physical device to pick instead.
 */

/**
 * What the live run runs on, when that is not the choice for the next one.
 *
 * @param {SimChoice} sim
 * @param {Process | null} live
 * @param {boolean} restarts
 * @returns {string[]}
 */
function runningNotes(sim, live, restarts) {
  const { physical } = sim;
  const simulator = live?.simulator;
  /** @type {(string | undefined)[]} */
  let elsewhere = [];
  if (live?.device && live.device.udid !== physical?.udid) {
    elsewhere = [live.device.name];
  } else if (simulator) {
    const { name, device = physical ? name : sim.device_name, runtime = physical ? undefined : sim.runtime_name } = simulator;
    const version = runtime?.replace("iOS ", "");
    if (physical) {
      elsewhere = [device, version];
    } else if (device !== sim.device_name || runtime !== sim.runtime_name) {
      elsewhere = [device, runtime === sim.runtime_name ? undefined : version];
    }
  }
  return [
    ...(elsewhere.length === 0 ? [] : [`running: ${elsewhere.filter(Boolean).join(" \u00b7 ")}`]),
    ...(Array.isArray(simulator?.slim) ? ["running slim"] : []),
    ...(elsewhere.length === 0 ? [] : [`applies on next run${restarts ? " (r to restart)" : ""}`]),
  ];
}

/**
 * @param {SimChoice | null} sim
 * @param {import("./loaded.js").Loaded<Simulators>} sims
 * @param {Process | null} live  The run on show, while it runs.
 * @param {boolean} restarts  Whether `r` restarts it.
 * @returns {SimBar}
 */
export function simBar(sim, sims, live, restarts) {
  if (sim?.physical) {
    const { name, model, state } = sim.physical;
    const facts = [model, state].filter((part) => typeof part === "string").join(" \u00b7 ");
    return { kind: "physical", name, facts, notes: runningNotes(sim, live, restarts) };
  }
  const simulators = valueOf(sims);
  if (simulators !== null && (sim === null || simulators.runtimes.length === 0)) {
    return { kind: "none", choosable: simulators.physical.length > 0 };
  }
  if (sim === null) {
    return sims.kind === "failed" ? { kind: "failed", error: sims.error } : { kind: "loading" };
  }
  const except = sim.slim?.length ? ` except ${sim.slim.join(",")}` : "";
  return {
    kind: "simulator",
    runtime: sim.runtime_name,
    installed: sim.installed,
    device: sim.device_name,
    notes: [...(sim.default ? ["default"] : []), ...(sim.template ? ["template"] : []), ...runningNotes(sim, live, restarts)],
    head: sim.head,
    slim: Array.isArray(sim.slim) ? { on: true, label: `Slim on${except}` } : { on: false, label: "Slim off" },
  };
}

/** @typedef {{ kind: "device", runtime: string, device: string } | { kind: "physical", device: PhysicalDevice }} Pick */
/** @typedef {{ id: string, name: string, facts: string, current: boolean, pick: import("./result.js").Result<Pick, string> }} SimRow  `pick` fails with why it cannot be picked. */

/**
 * @param {PhysicalDevice} device
 * @param {SimChoice | null} sim
 * @returns {SimRow}
 */
function physicalRow(device, sim) {
  const { udid, name, model, os, state } = device;
  return {
    id: udid,
    name,
    facts:
      state === "unavailable"
        ? "locked: unlock it to use it"
        : [model, os, state].filter((part) => typeof part === "string").join(" \u00b7 "),
    current: sim?.physical?.udid === udid,
    pick:
      state === "unavailable"
        ? fail(`${name} is unavailable: unlock it and bring it onto the Mac's network, or connect it by cable`)
        : ok({ kind: "physical", device }),
  };
}

/**
 * The runtimes, then the physical devices. A runtime keeps the chosen device, or falls back to its first iPhone.
 *
 * @param {Simulators} simulators
 * @param {SimChoice | null} sim
 * @returns {{ runtimes: SimRow[], physical: SimRow[] }}
 */
export function runtimeRows({ runtimes, physical }, sim) {
  return {
    runtimes: runtimes.map((runtime) => {
      const device =
        runtime.devices.find(({ id }) => id === sim?.device) ??
        runtime.devices.find(({ name }) => name.startsWith("iPhone")) ??
        runtime.devices[0];
      return {
        id: runtime.id,
        name: runtime.name,
        facts: "",
        current: !sim?.physical && sim?.runtime === runtime.id,
        pick:
          device === undefined ? fail(`${runtime.name} has no devices`) : ok({ kind: "device", runtime: runtime.id, device: device.id }),
      };
    }),
    physical: physical.map((device) => physicalRow(device, sim)),
  };
}

/**
 * The devices of the chosen runtime whose name has the text, then such physical devices.
 *
 * @param {Simulators} simulators
 * @param {SimChoice | null} sim
 * @param {string} text
 * @returns {{ devices: SimRow[], physical: SimRow[], total: number }}  `total` counts them all without the text.
 */
export function deviceRows({ runtimes, physical }, sim, text) {
  const runtime = runtimes.find(({ id }) => id === sim?.runtime) ?? runtimes[0];
  const devices = runtime?.devices ?? [];
  /** @param {{ name: string }} named */
  const matches = ({ name }) => name.toLowerCase().includes(text.toLowerCase());
  return {
    devices:
      runtime === undefined
        ? []
        : devices.filter(matches).map(({ id, name }) => ({
            id,
            name,
            facts: runtime.name,
            current: !sim?.physical && sim?.device === id && sim.runtime === runtime.id,
            pick: ok({ kind: "device", runtime: runtime.id, device: id }),
          })),
    physical: physical.filter(matches).map((device) => physicalRow(device, sim)),
    total: devices.length + physical.length,
  };
}

/**
 * What the panel says once collie stored a choice.
 *
 * @param {{ wanted: "place", from: SimChoice | null } | { wanted: "head" } | { wanted: "slim" }} change
 * @param {SimChoice} sim  The choice collie stored.
 * @param {boolean} live  Whether the target runs now, still with the choice before.
 * @param {boolean} restarts  Whether `r` restarts it.
 */
export function chosenText(change, sim, live, restarts) {
  const later = live ? ` \u2014 applies on next run${restarts ? " (r to restart)" : ""}` : "";
  if (sim.physical) {
    const { name, model, os } = sim.physical;
    return `${[name, model, os].filter((part) => typeof part === "string").join(" \u00b7 ")}${later}`;
  }
  const place = `${sim.device_name} \u00b7 ${sim.runtime_name}`;
  switch (change.wanted) {
    case "head":
      return `${place} \u00b7 head ${sim.head ? "on" : "off"}${later}`;
    case "slim":
      return `${place} \u00b7 slim ${Array.isArray(sim.slim) ? "on" : "off"}${later}`;
    case "place": {
      const { from } = change;
      const fellBack = from !== null && !from.physical && from.device !== sim.device && from.runtime !== sim.runtime;
      return `${fellBack ? `${from.device_name} isn't on ${sim.runtime_name} \u2014 using ` : ""}${place}${later}`;
    }
  }
}
