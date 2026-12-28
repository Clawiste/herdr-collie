import { HOLDER } from "../core/sections.js";

// Collie takes a pane's id before COLLIE_HOLDER as who asks. Herdr may have been started from a terminal, whose ids are not the
// panel's, so they are dropped, and the panel's CLI calls and its requests over the port share one holder.
// When an `exec` through Herdr's core ends, the core also ends whatever has its HC_SCOPE, and so a daemon that the call has started.
const DROPPED = ["HC_SCOPE", "HERDR_PANE_ID", "HC_TERMINAL_ID", "CLAUDE_CODE_SESSION_ID"];
// What env exits with when the program is not on PATH (POSIX).
const NOT_FOUND = 127;
/** From the home folder. Many have collie there, and the programs that Herdr starts on a machine do not get that folder in PATH. */
const INSTALLED = ".local/bin/collie";
/** @type {ReadonlyMap<string, string>}  The shells that a start can go through, with the line that makes each become the program it is given. */
const SHELL_LINES = new Map([
  ["zsh", 'exec "$0" "$@"'],
  ["bash", 'exec "$0" "$@"'],
  ["fish", "exec $argv"],
]);
/** How long the person's shell may take to read its startup files. */
const SHELL_LIMIT_S = 10;
const KILLED = 137;
const READY = "\n<collie-shell ready>\n";
const NOT_READY = /\n<collie-shell (none|stuck|\d+)>\n$/;
// For `/bin/sh -c`, on macOS and Linux. It starts the person's shell, which becomes a small sh once its startup files are read. That one
// signals that it is ready and becomes collie, so the shell ran before this signal and collie runs only after it. A shell that does not
// come so far is ended with all that it started. The time limit is a program of its own, since Herdr may end this one first.
// A shell reads on in its files once the program that it waits for is killed, so it is stopped before that. One that got ready just then
// goes on, after the time limit has ended and can stop it no more.
// A shell of its own process group stops at once in a terminal, so there it gets a session, as setsid gives on Linux.
// What the startup files print comes before READY. The outputs cannot go around the shell: as a login shell, the bash of macOS closes the
// descriptors 3 to 19, and dash knows none above 9.
// dash takes `kill -s KILL -- -7`, but not `kill -KILL -- -7`.
const IN_SHELL = String.raw`
limit=$1 shell=$2 line=$3 drop=$4 holder=$5
program=$(command -v "$6") && [ -x "$program" ] || exit 127
shift 6
state=${"$"}{COLLIE_STATE_DIR+"COLLIE_STATE_DIR=$COLLIE_STATE_DIR"}
exec 3>&2 2>/dev/null
if own=$(command -v setsid); then :
elif (: </dev/tty); then own="perl -MPOSIX -e setsid;exec@ARGV"
else set -m; case $- in *m*) ;; *) printf "\n<collie-shell none>\n" >&3; exit 1 ;; esac
fi
start='
  watcher=$1 drop=$3 holder=$4 state=$5 program=$6
  cd -- "$2" && [ "$PPID" = "$watcher" ] || exit
  shift 6
  unset -v $drop COLLIE_STATE_DIR
  export "COLLIE_HOLDER=$holder" ${"$"}{state:+"$state"}
  kill -s USR1 "$watcher" 2>/dev/null || exit
  printf "\n<collie-shell ready>\n"
  printf "\n<collie-shell ready>\n" >&2
  exec "$program" "$@"
'
stop='
  sleep "$1"
  kill -s STOP -- "$2"
  kill -s KILL $(ps -A -o pid= -o ppid= | awk -v top="$2" "
    { above[\$1] = \$2 }
    END { for (pid in above) { up = above[pid]; while (up in above && up != top) up = above[up]; if (up == top) print pid } }
  ")
  kill -s KILL -- "$2" "-$2"
'
ready= job=
cancel() {
  [ -n "$job" ] && [ "$!" != "$job" ] || return
  kill -s KILL -- "$!" "-$!"
  wait "$!"
  [ -z "$ready" ] || kill -s CONT -- "$job"
}
end() {
  [ -n "$job" ] || job=$!
  cancel
  if [ -n "$ready" ]; then kill -s TERM "$job"; else /bin/sh -c "$stop" sh 0 "$job"; fi
  exit 143
}
trap 'ready=1; cancel' USR1
trap end HUP INT TERM
$own "$shell" -l -i -c "$line" /bin/sh -c "$start" sh "$$" "$PWD" "$drop" "$holder" "$state" "$program" "$@" </dev/null 2>&3 3>&- &
job=$!
$own /bin/sh -c "$stop" sh "$limit" "$job" </dev/null >/dev/null 3>&- &
[ -z "$ready" ] || cancel
while wait "$job"; code=$?; [ "$code" -gt 128 ] && [ "$(kill -l "$code")" = USR1 ]; do :; done
cancel
kill -s KILL -- "-$job"
if [ -n "$ready" ]; then
  [ "$code" -ne 127 ] || code=126
  exit "$code"
fi
tries=0
while kill -s 0 -- "-$job"; do
  tries=$((tries + 1))
  [ "$tries" -lt 20 ] || { code=stuck; break; }
  sleep 0.1
done
printf "\n<collie-shell %s>\n" "$code" >&3
exit 1
`;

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
export function objectIn(line) {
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
  const asked = [...DROPPED.flatMap((name) => ["-u", name]), `COLLIE_HOLDER=${holder}`];
  return calledFrom(await tried(host, options.on, (program) => host.exec("env", [...asked, program, "--json", ...args], options)));
}

