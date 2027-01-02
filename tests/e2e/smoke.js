import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { appendFile, cp, mkdir, readFile, readdir, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { cpus, homedir, loadavg } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { startDaemon } from "../../mods/collie/flows/link.js";
import { testedCollie } from "../support/collie.js";
import {
  SIMULATORS,
  choice,
  problem as sampleProblem,
  problems as sampleProblems,
  process as sampleRun,
  result,
  target as sampleTarget,
} from "../support/samples.js";
import { MIXED_TESTS, fakeCargo, manyFailures } from "../support/cargo.js";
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
const APP_BUNDLE = resolve(Bun.env["COLLIE_E2E_APP"] ?? join(homedir(), "Applications/Herdr.app"));
const HOME = join(ROOT, "home");
const USER_HOME = join(ROOT, "user");
const BIN = join(ROOT, "bin");
const STATE = join(ROOT, "s");
const FOLDER = join(USER_HOME, "app");
const SHOP = join(USER_HOME, "bookshop");
const TYPED = join(ROOT, "typed");
const SHOTS = join(ROOT, "shots");
const KEPT_SHOTS = join(REPO, ".tmp/e2e-shots");
const SOCKET = join(HOME, "herdr-app.sock");
const COLLIE_SOCKET = join(STATE, "collie.sock");
const PORT_FILE = join(STATE, "desktop.json");
const REAL_COLLIE = join(ROOT, "collie");
// Written into the test folder so a later run knows the folder is its own to delete.
const OWNED = join(ROOT, ".collie-e2e");
const ON_GITHUB = Bun.env["GITHUB_ACTIONS"] === "true";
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
// The gallery shows a mod's picture at 960 by 600, so twice that is sharp on a Retina screen.
const GALLERY = { width: 1920, height: 1200 };
/** How long a key gets to start or stop something, and to say so. */
const KEY_MS = 2000;
/** What macOS calls the keys that `strike` can press. */
const KEY_CODES = {
  ...{ r: 15, u: 32, ".": 47, y: 16, n: 45, j: 38, k: 40, v: 9, q: 12, "/": 44, enter: 36, escape: 53 },
  ...{ up: 126, down: 125, pageup: 116, pagedown: 121 },
};
/** How late a window's drawings come in `hurried`: longer than it takes to send three commands. */
const LATE_MS = 2000;
/** The mod takes the same key within this time for one that is still held. */
const LET_GO_MS = 3000;
/** Longer than it takes to reload the mod or to hide the window. */
const SLOW_START_S = 15;
/** Each start of `server` that `slowly` saw. */
const STARTS = join(ROOT, "starts");
const MACHINE = "macmini";
const FAR = join(ROOT, "far");
const FAR_BIN = join(ROOT, "fb");
const FAR_STATE = join(ROOT, "t");
const FAR_FOLDER = join(FAR, "depot");
const FAR_PROGRAM = join(FAR, ".local/bin/collie");
const FAR_COLLIE = join(ROOT, "far-collie");
/** The process of each connection to the other machine, the newest last. */
const WAYS = join(ROOT, "ways");
/** While this is there, no connection to the other machine opens. */
const CLOSED = join(ROOT, "closed");
const WAY_CLOSED = "the way there is closed";
/** The longest that the panel waits before it tries an unreachable machine again. */
const RETRIED_MS = 32_000;
/** The panel says after 25 s that a machine does not answer. Herdr itself ends a silent connection after some 43 to 45 s and opens another. */
const FROZEN_MS = 27_000;
/** What Herdr reports for a moment while it opens another connection. */
const RECONNECTING = `layout ${MACHINE}: ${MACHINE} is connecting`;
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
  EDITOR: "edit -n",
  SHELL: "/bin/zsh",
};
const THERE = {
  HOME: FAR,
  PATH: [FAR_BIN, ...SYSTEM_PATH].join(":"),
  HC_SESSION: "b",
  XDG_STATE_HOME: join(ROOT, "b"),
  XDG_CONFIG_HOME: APP.XDG_CONFIG_HOME,
};
const CORE_SOCKET = join(APP.XDG_STATE_HOME, "herdr-core", APP.HC_SESSION, `${APP.HC_SESSION}.sock`);
/** Each terminal has one like this beside the core's own, with another number in it. */
const HOLDER_SOCKET = join(dirname(CORE_SOCKET), `${APP.HC_SESSION}.holder.00000000.sock`);

/** @param {string[]} command */
async function run(command) {
  const [program = "", ...args] = command;
  // Only the test's own environment: nothing of the terminal this script runs in, such as its pane or its collie.
  const child = Bun.spawn([Bun.which(program, { PATH: APP.PATH }) ?? program, ...args], {
    // Herdr's core keeps the folder it starts in. With one under ~/Documents, macOS can hold up each new terminal for seconds.
    cwd: ROOT,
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
  for (const name of ["USER", "LOGNAME", "TMPDIR", "LANG"]) {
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
 * The text in a picture, and whether the words stand on a light or a dark ground in it. macOS 15 misreads small letters at times, but
 * less in a smaller picture. So four parts are read first, which overlap so that a word on an edge is whole in one, then the whole.
 *
 * @param {string} picture  Its path.
 * @param {string} words
 */
async function look(picture, words) {
  const script = `ObjC.import("AppKit");
    ObjC.import("CoreImage");
    ObjC.import("Vision");
    function run([path, words]) {
      const request = $.VNRecognizeTextRequest.alloc.init;
      request.usesLanguageCorrection = false;
      const picture = $.CIImage.imageWithContentsOfURL($.NSURL.fileURLWithPath(path));
      const { width, height } = picture.extent.size;
      const [wide, high] = [Math.ceil(width / 1.7), Math.ceil(height / 1.9)];
      const quarters = [height - high, 0].flatMap((y) => [0, width - wide].map((x) => $.CGRectMake(x, y, wide, high)));
      const lines = [...quarters, picture.extent].flatMap((part) => {
        const handler = $.VNImageRequestHandler.alloc.initWithCIImageOptions(picture.imageByCroppingToRect(part), $());
        if (!handler.performRequestsError($([request]), null)) throw new Error("macOS could not read the picture.");
        return ObjC.unwrap(request.results).map((line) => {
          const { origin, size } = line.boundingBox;
          return {
            text: ObjC.unwrap(line.topCandidates(1))[0].string.js,
            left: part.origin.x + origin.x * part.size.width,
            right: part.origin.x + (origin.x + size.width) * part.size.width,
            edges: [origin.y, origin.y + size.height].map((y) => part.origin.y + y * part.size.height),
          };
        });
      });
      const text = lines.map((line) => line.text).join(" ");
      const at = text.indexOf(words);
      if (at === -1) return JSON.stringify({ text, ground: null });
      let end = 0;
      const { left, right, edges } = lines.find((line) => (end += line.text.length + 1) > at);
      const pixels = $.NSBitmapImageRep.imageRepWithContentsOfFile(path);
      // One pixel can be part of a letter or an icon. Few of those reach the upper and lower edge of a line, so most pixels there are its ground.
      const along = edges.flatMap((y) =>
        Array.from({ length: 50 }, (_, at) => pixels.colorAtXY(left + ((right - left) * at) / 50, pixels.pixelsHigh - y)),
      );
      const light = along.filter((pixel) => pixel.brightnessComponent > 0.5);
      return JSON.stringify({ text, ground: light.length > along.length / 2 ? "light" : "dark" });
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
 * @param {{ also?: string[], without?: string[], errors?: string[] }} rest  Other words that the picture must show, and must not, and the
 *   errors that Herdr may report.
 */
async function shot(name, words, appearance, { also = [], without = [], errors: allowed = [] } = {}) {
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
  const { errors } = await status();
  assert.deepEqual(
    errors.filter((error) => !String(error).endsWith(`via: ${WAY_CLOSED}`) && !allowed.includes(String(error))),
    [],
    "Herdr reports an error.",
  );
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
 * own check passes, the window started with the repo's keys.json reports no
 * error, and the command the key runs opens the panel, which draws, starts
 * collie's daemon and closes again. Then the panel gets its place on the right.
 */
async function installed() {
  await cp(join(REPO, "keys.json"), join(HOME, "keys.json"));
  await until("the window", async () => (await run(["herdr-app", "status"])).code === 0);
  await app("do", "app.hide");
  assert.deepEqual((await status()).errors, [], "Herdr reports an error, such as in the repo's keys.json.");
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
  await setHidden("unhide");
  await pause(DRAWN_MS);
  await strike(".");
  await pause(KEY_MS);
  await shot("install-02-key.png", "nothing is running in app", "either");
  await dockedByDocs();
}

/**
 * Applies a `diff` block of docs/right-hand-panel.md, as a person would by hand.
 *
 * @param {string} path
 * @param {string} change
 */
async function patch(path, change) {
  const lines = change.trimEnd().split("\n");
  /** @param {string} other */
  const without = (other) =>
    lines
      .filter((line) => !line.startsWith(other))
      .map((line) => line.slice(1))
      .join("\n");
  const text = await readFile(path, "utf8");
  assert.equal(
    text.split(without("+")).length,
    2,
    `docs/right-hand-panel.md changes a line that Herdr's file does not have once:\n${change}`,
  );
  await writeFile(
    path,
    text.replace(without("+"), () => without("-")),
  );
}

/** The steps of docs/right-hand-panel.md, read from that page itself, and what they give: the keys, the button and its memory. */
async function dockedByDocs() {
  const page = await readFile(join(REPO, "docs/right-hand-panel.md"), "utf8");
  const blocks = [...page.matchAll(/^ *```\w+\n([^]*?)^ *```$/gm)].map(([, block = ""]) => block.replaceAll(/^ {3}/gm, ""));
  assert.equal(blocks.length, 8, "docs/right-hand-panel.md has other blocks than this test follows.");
  const [copyLayout = "", block = "", keys = "", copyMod = "", enabled = "", widths = "", button = "", tabRow = ""] = blocks;
  const path = join(HOME, "layouts/with-collie.json");
  /** @param {string} line */
  const follow = async (line) => {
    const [, command = "", args = ""] = /^herdr-app do (\S+) '(.*)'\n$/.exec(line) ?? [];
    await app("do", command, args);
  };

  await follow(copyLayout);
  const changes = /("id": "changes",[^]*?"bare": true\s*\}\s*\}\s*\})/;
  const layout = await readFile(path, "utf8");
  assert.match(layout, changes, "Herdr's layout has no Changes to put Collie after.");
  await writeFile(
    path,
    layout.replace(changes, (found) => `${found},\n${block}`),
  );
  const ownKeys = join(HOME, "keys.json");
  /** @type {unknown} */
  const given = JSON.parse(await readFile(ownKeys, "utf8"));
  /** @type {unknown} */
  const added = JSON.parse(keys);
  await writeFile(ownKeys, JSON.stringify({ .../** @type {object} */ (given), .../** @type {object} */ (added) }));
  await pause(DRAWN_MS);
  await strike("j", { shift: true });
  await strike("k", { shift: true });
  await pause(PORT_OFF_MS);
  await shot("install-03-docked.png", "Turn on collie's port", "either");
  await strike("k", { shift: true });
  await pause(DRAWN_MS);
  await shot("install-04-closed.png", "app", "either", { without: ["Turn on collie's port"] });

  await follow(copyMod);
  const mod = join(HOME, "mods/tabs-with-collie/main.js");
  await patch(mod, enabled);
  await patch(mod, widths);
  await patch(mod, button);
  await patch(path, tabRow);
  await pause(DRAWN_MS);
  await shot("install-05-button.png", "Collie", "either", { also: ["Files", "Changes"] });
  await strike("k", { shift: true });
  await pause(DRAWN_MS);
  await app("do", "space.new", "--folder", USER_HOME);
  await pause(DRAWN_MS);
  await shot("install-06-other-space.png", "Collie", "either", { without: ["Turn on collie's port"] });
  await app("do", "space.close", "--confirmed", "true");
  await pause(DRAWN_MS);
  await shot("install-07-remembered.png", "Turn on collie's port", "either");
  await strike("k", { shift: true });
  await app("do", "layout.switch", "--name", "main");
  await pause(DRAWN_MS);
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

/** @param {string} member  Of macOS's NSRunningApplication for the test window. */
async function runningApplication(member) {
  const script = `ObjC.import("AppKit"); $.NSRunningApplication.runningApplicationWithProcessIdentifier(${String(launched.pid)}).${member}`;
  return (await succeed(["osascript", "-l", "JavaScript", "-e", script])).trim();
}

/** @param {"hide" | "unhide"} action */
async function setHidden(action) {
  // Herdr's own commands hide a window but do not bring it back, and `app.show_all` shows the person's other apps too.
  await runningApplication(action);
}

/** Shows the hidden window. On GitHub it becomes the active app too; elsewhere that would take the person's keyboard. */
async function showAgain() {
  await setHidden("unhide");
  if (ON_GITHUB) {
    // On GitHub's Mac, Herdr took no cmd-. after a hide and unhide until it was the active app.
    await runningApplication("activateWithOptions($.NSApplicationActivateIgnoringOtherApps)");
    await until(
      "the test window to be the active app",
      async () => (await runningApplication("active")) === "true",
      "macOS may have refused to activate it. ",
    );
  }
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
  /** @type {number[][]} */
  const pages = [];
  for (const { key, name } of [
    { key: "home", name: "04-live-first-page" },
    { key: "pagedown", name: "04-live-next-page" },
  ]) {
    await app("do", `collie.${key}`);
    await bothThemes(name, "GET /api/items");
    const { text } = await look(join(SHOTS, `${name}-light.png`), "GET /api/items");
    pages.push([...text.matchAll(/page=(\d+) 200/g)].map(([, number]) => Number(number)));
  }
  const [first = [], next = []] = pages;
  assert.equal(first[0], 1, "The log does not start at its first line.");
  assert.equal(next[0], Math.max(...first) + 1, "The next page does not start with the line after the last one.");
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

/**
 * Herdr ends a piece of the mod's code that takes longer than about half a second. In the test's copy of the mod, five pieces do so, each
 * once: 4 s apart, so that the panel has to recover from each by itself.
 *
 * @param {number} port
 */
async function interrupted(port) {
  /** @type {string[]} */
  const said = [];
  const heard = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      said.push(await request.text());
      return new Response();
    },
  });
  const pieces = [
    { name: "lines", file: "flows/link.js", after: "            following.get(record.process)?.append(record);\n" },
    { name: "news", file: "main.js", after: "          const now = Date.now();\n          this.read(own);\n" },
    { name: "tick", file: "main.js", after: "    while (!this.ended && this.ticks === ticks) {\n" },
    { name: "drawing", file: "main.js", after: "  draw(cx) {\n" },
    { name: "command", file: "main.js", after: "        const command = await host.wait(nextCommand());\n" },
  ];
  const paths = ["flows/link.js", "main.js"].map((file) => join(HOME, "mods/collie", file));
  const originals = await Promise.all(paths.map((path) => readFile(path, "utf8")));
  const loaded = Date.now();
  for (const [at, path] of paths.entries()) {
    let text = originals[at] ?? "";
    for (const [order, { name, file, after }] of pieces.entries()) {
      if (path.endsWith(file)) {
        assert.equal(text.split(after).length, 2, `The mod's code for "${name}" is not what this test expects.`);
        text = text.replace(after, () => `${after}takeLong("${name}", ${String(loaded + DRAWN_MS + 4000 * (order + 1))});\n`);
      }
    }
    await writeFile(
      path,
      `${text}
function takeLong(name, from) {
  const taken = (globalThis.taken ??= new Set());
  if (Date.now() < from || taken.has(name)) return;
  taken.add(name);
  const say = (body) => void fetch("http://127.0.0.1:${String(heard.port)}/", { method: "POST", body }).catch(() => {});
  say(name);
  const until = Date.now() + 2000;
  try {
    while (Date.now() < until);
    say(name + " went on");
  } finally {
    say(name + " was told");
  }
}
`,
    );
  }
  /** The number of the last line, once the log is seen to have as many lines as were printed. */
  const lastPage = async () => {
    let last = 0;
    await until("each line of the log to be there once", async () => {
      const picture = join(SHOTS, "04-interrupted.png");
      await app("shot", picture);
      const { text } = await look(picture, "GET /api/items");
      last = Math.max(...[...text.matchAll(/page=(\d+) 200/g)].map(([, number]) => Number(number)));
      return text.includes(`Info ${String(last)} `);
    });
    return last;
  };
  try {
    const byItself = pieces.map(({ name }) => name).slice(0, -1);
    await until("Herdr to interrupt the mod four times", () => said.length >= byItself.length);
    await pause(DRAWN_MS);
    assert.deepEqual(said, byItself, "Herdr did not interrupt the mod as expected.");
    await shot("04-interrupted.png", "GET /api/items", "either", { without: ["could not be re-rendered"] });
    const first = await lastPage();
    await pause(DRAWN_MS);
    assert.ok((await lastPage()) > first, "The log stands still after Herdr interrupted the mod.");
    const [settled] = await connections(port);
    await press("pageup");
    await pause(DRAWN_MS);
    assert.deepEqual(said, [...byItself, "command"], "Herdr did not interrupt the command.");
    await shot("04-interrupted-command.png", "interrupted Collie: look whether", "either");
    await press("pageup");
    await pause(DRAWN_MS);
    await shot("04-interrupted-next-command.png", "to follow", "either");
    assert.equal((await connections(port)).length, 1, `Not one connection after ${String(settled)}.`);
  } finally {
    const [patched] = await connections(port);
    for (const [at, path] of paths.entries()) {
      await writeFile(path, originals[at] ?? "");
    }
    await heard.stop(true);
    await onlyConnection(port, "the restored mod to have the only connection", patched);
  }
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

