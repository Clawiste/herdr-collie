import { fail, ok } from "../core/result.js";

// Collie takes a pane's id before COLLIE_HOLDER as who asks. Herdr may have been started from a terminal, whose ids are not the
// panel's, so they are dropped, and the panel's CLI calls and its requests over the port share one holder.
const AS_PANEL = ["-u", "HERDR_PANE_ID", "-u", "HC_TERMINAL_ID", "-u", "CLAUDE_CODE_SESSION_ID", "COLLIE_HOLDER=herdr-collie", "collie"];
// What env exits with when the program is not on PATH (POSIX).
const NOT_FOUND = 127;

/**
 * Makes sure collie's daemon runs: it starts one when none does and leaves a
 * running one alone.
 *
 * @param {import("./host.js").FlowHost} host
 * @param {string | null} machine  null for this computer.
 * @returns {Promise<import("../core/result.js").Result<string, { kind: "not-installed" } | { kind: "failed", reason: string }>>}
 *   The daemon's state folder on that machine.
 */
export async function startDaemon(host, machine) {
  const outcome = await host.exec("env", [...AS_PANEL, "--json", "daemon"], { on: machine });
  if (outcome.kind === "not-run") {
    return fail({ kind: "failed", reason: outcome.text });
  }
  if (outcome.code === NOT_FOUND) {
    return fail({ kind: "not-installed" });
  }
  if (outcome.code !== 0) {
    const message = /^\{"error":.*?"message":\s*("(?:[^"\\]|\\.)*")/m.exec(outcome.stderr)?.[1];
    return fail({ kind: "failed", reason: message === undefined ? outcome.stderr.trim() : String(JSON.parse(message)) });
  }
  const folder = /"socket":\s*"(\/[^"]*)\/[^/"]+"/.exec(outcome.stdout)?.[1];
  return folder === undefined ? fail({ kind: "failed", reason: outcome.stdout.trim() }) : ok(folder);
}
