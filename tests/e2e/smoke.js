import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { cpus, homedir, loadavg } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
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
    await Bun.sleep(POLL_MS);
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
  env: environment(),
  stdin: "ignore",
  stdout: "ignore",
  stderr: "ignore",
});
try {
  await installed();
  if (!INSTALL_ONLY) {
    await app("do", "pane.split", "--direction", "right", "--mod", "collie");
    await shot("01-beside-the-terminal.png");
    await app("do", "tab.new", "--mod", "collie");
    await shot("02-in-a-tab.png");
  }
} catch (error) {
  problems.push(error);
  await attempt("Taking a screenshot of the failure", () => app("shot", join(SHOTS, "failed.png")));
}
await attempt("Asking the test window to quit", async () => {
  if ((await run(["herdr-app", "do", "app.quit"])).code !== 0) {
    launched.kill();
  }
});
await attempt("Ending the test window", async () => {
  const ended = await Promise.race([launched.exited, Bun.sleep(DEADLINE_MS).then(() => "still running")]);
  if (ended === "still running") {
    console.error(`The test window did not quit within ${String(DEADLINE_MS / 1000)} s, so it was killed.`);
    launched.kill("SIGKILL");
    await launched.exited;
  }
});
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
if (problems.length > 0) {
  for (const problem of problems) {
    console.error(problem);
  }
  process.exit(1);
}
console.log(`herdr-collie ${INSTALL_ONLY ? "install" : "end-to-end"}: passed. Screenshots are in ${KEPT_SHOTS}`);
process.exit(0);