/** The list of targets, the recent runs and the dibs, the simulator bar with its lists, and the questions. */
async function tabbed() {
  for (const appearance of /** @type {const} */ (["dark", "light"])) {
    await setAppearance(appearance);
    await press("4");
    await shot(`04-dibs-empty-${appearance}.png`, "no dibs", appearance);
  }
  await setAppearance("dark");
  await fakeXcode(BIN, FOLDER);
  await writeFile(join(FOLDER, "collie.toml"), '[tasks.server]\ncmd = "echo serving; sleep 9999"\n\n[tasks.once]\ncmd = "exit 3"\n');
  const from = ["env", "-C", FOLDER, "COLLIE_HOLDER=claude:e2e", "collie", "--json"];
  await succeed([...from, "run", "server"]);
  await succeed([...from, "run", "once"]);
  await succeed([...from, "dibs", "acquire", "port"]);
  await succeed(["env", "-C", FOLDER, "COLLIE_HOLDER=herdr-collie", "collie", "--json", "dibs", "acquire", "port"]);
  await press("1");
  await bothThemes("04-targets", "Shop", { also: ["server", "once", "choose"] });
  await press("escape", "3");
  await pause(KEY_MS);
  await press("3");
  await bothThemes("04-recent-folded", "GET /api/items", { also: ["RECENT", "once"], without: ["crashed (3)"] });
  await press("3");
  await bothThemes("04-recent-open", "GET /api/items", { also: ["RECENT", "once"], without: ["crashed (3)"] });
  await press("next-section", "next-section", "next-section", "next-section");
  await bothThemes("04-recent", "crashed (3)", { also: ["once"] });
  await press("3");
  await bothThemes("04-dibs", "held without a run", { also: ["port"], without: ["Renew 2h"] });
  await press("4");
  await bothThemes("04-dibs-selected", "Renew 2h", { also: ["Release"] });
  await press("escape", "1", "enter");
  await bothThemes("04-simulator", "Phone 17 Pro", { also: ["Slim"] });
  await press("i");
  await bothThemes("04-simulator-runtimes", "Test phone", { also: ["disconnected"] });
  await press("escape", "d");
  await bothThemes("04-simulator-devices", "Phone 17e");
  await press("escape", "d");
  await bothThemes("04-simulator-no-device", "no device matching");
  await press("escape", "1", "enter", "r");
  await bothThemes("04-take-over", "Take over server?", { also: ["claude:e2e"] });
  await press("n");
  assert.deepEqual(await holders("server"), ["claude:e2e"], "The panel took a held target without a yes.");
  await press("r");
  await pause(DRAWN_MS);
  await press("y");
  await until("the panel to take the target over", async () => (await holders("server")).join(" ") === "herdr-collie");
  const framework = join(FOLDER, "Shop.xcodeproj/xcshareddata/xcschemes/ShopKit.xcscheme");
  await writeFile(framework, "<Scheme><BuildAction><BuildActionEntry/></BuildAction></Scheme>");
  await writeFile(join(BIN, "xcodebuild"), "#!/bin/sh\necho '** BUILD SUCCEEDED **'\n", { mode: 0o755 });
  await reloadMod();
  await pause(DRAWN_MS);
  await press("1");
  await bothThemes("04-targets-not-built", "ShopKit", { also: ["never run"], without: ["built"] });
  await succeed([...from, "run", "ShopKit"]);
  await succeed([...from, "wait", "--until", "exited", "ShopKit"]);
  await bothThemes("04-targets-built", "ShopKit", { also: ["built"] });
  await rm(framework);
  await rm(join(BIN, "xcodebuild"));
  await reloadMod();
  await pause(DRAWN_MS);
}

/** Chooses `cargo test`, the first of the folder's targets, and opens its tests. */
async function openTests() {
  await press("1", "pageup", "enter", "2");
}