/**
 * Runs collie's program with the variables that a new terminal of the person has.
 *
 * @param {Pick<import("./host.js").FlowHost, "exec">} host
 * @param {string[]} args  After `collie --json`.
 * @param {{ on: string | null, cwd: string, timeout: number }} options
 * @param {string} shell  The path of the person's shell.
 * @returns {Promise<Called | { kind: "not-ready", why: "late" | "ended" | "stuck" | "unfit" }>}
 *   `not-ready`: collie was not called. `late` and `ended`: the shell and what it started are gone. `stuck`: they may still run. `unfit`:
 *   this shell or this machine cannot do it, so nothing was started.
 */
export async function callInShell(host, args, options, shell) {
  const line = SHELL_LINES.get(shell.split("/").at(-1) ?? "");
  if (line === undefined) {
    return { kind: "not-ready", why: "unfit" };
  }
  const given = [String(SHELL_LIMIT_S), shell, line, DROPPED.join(" "), HOLDER];
  const outcome = await tried(host, options.on, (program) =>
    host.exec("/bin/sh", ["-c", IN_SHELL, "sh", ...given, program, "--json", ...args], options),
  );
  if (outcome.kind === "not-run") {
    return outcome;
  }
  const { code, stdout, stderr } = outcome;
  const verdict = NOT_READY.exec(stderr)?.[1];
  if (verdict !== undefined) {
    return {
      kind: "not-ready",
      why: verdict === "none" ? "unfit" : verdict === "stuck" ? "stuck" : verdict === String(KILLED) ? "late" : "ended",
    };
  }
  // The time was over just as the shell got ready: collie may have been asked by then, so it is not asked again.
  if (code === KILLED) {
    return { kind: "not-run", reason: "timeout", text: "" };
  }
  const [answer = "", errors = ""] = [stdout, stderr].map((text) => text.split(READY).at(-1));
  return calledFrom({ kind: "exited", code, stdout: answer, stderr: errors });
}

/**
 * Finds collie where it is on that machine.
 *
 * @param {Pick<import("./host.js").FlowHost, "exec">} host
 * @param {string | null} on
 * @param {(program: string) => Promise<import("./host.js").ExecOutcome>} call
 */
async function tried(host, on, call) {
  const remembered = on === null ? undefined : programs.get(on);
  let outcome = await call(remembered ?? "collie");
  if (on !== null && remembered !== undefined && outcome.kind === "exited" && outcome.code === NOT_FOUND) {
    programs.delete(on);
    outcome = await call("collie");
  }
  if (on !== null && outcome.kind === "exited" && outcome.code === NOT_FOUND) {
    const home = await host.exec("printenv", ["HOME"], { on });
    if (home.kind === "not-run") {
      return home;
    }
    const path = `${home.stdout.trim()}/${INSTALLED}`;
    outcome = await call(path);
    if (outcome.kind === "exited" && outcome.code !== NOT_FOUND) {
      programs.set(on, path);
    }
  }
  return outcome;
}

/**
 * @param {import("./host.js").ExecOutcome} outcome
 * @returns {Called}
 */
function calledFrom(outcome) {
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
