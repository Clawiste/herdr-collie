import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { appendFile, cp, mkdir, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { cpus, homedir, loadavg } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { startDaemon } from "../../mods/collie/flows/link.js";
import { testedCollie } from "../support/collie.js";
import { process as sampleRun } from "../support/samples.js";
import { fakeXcode } from "../support/xcode.js";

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
/** Every run gets a build slot. Collie raises its limit only slowly once its daemon runs, so this is there before. */
const BUILDS = "[builds]\nmax = 9\nmachine_cpu = 100.0\n";
/** What the panel says while collie's port is off: the state of a new install. */
const PORT_OFF = "The panel reads from collie";
/** A new panel gives the port 6 s to open before it says that it is off. */
const PORT_OFF_MS = 8000;
/** How long the panel gets to draw a new state. */
const DRAWN_MS = 5000;
const SHOT_ATTEMPTS = 5;
const UNDRAWN =
  "The test window may count as hidden: other windows cover it whole, another app is full screen on the active desktop, or the display sleeps. ";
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

/**
 * The text in a picture, and whether the words stand on a light or a dark ground in it.
 *
 * @param {string} picture  Its path.
 * @param {string} words
 */
async function look(picture, words) {
  const script = `ObjC.import("AppKit");
    ObjC.import("Vision");
    function run([path, words]) {
      const request = $.VNRecognizeTextRequest.alloc.init;
      request.usesLanguageCorrection = false;
      const picture = $.VNImageRequestHandler.alloc.initWithURLOptions($.NSURL.fileURLWithPath(path), $());
      if (!picture.performRequestsError($([request]), null)) throw new Error("macOS could not read the picture.");
      const lines = ObjC.unwrap(request.results).map((line) => ({ text: ObjC.unwrap(line.topCandidates(1))[0].string.js, box: line.boundingBox }));
      const text = lines.map((line) => line.text).join(" ");
      const at = text.indexOf(words);
      if (at === -1) return JSON.stringify({ text, ground: null });
      let end = 0;
      const { origin, size } = lines.find((line) => (end += line.text.length + 1) > at).box;
      const pixels = $.NSBitmapImageRep.imageRepWithContentsOfFile(path);
      const beside = pixels.colorAtXY(Math.max(0, origin.x * pixels.pixelsWide - 4), (1 - origin.y - size.height / 2) * pixels.pixelsHigh);
      return JSON.stringify({ text, ground: beside.brightnessComponent > 0.5 ? "light" : "dark" });
    }`;
  /** @type {unknown} */
  const seen = JSON.parse(await succeed(["osascript", "-l", "JavaScript", "-e", script, picture, words]));
  return /** @type {{ text: string, ground: "light" | "dark" | null }} */ (seen);
}

/**
 * Herdr takes a picture of a hidden window too, with an empty panel or an old state in it, so the picture itself must show the state.
 *
 * @param {string} name
 * @param {string} words  What only this state shows. No quotes: macOS reads those wrong at times.
 * @param {"light" | "dark" | "either"} appearance
 * @param {{ also?: string[], without?: string[] }} rest  Other words that the picture must show, and must not.
 */
async function shot(name, words, appearance, { also = [], without = [] } = {}) {
  const picture = join(SHOTS, name);
  const wanted = [
    appearance === "either" ? `"${words}"` : `"${words}" in ${appearance} colours`,
    ...also.map((other) => `"${other}"`),
    ...without.map((other) => `no "${other}"`),
  ].join(", ");
  let drawn = false;
  let text = "";
  for (let attempt = 1; attempt <= SHOT_ATTEMPTS && !drawn; attempt += 1) {
    if (attempt > 1) {
      console.error(`${name} does not show ${wanted} yet. Bringing the test window back.`);
      await setHidden("unhide");
      await pause(DRAWN_MS);
    }
    await app("shot", picture);
    const seen = await look(picture, words);
    text = seen.text;
    drawn =
      (appearance === "either" ? seen.ground !== null : seen.ground === appearance) &&
      also.every((other) => text.includes(other)) &&
      !without.some((other) => text.includes(other));
  }
  assert.ok(drawn, `${name} does not show ${wanted} after ${String(SHOT_ATTEMPTS)} attempts. ${UNDRAWN}It reads: ${text}`);
  assert.deepEqual((await status()).errors, [], "Herdr reports an error.");
}

/** The daemon the panel started: it must be the test's own, wherever the app's environment pointed the panel. */
async function daemonStarted() {
  await until("the panel to start collie's daemon in the test's state folder", () => existsSync(COLLIE_SOCKET));
  assert.ok(!existsSync(join(USER_HOME, ".local/state/collie")), "The app did not pass COLLIE_STATE_DIR on to collie.");
  const found = await startDaemon({ exec: async (program, args) => ({ kind: "exited", ...(await run([program, ...args])) }) }, null);
  assert.equal(found.ok && found.value.folder, STATE, "collie uses another state folder than the test's own.");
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
  await pause(PORT_OFF_MS);
  await shot("install-01-overlay.png", PORT_OFF, "either");
  await app("do", "mod.open", "--name", "collie");
  await until("the panel to close", async () => !(await status()).overlays.includes("collie"));
}

/** @param {"light" | "dark"} appearance */
async function setAppearance(appearance) {
  const path = join(HOME, "settings.json");
  /** @type {unknown} */
  const settings = JSON.parse(await readFile(path, "utf8"));
  await writeFile(path, JSON.stringify({ .../** @type {object} */ (settings), appearance }));
  await pause(3000);
}

/**
 * @param {string} name
 * @param {string} words  As for `shot`, and so is `rest`.
 * @param {{ also?: string[], without?: string[] }} rest
 */
async function bothThemes(name, words, rest = {}) {
  await pause(DRAWN_MS);
  await shot(`${name}-dark.png`, words, "dark", rest);
  await setAppearance("light");
  await shot(`${name}-light.png`, words, "light", rest);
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

/**
 * Waits for one connection other than the old one, and checks that it is not replaced again.
 *
 * @param {number} port
 * @param {string} what  Worded when the wait times out.
 * @param {string | undefined} old
 */
async function onlyConnection(port, what, old) {
  await until(what, async () => {
    const now = await connections(port);
    return now.length === 1 && now[0] !== old;
  });
  const settled = await connections(port);
  await pause(DRAWN_MS);
  assert.deepEqual(await connections(port), settled, "The connection did not last.");
  return settled[0];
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

/**
 * @param {string} name
 * @param {string} script
 * @param {{ folder?: string, holder?: string }} from
 */
async function start(name, script, { folder = FOLDER, holder = "herdr-collie" } = {}) {
  const command = ["collie", "--json", "exec", "--name", name, "--", "/bin/sh", "-c", script];
  await succeed(["env", "-C", folder, `COLLIE_HOLDER=${holder}`, ...command]);
  await until(
    `the run ${name} to leave collie's queue`,
    async () => {
      /** @type {unknown} */
      const known = JSON.parse(await succeed(["collie", "--json", "status"]));
      const { processes } = /** @type {{ processes: { target: string, state: string }[] }} */ (known);
      return processes.some(({ target, state }) => target === name && state === "running");
    },
    "",
  );
}

/** Runs of all four sections, and the logs of three of them. */
async function followed() {
  const worktree = `${FOLDER}.fix`;
  const shop = join(USER_HOME, "shop");
  const git = ["git", "-C", FOLDER, "-c", "user.name=test", "-c", "user.email=test@localhost"];
  await succeed([...git, "init", "-q"]);
  await succeed([...git, "commit", "-q", "--allow-empty", "-m", "first"]);
  await succeed([...git, "worktree", "add", "-q", worktree]);
  await mkdir(shop);
  await start(
    "web",
    'n=0; while :; do n=$((n+1)); echo "GET /api/items?page=$n 200"; [ $n -lt 100 ] || sleep 1; [ $((n % 9)) != 0 ] || echo "warning: slow query"; done',
  );
  const long = "/Users/dev/app/target/debug/deps/library_derive-0123456789abcdef.object ".repeat(4);
  // cspell:ignore Příliš žluťoučký
  await start("words", `echo '${long}'; echo 'Příliš žluťoučký kůň 犬が走る 개가 달린다 🐕 👨‍👩‍👧'; echo 'error: ${long}'; sleep 9999`);
  await start("quiet", "sleep 9999");
  await start("review", "echo reviewing; sleep 9999", { holder: "claude:e2e" });
  await start("fix", "echo fixing; sleep 9999", { folder: worktree });
  await start("shop", "echo open; sleep 9999", { folder: shop });
  await bothThemes("04-live-runs", "GET /api/items");
  await app("do", "collie.down");
  await bothThemes("04-live-words", "app/target/debug");
  await app("do", "collie.down");
  await bothThemes("04-live-no-output", "no output yet");
  for (let below = 3; below > 0; below -= 1) {
    await app("do", "collie.down");
  }
  await bothThemes("04-live-runs-end", "/user/shop", { also: ["other projects"] });
  for (let above = 5; above > 0; above -= 1) {
    await app("do", "collie.up");
  }
  await pause(DRAWN_MS);
  await app("do", "collie.pageup");
  await bothThemes("04-live-scrolled-up", "to follow");
  await app("do", "collie.end");
}

/** @param {string[]} names  Of keys. */
async function press(...names) {
  for (const name of names) {
    await app("do", `collie.${name}`);
  }
}

/**
 * Nothing outside the window can type into the panel's inputs, so during the steps, in the test's copy of the mod, an input that gets
 * the focus gets the next of these texts too.
 *
 * @param {number} port
 * @param {Record<string, string[]>} typed
 * @param {() => Promise<void>} steps
 */
async function typing(port, typed, steps) {
  const path = join(HOME, "mods/collie/main.js");
  const original = await readFile(path, "utf8");
  const focuses = "this.inputs?.[effect.field].focus();";
  assert.equal(original.split(focuses).length, 2, "The mod focuses its inputs in another way than this test expects.");
  await writeFile(
    path,
    `${original.replace(focuses, `${focuses} type(this.inputs[effect.field], TYPED[effect.field].shift() ?? "");`)}
const TYPED = ${JSON.stringify(typed)};
function type(input, text) {
  input.set_selected_range({ start: 0, end: input.value().length });
  input.replace(text);
}
`,
  );
  await pause(DRAWN_MS);
  await steps();
  const [patched] = await connections(port);
  await writeFile(path, original);
  await onlyConnection(port, "the restored mod to have the only connection", patched);
}

/** The full log view. */
async function narrowed() {
  const lines = [
    "echo 'GET /cart 200'",
    "echo 'found k\u016f\u0148 \u72ac in stock'",
    "echo 'warning: slow query'",
    "printf '%s\\n' 'error: cannot read the cart' '> 1 | SELECT price' '    |        ^^^^^'",
    "echo 'POST /cart 500' >&2",
    "echo 'GET /stock 200'",
  ];
  await start("cart", `${lines.join("; sleep 0.3; ")}; sleep 9999`);
  await pause(DRAWN_MS);
  await press("down", "down", "down");
  await bothThemes("04-log-folded", "+2 lines", { also: ["Err 1", "Warn 2"], without: ["SELECT price"] });
  await press("e");
  await bothThemes("04-log-expanded", "SELECT price", { without: ["+2 lines"] });
  await press("e", "v");
  await bothThemes("04-log-picker", "Metadata", { also: ["PID"] });
  await press("space", "down", "space", "down", "space", "down", "space", "escape");
  // The new code has no state of the old one, so the choice comes from Herdr's storage.
  await reloadMod();
  await pause(DRAWN_MS);
  await press("down", "down", "down");
  await bothThemes("04-log-metadata", "pid ", { also: ["GET /stock 200"], without: ["Metadata"] });
  await press("v", "down", "down", "down", "space", "escape", "m");
  const marked = new Date().toTimeString().slice(0, 5);
  await bothThemes("04-log-marks", marked, { without: ["pid "] });
  await press("f");
  await bothThemes("04-log-filter", "in stock", { also: ["done"], without: ["GET /stock 200"] });
  await press("enter", "f");
  await bothThemes("04-log-filter-none", "nothing matches the filter");
  await press("enter", "f", "enter", "/");
  await bothThemes("04-log-search", "cannot read the cart", { also: ["slow query", "done"] });
  await press("enter", "c");
  await bothThemes("04-log-cleared", "no output since you cleared", { without: ["GET /cart 200"] });
}

/** Every reason why there is no target. The mod reads them once more when it is loaded anew. */
async function targetless() {
  await bothThemes("04-live-empty", "No targets found in", { also: ["Look again"] });
  await writeFile(join(FOLDER, "Project.swift"), "");
  await reloadMod();
  await bothThemes("04-empty-tuist", "tuist generate");
  await rm(join(FOLDER, "Project.swift"));
  await writeFile(join(FOLDER, "collie.toml"), "[tasks.web\n");
  await reloadMod();
  await bothThemes("04-empty-mistake", "has a mistake", { also: ["the pane picks it up"] });
  await rm(join(FOLDER, "collie.toml"));
  await reloadMod();
}

/** The tabs with nothing in them and with rows, the simulator bar with its lists, and the questions. */
async function tabbed() {
  await press("4");
  await bothThemes("04-dibs-empty", "no dibs");
  await press("3");
  await bothThemes("04-history-empty", "no ended runs");
  await fakeXcode(BIN, FOLDER);
  await writeFile(join(FOLDER, "collie.toml"), '[tasks.server]\ncmd = "echo serving; sleep 9999"\n\n[tasks.once]\ncmd = "exit 3"\n');
  const from = ["env", "-C", FOLDER, "COLLIE_HOLDER=claude:e2e", "collie", "--json"];
  await succeed([...from, "run", "server"]);
  await succeed([...from, "run", "once"]);
  await succeed([...from, "dibs", "acquire", "port"]);
  await succeed(["env", "-C", FOLDER, "COLLIE_HOLDER=herdr-collie", "collie", "--json", "dibs", "acquire", "port"]);
  await press("1", "1");
  await bothThemes("04-targets", "Shop", { also: ["server", "once"] });
  await press("3");
  await bothThemes("04-history-web", "GET /api/items", { also: ["once"], without: ["crashed (3)"] });
  await press("down");
  await bothThemes("04-history", "crashed (3)", { also: ["once"] });
  await press("4");
  await bothThemes("04-dibs", "claude:e2e", { also: ["port"] });
  await press("down", "enter");
  await bothThemes("04-dibs-question", "Renew 2h", { also: ["Release"] });
  await press("escape", "1", "up", "up", "up");
  await bothThemes("04-simulator", "Phone 17 Pro", { also: ["Slim"] });
  await press("i");
  await bothThemes("04-simulator-runtimes", "Test phone", { also: ["disconnected"] });
  await press("escape", "d");
  await bothThemes("04-simulator-devices", "Phone 17e");
  await press("escape", "d");
  await bothThemes("04-simulator-no-device", "no device matching");
  await press("escape", "down", "down", "r");
  await bothThemes("04-take-over", "Take over server?", { also: ["claude:e2e"] });
  await press("n");
  assert.deepEqual(await holders("server"), ["claude:e2e"], "The panel took a held target without a yes.");
  await press("r");
  await pause(DRAWN_MS);
  await press("y");
  await until("the panel to take the target over", async () => (await holders("server")).join(" ") === "herdr-collie");
}

/** Who holds the live runs of a target. @param {string} name */
async function holders(name) {
  /** @type {unknown} */
  const known = JSON.parse(await succeed(["collie", "--json", "status"]));
  const { processes } = /** @type {{ processes: { target: string, state: string, holder: string }[] }} */ (known);
  return processes.filter(({ target, state }) => target === name && state === "running").map(({ holder }) => holder);
}

/** The real collie: its port off and on, runs, two panels, a hidden window, a reloaded mod, and a stopped daemon. */
async function linked() {
  await bothThemes("03-port-off", PORT_OFF);
  await writeFile(join(STATE, "config.toml"), `${BUILDS}\n[desktop]\nenabled = true\n`);
  await until("collie to open its port", () => existsSync(PORT_FILE));
  /** @type {unknown} */
  const written = JSON.parse(await readFile(PORT_FILE, "utf8"));
  const { port } = /** @type {{ port: number }} */ (written);
  await until("the panels to connect", async () => (await connections(port)).length > 0);
  await targetless();
  await followed();
  await typing(port, { filter: ["K\u016e\u0147 \u72ac", "nowhere", ""], search: ["cart"] }, narrowed);
  await typing(port, { device: ["", "nothing"] }, tabbed);
  await app("do", "pane.split", "--direction", "right", "--mod", "collie");
  await pause(DRAWN_MS);
  const [shared, ...others] = await connections(port);
  assert.deepEqual(others, [], "Several panels must share one connection.");

  await app("do", "pane.go", "--direction", "left");
  await app("do", "pane.close");
  const first = await onlyConnection(port, "the panel left to take the connection over", shared);

  await setHidden("hide");
  await until("the hidden window to close its connection", async () => (await connections(port)).length === 0);
  await setHidden("unhide");
  await until("the shown window to connect again", async () => (await connections(port)).length === 1);

  const [before] = await connections(port);
  assert.notEqual(before, first, "The connection was not closed while the window was hidden.");
  await reloadMod();
  await onlyConnection(port, "the reloaded mod to have the only connection", before);

  await succeed(["collie", "daemon", "stop"]);
  await pause(8000);
  await bothThemes("05-gone-with-data", "daemon is gone. Reconnecting");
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
  /** @type {[string, string, () => Promise<unknown>, number, string[]?][]} */
  const cases = [
    ["06-not-installed", "it needs collie on this", () => Promise.resolve(), 0],
    ["07-connecting", "Connecting to collie", () => standIn("exec /bin/sleep 29"), 0],
    [
      "08-did-not-start",
      "cannot open the state folder",
      () => standIn(`echo '{"error":{"code":"error","message":"cannot open the state folder"}}' >&2; exit 1`),
      0,
    ],
    [
      "09-gone-without-data",
      "daemon is gone",
      () => standIn(`case "$*" in *daemon) ${found};; *) echo '{"error":{"code":"unavailable","message":"no daemon"}}' >&2; exit 1;; esac`),
      10_000,
    ],
    ["10-older-collie", "This panel speaks protocol 1", () => says({ id: null, error: { code: "protocol", message: "" }, protocol: 0 }), 0],
    ["11-newer-collie", "Collie speaks protocol 2", () => says({ id: null, error: { code: "protocol", message: "" }, protocol: 2 }), 0],
    ["12-token-refused", "took neither token", () => says({ id: null, error: { code: "bad_token", message: "" }, protocol: 1 }), 0],
    [
      "13-silent",
      "No word from collie",
      () => says({ cursor: "c", reset: true, more: false, processes: [sampleRun("bookshop-1")] }),
      22_000,
      ["RUNNING", "bookshop"],
    ],
  ];
  await rename(join(BIN, "collie"), REAL_COLLIE);
  try {
    for (const [name, words, prepare, wait, also = []] of cases) {
      await rm(PORT_FILE, { force: true });
      await prepare();
      await reloadMod();
      await pause(wait);
      if (name === "13-silent") {
        answer = "";
      }
      await bothThemes(name, words, { also });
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
await mkdir(STATE, { mode: 0o700 });
await writeFile(join(STATE, "config.toml"), BUILDS);
await mkdir(FOLDER, { recursive: true });
// Without one, collie goes up to this repo's own and lists its scripts.
await writeFile(join(FOLDER, "package.json"), "{}");
// macOS's /etc/zshrc puts the user's name in the prompt, and a home with no .zshrc starts zsh's questions for new users.
await writeFile(join(USER_HOME, ".zshrc"), "PS1='%# '\n");
// A copy, so a build that replaces the binary does not change it under the test.
await cp(collie, join(BIN, "collie"));
// While macOS is short of memory, collie starts no run beside another one. This one says that it never is.
const sysctl = '#!/bin/sh\ncase "$*" in *vm_pressure_level) echo 1 ;; *) exec /usr/sbin/sysctl "$@" ;; esac\n';
await writeFile(join(BIN, "sysctl"), sysctl, { mode: 0o755 });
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
  // A window that others cover whole counts as hidden, so this one reaches down beside the Dock, where a maximized window ends.
  const script = `ObjC.import("AppKit"); ObjC.import("ColorSync"); const id = $.CGMainDisplayID(); const { width, height } = $.CGDisplayBounds(id).size;
    const display = ObjC.castRefToObject($.CFUUIDCreateString(null, $.CGDisplayCreateUUIDFromDisplayID(id))).js.toLowerCase();
    JSON.stringify({ state: "windowed", bounds: [(width - 1280) / 2, height - 820, 1280, 820], display });`;
  await writeFile(join(HOME, "window.json"), await succeed(["osascript", "-l", "JavaScript", "-e", script]));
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
    await pause(PORT_OFF_MS);
    await shot("01-beside-the-terminal.png", PORT_OFF, "either");
    await app("do", "pane.close");
    await app("do", "tab.new", "--mod", "collie", "--name", "Collie");
    await pause(PORT_OFF_MS);
    await shot("02-in-a-tab.png", PORT_OFF, "either");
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
