/**
 * @typedef {{ kind: "exited", code: number, stdout: string, stderr: string }
 *   | { kind: "not-run", reason: "not-started" | "timeout" | "unreachable" | "needs-login", text: string }} ExecOutcome
 *   `text` is the app's own account of why the program did not run or finish. The last two reasons are only for another machine.
 */

/**
 * @typedef {{ kind: "text", text: string } | { kind: "absent" } | { kind: "not-reached" }} FileRead
 *   `absent`: no file is there that can be read, which counts for a folder too. `not-reached`: nobody knows, since the other machine
 *   gave no answer.
 */

/**
 * @typedef {object} Socket
 * @property {(text: string) => Promise<void>} write
 * @property {(host: Pick<FlowHost, "wait">) => Promise<string | null>} read
 *   The next bytes, one character each; null once it is closed. `host` is that of the code that waits for them.
 * @property {() => void} close
 */

/**
 * What the flows need from the app. `main.js` passes the real one; the tests
 * pass a stand-in.
 *
 * @typedef {object} FlowHost
 * @property {(program: string, args: string[], options: { on: string | null, cwd?: string, timeout?: number }) => Promise<ExecOutcome>} exec
 *   Runs a program on a machine, null for this computer, with an argument list and no shell. `timeout` is in milliseconds.
 * @property {(port: number, held: { socket: Socket | null }) => Promise<Socket>} connect
 *   To this computer only. Rejects when nothing listens there. `held` has the socket as soon as it is open: who waits for it may be cut off.
 * @property {(path: string, on: string | null) => Promise<FileRead>} readFile
 * @property {(path: string) => Promise<string[]> & { cancel: () => void }} watchFolder
 *   On this computer only. Settles once, at the first changes under the folder or when it is cancelled. Rejects when it cannot watch.
 * @property {(ms: number) => Promise<void>} sleep
 * @property {<T extends Promise<unknown>>(promise: T) => T} wait
 *   Goes around whatever else is awaited: something that other code settles, a race, or work `apart`. What this host itself gives needs
 *   none. Code that waits without it counts as cut off by Herdr (`core/pieces.js`).
 * @property {<T>(work: (own: FlowHost) => Promise<T>) => Promise<T>} apart
 *   Work that goes on beside this code, such as one side of a race. It uses only its own host.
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