/** The tests of the target on show, from a target without any to runs that failed, still run, did not build and gave no results. */
async function tested() {
  await press("2");
  await pause(KEY_MS);
  await shot("04-tests-empty.png", "has no tests", "either");
  await fakeCargo(BIN, FOLDER, { tests: MIXED_TESTS });
  await reloadMod();
  await pause(DRAWN_MS);
  await openTests();
  await bothThemes("04-tests-not-run", "not run", { also: ["cargo test"] });
  await press("r");
  await bothThemes("04-tests-report", "not rounded", { also: ["cart.rs:41", "ALL TESTS", "stock"], without: ["adds"] });
  await press("down", "down", "right");
  await bothThemes("04-tests-unfolded", "adds", { also: ["stock"] });
  await press("space");
  await bothThemes("04-tests-marked", "Unmark all", { also: ["Run 1 marked", "adds"] });
  await press("escape", "up", "enter");
  await bothThemes("04-tests-failure", "panicked at", { without: ["marked", "ALL TESTS"] });
  const paused = join(FOLDER, "paused");
  await writeFile(paused, "");
  await press("r");
  await bothThemes("04-tests-report-running", "failed so far", { also: ["4 done"] });
  await press("t");
  await bothThemes("04-tests-running", "running 5 tests", { without: ["panicked at"] });
  await press("t");
  await rm(paused);
  await bothThemes("04-tests-report-kept", "not rounded", { without: ["so far"] });
  await fakeCargo(BIN, FOLDER, { tests: manyFailures("first") });
  await press("t", "r", "t");
  await pause(DRAWN_MS);
  await press(...Array.from({ length: 40 }, () => "down"));
  await bothThemes("04-tests-report-scrolled", "first 60 is wrong", { without: ["first 21 is wrong"] });
  await fakeCargo(BIN, FOLDER, { tests: manyFailures("second") });
  await succeed(["env", "-C", FOLDER, "COLLIE_HOLDER=herdr-collie", "collie", "--json", "run", "cargo test"]);
  await bothThemes("04-tests-report-next", "second 60 is wrong", { without: ["second 21 is wrong"] });
  await press(...Array.from({ length: 40 }, () => "up"), "enter");
  await bothThemes("04-tests-failure-long", "second 21 is wrong", { without: ["second 60 is wrong"] });
  await press("t", ...Array.from({ length: 45 }, () => "down"), "right", ...Array.from({ length: 40 }, () => "down"));
  await bothThemes("04-tests-tree-scrolled", "t60", { without: ["40/40"] });
  await press("t", "end");
  await bothThemes("04-tests-log-end", "40 failed", { also: ["second 60 is wrong"], without: ["second 21 is wrong"] });
  await fakeCargo(BIN, FOLDER, { tests: MIXED_TESTS });
  await press("r");
  await pause(DRAWN_MS);
  await press("t");
  await bothThemes("04-tests-report-again", "not rounded", { also: ["ALL TESTS"] });
  await fakeCargo(BIN, FOLDER, { build: "echo 'error: no such crate' >&2; exit 101" });
  await press("r");
  await bothThemes("04-tests-not-built", "build failed", { also: ["from another run", "ALL TESTS"] });
  await fakeCargo(BIN, FOLDER, { tests: "echo 'nothing to test'" });
  await press("r");
  await bothThemes("04-tests-no-results", "no test results", { without: ["build failed"] });
}

/**
 * Has collie's scan for todos do something else first. Git's other calls stay as they are.
 *
 * @param {string} first  For the shell.
 */
async function beforeScans(first) {
  const git = `#!/bin/sh\ncase "$*" in *'TODO|FIXME'*) ${first} ;; esac\nexec /usr/bin/git "$@"\n`;
  await writeFile(join(BIN, "git"), git, { mode: 0o755 });
}

/**
 * Runs `check`, which prints these lines as its build's and fails if one is an error.
 *
 * @param {string} folder
 * @param {string[]} said
 */
async function build(folder, said) {
  await writeFile(join(folder, "said"), said.map((line) => `${line}\n`).join(""));
  const from = ["env", "-C", folder, "COLLIE_HOLDER=herdr-collie", "collie", "--json"];
  await succeed([...from, "run", "check"]);
  await succeed([...from, "wait", "--until", "exited", "check"]);
}

const CHECK = '[tasks.check]\ncmd = "cat said; ! grep -q error said"\n';

/** 45 files with an error each, more than a window has room for. @param {string} word  In each message. */
function manyErrors(word) {
  return Array.from(
    { length: 45 },
    (_, at) => `many-${String(at + 21)}.rs:${String(at + 21)}:1: error: ${word} ${String(at + 21)} is wrong`,
  );
}

/** The problems of a branch in a worktree of its own, from no build at all to more of them than fit, and the editor beside them. */
async function branched() {
  const branch = `${FOLDER}.fix`;
  const git = ["-c", "user.name=test", "-c", "user.email=test@localhost"];
  await succeed(["git", "-C", FOLDER, "branch", "-M", "main"]);
  await writeFile(join(FOLDER, "cart.rs"), "one\n// two\nthree\n");
  await writeFile(join(FOLDER, "money.rs"), "one\n");
  await succeed(["git", "-C", FOLDER, "add", "cart.rs", "money.rs"]);
  await succeed(["git", "-C", FOLDER, ...git, "commit", "-q", "-m", "second"]);
  await succeed(["git", "-C", branch, "merge", "-q", "main"]);
  await app("do", "space.new", "--folder", branch);
  await app("do", "tab.new", "--mod", "collie", "--name", "Fix");
  await pause(DRAWN_MS);
  await press("problems");
  await bothThemes("04-problems-no-builds", "no builds in this worktree yet", { also: ["Problems"] });

  await writeFile(join(branch, "collie.toml"), CHECK);
  await build(branch, []);
  await bothThemes("04-problems-none", "no problems", { without: ["no builds"] });
  await press("only-new");
  await bothThemes("04-problems-nothing-new", "nothing new on this branch", { also: ["no main build of check"] });
  await press("only-new");

  await appendFile(join(FOLDER, "collie.toml"), `\n${CHECK}`);
  await build(FOLDER, ["money.rs:1:1: warning: unused variable", "money.rs:1:5: warning: shadowed name"]);
  // cspell:ignore Příliš žluťoučký
  const long = "expected a price in the shop's currency, found a price in the currency of the card ".repeat(4);
  await writeFile(join(branch, "cart.rs"), "one\n// TODO read the tax rate\nthree\nfour\nfive\nsix\n");
  const said = [
    `cart.rs:4:1: error: ${long}`,
    "cart.rs:5:3: warning: Empty String Violation: Prefer isEmpty (empty_string)",
    "cart.rs:6:3: warning: P\u0159\u00edli\u0161 \u017elu\u0165ou\u010dk\u00fd k\u016f\u0148 \u72ac\u304c\u8d70\u308b",
    "cart.rs:1:1: warning: never mutated",
    "money.rs:1:1: warning: unused variable",
    `${"deep/".repeat(40)}gone.rs:7:1: error: cannot find total`,
  ];
  await build(branch, said);
  await bothThemes("04-problems", "price in the shop", { also: ["never mutated", "read the tax rate", "money.rs", "cannot find total"] });
  await press("only-new");
  await bothThemes("04-problems-only-new", "price in the shop", { also: ["vs main", "main built"], without: ["never mutated"] });
  await press("only-new", "next-kind", "next-kind");
  await bothThemes("04-problems-one-kind", "never mutated", { also: ["money.rs"], without: ["read the tax rate", "cannot find total"] });
  await press("next-kind", "next-kind", "next-kind");
  await press("home", "left");
  await bothThemes("04-problems-folded", "cannot find total", { without: ["never mutated"] });
  await press("right", "down", "down", "down");
  await bothThemes("04-problems-chosen", "in the currency of the card", { also: ["check build", "new on this branch"] });

  const held = join(ROOT, "scan-held");
  await writeFile(held, "");
  await beforeScans(`while [ -e ${held} ]; do sleep 0.1; done`);
  await press("rescan");
  await bothThemes("04-problems-scanning", "never mutated", { also: ["read the tax rate"], without: ["Todo 1"] });
  await rm(held);
  await pause(DRAWN_MS);
  await beforeScans("echo 'fatal: cannot read the files' >&2; exit 128");
  await press("rescan");
  await bothThemes("04-problems-scan-off", "TODO scan off", { without: ["read the tax rate"] });
  await rm(join(BIN, "git"));
  await press("rescan");
  await pause(DRAWN_MS);

  // Collie drops a file's problems once the file is gone.
  await rm(join(branch, "cart.rs"));
  await rm(join(branch, "money.rs"));
  await edited(branch);

  await rm(join(branch, "a file; echo no.rs"));
  const many = manyErrors("first").map((line) => join(branch, line.split(":")[0] ?? ""));
  await Promise.all(many.map((file) => writeFile(file, "")));
  await build(branch, manyErrors("first"));
  await pause(DRAWN_MS);
  await press("focus", "home");
  await bothThemes("04-problems-long", "first 21 is wrong", { without: ["first 65 is wrong"] });
  await strike("down", { command: false, times: 110, every: 0.03 });
  await bothThemes("04-problems-long-end", "first 65 is wrong", { without: ["first 21 is wrong"] });
  await strike("up", { command: false, times: 110, every: 0.03 });
  await bothThemes("04-problems-long-top", "first 21 is wrong", { without: ["first 65 is wrong"] });
  await strike("pagedown", { command: false, times: 4, every: 0.3 });
  await bothThemes("04-problems-long-paged", "first 39 is wrong", { without: ["first 21 is wrong", "first 65 is wrong"] });
  await strike("pageup", { command: false, times: 5, every: 0.3 });
  await bothThemes("04-problems-long-paged-back", "first 21 is wrong", { without: ["first 65 is wrong"] });
  await strike("down", { command: false, times: 110, every: 0.03 });
  await build(branch, manyErrors("second"));
  await bothThemes("04-problems-long-next", "second 65 is wrong", { without: ["first"] });
  await Promise.all(many.map((file) => rm(file)));
  await writeFile(join(branch, "cart.rs"), "one\n");
  await build(branch, ["cart.rs:1:1: error: the only one"]);
  await bothThemes("04-problems-shorter", "the only one", { without: ["second"] });
  await app("do", "space.close", "--confirmed", "true");
  await pause(DRAWN_MS);
}

/** The chosen problem in the editor: one beside the panel that gets each argument whole, then none. @param {string} folder */
async function edited(folder) {
  const editor = join(BIN, "edit");
  const noted = join(ROOT, "edited");
  await writeFile(editor, `#!/bin/sh\npwd > '${noted}'\nprintf '%s\\n' "$@" >> '${noted}'\necho "editing $3"\nexec sleep 9999\n`, {
    mode: 0o755,
  });
  await writeFile(join(folder, "a file; echo no.rs"), "one\ntwo\n");
  await succeed(["git", "-C", folder, "add", "a file; echo no.rs"]);
  await build(folder, ["a file; echo no.rs:2:1: error: cannot open this"]);
  await pause(DRAWN_MS);
  await press("home", "down", "enter");
  await until("the editor to start", () => existsSync(noted));
  await bothThemes("04-problems-editor", "editing a file; echo no.rs", { also: ["cannot open this"] });
  assert.equal(
    await readFile(noted, "utf8"),
    `${folder}\n-n\n+2\na file; echo no.rs\n`,
    "The editor got other arguments, or another folder.",
  );
  await app("do", "pane.close");
  await pause(DRAWN_MS);
  await rm(editor);
  await messages("04-problems-no-editor", "no such program", () => press("enter"));
  await setAppearance("dark");
}

/** @param {string} name */
async function runsOf(name) {
  /** @type {unknown} */
  const known = JSON.parse(await succeed(["collie", "--json", "status"]));
  const { processes } = /** @type {{ processes: { id: string, dir: string, target: string, state: string, holder: string }[] }} */ (known);
  return processes.filter(({ target }) => target === name);
}

/** Who holds the live runs of a target. @param {string} name @param {string} folder */
async function holders(name, folder = FOLDER) {
  return (await runsOf(name)).filter(({ dir, state }) => dir === folder && state === "running").map(({ holder }) => holder);
}

/**
 * Presses real keys, unlike `press`: whatever has the keyboard in the test window gets them, and no other app does.
 *
 * @param {keyof typeof KEY_CODES} key
 * @param {{ command?: boolean, shift?: boolean, times?: number, every?: number }} how  `every`: the seconds between two times, as when it is held.
 */
async function strike(key, { command = true, shift = false, times = 1, every = 0 } = {}) {
  const script = `ObjC.import("CoreGraphics");
    for (let time = 0; time < ${String(times)}; time += 1) {
      if (time > 0) delay(${String(every)});
      for (const down of [true, false]) {
        const event = $.CGEventCreateKeyboardEvent(null, ${String(KEY_CODES[key])}, down);
        $.CGEventSetFlags(event, ${command ? "$.kCGEventFlagMaskCommand" : "0"} | ${shift ? "$.kCGEventFlagMaskShift" : "0"});
        $.CGEventPostToPid(${String(launched.pid)}, event);
      }
    }
    // Of 418 keys whose sender ended at once, macOS lost 2; of 357 with this wait, none.
    delay(0.2);`;
  await succeed(["osascript", "-l", "JavaScript", "-e", script]);
}

