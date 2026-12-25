import { remoteSlots, who } from "./sections.js";

/** @typedef {import("./protocol.js").Lease} Lease */
/** @typedef {import("./protocol.js").Waiter} Waiter */

/**
 * What is held, and by whom.
 *
 * @param {Lease} lease
 * @param {import("./snapshot.js").Snapshot} snapshot
 * @returns {{ title: string, facts: string }}
 */
export function leaseRow(lease, { leases, builds }) {
  const { resource, name = null, port = null, simulator, device, process = null } = lease;
  const by = [who(lease), ...(process === null ? [] : [process])];
  if (resource === "build") {
    const slots = leases.filter((each) => each.resource === "build");
    const place = String(slots.findIndex(({ id }) => id === lease.id) + 1);
    return {
      title: builds === null ? "build slot" : `build slot ${place} of ${String(builds.cap)}`,
      facts: [...by, ...(name === null ? [] : [name])].join(" \u00b7 "),
    };
  }
  if (simulator) {
    const type = [simulator.device, simulator.runtime].filter((part) => part !== undefined);
    return type.length === 0
      ? { title: simulator.name, facts: by.join(" \u00b7 ") }
      : { title: type.join(" \u00b7 "), facts: [...by, simulator.name].join(" \u00b7 ") };
  }
  if (device) {
    return { title: device.name, facts: by.join(" \u00b7 ") };
  }
  return { title: `${lease.service ? resource : "port"} ${lease.service ? ":" : ""}${String(port)}`, facts: by.join(" \u00b7 ") };
}

/** @param {Waiter} waiter */
function wanted({ resource, name = null, preferred = null, device }) {
  if (resource === "build") {
    return `a build slot${name === null ? "" : ` (${name})`}`;
  }
  return device?.name ?? (preferred === null ? "any port" : `port ${String(preferred)}`);
}

/**
 * Who waits for what, then the slots of the other machine.
 *
 * @param {import("./snapshot.js").Snapshot} snapshot
 * @returns {string[]}
 */
export function waitingLines({ queue, builds }) {
  const remote = remoteSlots(builds);
  return [
    ...queue.map((waiter) => {
      const { process = null } = waiter;
      return `\u2026 ${who(waiter)}${process === null ? "" : ` (${process})`} waits for ${wanted(waiter)}`;
    }),
    ...(remote === null ? [] : [`\u21c4 ${remote}`]),
  ];
}
