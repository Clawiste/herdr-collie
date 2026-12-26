import { callCollie, notInstalled } from "./collie.js";

// The most Herdr lets a program run. A run that collie queues or builds for longer goes on without the panel's program.
const RUN_LIMIT_MS = 600_000;

/**
 * @typedef {{ kind: "started", run: import("../core/protocol.js").Process | null }
 *   | { kind: "held", refusal: string }
 *   | { kind: "timeout" }
 *   | { kind: "failed", text: string }} Ran
 *   `run` is null when collie started it and printed something this version does not know. `refusal` says who holds the target.
 */

/**
 * @param {string} stdout
 * @returns {import("../core/protocol.js").Process | null}
 */
function processIn(stdout) {
  try {
    /** @type {unknown} */
    const value = JSON.parse(stdout);
    const run = /** @type {import("../core/protocol.js").Process | null} */ (value);
    return typeof run?.id === "string" && typeof run.target === "string" ? run : null;
  } catch {
    return null;
  }
}

/**
 * `collie run`, in the target's own folder.
 *
 * @param {Pick<import("./host.js").FlowHost, "exec">} host
 * @param {string | null} machine
 * @param {{ name: string, dir: string, only: readonly string[] }} target  `only`: which of its tests; empty for the whole target.
 * @param {boolean} take  Stops the run of whoever holds the target. Only after the person said so.
 * @returns {Promise<{ ran: Ran, outdated: boolean }>}  `outdated`: collie warned that its daemon is an older build.
 */
export async function runTarget(host, machine, { name, dir, only }, take) {
  const args = ["run", ...(take ? ["--take"] : []), name, ...only.map((id) => `--only=${id}`)];
  const called = await callCollie(host, args, { on: machine, cwd: dir, timeout: RUN_LIMIT_MS });
  switch (called.kind) {
    case "done":
      return { ran: { kind: "started", run: processIn(called.stdout) }, outdated: called.outdated };
    case "failed": {
      const { code, message } = called.error;
      return { ran: code === "held" ? { kind: "held", refusal: message } : { kind: "failed", text: message }, outdated: called.outdated };
    }
    case "not-installed":
      return { ran: { kind: "failed", text: notInstalled(machine) }, outdated: false };
    case "not-run":
      return { ran: called.reason === "timeout" ? { kind: "timeout" } : { kind: "failed", text: called.text }, outdated: false };
  }
}
