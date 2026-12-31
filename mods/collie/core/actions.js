import { HOLDER, inside, who } from "./sections.js";
import { fail, ok } from "./result.js";

/** @typedef {import("./protocol.js").Process} Process */
/** @typedef {import("./protocol.js").Target} Target */

/**
 * What the header shows and the actions work on: a run, a target, or a run with the target it is of.
 *
 * @typedef {{ name: string, dir: string, kind: string, run: Process | null, live: Process | null, replaces: boolean, target: Target | null }} Subject
 *   `target` is null when its run is not of this folder. `run` is null for a target that never ran. `live` is the run while collie still
 *   has it running: a run that collie lost never got an end. `replaces`: a start would stop a live run, which need not be the one on show.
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
/**
 * @typedef {{ kind: "port", port: number, url: string }
 *   | { kind: "port-there", port: number, machine: string }
 *   | { kind: "simulator", name: string, url: string }} Opening
 */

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
  const named = target ?? (run && { name: run.target, dir: run.dir });
  const replaces =
    named !== null && [...processes.values()].some((each) => isLive(each) && each.scope !== "build-only" && isOf(each, named));
  if (target !== null) {
    return { name: target.name, dir: target.dir, kind: target.kind, run, live, replaces, target };
  }
  return (
    run && { name: run.target, dir: run.dir, kind: run.kind, run, live, replaces, target: targets.find((each) => isOf(run, each)) ?? null }
  );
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
 * @param {{ away: string | null } | null} press  A press in the panel, which is about the run on show; `away` is the machine it would run on,
 *   while that one cannot be reached, and null to ask only what a press is called. Null for a start of the target whatever is on show.
 * @returns {Allowed<Start>}
 */
export function starting({ name, dir, kind, run, live, replaces }, only, press) {
  if (kind === "exec") {
    return fail(`An exec run cannot be run again: ${name} has no target. Run its command again with collie exec.`);
  }
  if (press !== null && press.away !== null) {
    return fail(unreachable(name, press.away));
  }
  if (press !== null && run !== null && live === null && replaces) {
    return fail(`this run of ${name} has ended: a newer one is live`);
  }
  return ok({ verb: live !== null && replaces ? "Restart" : kind === "build" ? "Build" : "Run", name, dir, only });
}

/**
 * @param {string} name  What was to be started.
 * @param {string} away
 */
export function unreachable(name, away) {
  return `can't start ${name}: ${away} can't be reached`;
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
 * @param {string | null} machine  Where collie runs it; null for this computer.
 * @returns {Allowed<Opening>}
 */
export function opening({ name, run, live }, machine) {
  const lost = run !== null && isLive(run) && live === null;
  if (run !== null && run.port !== null && !lost) {
    return ok(
      machine === null
        ? { kind: "port", port: run.port, url: `http://localhost:${String(run.port)}` }
        : { kind: "port-there", port: run.port, machine },
    );
  }
  const simulator = live?.simulator;
  if (simulator?.udid === undefined) {
    return fail(`${name} has no port or running simulator`);
  }
  return machine === null
    ? ok({ kind: "simulator", name: simulator.name, url: `devices://device/open?id=${encodeURIComponent(simulator.udid)}` })
    : fail(`${simulator.name} is on ${machine}: it can't be opened from here`);
}

/**
 * @param {(string | null)[]} names  Of one machine, the best first. Herdr's core may know it as `ann@mini` or by a bare IPv6 address.
 * @param {number} port
 * @returns {string | null}  For a browser; null when no name can be part of an address.
 */
export function urlThere(names, port) {
  const hosts = names.flatMap((name) => {
    const host = (name ?? "").replace(/^.*@/, "").replace(/^\[(.*)\]$/, "$1");
    if (/^[\da-f:.]*:[\da-f.]*:[\da-f:.]*$/i.test(host)) {
      return [`[${host}]`];
    }
    return /^[\da-z]([\w.-]*[\da-z])?$/i.test(host) ? [host] : [];
  });
  return hosts[0] === undefined ? null : `http://${hosts[0]}:${String(port)}`;
}

/**
 * @param {Subject} subject
 * @param {string | null} machine  Where collie runs it; null for this computer.
 * @param {ReadonlySet<string>} terminals  Those the app has now, the ones on other machines as `machine/t7`.
 * @returns {Allowed<string>}  The terminal.
 */
export function jumping({ name, run }, machine, terminals) {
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
  const terminal = machine === null ? run.terminal : `${machine}/${run.terminal}`;
  return terminals.has(terminal) ? ok(terminal) : fail(`the terminal that started ${name} is gone`);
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
 * @param {Target | null} target  Null when what is on show is of no target of this folder.
 * @returns {Allowed<{ target: Target, pinned: boolean }>}  `pinned`: what it is to become.
 */
export function pinning(target) {
  if (target === null) {
    return fail("only a target of this folder can be pinned");
  }
  return target.pinned === undefined ? fail("pins need a newer collie") : ok({ target, pinned: !target.pinned });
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

/**
 * @typedef {{ why: "late" | "ended", shell: string } | { why: "unasked" }} SkippedShell
 *   `shell` is its name, such as "zsh". `unasked`: nobody could say which shell the person has.
 */

/**
 * What to say after "started web" when the person's shell did not come so far that collie could start it from there.
 *
 * @param {SkippedShell} without
 */
export function withoutShell(without) {
  const missing = "without the variables from your shell's startup files";
  switch (without.why) {
    case "late":
      return `${missing}: ${without.shell} did not finish them in 10 s`;
    case "ended":
      return `${missing}: ${without.shell} ended before collie started`;
    case "unasked":
      return `${missing}: Herdr could not find out which shell you have`;
  }
}

/**
 * What to say about a start that did not work, which the missing variables may be the cause of.
 *
 * @param {string} text
 * @param {SkippedShell | undefined} without
 */
export function withReason(text, without) {
  return without === undefined ? text : `${text} (${withoutShell(without)})`;
}