/**
 * A message is gone after some seconds, so each theme gets its own.
 *
 * @param {string} name
 * @param {string} words
 * @param {() => Promise<void>} act  What Herdr shows the message for.
 */
async function messages(name, words, act) {
  for (const appearance of /** @type {const} */ (["light", "dark"])) {
    await setAppearance(appearance);
    await act();
    await pause(KEY_MS);
    await shot(`${name}-${appearance}.png`, words, appearance);
  }
}

/**
 * @param {string} name  Of a target in the second project.
 * @param {() => Promise<void>} act
 */
async function startsOne(name, act) {
  const known = new Set((await runsOf(name)).map(({ id }) => id));
  const fresh = async () => (await runsOf(name)).filter(({ id, dir }) => dir === SHOP && !known.has(id));
  await act();
  await until(`a run of ${name}`, async () => (await fresh()).length > 0);
  await pause(DRAWN_MS);
  assert.deepEqual(
    (await fresh()).map(({ holder }) => holder),
    ["herdr-collie"],
    `Not one start of ${name}.`,
  );
}

/**
 * The very first press of cmd-r, in a folder with more targets than the window has room for. It once led to no list, so a failure here
 * brings what there was to see and what collie knew.
 */
async function longList() {
  const tasks = Array.from({ length: 60 }, (_, at) => `[tasks.shelf-${String(at + 1).padStart(2, "0")}]\ncmd = "exit 0"\n`);
  await writeFile(join(SHOP, "collie.toml"), tasks.join("\n"));
  await strike("r");
  await pause(KEY_MS);
  await app("shot", join(SHOTS, "04-key-first-press.png"));
  const after = await status();
  try {
    await shot("04-key-long-list.png", "Run a target", "either", { also: ["shelf-01"], without: ["shelf-60"] });
    await strike("j", { command: false, times: 70, every: 0.02 });
    await bothThemes("04-key-long-list-end", "shelf-60", { without: ["shelf-01"] });
  } catch (error) {
    const seen = await look(join(SHOTS, "04-key-first-press.png"), "");
    const answers = [];
    for (const asked of ["targets", "history", "status"]) {
      answers.push({ asked, ...(await run(["env", "-C", SHOP, "collie", "--json", asked])) });
    }
    throw new Error(`After the first press: ${JSON.stringify({ after, text: seen.text, now: await status(), answers }, null, 2)}`, {
      cause: error,
    });
  }
  await strike("escape", { command: false });
  await pause(LET_GO_MS);
}

/**
 * Has collie take its time before each start of `server`, and note the start.
 *
 * @param {() => Promise<void>} steps
 */
async function slowly(steps) {
  const program = join(BIN, "collie");
  const original = join(BIN, "collie-original");
  await writeFile(STARTS, "");
  await rename(program, original);
  try {
    const slow = `#!/bin/sh\ncase "$*" in *"run server"*) echo start >> "${STARTS}"; /bin/sleep ${String(SLOW_START_S)} ;; esac\nexec "${original}" "$@"\n`;
    await writeFile(program, slow, { mode: 0o755 });
    await steps();
  } finally {
    await rename(original, program);
  }
}

/** A start that collie takes long over: the mod is reloaded meanwhile, then the window is hidden meanwhile. */
async function slowStarts() {
  const running = async () => (await holders("server", SHOP)).length === 1;
  /** @param {string} when */
  const stopped = async (when) => {
    await pause(LET_GO_MS);
    await strike(".");
    await until(`the stop of the slow server ${when}`, async () => (await holders("server", SHOP)).length === 0);
    await pause(LET_GO_MS);
  };
  await slowly(async () => {
    await strike("r");
    await pause(KEY_MS);
    await reloadMod();
    await pause(KEY_MS);
    await shot("04-key-reloaded.png", "reloaded while starting server", "either");
    await until("the start that was under way at the reload", running);
    await pause(DRAWN_MS);
    assert.equal(await readFile(STARTS, "utf8"), "start\n", "The reload started the target again.");
    await stopped("after the reload");

    if (!ON_GITHUB) {
      console.log("Skipped outside GitHub: a start in a hidden window. It makes Herdr the active app, which takes your keyboard.");
      return;
    }

    await strike("r");
    await pause(KEY_MS);
    assert.notDeepEqual((await status()).overlays, [], "The slow start is over before the window is hidden.");
    await setHidden("hide");
    await until("a start in the hidden window", running, "");
    await until("the unseen copy to close in the hidden window", async () => (await status()).overlays.length === 0, "");
    assert.equal(await readFile(STARTS, "utf8"), "start\nstart\n", "The key in the window that was then hidden did not start once.");
    await showAgain();
    await pause(DRAWN_MS);
    await stopped("after the hidden start");
  });
}

/** The keys that work everywhere, pressed while a program in a terminal has the keyboard: without a panel, then beside one and two. */
async function fromAnywhere() {
  await mkdir(SHOP);
  await writeFile(join(SHOP, "package.json"), "{}");
  await app("do", "space.new", "--folder", SHOP, "--argv", JSON.stringify(["/bin/sh", "-c", `cat > ${TYPED}`]));
  await pause(DRAWN_MS);
  await longList();
  await writeFile(join(SHOP, "collie.toml"), '[tasks.server]\ncmd = "echo serving; sleep 9999"\n');
  await fakeCargo(BIN, SHOP);

  await strike("r");
  await bothThemes("04-key-list", "Run a target", { also: ["server", "cargo test"] });
  await strike("escape", { command: false });
  await pause(KEY_MS);
  await messages("04-key-nothing-runs", "nothing is running in bookshop", () => strike("."));
  await strike("u");
  await bothThemes("04-key-test-list", "Run a test", { also: ["cargo test"], without: ["server"] });
  await startsOne("cargo test", () => strike("enter", { command: false }));

  await succeed(["env", "-C", SHOP, "COLLIE_HOLDER=claude:e2e", "collie", "--json", "run", "server"]);
  await strike("r");
  await bothThemes("04-key-take-over", "Take over server?", { also: ["claude:e2e"] });
  await strike("n", { command: false });
  await pause(KEY_MS);
  assert.deepEqual(await holders("server", SHOP), ["claude:e2e"], "The key took a held target without a yes.");
  await strike(".");
  await bothThemes("04-key-stop", "Stop server?", { also: ["claude:e2e"] });
  assert.deepEqual(await holders("server", SHOP), ["claude:e2e"], "The key stopped another's run without a yes.");
  await strike("y", { command: false });
  await until("the stop of server", async () => (await holders("server", SHOP)).length === 0);
  await messages("04-key-started", "started server", () => strike("r"));
  await pause(LET_GO_MS);
  await startsOne("server", () => strike("r", { times: 8, every: 0.3 }));
  await strike(".");
  await until("the stop of its own server, without a question", async () => (await holders("server", SHOP)).length === 0);
  await pause(LET_GO_MS);
  await slowStarts();

  const till = join(SHOP, "till");
  await mkdir(till);
  await writeFile(join(till, "collie.toml"), '[tasks.till]\ncmd = "exit 0"\n');
  await succeed(["env", "-C", till, "COLLIE_HOLDER=herdr-collie", "collie", "--json", "run", "till"]);
  await rm(till, { recursive: true });
  await strike("r");
  await pause(KEY_MS);
  await shot("04-key-folder-gone.png", "its folder is gone", "either", { also: ["start till in till"] });
  await pause(LET_GO_MS);
  await startsOne("server", () => strike("r"));
  await strike(".");
  await until("the stop of the server started instead", async () => (await holders("server", SHOP)).length === 0);
  await pause(LET_GO_MS);

  for (let panels = 1; panels <= 2; panels += 1) {
    await app("do", "pane.split", "--direction", "right", "--mod", "collie");
    await pause(DRAWN_MS);
  }
  await app("do", "pane.go", "--direction", "left");
  await app("do", "pane.go", "--direction", "left");
  // The first target of the list; the last run is the server's.
  await press("1", "pageup", "enter");
  await startsOne("cargo test", () => strike("r"));
  await startsOne("cargo test", () => press("r"));
  await messages("04-key-beside-panels", "started cargo test", () => strike("u"));
  await app("do", "pane.go", "--direction", "right");
  await app("do", "pane.close");
  await app("do", "pane.go", "--direction", "right");
  await app("do", "pane.close");
  await pause(DRAWN_MS);
  await succeed(["env", "-C", SHOP, "COLLIE_HOLDER=herdr-collie", "collie", "--json", "run", "server"]);
  await startsOne("cargo test", () => strike("r"));

  await strike("y", { command: false });
  await strike("enter", { command: false });
  await until("the terminal to get the typed line", async () => (await readFile(TYPED, "utf8")).endsWith("\n"));
  assert.equal(await readFile(TYPED, "utf8"), "y\n", "The program in the terminal got other keys than the ones typed into it.");
  await succeed(["collie", "stop", (await runsOf("server")).find(({ dir, state }) => dir === SHOP && state === "running")?.id ?? ""]);
  await app("do", "space.close", "--confirmed", "true");
  await pause(DRAWN_MS);
}

/** What a run started with `r` has: the variables of the person's shell files, and none that they set by hand in one terminal. */
async function ownVariables() {
  const folder = join(USER_HOME, "herbs");
  await mkdir(folder);
  await writeFile(join(folder, "package.json"), "{}");
  const said = 'echo "zshrc ${FROM_ZSHRC:-missing}, terminal ${BY_HAND:-missing}"; sleep 9999';
  await writeFile(join(folder, "collie.toml"), `[tasks.herbs]\ncmd = '${said}'\n`);
  await app("do", "space.new", "--folder", folder, "--argv", JSON.stringify(["/bin/sh", "-c", `export BY_HAND=given; ${said}`]));
  await pause(DRAWN_MS);
  await shot("04-variables-terminal.png", "terminal given", "either");
  await app("do", "pane.split", "--direction", "right", "--mod", "collie");
  await pause(DRAWN_MS);
  await press("1", "pageup", "enter", "r");
  await until("the panel to start herbs", async () => (await holders("herbs", folder)).join(" ") === "herdr-collie");
  await bothThemes("04-variables", "zshrc given, terminal missing");
  await press("s");
  await until("the panel to stop herbs", async () => (await holders("herbs", folder)).length === 0);
  await app("do", "space.close", "--confirmed", "true");
  await pause(DRAWN_MS);
}

/**
 * Three commands at once to a window with three panels. In the test's copy of the mod only the first quarter of each `LATE_MS` counts as
 * drawn, for all panels together, as in a real window. Each command waits for a drawing, so the later ones come while the first still
 * waits. A lost `escape` leaves the metadata list open, a lost `help` no help.
 */
async function hurried() {
  const LATE = String(LATE_MS);
  const path = join(HOME, "mods/collie/main.js");
  const original = await readFile(path, "utf8");
  await writeFile(
    path,
    `${original}
const { draw, redraw } = Collie.prototype;
Collie.prototype.redraw = function (cx) {
  redraw.call(this, cx);
  if (!this.hidden) {
    cx.spawn(async (late) => {
      await late.sleep(${LATE} - (Date.now() % ${LATE}));
      late.notify();
    });
  }
};
Collie.prototype.draw = function (cx) {
  const since = this.undrawnSince;
  const tree = draw.call(this, cx);
  if (Date.now() % ${LATE} >= ${LATE} / 4) {
    this.undrawnSince = since;
  }
  return tree;
};
`,
  );
  await pause(DRAWN_MS);
  await pause(LATE_MS - (Date.now() % LATE_MS) + LATE_MS / 2);
  const from = Date.now();
  await press("v", "escape", "help");
  assert.ok(Date.now() - from < LATE_MS / 2, "The commands did not all come before the next drawing.");
  await pause(4 * LATE_MS);
  await shot("05-hurried.png", "Keys", "either", { without: ["Metadata"] });
  await press("escape");
  await pause(LATE_MS);
  await writeFile(path, original);
  await pause(DRAWN_MS);
}

