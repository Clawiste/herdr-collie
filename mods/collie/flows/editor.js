import { placeOf } from "../core/problems.js";

/** How long the person's shell may take to start: it reads all their startup files, and somebody waits for the file. */
const SHELL_MS = 3000;
/** Around the answer, since startup and logout files may print too. */
const MARK = "collie-editor";
const ASK = `printf '\\n<${MARK}>%s</${MARK}>\\n' "$EDITOR"`;
const ANSWER = new RegExp(`<${MARK}>([^<]*)</${MARK}>`, "g");

/** @type {ReadonlyMap<string, readonly string[]>}  The editors that take the line as `path:12`, with the option that needs. */
const TAKES_PLACE = new Map([
  ["code", ["--goto"]],
  ["cursor", ["--goto"]],
  ["codium", ["--goto"]],
  ["zed", []],
  ["subl", []],
  ["hx", []],
]);

/**
 * Opens a file at a line in the person's `$EDITOR`, in a terminal split beside the panel. Without one, macOS opens it, but not on
 * another machine: nobody would see it there.
 *
 * @param {import("./host.js").FlowHost} host
 * @param {string | null} machine  The one that `openTerminal` opens on.
 * @param {{ root: string, path: string, line: number }} at  `path` in the folder `root`.
 * @param {(argv: string[], folder: string) => string | null} openTerminal  Gives why it opened none, if so.
 * @returns {Promise<string | null>}  What to tell the person, if anything.
 */
export async function openInEditor(host, machine, { root, path, line }, openTerminal) {
  const [editor, ...options] = (await editorOf(host, machine)).split(/\s+/).filter((word) => word !== "");
  if (editor === undefined && machine !== null) {
    return `can't open ${path} from here: $EDITOR is not set on ${machine}`;
  }
  if (editor === undefined) {
    const file = `${root}/${path}`;
    const executable = await host.exec("test", ["-x", file], { on: null });
    // Plain `open` runs a script instead of showing it.
    const isText = executable.kind === "exited" && executable.code !== 0;
    const failure = whyFailed(await host.exec("open", isText ? [file] : ["-t", file], { on: null }));
    return failure === null ? placeOf(path, line) : `couldn't open ${path}: ${failure}`;
  }
  const found = await host.exec("which", [editor], { on: machine, cwd: root });
  if (found.kind === "not-run" || found.code !== 0) {
    return `${editor}: ${found.kind === "not-run" ? found.text : "no such program"}`;
  }
  const name = /^[-+]/.test(path) ? `./${path}` : path;
  const taken = TAKES_PLACE.get(editor.split("/").at(-1) ?? "");
  return openTerminal([editor, ...options, ...(taken === undefined ? [`+${String(line)}`, name] : [...taken, placeOf(name, line)])], root);
}

/**
 * @param {import("./host.js").ExecOutcome} outcome
 * @returns {string | null}  Why the program did not do its work; null when it did.
 */
export function whyFailed(outcome) {
  return outcome.kind === "not-run" ? outcome.text : outcome.code === 0 ? null : outcome.stderr.trim();
}

/**
 * The app does not have what a shell's startup files export when it was started from the Dock, so the person's shell is asked too.
 *
 * @param {import("./host.js").FlowHost} host
 * @param {string | null} machine
 */
async function editorOf(host, machine) {
  const known = await host.exec("printenv", ["EDITOR"], { on: machine });
  if (known.kind === "exited" && known.stdout.trim() !== "") {
    return known.stdout;
  }
  const shell = await shellOf(host, machine);
  if (shell === null || shell === "") {
    return "";
  }
  // zsh reads .zshrc only when interactive, and bash reads .bash_profile only for a login.
  const said = await host.exec(shell, ["-l", "-i", "-c", ASK], { on: machine, timeout: SHELL_MS });
  return said.kind === "exited" ? ([...said.stdout.matchAll(ANSWER)].at(-1)?.[1] ?? "") : "";
}

/**
 * The path of the person's login shell, empty when `$SHELL` is not set there.
 *
 * @param {Pick<import("./host.js").FlowHost, "exec">} host
 * @param {string | null} machine
 * @returns {Promise<string | null>}  Null when the question got no answer.
 */
export async function shellOf(host, machine) {
  const asked = await host.exec("printenv", ["SHELL"], { on: machine });
  // printenv exits with 1 for a variable that is not set.
  return asked.kind === "exited" && asked.code <= 1 ? asked.stdout.trim() : null;
}
