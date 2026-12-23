import { exec, focused, props, spaces } from "herdr";

const EXEC_TIMEOUT_MS = 30_000;

/**
 * The one adapter over the app, so everything else can be tested without it.
 */
export class Host {
  /** @type {import("./flows/host.js").FlowHost["exec"]} */
  exec = async (program, args, { on, cwd, timeout = EXEC_TIMEOUT_MS }) => {
    const started = Date.now();
    try {
      const { code, stdout, stderr } = await exec(program, args, { on, timeout, ...(cwd === undefined ? {} : { cwd }) });
      return { kind: "exited", code, stdout, stderr };
    } catch (error) {
      return {
        kind: "not-run",
        // The app rejects with text only, so the time that passed tells a timeout from a program that never started.
        reason: Date.now() - started >= timeout ? "timeout" : "not-started",
        text: error instanceof Error ? error.message : String(error),
      };
    }
  };

  /** @returns {string | null}  The machine the panel was opened for, else the focused space's; null for this computer. */
  machine() {
    /** @type {unknown} */
    const given = props();
    if (typeof given === "object" && given !== null && "machine" in given) {
      return typeof given.machine === "string" ? given.machine : null;
    }
    const space = focused()?.space;
    return spaces().find(({ id }) => id === space)?.machine ?? null;
  }
}