/** Every view in a panel as wide as the tab, half as wide and a quarter. The commands reach every panel, the help only one. */
async function sized() {
  for (const width of ["full", "half", "quarter"]) {
    if (width !== "full") {
      await app("do", "pane.split", "--direction", "right", "--mod", "collie");
    }
    await reloadMod();
    await pause(DRAWN_MS);
    await bothThemes(`05-${width}-log`, "GET /api/items", { also: ["RUNNING", "words"] });
    await press("z");
    await bothThemes(`05-${width}-hidden`, "GET /api/items", { without: width === "full" ? ["RUNNING", "words"] : ["words"] });
    await press("z");
    await openTests();
    await bothThemes(`05-${width}-tests`, "ALL TESTS", { also: ["RUNNING"] });
    await press("3");
    await bothThemes(`05-${width}-recent`, "check", { also: ["RECENT"] });
    await press("3", "4");
    await bothThemes(`05-${width}-dibs`, "port 3", { also: ["Release"] });
    await press("problems", "home", "right");
    await bothThemes(`05-${width}-problems`, "unused variable");
    await press("problems", "help");
    await bothThemes(`05-${width}-help`, "Keys");
    await press("escape");
  }
  await hurried();
  await app("do", "pane.close");
  await app("do", "pane.close");
  await pause(DRAWN_MS);
}

/**
 * Presses `v` in the panel over the window as soon as that is open. Temporary: on GitHub's Mac that key was lost once. So the test's copy of
 * the mod notes when each panel was made, first drawn and could take keys, and which one got a key. The notes come only with the error, and
 * so does whether a second press works.
 *
 * @param {() => Promise<void>} steps  What follows in that panel, until it is closed.
 */
async function notingKeys(steps) {
  /** @type {unknown[]} */
  const notes = [];
  const heard = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      notes.push(...(await request.text()).split("\n"));
      return new Response();
    },
  });
  const path = join(HOME, "mods/collie/main.js");
  const original = await readFile(path, "utf8");
  await writeFile(
    path,
    `${original}
const { init, draw, begin } = Collie.prototype;
const noted = [];
function note(panel, what, ran) {
  const at = Date.now();
  const { early, state } = panel;
  let focused;
  try {
    focused = panel.focus?.is_focused();
  } catch (error) {
    focused = String(error);
  }
  const now = { early: early.length, state: state !== null, run: state?.chosen?.id, open: state?.open?.kind, focused };
  noted.push(JSON.stringify({ at, panel: panel.number, over: panel.overlay !== null, what, ran, ...now }));
}
Collie.prototype.init = function (props, cx) {
  const at = Date.now();
  this.number = globalThis.panelsMade = (globalThis.panelsMade ?? 0) + 1;
  const { keyPressed } = this;
  this.keyPressed = (event, own) => {
    const key = event.keystroke === "v" ? "v" : "another key";
    note(this, key + " came");
    keyPressed(event, own);
    note(this, key + " was handled");
  };
  init.call(this, props, cx);
  note(this, "made", Date.now() - at);
  cx.timer.every(1000, () => {
    if (noted.length > 0) {
      const body = noted.splice(0).join("\\n");
      void fetch("http://127.0.0.1:${String(heard.port)}/", { method: "POST", body }).catch(() => {});
    }
  });
};
Collie.prototype.draw = function (cx) {
  const at = Date.now();
  const isFirst = !this.drawn;
  const tree = draw.call(this, cx);
  if (isFirst) note(this, "first drawn", Date.now() - at);
  return tree;
};
Collie.prototype.begin = async function (...args) {
  note(this, "looks for its folder");
  await begin.apply(this, args);
  note(this, "has its folder");
};
`,
  );
  await pause(2 * DRAWN_MS);
  /** @param {string} what */
  const strikeV = async (what) => {
    const from = Date.now();
    await strike("v", { command: false });
    notes.push({ what, from, to: Date.now(), pressed: "about 0.2 s before `to`" });
    const front = 'ObjC.import("AppKit"); $.NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier';
    const active = await succeed(["osascript", "-l", "JavaScript", "-e", front]).catch(String);
    notes.push({ at: Date.now(), active: active.trim(), window: launched.pid });
  };
  try {
    await app("do", "mod.open", "--name", "collie");
    notes.push({ at: Date.now(), what: "mod.open is done" });
    await until("the panel over the window to open", async () => (await status()).overlays.includes("collie"));
    await strikeV("first v");
    try {
      await bothThemes("05-over-the-window-picker", "Metadata");
    } catch (error) {
      if (stop.signal.aborted) {
        throw error;
      }
      console.error(error);
      await pause(DRAWN_MS);
      const second = await strikeV("second v")
        .then(() => shot("05-over-the-window-second.png", "Metadata", "either"))
        .then(() => "opened the metadata", String);
      throw new Error(`The picture after the first v over the window failed. The second v: ${second}\n${JSON.stringify(notes, null, 1)}`, {
        cause: error,
      });
    }
    await steps();
  } finally {
    await heard.stop(true);
    await writeFile(path, original);
  }
  await pause(DRAWN_MS);
}

/** Real keys in the panel over the window: it has the keyboard from the start, and what is open in it takes `esc`, not the window. */
async function overTheWindow() {
  const isOpen = async () => (await status()).overlays.includes("collie");
  await strike("escape", { command: false });
  await pause(KEY_MS);
  assert.ok(await isOpen(), "The key that closes the picker closed the panel too.");
  await bothThemes("05-over-the-window", "GET /api/items", { also: ["RUNNING"], without: ["Metadata"] });
  await strike("escape", { command: false });
  await pause(KEY_MS);
  assert.ok(await isOpen(), "The key closed the panel over the window with nothing open in it.");
  const runs = await succeed(["collie", "--json", "status"]);
  for (const key of /** @type {const} */ (["/", "r", "u", "n"])) {
    await strike(key, { command: false });
  }
  await bothThemes("05-over-the-window-typed", "run", { without: ["Metadata"] });
  await strike("escape", { command: false });
  await pause(KEY_MS);
  assert.ok(await isOpen(), "The key that closes the search closed the panel too.");
  /** @param {string} answer */
  const ids = (answer) => {
    /** @type {unknown} */
    const said = JSON.parse(answer);
    return /** @type {{ processes: { id: string }[] }} */ (said).processes.map(({ id }) => id);
  };
  assert.deepEqual(ids(await succeed(["collie", "--json", "status"])), ids(runs), "A typed letter started a run.");
  await strike("q", { command: false });
  await until("the panel over the window to close", async () => !(await isOpen()));
}

/**
 * The right-hand panel, in the layout that `dockedByDocs` made: Collie in the same place as Files and Changes, for a look at the three side
 * by side, then what only a real window shows: the keyboard, the connection and the way along to another folder.
 *
 * @param {number} port
 */
async function docked(port) {
  /** @param {string} child */
  const choose = (child) => app("do", "layout.select", JSON.stringify({ stack: "panel-body", child }));
  const column = JSON.stringify({ id: "panel" });
  await app("do", "layout.switch", "--name", "with-collie");
  // A panel in a tab keeps its connection behind other tabs, so it must go before the docked one's can be counted.
  await app("do", "tab.select", "--index", "2");
  await app("do", "tab.close", "--confirmed", "true");
  await app("do", "tab.select", "--index", "1");
  await app("do", "layout.show", column);
  for (const appearance of /** @type {const} */ (["dark", "light"])) {
    await setAppearance(appearance);
    for (const px of [280, 368, 900]) {
      await app("do", "layout.resize", JSON.stringify({ id: "panel", px }));
      for (const [child, words] of /** @type {const} */ ([
        ["files", "package.json"],
        ["changes", "Changes"],
        ["collie", "RUNNING"],
      ])) {
        await choose(child);
        await pause(KEY_MS);
        await shot(`06-dock-${String(px)}-${child}-${appearance}.png`, "Agents show up here", appearance, { also: [words] });
      }
    }
  }
  await setAppearance("dark");
  await app("do", "layout.resize", JSON.stringify({ id: "panel", px: 368 }));

  await until("the docked panel to connect", async () => (await connections(port)).length === 1);
  await choose("files");
  await until("the panel behind Files to close its connection", async () => (await connections(port)).length === 0);
  await choose("collie");
  await until("the panel to connect again", async () => (await connections(port)).length === 1);

  const [shown] = await connections(port);
  await setHidden("hide");
  await until(
    "the docked panel in the hidden window to close its connection",
    async () => (await connections(port)).length === 0,
    "macOS may not have hidden the test window. ",
  );
  await showAgain();
  await onlyConnection(port, "the docked panel in the shown window to connect again", shown);

  await app("do", "pane.go", "--direction", "right");
  await strike("v", { command: false });
  await bothThemes("06-dock-keyboard", "Metadata");
  await strike("escape", { command: false });
  await strike("q", { command: false });
  await until("the closed panel to close its connection", async () => (await connections(port)).length === 0);
  await shot("06-dock-closed.png", "app", "dark", { without: ["RUNNING"] });

  await app("do", "space.new", "--folder", SHOP, "--argv", JSON.stringify(["/bin/sh", "-c", `cat > ${TYPED}`]));
  await pause(DRAWN_MS);
  await choose("collie");
  await app("do", "layout.show", column);
  await bothThemes("06-dock-other-folder", "Collie bookshop", { also: ["server"], without: ["Tests \u2717"] });
  // These letters are the panel's keys too: the program in the terminal must be the one that gets them.
  await strike("r", { command: false });
  await strike("q", { command: false });
  await strike("enter", { command: false });
  await until("the terminal to get what is typed beside the panel", async () => (await readFile(TYPED, "utf8")) === "rq\n");
  await succeed(["env", "-C", SHOP, "COLLIE_HOLDER=herdr-collie", "collie", "--json", "run", "server"]);
  await startsOne("cargo test", () => strike("r"));
  await strike(".");
  await until("cmd-. to stop what still runs in the folder on show", async () => (await holders("server", SHOP)).length === 0);
  await app("do", "space.close", "--confirmed", "true");
  await app("do", "layout.hide", column);
  await app("do", "layout.switch", "--name", "main");
  await app("do", "tab.new", "--mod", "collie", "--name", "Collie");
  await pause(DRAWN_MS);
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
  await interrupted(port);
  await typing(port, { filter: ["K\u016e\u0147 \u72ac", "nowhere", ""], search: ["cart"] }, narrowed);
  await typing(port, { target: ["", "Shop", "server"], device: ["", "nothing"] }, tabbed);
  await tested();
  await branched();
  await fromAnywhere();
  await ownVariables();
  await fakeCargo(BIN, FOLDER);
  await sized();
  await notingKeys(overTheWindow);
  await docked(port);
  await app("do", "pane.split", "--direction", "right", "--mod", "collie");
  await pause(DRAWN_MS);
  const [shared, ...others] = await connections(port);
  assert.deepEqual(others, [], "Several panels must share one connection.");

  await app("do", "pane.go", "--direction", "left");
  await app("do", "pane.close");
  const first = await onlyConnection(port, "the panel left to take the connection over", shared);

  await setHidden("hide");
  await until("the hidden window to close its connection", async () => (await connections(port)).length === 0);
  await showAgain();
  await until("the shown window to connect again", async () => (await connections(port)).length === 1);

  const [before] = await connections(port);
  assert.notEqual(before, first, "The connection was not closed while the window was hidden.");
  await reloadMod();
  await onlyConnection(port, "the reloaded mod to have the only connection", before);

  await openTests();
  await pause(DRAWN_MS);
  await press("problems", "home", "right");
  await pause(DRAWN_MS);
  await succeed(["collie", "daemon", "stop"]);
  await pause(8000);
  await bothThemes("05-gone-with-problems", "daemon is gone. Reconnecting", { also: ["unused variable"] });
  await press("problems");
  await bothThemes("05-gone-with-data", "daemon is gone. Reconnecting", { without: ["unused variable"] });
  await press("2");
  await bothThemes("05-gone-with-tests", "ALL TESTS", { also: ["daemon is gone"] });
  assert.ok(!existsSync(COLLIE_SOCKET), "The panel started a daemon again.");
}

