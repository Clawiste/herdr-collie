import { ago } from "./age.js";

/** @typedef {import("./protocol.js").Process} Process */

/** The name the panel gives collie for what it starts itself, so its own runs are "yours". */
export const HOLDER = "herdr-collie";

const SECTIONS = /** @type {const} */ (["yours", "agents", "other worktrees", "other projects"]);

/** @typedef {(typeof SECTIONS)[number]} Section */

/**
 * Where a panel looks from.
 *
 * @typedef {object} Place
 * @property {string} folder  Its own folder, links resolved, as collie writes folders.
 * @property {string} root  The top folder of its git worktree, else its own folder.
 * @property {string} repo  The git folder of that worktree; outside git the same as `root`.
 */

/**
 * A row of the running list. What a run holds stands under it, and what no live run holds under all of them, with who waits for something
 * without a run and the slots of the other machine as notes. The ended runs come last, folded to one line with the last ended or open to a
 * part of them.
 *
 * @typedef {{ kind: "section", section: Section | "held without a run" }
 *   | { kind: "run", run: Process, section: Section }
 *   | { kind: "slot", of: string, place: number, cap: number }
 *   | { kind: "dib", of: string, lease: import("./protocol.js").Lease }
 *   | { kind: "loose-dib", lease: import("./protocol.js").Lease }
 *   | { kind: "note", text: string }
 *   | { kind: "recent-folded", last: import("./history.js").PastRun }
 *   | { kind: "recent-open", hasMore: boolean }
 *   | ({ kind: "recent-run" } & import("./history.js").PastRun)} RunningRow
 */

/**
 * @param {string} root  Empty when no folder is known: nothing is inside it.
 * @param {string} folder
 */
export function inside(root, folder) {
  return root !== "" && (folder === root || folder.startsWith(root.endsWith("/") ? root : `${root}/`));
}

/**
 * Whether a run belongs to the place's own worktree. A worktree in a folder of another one, such as `.claude/worktrees/x`, is not that one's.
 *
 * @param {Process} run
 * @param {Place} place
 */
export function isOwn(run, { root, repo }) {
  return repo === root ? inside(root, run.dir) : run.worktree === root;
}

/**
 * Whether a run that is not the place's own belongs to another worktree of its repo.
 *
 * @param {Process} run
 * @param {Place} place
 * @param {ReadonlyMap<string, string | null>} repos  By worktree, for the runs that name no repo themselves.
 */
export function isOfRepo(run, place, repos) {
  return (run.repo ?? repos.get(run.worktree)) === place.repo;
}

/**
 * @param {Process} run
 * @param {Place} place
 * @param {ReadonlyMap<string, string | null>} repos
 * @returns {Section}
 */
function sectionOf(run, place, repos) {
  if (!isOwn(run, place)) {
    return isOfRepo(run, place, repos) ? "other worktrees" : "other projects";
  }
  return run.agent !== null || run.holder.startsWith("claude:") ? "agents" : "yours";
}

/**
 * What the running list shows first: every live run by section, and the sections' names once there is more than "yours".
 *
 * @param {Iterable<Process>} processes
 * @param {Place} place
 * @param {ReadonlyMap<string, string | null>} repos  The repo of each worktree; null while it is not known yet.
 * @returns {RunningRow[]}
 */
export function runningRows(processes, place, repos) {
  // Collie sends them in the order they last changed.
  const live = [...processes]
    .filter((run) => run.ended_at === null)
    .sort((left, right) => left.since - right.since)
    .map((run) => ({ run, section: sectionOf(run, place, repos) }));
  const onlyYours = live.every(({ section }) => section === "yours");
  return SECTIONS.flatMap((section) => {
    const runs = live.filter((row) => row.section === section).map(({ run }) => /** @type {const} */ ({ kind: "run", run, section }));
    return runs.length === 0 || onlyYours ? runs : [/** @type {const} */ ({ kind: "section", section }), ...runs];
  });
}

/**
 * The state with what it runs on, such as "running :8080" or "building → macmini".
 *
 * @param {Process} run
 */
export function badge(run) {
  const code = run.code !== null ? ` (${String(run.code)})` : run.signal !== null ? ` (sig ${String(run.signal)})` : "";
  const port = run.port === null ? "" : ` :${String(run.port)}`;
  const device = run.simulator?.name ?? run.device?.name;
  const on = run.remote === null ? "" : run.remote.id === null ? ` → ${run.remote.name}` : ` @${run.remote.name}`;
  return `${run.state}${code}${port}${device === undefined ? "" : ` ${device}`}${on}${run.blocked ? " · waiting for a lock" : ""}`;
}

