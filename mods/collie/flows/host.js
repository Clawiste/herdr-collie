/**
 * @typedef {{ kind: "exited", code: number, stdout: string, stderr: string }
 *   | { kind: "not-run", reason: "not-started" | "timeout", text: string }} ExecOutcome
 *   `text` is the app's own account of why the program did not run or finish.
 */

/**
 * @typedef {object} Socket
 * @property {(text: string) => Promise<void>} write
 * @property {() => Promise<string | null>} read  The next bytes, one character each; null once it is closed.
 * @property {() => void} close
 */

/**
 * What the flows need from the app. `main.js` passes the real one; the tests
 * pass a stand-in.
 *
 * @typedef {object} FlowHost
 * @property {(program: string, args: string[], options: { on: string | null, cwd?: string, timeout?: number }) => Promise<ExecOutcome>} exec
 *   Runs a program on a machine, null for this computer, with an argument list and no shell. `timeout` is in milliseconds.
 * @property {(port: number) => Promise<Socket>} connect  To this computer only. Rejects when nothing listens there.
 * @property {(path: string, on: string | null) => Promise<string | null>} readFile  Null when it cannot be read.
 * @property {(path: string) => Promise<string[]> & { cancel: () => void }} watchFolder
 *   On this computer only. Settles once, at the first changes under the folder or when it is cancelled. Rejects when it cannot watch.
 * @property {(ms: number) => Promise<void>} sleep
 * @property {() => number} now  Unix milliseconds.
 * @property {() => boolean} visible  Whether any of the window is on screen.
 */

/**
 * What the copy that a global key opens needs on top.
 *
 * @typedef {FlowHost & {
 *   notify: (message: { title: string, body?: string, level: "info" | "success" | "warning" | "error" }) => void,
 *   open: (errand: import("../core/errand.js").Errand) => void,
 *   began: (what: string) => void,
 * }} ErrandHost
 *   `open` shows a question or a list; anything else goes to a copy that is not seen. `began` keeps what collie is asked for, "starting
 *   web", so that a reload of the mod does not ask for it again.
 */

export {};