/** Another machine for the window: a Herdr core of its own in a home of its own, reached through a script. */
async function addMachine() {
  await mkdir(FAR_FOLDER, { recursive: true });
  await mkdir(FAR_BIN);
  await mkdir(FAR_STATE, { mode: 0o700 });
  await mkdir(dirname(FAR_PROGRAM), { recursive: true });
  await writeFile(join(FAR, ".zshrc"), "PS1='%# '\nexport FROM_ZSHRC=there\n");
  await writeFile(join(FAR_STATE, "config.toml"), BUILDS);
  await writeFile(join(FAR_FOLDER, "package.json"), "{}");
  await cp(join(BIN, "collie"), FAR_COLLIE);
  await cp(join(BIN, "sysctl"), join(FAR_BIN, "sysctl"));
  await symlink(join(homedir(), ".local/bin/herdr-core"), join(FAR_BIN, "herdr-core"));
  const own = Object.entries(THERE).map(([name, value]) => `${name}='${value}'`);
  const way = [
    "#!/bin/sh",
    "for last; do :; done",
    `[ ! -e ${CLOSED} ] || { echo '${WAY_CLOSED}' >&2; exit 1; }`,
    `echo $$ >> ${WAYS}`,
    `${own.join(" ")} exec sh -c "$last"`,
  ];
  await writeFile(join(ROOT, "via"), `${way.join("\n")}\n`, { mode: 0o755 });
  await succeed(["hc", "machine", "add", "--via", join(ROOT, "via"), "--name", MACHINE]);
  const found = await run(["hc", "exec", "--on", MACHINE, "--", "/bin/sh", "-c", "command -v collie"]);
  assert.equal(`${String(found.code)}${found.stdout}`, "1", "The other machine finds a collie on its PATH, which is not the test's.");
}

/** What a person has at `~/.local/bin/collie` there. The core passes no COLLIE_STATE_DIR on, so the program itself sets it. @param {string} body */
async function installThere(body) {
  await writeFile(FAR_PROGRAM, `#!/bin/sh\nexport COLLIE_STATE_DIR='${FAR_STATE}' PATH="${FAR_BIN}:$PATH"\n${body}\n`, { mode: 0o755 });
}

/** @param {string[]} args  After `collie --json`, run in the folder there. */
async function collieThere(...args) {
  const own = Object.entries(THERE).map(([name, value]) => `${name}=${value}`);
  return succeed(["env", "-C", FAR_FOLDER, ...own, "COLLIE_HOLDER=herdr-collie", FAR_PROGRAM, "--json", ...args]);
}

/** Who holds the live runs of a target there. @param {string} name */
async function holdersThere(name) {
  /** @type {unknown} */
  const known = JSON.parse(await collieThere("status"));
  const { processes } = /** @type {{ processes: { target: string, state: string, holder: string }[] }} */ (known);
  return processes.filter(({ target, state }) => target === name && state === "running").map(({ holder }) => holder);
}

/** Sends a signal to what connects the two cores. @param {"KILL" | "STOP" | "CONT"} signal */
async function signalWay(signal) {
  const pid = (await readFile(WAYS, "utf8")).trim().split("\n").at(-1) ?? "";
  assert.match(await succeed(["ps", "-o", "command=", "-p", pid]), /herdr-core/, "This is not the connection between the test's cores.");
  await succeed(["kill", `-${signal}`, pid]);
}

/** Shows the right-hand panel beside the terminal while the steps run, then the wide panel again. @param {() => Promise<unknown>} steps */
async function inDock(steps, px = 368) {
  await app("do", "tab.select", "--index", "1");
  await app("do", "layout.show", JSON.stringify({ id: "panel" }));
  await app("do", "layout.select", JSON.stringify({ stack: "panel-body", child: "collie" }));
  await app("do", "layout.resize", JSON.stringify({ id: "panel", px }));
  await steps();
  await app("do", "layout.hide", JSON.stringify({ id: "panel" }));
  await app("do", "tab.select", "--index", "2");
}

/**
 * A state in a panel as wide as the tab, then in the right-hand panel.
 *
 * @param {string} name
 * @param {string} words
 * @param {{ also?: string[], without?: string[] }} rest
 */
async function wideAndDocked(name, words, { also = [], without = [] } = {}) {
  await bothThemes(`07-${name}-wide`, words, { also, without });
  await inDock(() => bothThemes(`07-${name}-368`, words, { without }));
}

/** The connection to the other machine hangs, and no program there may pile up meanwhile. @param {string} name @param {string[]} also */
async function frozen(name, also) {
  try {
    for (const appearance of /** @type {const} */ (["light", "dark"])) {
      await setAppearance(appearance);
      await signalWay("STOP");
      try {
        await pause(FROZEN_MS + DRAWN_MS);
        await shot(`${name}-${appearance}.png`, `No answer from ${MACHINE}`, appearance, { also, errors: [RECONNECTING] });
      } finally {
        await signalWay("CONT");
      }
      await pause(KEY_MS);
      const waiting = (await succeed(["ps", "-axo", "command="]))
        .split("\n")
        .filter((line) => line.startsWith(`${FAR_COLLIE} --json events`));
      assert.ok(waiting.length <= 2, `${String(waiting.length)} calls of collie events run there after the freeze.`);
      await shot(`${name}-${appearance}-back.png`, "order", appearance, { without: ["No answer", "Try now", `reach ${MACHINE}`] });
    }
  } finally {
    await setAppearance("dark");
  }
}

/** A space on another machine: each way in which collie there is out of reach but a missing login, which `--via` cannot cause, its log, its runs and the keys. */
async function elsewhere() {
  // With Collie panes on two machines, a reload puts all of them on the focused space's.
  await app("do", "pane.close");
  await addMachine();
  await app("do", "layout.switch", "--name", "with-collie");
  // The window refuses a machine that it has not heard of yet from its core.
  await until(
    `Herdr to open a space on ${MACHINE}`,
    async () => (await run(["herdr-app", "do", "space.new", "--folder", FAR_FOLDER, "--machine", MACHINE])).code === 0,
  );
  await app("do", "tab.new", "--mod", "collie", "--name", "Collie");
  await wideAndDocked("not-found", `found on ${MACHINE}`);
  await installThere(
    `case "$*" in *--version*) echo 'collie 0.4.0' ;; *) echo "error: unrecognized subcommand 'events'" >&2; exit 2 ;; esac`,
  );
  await reloadMod();
  await wideAndDocked("too-old", `Update collie on ${MACHINE}`);
  const running = JSON.stringify({ running: true, socket: join(FAR_STATE, "collie.sock") });
  await installThere(
    `case "$*" in *--version*) echo 'collie 9.0.0' ;; *events*) echo '{"protocol":2,"cursor":"c","more":false}' ;; *) echo '${running}' ;; esac`,
  );
  await reloadMod();
  await wideAndDocked("newer-collie", "Update this panel");

  await installThere(`exec '${FAR_COLLIE}' "$@"`);
  await reloadMod();
  const socket = join(FAR_STATE, "collie.sock");
  await until("the panel to start collie's daemon there", () => existsSync(socket));
  await pause(DRAWN_MS);
  assert.match((await run(["lsof", "-t", "--", socket])).stdout, /^\d+\n$/, "The daemon there ended with the call that started it.");

  const lines =
    "$|=1; sleep 5; for (1..4900) { print qq(warning: crate $_\\n); select undef, undef, undef, 0.01 if $_ % 50 == 0 } print qq(all out\\n); sleep 9999";
  await collieThere("exec", "--name", "flood", "--", "/usr/bin/perl", "-e", lines);
  await pause(DRAWN_MS);
  await wideAndDocked("flood", "all out", { also: ["4900", MACHINE] });

  const enough = join(FAR_FOLDER, "enough");
  const taken = join(FAR_FOLDER, "taken");
  const total = join(FAR_FOLDER, "total");
  const variables = join(FAR_FOLDER, "variables");
  const orders =
    'echo "$FROM_ZSHRC" > variables; while [ ! -e enough ]; do echo "warning: order placed"; printf x >> taken; sleep 0.25; done; mv taken total; echo all out; sleep 9999';
  await writeFile(join(FAR_FOLDER, "collie.toml"), `[tasks.orders]\ncmd = '${orders}'\n`);
  await press("s");
  await until("the panel to stop the run there", async () => (await holdersThere("flood")).length === 0);
  await pause(DRAWN_MS);
  await press("1", "pageup", "enter", "r");
  await until("the panel to start a target there", async () => (await holdersThere("orders")).join(" ") === "herdr-collie");
  assert.equal(await readFile(variables, "utf8"), "there\n", "The run there lacks what the person's .zshrc there sets.");
  await wideAndDocked("live", "order", { also: ["orders", MACHINE] });

  await writeFile(CLOSED, "");
  await signalWay("KILL");
  const { size: before } = await stat(taken);
  await wideAndDocked("cut", `reach ${MACHINE}`, { also: ["order"] });
  const missed = (await stat(taken)).size - before;
  assert.ok(missed > 0, "The run there said nothing while the connection was cut.");
  await rm(CLOSED);
  await pause(RETRIED_MS);
  await wideAndDocked("cut-back", "order", { without: [`reach ${MACHINE}`] });

  await frozen("07-frozen-wide", ["order"]);
  await inDock(() => frozen("07-frozen-368", []));
  await wideAndDocked("frozen-back", "order", { without: ["No answer"] });
  await writeFile(enough, "");
  await until("the run there to say how many lines it wrote", () => existsSync(total));
  const { size: written } = await stat(total);
  console.log(`${String(written)} lines there, ${String(missed)} of them while the connection was cut.`);
  await wideAndDocked("outages-whole", "all out", { also: [String(written)] });

  await app("do", "mod.open", "--name", "collie");
  await pause(DRAWN_MS);
  await app("do", "space.select", "--index", "1");
  await reloadMod();
  await bothThemes("07-reloaded-beside-another-space", MACHINE, { also: ["order"] });
  await app("do", "mod.open", "--name", "collie");
  await app("do", "space.select", "--index", "2");
  await bothThemes("07-reloaded-in-a-tab", MACHINE, { also: ["order"] });

  await app("do", "tab.select", "--index", "1");
  const where = join(ROOT, "where");
  await app("do", "terminal.open", JSON.stringify({ argv: ["/bin/sh", "-c", `echo "$HOME" > ${where}`], place: "right" }));
  await until("a program that the mod opens in a split", async () => existsSync(where) && (await stat(where)).size > 0);
  assert.equal(await readFile(where, "utf8"), `${FAR}\n`, "A split in a space on another machine runs its program on this computer.");
  await strike(".");
  await until("cmd-. to stop the run there", async () => (await holdersThere("orders")).length === 0);
  await pause(LET_GO_MS);
  await strike("r");
  await until("cmd-r to start it there", async () => (await holdersThere("orders")).length === 1);
  await pause(LET_GO_MS);
  await strike(".");
  await until("cmd-. to stop it there again", async () => (await holdersThere("orders")).length === 0);

  await app("do", "tab.select", "--index", "2");
  const editor = join(FAR_BIN, "edit");
  const noted = join(FAR_FOLDER, "edited");
  await writeFile(editor, `#!/bin/sh\npwd > '${noted}'\nprintf '%s\\n' "$@" >> '${noted}'\necho "editing $3"\nexec sleep 9999\n`, {
    mode: 0o755,
  });
  await appendFile(join(FAR, ".zshrc"), `export EDITOR='${editor} -n'\n`);
  await appendFile(join(FAR_FOLDER, "collie.toml"), `\n${CHECK}`);
  await writeFile(join(FAR_FOLDER, "a file; echo no.rs"), "one\ntwo\n");
  await writeFile(join(FAR_FOLDER, "said"), "a file; echo no.rs:2:1: error: cannot open this\n");
  await collieThere("run", "check");
  await collieThere("wait", "--until", "exited", "check");
  await press("problems");
  await pause(DRAWN_MS);
  await press("home", "down", "enter");
  await until("the editor to start there", () => existsSync(noted));
  await bothThemes("07-editor", "editing a file; echo no.rs", { also: ["cannot open this"] });
  assert.equal(
    await readFile(noted, "utf8"),
    `${FAR_FOLDER}\n-n\n+2\na file; echo no.rs\n`,
    "The editor there got other arguments, or another folder.",
  );
  await app("do", "pane.close");
  await press("problems");
  await pause(DRAWN_MS);

  await collieThere("daemon", "stop");
  await pause(8000);
  await wideAndDocked("gone", `daemon on ${MACHINE}`);
  assert.ok(!existsSync(socket), "The panel started a daemon there again.");
  await collieThere("run", "orders");
  await pause(RETRIED_MS);
  await wideAndDocked("gone-back", "orders", { without: [`daemon on ${MACHINE}`, `reach ${MACHINE}`] });
  await collieThere("stop", "orders");
  await app("do", "space.close", "--confirmed", "true");
  await app("do", "layout.switch", "--name", "main");
  await app("do", "tab.new", "--mod", "collie", "--name", "Collie");
  await pause(DRAWN_MS);
}

