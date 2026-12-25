/**
 * Everything collie last said it runs and holds.
 *
 * @typedef {object} Snapshot
 * @property {ReadonlyMap<string, import("./protocol.js").Process>} processes  By id.
 * @property {import("./protocol.js").Lease[]} leases
 * @property {unknown[]} queue
 * @property {import("./protocol.js").Builds | null} builds
 */

/**
 * @param {Snapshot | null} last
 * @param {import("./protocol.js").Message} message
 * @returns {Snapshot}
 */
export function applyMessage(last, message) {
  const base = message.reset || last === null ? { processes: new Map(), leases: [], queue: [], builds: null } : last;
  const { leases = base.leases, queue = base.queue, builds = base.builds } = message;
  let { processes } = base;
  if (message.processes !== undefined || message.gone !== undefined) {
    const changed = new Map(processes);
    for (const process of message.processes ?? []) {
      changed.set(process.id, process);
    }
    for (const id of message.gone ?? []) {
      changed.delete(id);
    }
    processes = changed;
  }
  return { processes, leases, queue, builds };
}