/**
 * @param {Process} run
 * @returns {"good" | "busy" | "bad" | "none"}
 */
export function tone({ state }) {
  switch (state) {
    case "running":
      return "good";
    case "queued":
    case "building":
      return "busy";
    case "crashed":
    case "timed-out":
      return "bad";
    case "exited":
    case "stopped":
      return "none";
  }
}

/**
 * @param {Process} run
 * @returns {{ text: string, share: number | null } | null}  `share` is the part that is done, for a bar; null when the total is a guess.
 */
export function progress({ progress: made }) {
  if (made?.unit === undefined) {
    return null;
  }
  const { done, unit, estimated = false, targets } = made;
  const total = made.total ?? null;
  const known = total !== null && (!estimated || done <= total) ? total : null;
  const count = known === null ? `${String(done)} ${unit}` : `${estimated ? "~" : ""}${String(done)}/${String(known)} ${unit}`;
  return targets === undefined || targets === null
    ? { text: count, share: known === null || known === 0 || estimated ? null : Math.min(1, done / known) }
    : { text: `target ${String(targets.started)}/${String(targets.total)} · ${count}`, share: null };
}

const QUIET_MS = 5 * 60_000;
const PRINTS_WHILE_RUNNING = new Set(["test", "build", "task", "exec"]);

/**
 * "quiet 12m" for a run that should print and has not for a while.
 *
 * @param {Process} run
 * @param {number} now
 */
export function quiet(run, now) {
  const silent = now - (run.output_at ?? run.since);
  const prints = run.state === "building" || (run.state === "running" && PRINTS_WHILE_RUNNING.has(run.kind));
  return prints && silent >= QUIET_MS ? `quiet ${ago(silent)}` : null;
}

/**
 * What a run waits for, in the few words that its row has room for, such as "waits for a build slot".
 *
 * @param {Process} run
 */
export function waits({ awaits_slot, blocked, state, device, remote }) {
  if (awaits_slot) {
    return `waits for a build slot${remote === null ? "" : ` on ${remote.name}`}`;
  }
  if (blocked) {
    return "waits for a lock";
  }
  return state === "queued" && device !== null ? `waits for ${device.name}` : null;
}

/** @param {{ holder: string, agent: string | null }} held */
export function who({ holder, agent }) {
  return holder === HOLDER ? "you" : agent === null ? holder : `${holder} (${agent})`;
}

/**
 * The slots of the machine that collie forwards builds to: "macmini: 1 of 2 slots free, 3 queued", or its error.
 *
 * @param {import("./protocol.js").Builds | null} builds
 * @returns {string | null}
 */
export function remoteSlots(builds) {
  const remote = builds?.remote;
  if (remote === null || remote === undefined) {
    return null;
  }
  if (typeof remote.error === "string") {
    return `${remote.host}: ${remote.error}`;
  }
  const { cap = 0, running = 0, queued = 0 } = remote;
  return `${remote.host}: ${String(Math.max(0, cap - running))} of ${String(cap)} slots free${queued > 0 ? `, ${String(queued)} queued` : ""}`;
}

/** @param {import("./protocol.js").Builds} builds */
function queueNote(builds) {
  const short = builds.short_of === null ? "" : `, machine short of ${builds.short_of}`;
  const remote = remoteSlots(builds);
  return remote === null ? short : `${short}; ${remote}`;
}

/**
 * What a run waits for, such as "queued for a build slot (2 of 2 busy)".
 *
 * @param {Process} run
 * @param {import("./snapshot.js").Snapshot} snapshot
 */
export function waiting(run, { leases, builds }) {
  if (run.remote !== null && (run.awaits_slot || run.remote.id === null)) {
    return run.remote.id === null ? `moving to ${run.remote.name}` : `queued for a build slot on ${run.remote.name}`;
  }
  if (run.awaits_slot) {
    return builds === null
      ? "queued for a build slot"
      : `queued for a build slot (${String(builds.running.length)} of ${String(builds.cap)} busy${queueNote(builds)})`;
  }
  const { device } = run;
  if (run.state !== "queued" || device === null) {
    return null;
  }
  const held = leases.find((lease) => lease.device?.udid === device.udid);
  return `queued for ${device.name}${held === undefined ? "" : ` behind ${who(held)}`}`;
}