/** @typedef {Record<string, { result: object, built?: number } | { error: { code: string, message: string } }>} Answers  By method. One without an answer waits for it. */
/** @typedef {import("../../mods/collie/core/protocol.js").Message} Message */

/**
 * Every tab, the report, the problems and the sheets with invented data, wide and in the right-hand panel: first while collie has not
 * answered yet, then with nothing to show, then full. The last picture is the one for Herdr's gallery.
 *
 * @param {(message: Partial<Message>, answers: Answers, log?: Message["records"], program?: string) => Promise<void>} scene
 */
async function invented(scene) {
  /** @typedef {[string, string, string[], string[]?]} View  Its name, what it shows, the keys to it and those back. */
  /** @param {string} name @param {View[]} views @param {number[]} widths */
  const drawn = async (name, views, widths = [368]) => {
    /** @param {string} width */
    const draw = async (width) => {
      await pause(KEY_MS);
      for (const appearance of /** @type {const} */ (["dark", "light"])) {
        await setAppearance(appearance);
        for (const [view, words, keys, back = []] of views) {
          await press(...keys);
          await pause(KEY_MS);
          await shot(`${name}-${view}-${width}-${appearance}.png`, words, appearance);
          await press(...back);
        }
      }
      await setAppearance("dark");
    };
    await draw("wide");
    for (const px of widths) {
      await inDock(() => draw(String(px)), px);
    }
  };
  const now = Date.now();
  /** @param {string} id @param {Partial<import("../../mods/collie/core/protocol.js").Process>} different */
  const mine = (id, different = {}) => sampleRun(id, { dir: FOLDER, worktree: FOLDER, since: now - 12 * 60_000, ...different });
  const shop = sampleRun("bookshop-1", { dir: SHOP, worktree: SHOP, since: now - 40 * 60_000 });
  const ended = { state: /** @type {const} */ ("crashed"), code: 101, since: now - 4 * 60_000, ended_at: now - 3 * 60_000 };
  const tested = mine("cargo test-17", { ...ended, kind: "test", tests: { passed: 3, failed: 1, skipped: 1, duration_ms: 1840 } });
  const app = sampleTarget("Shop", { dir: FOLDER, kind: "app", sim: choice() });
  const tests = sampleTarget("cargo test", { dir: FOLDER, kind: "test" });

  await scene({ processes: [shop] }, {});
  await drawn("15-loading", [["targets", "loading", ["targets"], ["back"]]]);
  await scene({ processes: [shop, tested] }, { targets: { result: { targets: [{ ...app, sim: null }, tests] } } });
  await drawn("15-loading", [
    ["simulators", "loading simulators", ["targets", "pageup", "enter"]],
    ["report", "loading", ["targets", "pagedown", "enter"]],
  ]);

  await scene(
    { processes: [shop], leases: [], queue: [] },
    { targets: { result: { targets: [] } }, history: { result: { runs: [] } }, problems: { result: sampleProblems([]) } },
  );
  await drawn("16-empty", [
    ["log", "no output yet", ["next"]],
    ["targets", "No targets found", ["targets"], ["back"]],
    ["tests", "has no tests", ["tests"]],
    ["dibs", "no dibs", ["dibs"]],
    ["problems", "no problems", ["problems"], ["problems"]],
  ]);
  await scene({ processes: [], leases: [], queue: [] }, { targets: { result: { targets: [] } }, history: { result: { runs: [] } } });
  await drawn("16-empty", [["panel", "Cargo", []]], [368, 280]);
  const mistake = `${FOLDER}/collie.toml: TOML parse error at line 1, column 11\n  |\n1 | [tasks.web\n  |           ^\nunclosed table, expected \`]\``;
  await scene(
    { processes: [], leases: [], queue: [] },
    { targets: { error: { code: "error", message: mistake } }, history: { result: { runs: [] } } },
  );
  await drawn("16-mistake", [["panel", "tasks.web", []]], [368, 280]);

  await scene(
    { processes: [shop, tested] },
    {
      targets: { result: { targets: [{ ...app, sim: null }, tests] } },
      sims: { error: { code: "error", message: "no simulators found" } },
      tests: { error: { code: "error", message: "the results are gone" } },
      history: { error: { code: "error", message: "cannot open the history" } },
    },
  );
  await drawn("17-failed", [
    ["simulators", "no simulators found", ["targets", "pageup", "enter"]],
    ["report", "read the results", ["targets", "pagedown", "enter"]],
    ["recent", "read the history", ["history"], ["history"]],
  ]);
  await scene({ processes: [shop] }, { targets: { error: { code: "error", message: mistake } } });
  await drawn("17-failed", [["targets", "has a mistake", ["targets"], ["back"]]]);
  const warning = { warning: "the collie daemon runs an older build than this collie; restart it with `collie daemon stop`" };
  const running = `echo '{"running":true,"socket":"${COLLIE_SOCKET}"}'`;
  await scene(
    { processes: [shop] },
    { follow: { result: {}, built: 7 }, targets: { result: { targets: [app] } } },
    [],
    `echo '${JSON.stringify(warning)}' >&2; ${running}`,
  );
  await drawn("17-older-daemon", [["banner", "older build", []]]);

  const holder = "claude:review";
  const server = sampleTarget("server", { dir: FOLDER });
  const refused = JSON.stringify({ error: { code: "held", message: `server is held by ${holder}; pass --take to take it over` } });
  /** @param {string} id @param {number} port */
  const lease = (id, port) => ({ id: port, resource: "port", holder, agent: "claude", acquired_at: now - 9 * 60_000, port, process: id });
  /** @param {string[]} lines @returns {NonNullable<Message["records"]>} */
  const printed = (lines) =>
    lines.map((line, at) => ({
      process: "server-12",
      ts: now - (lines.length - at) * 1700,
      source: "stdout",
      level: line.startsWith("error") ? "error" : line.startsWith("warning") ? "warn" : "info",
      line,
    }));
  await scene(
    {
      processes: [
        mine("server-12", { holder, agent: "claude", port: 3000, output_at: now, leases: [3000] }),
        mine("worker-3", { since: now - 5 * 60_000, output_at: now - 60_000 }),
        shop,
        tested,
      ],
      leases: [lease("server-12", 3000), lease("mail", 8025)],
      queue: [],
    },
    {
      targets: {
        result: {
          targets: [server, app, tests, sampleTarget("worker", { dir: FOLDER }), sampleTarget("lint", { dir: FOLDER, kind: "task" })],
        },
      },
      history: { result: { runs: [tested, mine("lint-9", { ...ended, target: "lint", kind: "task", state: "exited", code: 0 })] } },
      sims: { result: SIMULATORS },
      tests: {
        result: {
          sep: "::",
          tests: [
            result("cart::adds", "passed", { process: tested.id }),
            result("cart::sum::rounds", "failed", {
              process: tested.id,
              failure: { message: "the sum is not rounded", file: "src/cart.rs", line: 41, cursor: "at-1" },
            }),
            result("cart::sum::converts", "skipped", { process: tested.id }),
            result("stock::counts", "passed", { process: tested.id }),
            result("stock::reserves", "passed", { process: tested.id }),
          ],
        },
      },
      problems: {
        result: sampleProblems([
          sampleProblem("src/cart.rs", 41, { rule: "E0425", message: "cannot find total in scope", new: true }),
          sampleProblem("src/cart.rs", 58, { kind: "warning", message: "unused variable: rate" }),
          sampleProblem("src/stock.rs", 12, { kind: "todo", tag: "TODO", message: "count what is reserved" }),
        ]),
      },
    },
    printed(
      Array.from({ length: 60 }, (_, at) =>
        at % 17 === 9
          ? "warning: slow query, 412 ms: select title, price from books where stock > 0"
          : at % 29 === 21
            ? "error: payment 1041 was refused: the card has expired"
            : at % 3 === 0
              ? `GET /api/items?page=${String(at)} 200 in ${String(4 + ((at * 7) % 23))} ms`
              : at % 3 === 1
                ? `GET /api/books/${String(100 + at)} 200 in ${String(3 + ((at * 5) % 19))} ms`
                : `POST /api/cart 201 in ${String(9 + ((at * 11) % 31))} ms`,
      ),
    ),
    `case "$*" in *run*) echo '${refused}' >&2; exit 1;; *) ${running};; esac`,
  );
  await press("next");
  await bothThemes("18-gallery", "GET /api", { also: ["RUNNING", "bookshop"] });
  await drawn(
    "18-full",
    [
      ["log", "GET /api", ["targets", "pageup", "enter"]],
      ["log", "GET /api", ["previous"]],
      ["metadata", "Metadata", ["metadata"], ["back"]],
      ["help", "Keys", ["help"], ["back"]],
      ["problems", "unused variable", ["problems"], ["problems"]],
      ["targets", "worker", ["targets"], ["back"]],
      ["take-over", "Take over server", ["run"], ["back"]],
      ["runtimes", "OS 18.6", ["targets", "down", "enter", "runtime"], ["back"]],
      ["devices", "Phone 17e", ["device"], ["back"]],
      ["report", "not rounded", ["targets", "down", "enter"]],
      ["tests", "adds", ["tests", "next", "next", "next-section"]],
      ["recent", "lint", ["history"], ["history"]],
      ["dibs", "8025", []],
      ["dibs-selected", "Release", ["dibs"], ["back"]],
    ],
    [368, 280],
  );

  const picture = join(SHOTS, "18-gallery-dark.png");
  const bitmap = join(ROOT, "gallery.bmp");
  await succeed(["sips", "-s", "format", "bmp", picture, "--out", bitmap]);
  const bytes = await readFile(bitmap);
  const [width, height] = [bytes.readInt32LE(18), Math.abs(bytes.readInt32LE(22))];
  // The first pixel of a row is the same margin in each of them, and BMP writes its colours from blue to red.
  const step = bytes.readUInt16LE(28) / 8;
  const at = bytes.readUInt32LE(10) + Math.round(height / 2) * Math.ceil((width * step) / 4) * 4;
  const margin = [2, 1, 0].map((colour) => (bytes[at + colour] ?? 0).toString(16).padStart(2, "0").toUpperCase()).join("");
  const shape = GALLERY.width / GALLERY.height;
  const [high, wide] = width / height < shape ? [height, Math.round(height * shape)] : [Math.round(width / shape), width];
  const preview = join(SHOTS, "preview.png");
  await succeed(["sips", "--padToHeightWidth", String(high), String(wide), "--padColor", margin, picture, "--out", preview]);
  await succeed(["sips", "--resampleHeightWidth", String(GALLERY.height), String(GALLERY.width), preview]);
}

