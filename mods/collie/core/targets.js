import { newestRun } from "./actions.js";

/** @typedef {import("./protocol.js").Process} Process */
/** @typedef {import("./protocol.js").Target} Target */

/** @typedef {{ target: Target, text: string, tone: "good" | "busy" | "bad" | "none" }} TargetRow  With how its last run stands. */

/**
 * Those that only build come last.
 *
 * @param {readonly Target[]} targets
 * @param {ReadonlyMap<string, Process>} processes
 * @returns {TargetRow[]}
 */
export function targetRows(targets, processes) {
  return [...targets.filter(({ kind }) => kind !== "build"), ...targets.filter(({ kind }) => kind === "build")].map((target) => ({
    target,
    ...standing(target, newestRun(processes.values(), target)),
  }));
}

/**
 * How a target's last run stands, short enough for the end of a row.
 *
 * @param {Target} target
 * @param {Process | null} run
 * @returns {{ text: string, tone: "good" | "busy" | "bad" | "none" }}
 */
export function standing(target, run) {
  if (run === null) {
    return { text: target.kind === "build" ? "build" : "\u2013", tone: "none" };
  }
  if (run.ended_at === null) {
    return { text: run.state, tone: run.state === "running" ? "good" : "busy" };
  }
  const { text, tone } = ending(run);
  return { text, tone: tone === "good" ? "none" : tone };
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
