import { callCollie, callInShell, notInstalled, objectIn } from "./collie.js";
import { shellOf } from "./editor.js";

// The most Herdr lets a program run. A run that collie queues or builds for longer goes on without the panel's program.
const RUN_LIMIT_MS = 600_000;

/**
 * @typedef {{ kind: "started", run: import("../core/protocol.js").Process | null, without?: import("../core/actions.js").SkippedShell }
 *   | { kind: "held", refusal: string }
 *   | { kind: "timeout", without?: import("../core/actions.js").SkippedShell }
 *   | { kind: "failed", text: string, without?: import("../core/actions.js").SkippedShell }} Ran
 *   `run` is null when collie started it and printed something this version does not know. `without`: collie was
 *   asked without what the person's shell sets. `refusal` says who holds the target.
 */

/**
 * @param {string} stdout
 * @returns {import("../core/protocol.js").Process | null}
 */
function processIn(stdout) {
  for (const line of stdout.split("\n")) {
    const run = /** @type {Partial<import("../core/protocol.js").Process> | null} */ (objectIn(line));
    if (typeof run?.id === "string" && typeof run.target === "string") {
      return /** @type {import("../core/protocol.js").Process} */ (run);
    }
  }
  return null;
}

/**
 * `collie run`, in the target's own folder and with the variables of the person's shell. When that shell does not come so far, the target
 * is started without them.
 *
 * @param {Pick<import("./host.js").FlowHost, "exec">} host
 * @param {string | null} machine
 * @param {{ name: string, dir: string, only: readonly string[] }} target  `only`: which of its tests; empty for the whole target.
 * @param {boolean} take  Stops the run of whoever holds the target. Only after the person said so.
 * @returns {Promise<{ ran: Ran, outdated: boolean }>}  `outdated`: collie warned that its daemon is an older build.
 */
export async function runTarget(host, machine, { name, dir, only }, take) {
  const args = ["run", ...(take ? ["--take"] : []), name, ...only.map((id) => `--only=${id}`)];
  const options = { on: machine, cwd: dir, timeout: RUN_LIMIT_MS };
  const path = await shellOf(host, machine);
  const shell = path?.split("/").at(-1) ?? "";
  const inShell =
    path === null ? /** @type {const} */ ({ kind: "not-ready", why: "unasked" }) : await callInShell(host, args, options, path);
  const why = inShell.kind === "not-ready" ? inShell.why : null;
  if (why === "stuck") {
    return { ran: { kind: "failed", text: `did not start ${name}: ${shell} hangs and could not be ended` }, outdated: false };
  }
  const called = inShell.kind === "not-ready" ? await callCollie(host, args, options) : inShell;
  /** @type {{ without?: import("../core/actions.js").SkippedShell }} */
  const skipped = why === "late" || why === "ended" ? { without: { why, shell } } : why === "unasked" ? { without: { why } } : {};
  switch (called.kind) {
    case "done":
      return { ran: { kind: "started", run: processIn(called.stdout), ...skipped }, outdated: called.outdated };
    case "failed": {
      const { code, message } = called.error;
      return {
        ran: code === "held" ? { kind: "held", refusal: message } : { kind: "failed", text: message, ...skipped },
        outdated: called.outdated,
      };
    }
    case "not-installed":
      return { ran: { kind: "failed", text: notInstalled(machine), ...skipped }, outdated: false };
    case "not-run":
      return {
        ran: called.reason === "timeout" ? { kind: "timeout", ...skipped } : { kind: "failed", text: called.text },
        outdated: false,
      };
  }
}
