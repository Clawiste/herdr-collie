/**
 * @typedef {{ kind: "exited", code: number, stdout: string, stderr: string }
 *   | { kind: "not-run", reason: "not-started" | "timeout", text: string }} ExecOutcome
 *   `text` is the app's own account of why the program did not run or finish.
 */

/**
 * What the flows need from the app. `main.js` passes the real one; the tests
 * pass a stand-in.
 *
 * @typedef {object} FlowHost
 * @property {(program: string, args: string[], options: { on: string | null, cwd?: string, timeout?: number }) => Promise<ExecOutcome>} exec
 *   Runs a program on a machine, null for this computer, with an argument list and no shell. `timeout` is in milliseconds.
 */

export {};
