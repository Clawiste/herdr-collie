import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { appendFile, cp, mkdir, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { cpus, homedir, loadavg } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { startDaemon } from "../../mods/collie/flows/link.js";
import { testedCollie } from "../support/collie.js";

/*
 * The real mod and the real collie in a real, hidden Herdr window that is
 * entirely this script's own: its own app home, core session, home folder and
 * collie daemon. Nothing here may reach the window a person has open, or their
 * daemon.
 *
 * The window must be drawn: the panel runs nothing before its first frame, and
 * Herdr draws no window on a desktop that is not on screen.
 */

const REPO = resolve(import.meta.dir, "../..");
const INSTALL_ONLY = Bun.argv.includes("--install");
const ROOT = resolve(Bun.env["COLLIE_E2E_ROOT"] ?? join(REPO, ".tmp/e2e"));
const APP_BUNDLE = Bun.env["COLLIE_E2E_APP"] ?? join(homedir(), "Applications/Herdr.app");
const HOME = join(ROOT, "home");
const USER_HOME = join(ROOT, "user");
const BIN = join(ROOT, "bin");
const STATE = join(ROOT, "s");
const FOLDER = join(USER_HOME, "app");
const SHOTS = join(ROOT, "shots");
const KEPT_SHOTS = join(REPO, ".tmp/e2e-shots");
const SOCKET = join(HOME, "herdr-app.sock");
const COLLIE_SOCKET = join(STATE, "collie.sock");
const PORT_FILE = join(STATE, "desktop.json");
const REAL_COLLIE = join(ROOT, "collie");
// Written into the test folder so a later run knows the folder is its own to delete.
const OWNED = join(ROOT, ".collie-e2e");
const DEADLINE_MS = 60_000;
// Herdr's first check of a mod can take minutes on a busy machine.
const RUN_LIMIT_MS = 300_000;
const CLEANUP_STEP_LIMIT_MS = 2 * DEADLINE_MS;
const POLL_MS = 100;
const UNDRAWN = "The test window may not be drawn: another app is full screen on the active desktop, or the display sleeps. ";
// macOS refuses a Unix socket path of 104 bytes or more.
const SOCKET_PATH_LIMIT = 103;
const SYSTEM_PATH = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"];

const APP = {
  HOME: USER_HOME,
  PATH: [BIN, ...SYSTEM_PATH].join(":"),
  COLLIE_STATE_DIR: STATE,
  HC_SESSION: "a",
  XDG_STATE_HOME: join(ROOT, "a"),
  XDG_CONFIG_HOME: join(ROOT, "c"),
  HERDR_APP_HOME: HOME,
  HERDR_APP_NO_UPDATE: "1",
  HERDR_APP_NO_SOUND: "1",
  HERDR_TELEMETRY: "0",
};
const CORE_SOCKET = join(APP.XDG_STATE_HOME, "herdr-core", APP.HC_SESSION, `${APP.HC_SESSION}.sock`);

/** @param {string[]} command */
async function run(command) {
  const [program = "", ...args] = command;
  // Only the test's own environment: nothing of the terminal this script runs in, such as its pane or its collie.
  const child = Bun.spawn([Bun.which(program, { PATH: APP.PATH }) ?? program, ...args], {
    env: environment(),
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: RUN_LIMIT_MS,
    killSignal: "SIGKILL",
  });
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { code, stdout, stderr };
}

/** @param {string[]} command */
async function succeed(command) {
  const { code, stdout, stderr } = await run(command);
  assert.equal(code, 0, `${command.join(" ")} failed:\n${stdout}${stderr}`);
  return stdout;
}

function environment() {
  /** @type {Record<string, string>} */
  const env = { ...APP };
  for (const name of ["USER", "LOGNAME", "SHELL", "TMPDIR", "LANG"]) {
    const value = Bun.env[name];
    if (value !== undefined) {
      env[name] = value;
    }
  }
  return env;
}

/** @param {string[]} args */
function app(...args) {
  return succeed(["herdr-app", ...args]);
}

/** Aborted when someone stops this script: the steps end at their next pause, and the cleanup still runs. */
const stop = new AbortController();
let cleaning = false;

/** @param {number} ms */
async function pause(ms) {
  await sleep(ms, undefined, cleaning ? {} : { signal: stop.signal });
}

/**
 * The window, the core and the daemon are other processes; the only way to
 * learn that they caught up is to ask them again.
 *
 * @param {string} what  Worded when the wait times out.
 * @param {() => boolean | Promise<boolean>} look
 * @param {string} hint  What else can be the cause, beside a busy machine.
 */
async function until(what, look, hint = UNDRAWN) {
  const deadline = Date.now() + DEADLINE_MS;
  while (!(await look())) {
    if (Date.now() >= deadline) {
      const [load = 0] = loadavg();
      assert.fail(
        `Timed out waiting for ${what}. ${hint}This machine may be too busy (load ${load.toFixed(1)} on ${String(cpus().length)} cores).`,
      );
    }
    await pause(POLL_MS);
  }
}

/** @returns {Promise<{ errors: unknown[], overlays: string[] }>} */
async function status() {
  /** @type {unknown} */
  const value = JSON.parse(await app("status"));
  return /** @type {{ errors: unknown[], overlays: string[] }} */ (value);
}

/** @type {unknown[]} */
const problems = [];

/**
 * Notes a step that throws or hangs, and returns either way, so the next step runs.
 *
 * @param {string} what
 * @param {() => Promise<unknown>} work
 */
async function attempt(what, work) {
  try {
    await Promise.race([
      work(),
      Bun.sleep(CLEANUP_STEP_LIMIT_MS).then(() => assert.fail(`Not done after ${String(CLEANUP_STEP_LIMIT_MS / 1000)} s.`)),
    ]);
  } catch (error) {
    problems.push(new Error(`${what} failed.`, { cause: error }));
  }
}

/** @param {string} name */
async function shot(name) {
  await app("shot", join(SHOTS, name));
  assert.deepEqual((await status()).errors, [], "Herdr reports an error.");
}

/** The daemon the panel started: it must be the test's own, wherever the app's environment pointed the panel. */
async function daemonStarted() {
  await until("the panel to start collie's daemon in the test's state folder", () => existsSync(COLLIE_SOCKET));
  assert.ok(!existsSync(join(USER_HOME, ".local/state/collie")), "The app did not pass COLLIE_STATE_DIR on to collie.");
  const found = await startDaemon({ exec: async (program, args) => ({ kind: "exited", ...(await run([program, ...args])) }) }, null);
  assert.deepEqual(found, { ok: true, value: STATE }, "collie uses another state folder than the test's own.");
}

/**
 * The install: in an app home that holds nothing but the mod's files, Herdr's
 * own check passes, the window started with the README's keys.json reports no
 * error, and the command the key runs opens the panel, which draws, starts
 * collie's daemon and closes again.
 */
async function installed() {
  await cp(join(REPO, "keys.json"), join(HOME, "keys.json"));
  await until("the window", async () => (await run(["herdr-app", "status"])).code === 0);
  await app("do", "app.hide");
  assert.deepEqual((await status()).errors, [], "Herdr reports an error, such as in the keys.json the README gives.");
  await until(
    `Herdr to open a space in ${FOLDER}`,
    async () => (await run(["herdr-app", "do", "space.new", "--folder", FOLDER])).code === 0,
  );
  await app("do", "mod.open", "--name", "collie");
  await daemonStarted();
  assert.ok((await status()).overlays.includes("collie"), "The panel is not open.");
  await shot("install-01-overlay.png");
  await app("do", "mod.open", "--name", "collie");
  await until("the panel to close", async () => !(await status()).overlays.includes("collie"));
}

/** How long the panel gets to draw what a screenshot is taken of: nothing outside the window can tell. */
const DRAWN_MS = 5000;

/** @param {"light" | "dark"} appearance */
async function setAppearance(appearance) {
  const path = join(HOME, "settings.json");
  /** @type {unknown} */
  const settings = JSON.parse(await readFile(path, "utf8"));
  await writeFile(path, JSON.stringify({ .../** @type {object} */ (settings), appearance }));
  await pause(3000);
}

/** @param {string} name */
async function bothThemes(name) {
  await pause(DRAWN_MS);
  await shot(`${name}-dark.png`);
  await setAppearance("light");
  await shot(`${name}-light.png`);
  await setAppearance("dark");
}

/**
 * The window's open connections to a port, each by its own end.
 *
 * @param {number} port
 */
async function connections(port) {
  const { stdout } = await run([
    "lsof",
    "-nP",
    "-a",
    "-p",
    String(launched.pid),
    `-iTCP@127.0.0.1:${String(port)}`,
    "-sTCP:ESTABLISHED",
    "-Fn",
  ]);
  return stdout.split("\n").filter((line) => line.startsWith("n"));
}

async function reloadMod() {
  await appendFile(join(HOME, "mods/collie/main.js"), "\n");
}

/** @param {"hide" | "unhide"} action */
async function setHidden(action) {
  // Herdr's own commands hide a window but do not bring it back, and `app.show_all` shows the person's other apps too.
  const script = `ObjC.import("AppKit"); $.NSRunningApplication.runningApplicationWithProcessIdentifier(${String(launched.pid)}).${action}`;
  await succeed(["osascript", "-l", "JavaScript", "-e", script]);
}

/** The real collie: its port off and on, two panels, a hidden window, a reloaded mod, and a stopped daemon. */
async function linked() {
  // The panel gives the port 6 s to open before it says that it is off.
  await pause(8000);
  await bothThemes("03-port-off");
  await writeFile(join(STATE, "config.toml"), "[desktop]\nenabled = true\n");
  await until("collie to open its port", () => existsSync(PORT_FILE));
  /** @type {unknown} */
  const written = JSON.parse(await readFile(PORT_FILE, "utf8"));
  const { port } = /** @type {{ port: number }} */ (written);
  await until("the panels to connect", async () => (await connections(port)).length > 0);
  await bothThemes("04-live");
  const [first, ...others] = await connections(port);
  assert.deepEqual(others, [], "Several panels must share one connection.");

  await setHidden("hide");
  await until("the hidden window to close its connection", async () => (await connections(port)).length === 0);
  await setHidden("unhide");
  await until("the shown window to connect again", async () => (await connections(port)).length === 1);

  const [before] = await connections(port);
  assert.notEqual(before, first, "The connection was not closed while the window was hidden.");
  await reloadMod();
  await until("the reloaded mod to have the only connection", async () => {
    const now = await connections(port);
    return now.length === 1 && now[0] !== before;
  });

  await pause(DRAWN_MS);
  await succeed(["collie", "daemon", "stop"]);
  await pause(8000);
  await bothThemes("05-gone-with-data");
  assert.ok(!existsSync(COLLIE_SOCKET), "The panel started a daemon again.");
}

/**
 * The states a healthy collie does not show, each after a reload, with a
 * stand-in for collie and its port.
 */
async function troubles() {
  /** @type {import("node:net").Socket[]} */
  const open = [];
  let answer = "";
  const server = createServer((socket) => {
    open.push(socket);
    socket.on("error", () => undefined);
    socket.once("data", () => socket.write(answer));
  });
  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve(undefined);
    });
  });
  const address = server.address();
  assert.ok(typeof address === "object" && address !== null);
  const found = `echo '{"running":true,"socket":"${COLLIE_SOCKET}"}'`;
  /** @param {string} body */
  const standIn = (body) => writeFile(join(BIN, "collie"), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  /** @param {object} line */
  const says = async (line) => {
    answer = `${JSON.stringify(line)}\n`;
    await standIn(found);
    await writeFile(PORT_FILE, JSON.stringify({ protocol: 1, port: address.port, token: "0".repeat(64) }));
  };
  /** @type {[string, () => Promise<unknown>, number][]} */
  const cases = [
    ["06-not-installed", () => Promise.resolve(), 0],
    ["07-connecting", () => standIn("exec /bin/sleep 20"), 0],
    ["08-did-not-start", () => standIn(`echo '{"error":{"code":"error","message":"cannot open the state folder"}}' >&2; exit 1`), 0],
    [
      "09-gone-without-data",
      () => standIn(`case "$*" in *daemon) ${found};; *) echo '{"error":{"code":"unavailable","message":"no daemon"}}' >&2; exit 1;; esac`),
      10_000,
    ],
    ["10-older-collie", () => says({ id: null, error: { code: "protocol", message: "" }, protocol: 0 }), 0],
    ["11-newer-collie", () => says({ id: null, error: { code: "protocol", message: "" }, protocol: 2 }), 0],
    ["12-token-refused", () => says({ id: null, error: { code: "bad_token", message: "" }, protocol: 1 }), 0],
    ["13-silent", () => says({ cursor: "c", reset: true, more: false, processes: [{ id: "a-1" }] }), 22_000],
  ];
  await rename(join(BIN, "collie"), REAL_COLLIE);
  try {
    for (const [name, prepare, wait] of cases) {
      await rm(PORT_FILE, { force: true });
      await prepare();
      await reloadMod();
      await pause(wait);
      if (name === "13-silent") {
        answer = "";
      }
      await bothThemes(name);
    }
  } finally {
    for (const socket of open) {
      socket.destroy();
    }
    server.close();
    await rename(REAL_COLLIE, join(BIN, "collie"));
  }
}

