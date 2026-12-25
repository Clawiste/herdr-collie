import { HOLDER, inside, who } from "./sections.js";
import { fail, ok } from "./result.js";

/** @typedef {import("./protocol.js").Process} Process */
/** @typedef {import("./protocol.js").Target} Target */

/**
 * What the header shows and the actions work on: a run, a target, or a run with the target it is of.
 *
 * @typedef {{ name: string, dir: string, kind: string, run: Process | null, live: Process | null, target: Target | null }} Subject
 *   `target` is null when its run is not of this folder. `run` is null for a target that never ran. `live` is the run while collie still
 *   has it running: a run that collie lost never got an end.
 */
/**
 * What an action would do, or why it may not.
 *
 * @template T
 * @typedef {import("./result.js").Result<T, string>} Allowed
 */
/**
 * @typedef {{ verb: "Run" | "Build" | "Restart", name: string, dir: string, only: readonly string[] }} Start
 *   `only`: the tests and groups to run, by what `collie run --only` takes. Empty for the whole target.
 */
/** @typedef {{ kind: "port", port: number, url: string } | { kind: "simulator", name: string, url: string }} Opening */

/** @param {Process} run */
function isLive(run) {
  return run.ended_at === null;
}

/**
 * @param {{ target: string, dir: string }} run
 * @param {{ name: string, dir: string }} target
 */
export function isOf(run, target) {
  return run.target === target.name && run.dir === target.dir;
}

/**
 * The run that stands for a target: its newest one, but no build-only run while another one is live.
 *
 * @param {Iterable<Process>} processes
 * @param {{ name: string, dir: string }} target
 * @returns {Process | null}
 */
export function newestRun(processes, target) {
  /** @type {Process | null} */
  let newest = null;
  /** @type {Process | null} */
  let live = null;
  for (const run of processes) {
    if (isOf(run, target)) {
      newest = newest === null || run.since > newest.since ? run : newest;
      live = isLive(run) && run.scope !== "build-only" && (live === null || run.since > live.since) ? run : live;
    }
  }
  return newest?.scope === "build-only" ? (live ?? newest) : newest;
}

/**
 * @param {Process | null} run  The run on show.
 * @param {Target | null} target  The one chosen among the targets, if the run is not chosen by itself.
 * @param {readonly Target[]} targets
 * @param {ReadonlyMap<string, Process>} processes
 * @returns {Subject | null}
 */
export function subjectOf(run, target, targets, processes) {
  const live = run !== null && isLive(run) && processes.has(run.id) ? run : null;
  if (target !== null) {
    return { name: target.name, dir: target.dir, kind: target.kind, run, live, target };
  }
  return run && { name: run.target, dir: run.dir, kind: run.kind, run, live, target: targets.find((each) => isOf(run, each)) ?? null };
}

/**
 * What stands for the start of a target while it is under way: it is not started again.
 *
 * @param {{ name: string, dir: string }} target
 */
export function startKey({ name, dir }) {
  return `run ${dir} ${name}`;
}

/**
 * @param {Subject} subject
 * @param {readonly string[]} only  Empty for the whole target.
 * @returns {Allowed<Start>}
 */
export function starting({ name, dir, kind, live }, only) {
  if (kind === "exec") {
    return fail(`An exec run cannot be run again: ${name} has no target. Run its command again with collie exec.`);
  }
  return ok({ verb: live !== null ? "Restart" : kind === "build" ? "Build" : "Run", name, dir, only });
}

/**
 * @param {Subject} subject
 * @returns {Allowed<{ id: string, name: string, dir: string }>}  The run is stopped by its id: by its name, a newer one would be hit.
 */
export function stopping({ name, dir, run, live }) {
  if (live !== null) {
    return ok({ id: live.id, name, dir });
  }
  return fail(run === null || isLive(run) ? `${name} is not running` : `this run of ${name} has ended`);
}

/**
 * @param {Subject} subject
 * @returns {Allowed<Opening>}
 */
export function opening({ name, run, live }) {
  const lost = run !== null && isLive(run) && live === null;
  if (run !== null && run.port !== null && !lost) {
    return ok({ kind: "port", port: run.port, url: `http://localhost:${String(run.port)}` });
  }
  const simulator = live?.simulator;
  return simulator?.udid === undefined
    ? fail(`${name} has no port or running simulator`)
    : ok({ kind: "simulator", name: simulator.name, url: `devices://device/open?id=${encodeURIComponent(simulator.udid)}` });
}

/**
 * @param {Subject} subject
 * @param {ReadonlySet<string>} terminals  Those the app has now.
 * @returns {Allowed<string>}  The terminal.
 */
export function jumping({ name, run }, terminals) {
  if (run === null) {
    return fail(`${name} is not running`);
  }
  if (run.terminal === null) {
    return fail(
      run.remote === null
        ? `collie does not know which terminal started ${name}`
        : `${name} runs on ${run.remote.name}, which does not say which terminal started it`,
    );
  }
  return terminals.has(run.terminal) ? ok(run.terminal) : fail(`the terminal that started ${name} is gone`);
}

/**
 * Whether the target's simulator can be chosen, and what of it: a physical device has no runtime, window or slim mode.
 *
 * @param {Subject} subject
 * @param {"destination" | "simulator"} what
 * @returns {Allowed<{ target: Target, sim: import("./protocol.js").SimChoice | null }>}
 */
export function choosing({ name, target }, what) {
  if (target?.sim === undefined) {
    return fail(`${name} uses no simulator`);
  }
  return what === "simulator" && target.sim?.physical
    ? fail(`${name} runs on ${target.sim.physical.name}, not on a simulator`)
    : ok({ target, sim: target.sim });
}

/**
 * @typedef {{ start: Start, title: string, text: string }} TakeOver
 *   The question before a run is taken from who holds its target. Only its "yes" sends `--take`.
 */

/** @param {string} refusal  Collie's, whose last part is about its command line. */
export function heldBy(refusal) {
  return refusal.replace(/; pass --take.*$/s, "");
}

/**
 * Names the run that collie would stop. A build alone, or a run of the panel's own, never holds the target against it.
 *
 * @param {Start} start
 * @param {string} refusal  Collie's, which says who holds it.
 * @param {Iterable<Process>} processes
 * @param {{ root: string, now: number }} from
 * @returns {TakeOver}
 */
export function takeOver(start, refusal, processes, { root, now }) {
  const held = [...processes].find(
    (run) => isLive(run) && run.target === start.name && run.dir === start.dir && run.scope !== "build-only" && run.holder !== HOLDER,
  );
  const title = `Take over ${start.name}?`;
  if (held === undefined) {
    return { start, title, text: `${heldBy(refusal)}. Taking over stops what runs there.` };
  }
  return { start, title, text: `${holding(held, root, now)}. Taking over stops their process.` };
}

/**
 * @param {Process} run
 * @param {string} root  The worktree the person is in: another one is named.
 * @param {number} now
 */
export function holding(run, root, now) {
  const where = inside(root, run.dir) ? "" : ` in ${run.worktree.split("/").at(-1) ?? run.dir}`;
  const minutes = Math.floor((now - run.since) / 60_000);
  const since = minutes < 1 ? "less than a minute" : minutes === 1 ? "a minute" : `${String(minutes)} minutes`;
  return `${who(run)}${where} has been running it for ${since}`;
}

/**
 * What to say when collie's program was still waiting for the start after the longest time it may take.
 *
 * @param {string} name
 * @param {Process | null} run  The target's newest one.
 */
export function unanswered(name, run) {
  return run?.ended_at === null ? `still starting ${name}` : `collie did not start ${name} in time`;
}
