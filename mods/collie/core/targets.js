import { newestRun } from "./actions.js";
import { ago } from "./age.js";

/** @typedef {import("./protocol.js").Process} Process */
/** @typedef {import("./protocol.js").Target} Target */

/**
 * @typedef {{ target: Target, run: Process | null | "unknown", text: string }} TargetRow
 *   `run`: its last one, null when it never ran, "unknown" while the history that would tell is not read. `text`: how that stands.
 */

/**
 * The pinned ones come first, and of the others those that only build last. Each part is in collie's order.
 *
 * @param {readonly Target[]} targets
 * @param {ReadonlyMap<string, Process>} processes
 * @param {readonly Process[] | null} history  The ended runs that collie remembers; null while they are not read.
 * @returns {TargetRow[]}
 */
export function targetRows(targets, processes, history) {
  const runs = [...processes.values(), ...(history ?? [])];
  const place = (/** @type {Target} */ { pinned, kind }) => (pinned === true ? 0 : kind === "build" ? 2 : 1);
  return [...targets]
    .sort((left, right) => place(left) - place(right))
    .map((target) => {
      const run = newestRun(runs, target);
      return { target, run: run ?? (history === null ? "unknown" : null), text: standing(target, run) };
    });
}

/**
 * How a target's last run stands, short enough for the end of a row.
 *
 * @param {Target} target
 * @param {Process | null} run
 */
export function standing(target, run) {
  if (run === null) {
    return target.kind === "build" ? "build" : "\u2013";
  }
  return run.ended_at === null ? run.state : ending(run).text;
}

/**
 * How a target's last run stands and since when: "running · 12m", "✗ 2 failed · 4m", "✓ built · 1d3h", "never run", or nothing while
 * that is not known.
 *
 * @param {TargetRow} row
 * @param {number} now
 * @returns {{ facts: string, tone: "good" | "busy" | "bad" | "none" }}
 */
export function lastRun({ target, run, text }, now) {
  if (run === null) {
    return { facts: "never run", tone: "none" };
  }
  if (run === "unknown") {
    return { facts: "", tone: "none" };
  }
  const { ended_at: ended, tests } = run;
  if (ended === null) {
    return { facts: `${text} \u00b7 ${ago(now - run.since)}`, tone: run.state === "running" ? "good" : "busy" };
  }
  const failed = tests?.failed ?? 0;
  const { tone } = failed > 0 ? { tone: /** @type {const} */ ("bad") } : ending(run);
  const end = failed > 0 ? `\u2717 ${String(failed)} failed` : target.kind === "build" && tone === "good" ? `${text} built` : text;
  return { facts: `${end} \u00b7 ${ago(now - ended)}`, tone };
}

/**
 * How a run ended: "✓", "✗ 65", "✗ sig 9", "⏱" or "■".
 *
 * @param {Process} run
 * @returns {{ text: string, tone: "good" | "bad" | "none" }}
 */
export function ending({ state, code, signal }) {
  switch (state) {
    case "exited":
      return { text: "\u2713", tone: "good" };
    case "stopped":
      return { text: "\u25a0", tone: "none" };
    case "timed-out":
      return { text: "\u23f1", tone: "bad" };
    case "crashed":
    case "queued":
    case "building":
    case "running":
      return { text: `\u2717 ${code !== null ? String(code) : signal !== null ? `sig ${String(signal)}` : state}`, tone: "bad" };
  }
}

/**
 * What stands in for the list when there is no target. What is in backticks is code.
 *
 * @typedef {{ title: string, text: string, isError: boolean }} NoTargets
 */

/**
 * @param {string} folder
 * @param {string | null} error  Collie's, when it could not look.
 * @param {string | null} tuist  The Tuist file that is there without a project made from it.
 * @returns {NoTargets}
 */
export function noTargets(folder, error, tuist) {
  if (error !== null) {
    return error.includes("collie.toml")
      ? { title: "collie.toml has a mistake", text: `${error}\nfix it; the pane picks it up`, isError: true }
      : { title: `No targets found in ${folder}`, text: error, isError: true };
  }
  return tuist === null
    ? {
        title: `No targets found in ${folder}`,
        text: "Collie finds Cargo, Xcode and npm projects by itself. For anything else, add a `collie.toml`.",
        isError: false,
      }
    : { title: `No targets found in ${folder}`, text: `${tuist} found, run \`tuist generate\``, isError: false };
}