assert.match(ROOT, /^[\w./-]+$/, `The test folder ${ROOT} must be a plain path.`);
for (const socket of [CORE_SOCKET, COLLIE_SOCKET, SOCKET]) {
  assert.ok(
    Buffer.byteLength(socket) <= SOCKET_PATH_LIMIT,
    `${socket} is too long for a socket (${String(SOCKET_PATH_LIMIT)} bytes at most). Set COLLIE_E2E_ROOT to a shorter folder.`,
  );
}
assert.ok(
  ROOT.startsWith(`${join(REPO, ".tmp")}/`) || !existsSync(ROOT) || existsSync(OWNED),
  `${ROOT} exists and was not made by this script, so it will not be deleted. Set COLLIE_E2E_ROOT to a folder that does not exist yet.`,
);
for (const folder of SYSTEM_PATH) {
  assert.ok(!existsSync(join(folder, "collie")), `${folder} holds a collie, and the window could run it instead of the test's.`);
}
const programs = ["hc", "herdr-app"].map((name) => ({ name, path: Bun.which(name) }));
const collie = await testedCollie();

await rm(ROOT, { recursive: true, force: true });
await rm(KEPT_SHOTS, { recursive: true, force: true });
await mkdir(SHOTS, { recursive: true });
await writeFile(OWNED, "");
await mkdir(BIN);
await mkdir(FOLDER, { recursive: true });
// macOS's /etc/zshrc puts the user's name in the prompt, and a home with no .zshrc starts zsh's questions for new users.
await writeFile(join(USER_HOME, ".zshrc"), "PS1='%# '\n");
// A copy, so a build that replaces the binary does not change it under the test.
await cp(collie, join(BIN, "collie"));
for (const { name, path } of programs) {
  assert.ok(path !== null, `${name} must be on PATH.`);
  await symlink(path, join(BIN, name));
}
const listed = Bun.spawnSync(["git", "-C", REPO, "ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "mods/collie"]);
// The files a clone has: `herdr-app check` writes its own files into the folder it checks, and they are not installed.
const shipped = listed.stdout.toString().split("\0").slice(0, -1);
assert.ok(shipped.includes("mods/collie/main.js"), "git lists no files of the mod.");
for (const file of shipped) {
  await mkdir(dirname(join(HOME, file)), { recursive: true });
  await cp(join(REPO, file), join(HOME, file));
}
const held = await readdir(HOME, { recursive: true, withFileTypes: true });
assert.deepEqual(
  held.flatMap((entry) => (entry.isFile() ? [relative(HOME, join(entry.parentPath, entry.name))] : [])).sort(),
  [...shipped].sort(),
  "The app home holds something other than the mod's own files.",
);

const before = await run(["herdr-app", "status"]);
assert.ok(
  before.code !== 0 && `${before.stdout}${before.stderr}`.includes(SOCKET),
  `Expected no window at ${SOCKET} yet, got:\n${before.stdout}${before.stderr}`,
);
await app("check", join(HOME, "mods/collie"));
assert.ok(!existsSync(COLLIE_SOCKET), "The mod started collie while Herdr only checked it.");

if (!INSTALL_ONLY) {
  // Herdr's welcome covers the window of a new home, and `overlay.close` leaves it up.
  await writeFile(join(HOME, "shared.json"), JSON.stringify({ "frame.welcomed": "skipped" }));
}

const executable = await succeed(["plutil", "-extract", "CFBundleExecutable", "raw", "-o", "-", join(APP_BUNDLE, "Contents/Info.plist")]);
// Started directly, not through `open`: an app that LaunchServices starts puts the person's login shell PATH, and with it
// their own collie, before the PATH it is given.
const launched = Bun.spawn([join(APP_BUNDLE, "Contents/MacOS", executable.trim())], {
  // After a crash, macOS asks the person whether to reopen the app's windows, unless the app's saved state is in a home of its own.
  env: { ...environment(), CFFIXED_USER_HOME: USER_HOME },
  stdin: "ignore",
  stdout: "ignore",
  stderr: "ignore",
});

// The app's types, which these files are checked with, replace the real type of `process` by a smaller one.
const self = /** @type {NodeJS.EventEmitter} */ (/** @type {unknown} */ (process));
for (const signal of ["SIGINT", "SIGTERM"]) {
  self.on(signal, () => {
    stop.abort(new Error(`Stopped by ${signal}.`));
  });
}
try {
  await installed();
  if (!INSTALL_ONLY) {
    await app("do", "pane.split", "--direction", "right", "--mod", "collie");
    await shot("01-beside-the-terminal.png");
    await app("do", "tab.new", "--mod", "collie");
    await shot("02-in-a-tab.png");
    await setAppearance("dark");
    await linked();
    await troubles();
  }
} catch (error) {
  problems.push(error);
  await attempt("Taking a screenshot of the failure", () => app("shot", join(SHOTS, "failed.png")));
}
cleaning = true;
await attempt("Asking the test window to quit", async () => {
  if ((await run(["herdr-app", "do", "app.quit"])).code !== 0) {
    launched.kill("SIGTERM");
  }
});
await attempt("Ending the test window", async () => {
  const ended = await Promise.race([launched.exited, Bun.sleep(DEADLINE_MS).then(() => "still running")]);
  if (ended === "still running") {
    console.error(`The test window did not quit within ${String(DEADLINE_MS / 1000)} s, so it was killed.`);
    launched.kill("SIGKILL");
    await launched.exited;
  }
  // Herdr's JavaScript engine can abort as late as at the quit, when it frees what the mod's reloads left behind.
  const { exitCode, signalCode } = launched;
  assert.equal(
    exitCode,
    0,
    `The test window crashed or had to be killed: it ended by ${String(signalCode ?? `exit code ${String(exitCode)}`)}.`,
  );
});
const problemsBeforeStopping = problems.length;
await attempt("Stopping the test's core", async () => {
  await succeed(["hc", "server", "stop"]);
  await until("the test's core to end", () => !existsSync(CORE_SOCKET), "");
});
await attempt("Stopping the test's collie daemon", () =>
  until(
    "the test's own collie processes to end",
    async () => {
      if (existsSync(COLLIE_SOCKET)) {
        await run(["collie", "daemon", "stop"]);
      }
      // A start the panel made goes on after the window is gone, so look for every process of the test's copy, not only the daemon.
      const { code, stdout, stderr } = await run(["lsof", "-w", "-t", "--", join(BIN, "collie")]);
      // lsof exits with 1 both when it finds nothing and when it fails; only a failure prints something.
      return code === 1 && `${stdout}${stderr}` === "";
    },
    "",
  ),
);
await attempt("Keeping the screenshots", () => cp(SHOTS, KEPT_SHOTS, { recursive: true }));
if (stop.signal.aborted) {
  // What could not be stopped is only reachable through its socket in this folder.
  if (problems.length === problemsBeforeStopping) {
    await attempt("Deleting the test's folder", () => rm(ROOT, { recursive: true, force: true }));
  }
  problems.push(stop.signal.reason);
}
if (problems.length > 0) {
  for (const problem of problems) {
    console.error(problem);
  }
  process.exit(1);
}
console.log(`herdr-collie ${INSTALL_ONLY ? "install" : "end-to-end"}: passed. Screenshots are in ${KEPT_SHOTS}`);
process.exit(0);
