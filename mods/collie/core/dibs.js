import { remoteSlots, who } from "./sections.js";

/** @typedef {import("./protocol.js").Lease} Lease */
/** @typedef {import("./protocol.js").Waiter} Waiter */
/** @typedef {import("./sections.js").RunningRow} RunningRow */

/**
 * What is held, such as "port 8080", "postgres :5433" or "iPhone 17 Pro \u00b7 26.5".
 *
 * @param {Lease} lease
 */
export function dibName({ resource, name = null, port = null, service, simulator, device }) {
  if (resource === "build") {
    return `build slot${name === null ? "" : ` ${name}`}`;
  }
  if (simulator) {
    const type = [simulator.device, simulator.runtime?.replace(/^iOS /, "")].filter((part) => part !== undefined);
    return type.length === 0 ? simulator.name : type.join(" \u00b7 ");
  }
  return device ? device.name : `${service ? `${resource} :` : "port "}${String(port)}`;
}

/**
 * Whether these are one dib, also when it was renewed: collie can give an id again after a restart of its daemon.
 *
 * @param {Lease} lease
 * @param {Lease} other
 */
export function isSameDib(lease, other) {
  return lease.id === other.id && lease.resource === other.resource && lease.acquired_at === other.acquired_at;
}

/** @param {RunningRow & { kind: "slot" }} slot */
export function slotName({ place, cap }) {
  return `build slot ${String(place)} of ${String(cap)}`;
}

/** @param {Waiter} waiter */
function wanted({ resource, name = null, preferred = null, device }) {
  if (resource === "build") {
    return `a build slot${name === null ? "" : ` (${name})`}`;
  }
  return device?.name ?? (preferred === null ? "any port" : `port ${String(preferred)}`);
}

/**
 * The rows of the live runs with what each holds under it, then what is held or waited for without a run, and the slots of the other machine.
 *
 * @param {readonly RunningRow[]} rows
 * @param {Pick<import("./snapshot.js").Snapshot, "leases" | "queue" | "builds">} snapshot
 * @returns {RunningRow[]}
 */
export function withDibs(rows, { leases, queue, builds }) {
  const byId = new Map(leases.map((lease) => [lease.id, lease]));
  const held = rows.flatMap(
    /** @returns {RunningRow[]} */ (row) => {
      if (row.kind !== "run") {
        return [row];
      }
      const { id, leases: ids = [] } = row.run;
      const place = (builds?.running.indexOf(id) ?? -1) + 1;
      return [
        row,
        ...(builds === null || place === 0 ? [] : [/** @type {const} */ ({ kind: "slot", of: id, place, cap: builds.cap })]),
        ...ids.flatMap((each) => {
          const lease = byId.get(each);
          return lease === undefined ? [] : [/** @type {const} */ ({ kind: "dib", of: id, lease })];
        }),
      ];
    },
  );
  const listed = new Set(rows.flatMap((row) => (row.kind === "run" ? (row.run.leases ?? []) : [])));
  const remote = remoteSlots(builds);
  const notes = [
    ...queue.flatMap((waiter) => ((waiter.process ?? null) === null ? [`\u2026 ${who(waiter)} waits for ${wanted(waiter)}`] : [])),
    ...(remote === null ? [] : [`\u21c4 ${remote}`]),
  ];
  /** @type {RunningRow[]} */
  const loose = [
    ...leases.flatMap((lease) => (listed.has(lease.id) ? [] : [/** @type {const} */ ({ kind: "loose-dib", lease })])),
    ...notes.map((text) => /** @type {const} */ ({ kind: "note", text })),
  ];
  return loose.length === 0 ? held : [...held, { kind: "section", section: "held without a run" }, ...loose];
}

/**
 * What the release of a dib does beside giving it back: collie stops the run that holds it, and deletes what it made for it.
 *
 * @param {Lease} lease
 * @param {Iterable<import("./protocol.js").Process>} processes
 * @returns {{ stops: string | null, deletes: "database" | "simulator" | null }}  `stops`: that run's target.
 */
export function releaseAlso({ id, service, simulator }, processes) {
  const run = [...processes].find((each) => each.ended_at === null && each.leases?.includes(id));
  return { stops: run?.target ?? null, deletes: service ? "database" : simulator ? "simulator" : null };
}

/**
 * The same in words, such as "stops ios-app" and "deletes the simulator".
 *
 * @param {Lease} lease
 * @param {Iterable<import("./protocol.js").Process>} processes
 */
export function alsoInWords(lease, processes) {
  const { stops, deletes } = releaseAlso(lease, processes);
  return [...(stops === null ? [] : [`stops ${stops}`]), ...(deletes === null ? [] : [`deletes the ${deletes}`])];
}
