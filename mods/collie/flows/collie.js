import { HOLDER } from "../core/sections.js";

// Collie takes a pane's id before COLLIE_HOLDER as who asks. Herdr may have been started from a terminal, whose ids are not the
// panel's, so they are dropped, and the panel's CLI calls and its requests over the port share one holder.
const AS_PANEL = [
  "-u",
  "HERDR_PANE_ID",
  "-u",
  "HC_TERMINAL_ID",
  "-u",
  "CLAUDE_CODE_SESSION_ID",
  `COLLIE_HOLDER=${HOLDER}`,
  "collie",
  "--json",
];
// What env exits with when the program is not on PATH (POSIX).
const NOT_FOUND = 127;

/**
 * @typedef {{ kind: "done", stdout: string, outdated: boolean }
 *   | { kind: "failed", error: import("../core/protocol.js").CollieError, outdated: boolean }
 *   | { kind: "not-installed" }
 *   | { kind: "not-run", reason: "not-started" | "timeout", text: string }} Called
 *   `outdated`: collie warned that its daemon is an older build. It does so once per holder and build.
 */

/**
 * @param {string} line
 * @returns {object | null}
 */
function objectIn(line) {
  try {
    /** @type {unknown} */
    const value = JSON.parse(line);
    return typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

/**
 * Runs collie's program for the panel.
 *
 * @param {Pick<import("./host.js").FlowHost, "exec">} host
 * @param {string[]} args  After `collie --json`.
 * @param {{ on: string | null, cwd?: string, timeout?: number }} options
 * @returns {Promise<Called>}
 */
export async function callCollie(host, args, options) {
  const outcome = await host.exec("env", [...AS_PANEL, ...args], options);
  if (outcome.kind === "not-run") {
    return outcome;
  }
  if (outcome.code === NOT_FOUND) {
    return { kind: "not-installed" };
  }
  const said = outcome.stderr.split("\n").flatMap((line) => objectIn(line) ?? []);
  const outdated = said.some((value) => "warning" in value && String(value.warning).includes("older build"));
  if (outcome.code === 0) {
    return { kind: "done", stdout: outcome.stdout, outdated };
  }
  const named = said.find((value) => "error" in value);
  const { error } = /** @type {{ error?: Partial<import("../core/protocol.js").CollieError> | null }} */ (named ?? {});
  return typeof error?.code === "string" && typeof error.message === "string"
    ? { kind: "failed", error: { code: error.code, message: error.message }, outdated }
    : { kind: "failed", error: { code: "error", message: outcome.stderr.trim() }, outdated };
}