/**
 * The states a healthy collie does not show, each after a reload, with a
 * stand-in for collie and its port.
 */
async function troubles() {
  /** @type {import("node:net").Socket[]} */
  const open = [];
  let answer = "";
  /** @type {Answers} */
  let answers = { problems: { result: sampleProblems([sampleProblem("cart.rs", 41, { message: "read before it failed" })]) } };
  /** @type {import("../../mods/collie/core/protocol.js").LogRecord[]} */
  let log = [];
  const server = createServer((socket) => {
    open.push(socket);
    socket.on("error", () => undefined);
    socket.once("data", () => {
      socket.write(answer);
      let text = "";
      /** @type {string[]} */
      let followed = [];
      socket.on("data", (data) => {
        const lines = `${text}${data.toString()}`.split("\n");
        text = lines.pop() ?? "";
        if (answer === "") {
          return;
        }
        for (const line of lines) {
          /** @type {unknown} */
          const asked = JSON.parse(line);
          const { id, method = "", params } = /** @type {{ id: number, method?: string, params?: { logs?: string[] } }} */ (asked);
          const given = answers[method];
          if (given !== undefined) {
            socket.write(`${JSON.stringify({ id, ...given })}\n`);
          }
          if (method === "follow") {
            const records = log.filter(({ process: run }) => params?.logs?.includes(run) === true && !followed.includes(run));
            followed = params?.logs ?? [];
            socket.write(`${JSON.stringify({ cursor: "d", reset: false, more: false, records })}\n`);
          }
        }
      });
    });
  });
  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve(undefined);
    });
  });
  const address = server.address();
  assert.ok(typeof address === "object" && address !== null);
  const shop = sampleRun("bookshop-1", { dir: SHOP, worktree: SHOP, since: Date.now() - 40 * 60_000 });
  const found = `echo '{"running":true,"socket":"${COLLIE_SOCKET}"}'`;
  /** @param {string} body */
  const standIn = (body) => writeFile(join(BIN, "collie"), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  /** @param {object} line */
  const says = async (line) => {
    answer = `${JSON.stringify(line)}\n`;
    await standIn(found);
    await writeFile(PORT_FILE, JSON.stringify({ protocol: 1, port: address.port, token: "0".repeat(64) }));
  };
  /** @type {[string, string, string, () => Promise<unknown>, number, string[]?][]}  The second words are those in the narrow panel. */
  const cases = [
    ["06-not-installed", "it needs collie on this", "README", () => Promise.resolve(), 0],
    ["07-connecting", "Connecting to collie", "Loading", () => standIn("exec /bin/sleep 29"), 0],
    [
      "08-did-not-start",
      "cannot open the state folder",
      "folder",
      () => standIn(`echo '{"error":{"code":"error","message":"cannot open the state folder"}}' >&2; exit 1`),
      0,
    ],
    [
      "09-gone-without-data",
      "daemon is gone",
      "itself",
      () => standIn(`case "$*" in *daemon) ${found};; *) echo '{"error":{"code":"unavailable","message":"no daemon"}}' >&2; exit 1;; esac`),
      10_000,
    ],
    ["09-port-off-without-data", PORT_OFF, "config.toml", () => standIn(found), PORT_OFF_MS],
    [
      "10-older-collie",
      "This panel speaks protocol 1",
      "protocol",
      () => says({ id: null, error: { code: "protocol", message: "" }, protocol: 0 }),
      0,
    ],
    [
      "11-newer-collie",
      "Collie speaks protocol 2",
      "protocol",
      () => says({ id: null, error: { code: "protocol", message: "" }, protocol: 2 }),
      0,
    ],
    [
      "12-token-refused",
      "took neither token",
      "neither",
      () => says({ id: null, error: { code: "bad_token", message: "" }, protocol: 1 }),
      0,
    ],
    [
      "13-silent",
      "No word from collie",
      "No word from collie",
      () => says({ cursor: "c", reset: true, more: false, processes: [shop] }),
      22_000,
      ["RUNNING", "bookshop"],
    ],
  ];
  await rename(join(BIN, "collie"), REAL_COLLIE);
  try {
    await app("do", "layout.switch", "--name", "with-collie");
    for (const [name, words, narrow, prepare, wait, also = []] of cases) {
      await rm(PORT_FILE, { force: true });
      await prepare();
      await reloadMod();
      await pause(wait);
      if (name === "13-silent") {
        answer = "";
      }
      await bothThemes(name, words, { also });
      const startHasTimeLimit = name === "07-connecting";
      if (startHasTimeLimit) {
        await reloadMod();
      }
      await inDock(() => bothThemes(`${name}-368`, narrow));
      const isWholePanel = !startHasTimeLimit && name !== "13-silent";
      if (isWholePanel) {
        await inDock(() => bothThemes(`${name}-280`, narrow), 280);
      }
    }
    await rm(PORT_FILE, { force: true });
    await says({ cursor: "c", reset: true, more: false, processes: [shop] });
    await reloadMod();
    await pause(DRAWN_MS);
    await press("problems");
    await pause(KEY_MS);
    answers = { problems: { error: { code: "error", message: "cannot open the history" } } };
    await press("rescan");
    await bothThemes("14-problems-failed", "cannot open the history", { also: ["read before it failed"] });
    await press("problems");
    await inDock(async () => {
      await pause(KEY_MS);
      await press("problems");
      await bothThemes("14-problems-failed-368", "cannot open the history", { also: ["read before"] });
      await press("problems");
    });
    await invented(async (message, given, records = [], program = found) => {
      answers = { follow: { result: {} }, ...given };
      log = records;
      await says({ cursor: "c", reset: true, more: false, ...message });
      await standIn(program);
      await reloadMod();
      await pause(DRAWN_MS);
    });
  } finally {
    for (const socket of open) {
      socket.destroy();
    }
    server.close();
    await rename(REAL_COLLIE, join(BIN, "collie"));
  }
}

assert.match(ROOT, /^[\w./-]+$/, `The test folder ${ROOT} must be a plain path.`);
for (const socket of [HOLDER_SOCKET, COLLIE_SOCKET, SOCKET]) {
  const over = Buffer.byteLength(socket) - SOCKET_PATH_LIMIT;
  assert.ok(
    over <= 0,
    `${socket} is too long for a socket (${String(SOCKET_PATH_LIMIT)} bytes at most). Set COLLIE_E2E_ROOT to a folder that does not exist yet, with a path of at most ${String(ROOT.length - over)} characters.`,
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
await writeFile(join(USER_HOME, ".zshrc"), "PS1='%# '\nexport FROM_ZSHRC=given\n");
// A copy, so a build that replaces the binary does not change it under the test.
await cp(collie, join(BIN, "collie"));
// While macOS is short of memory, collie starts no run beside another one. This one says that it never is.
const sysctl = '#!/bin/sh\ncase "$*" in *vm_pressure_level) echo 1 ;; *) exec /usr/sbin/sysctl "$@" ;; esac\n';
await writeFile(join(BIN, "sysctl"), sysctl, { mode: 0o755 });
for (const { name, path } of programs) {
  assert.ok(path !== null, `${name} must be on PATH.`);
  await symlink(path, join(BIN, name));
}
const listed = Bun.spawnSync(["git", "-C", REPO, "ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "mods"]);
// The files a clone has: `herdr-app check` writes its own files into the folder it checks, and they are not installed.
const shipped = listed.stdout.toString().split("\0").slice(0, -1);
const folders = [...new Set(shipped.map((file) => dirname(file)))].filter((folder) => shipped.includes(`${folder}/mod.json`));
assert.deepEqual(
  folders.sort(),
  ["mods/collie", "mods/collie-run", "mods/collie-stop", "mods/collie-test"],
  "The README installs other folders.",
);
for (const file of shipped) {
  await mkdir(dirname(join(HOME, file)), { recursive: true });
  await cp(join(REPO, file), join(HOME, file));
}
const held = await readdir(HOME, { recursive: true, withFileTypes: true });
assert.deepEqual(
  held.flatMap((entry) => (entry.isFile() ? [relative(HOME, join(entry.parentPath, entry.name))] : [])).sort(),
  [...shipped].sort(),
  "The app home holds something other than the mods' own files.",
);

const before = await run(["herdr-app", "status"]);
assert.ok(
  before.code !== 0 && `${before.stdout}${before.stderr}`.includes(SOCKET),
  `Expected no window at ${SOCKET} yet, got:\n${before.stdout}${before.stderr}`,
);
for (const folder of folders) {
  await app("check", join(HOME, folder));
}
assert.ok(!existsSync(COLLIE_SOCKET), "The mod started collie while Herdr only checked it.");

// Herdr's welcome covers the window of a new home, and `overlay.close` leaves it up.
await writeFile(join(HOME, "shared.json"), JSON.stringify({ "frame.welcomed": "skipped" }));
if (!INSTALL_ONLY) {
  // Herdr's note about an update would lie over a corner of every picture.
  const version = await succeed([
    "plutil",
    "-extract",
    "CFBundleShortVersionString",
    "raw",
    "-o",
    "-",
    join(APP_BUNDLE, "Contents/Info.plist"),
  ]);
  await writeFile(join(HOME, "update-notes.json"), JSON.stringify({ last_run: version.trim(), presented: [] }));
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
  cwd: ROOT,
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
    await elsewhere();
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
if (existsSync(WAYS)) {
  await attempt("Stopping the core and collie of the other machine", async () => {
    // Herdr's core here would connect again, and so start the one there anew.
    await writeFile(CLOSED, "");
    await succeed(["env", ...Object.entries(THERE).map(([name, value]) => `${name}=${value}`), join(BIN, "hc"), "server", "stop"]);
    await until(
      "the processes of the other machine to end",
      async () => {
        if (existsSync(join(FAR_STATE, "collie.sock"))) {
          await run(["env", `COLLIE_STATE_DIR=${FAR_STATE}`, FAR_COLLIE, "daemon", "stop"]);
        }
        const { code, stdout, stderr } = await run(["lsof", "-w", "-t", "--", FAR_COLLIE]);
        return code === 1 && `${stdout}${stderr}` === "";
      },
      "",
    );
  });
}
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
