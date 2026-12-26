import { HOLDER } from "../core/sections.js";

// Collie takes a pane's id before COLLIE_HOLDER as who asks. Herdr may have been started from a terminal, whose ids are not the
// panel's, so they are dropped, and the panel's CLI calls and its requests over the port share one holder.
// When an `exec` through Herdr's core ends, the core also ends whatever has its HC_SCOPE, and so a daemon that the call has started.
const AS_PANEL = ["-u", "HC_SCOPE", "-u", "HERDR_PANE_ID", "-u", "HC_TERMINAL_ID", "-u", "CLAUDE_CODE_SESSION_ID"];
// What env exits with when the program is not on PATH (POSIX).
const NOT_FOUND = 127;
/** From the home folder. Many have collie there, and the programs that Herdr starts on a machine do not get that folder in PATH. */
const INSTALLED = ".local/bin/collie";

/** @type {Map<string, string>}  Where collie was found on each machine that has it elsewhere than on PATH. */
const programs = new Map();

/**
 * @typedef {{ kind: "done", stdout: string, outdated: boolean }
 *   | { kind: "failed", error: import("../core/protocol.js").CollieError, outdated: boolean }
 *   | { kind: "not-installed" }
 *   | { kind: "not-run", reason: "not-started" | "timeout" | "unreachable" | "needs-login", text: string }} Called
 *   `outdated`: collie warned that its daemon is an older build. It does so once per holder and build.
 */

/**
 * @param {string | null} machine
 * @returns {string}  For the outcome "not-installed".
 */
export function notInstalled(machine) {
  return machine === null
    ? "collie is not installed"
    : `collie was not found on ${machine}, neither on Herdr's PATH there nor at ~/${INSTALLED}`;
}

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
 * @param {string} holder  Who asks.
 * @returns {Promise<Called>}
 */
export async function callCollie(host, args, options, holder = HOLDER) {
  const { on } = options;
  const asked = [...AS_PANEL, `COLLIE_HOLDER=${holder}`];
  const given = ["--json", ...args];
  const remembered = on === null ? undefined : programs.get(on);
  let outcome = await host.exec("env", [...asked, remembered ?? "collie", ...given], options);
  if (on !== null && remembered !== undefined && outcome.kind === "exited" && outcome.code === NOT_FOUND) {
    programs.delete(on);
    outcome = await host.exec("env", [...asked, "collie", ...given], options);
  }
  if (on !== null && outcome.kind === "exited" && outcome.code === NOT_FOUND) {
    const home = await host.exec("printenv", ["HOME"], { on });
    if (home.kind === "not-run") {
      return home;
    }
    const path = `${home.stdout.trim()}/${INSTALLED}`;
    outcome = await host.exec("env", [...asked, path, ...given], options);
    if (outcome.kind === "exited" && outcome.code !== NOT_FOUND) {
      programs.set(on, path);
    }
  }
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
