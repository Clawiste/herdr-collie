import assert from "node:assert/strict";
import { existsSync, watch } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { join } from "node:path";
import { startDaemon } from "../../mods/collie/flows/link.js";

// macOS allows a socket's path 103 bytes, which a checkout's path or TMPDIR can use up.
const SCRATCH = "/tmp";

/** The collie the tests run: `COLLIE_BIN`, else the one on PATH. It must be one with `events`. */
export async function testedCollie() {
  const found = Bun.env["COLLIE_BIN"] ?? Bun.which("collie");
  assert.ok(found !== null, "The tests need collie: put it on PATH, or set COLLIE_BIN to its full path.");
  const { exitCode } = Bun.spawnSync([found, "events", "--help"], { stdout: "ignore", stderr: "ignore" });
  assert.equal(exitCode, 0, `${found} has no \`collie events\`. Set COLLIE_BIN to a newer collie.`);
  return realpath(found);
}

/** @type {import("../../mods/collie/flows/host.js").FlowHost["connect"]} */
async function connectTo(port, held) {
  const socket = connect(port, "127.0.0.1");
  socket.setEncoding("latin1");
  await new Promise((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("error", reject);
  });
  socket.on("error", () => undefined);
  const chunks = socket.iterator({ destroyOnReturn: false });
  held.socket = {
    write: (text) =>
      new Promise((resolve, reject) => {
        socket.write(text, (error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        });
      }),
    read: async () => {
      /** @type {IteratorResult<string>} */
      const chunk = await chunks.next().catch(() => ({ done: true, value: undefined }));
      return chunk.done === true ? null : chunk.value;
    },
    close: () => {
      socket.destroy();
    },
  };
  return held.socket;
}

/**
 * A running daemon of the test's own, with an empty state folder and home.
 *
 * @param {string} name  Part of its folder's name.
 * @param {{ port?: boolean, machine?: string | null }} options  `port`: whether the daemon's port is on from the start. `machine`: under
 *   which name the panel is to know it, null for this computer.
 */
export async function scratchCollie(name, { port = false, machine = null } = {}) {
  const program = await testedCollie();
  const root = await mkdtemp(join(await realpath(SCRATCH), `herdr-collie-${name}-`));
  const state = join(root, "s");
  await mkdir(state);
  await mkdir(join(root, "bin"));
  await cp(program, join(root, "bin/collie"));
  const env = {
    HOME: root,
    PATH: `${join(root, "bin")}:/usr/bin:/bin`,
    COLLIE_STATE_DIR: state,
    SHELL: "/bin/bash",
  };
  // On macOS a login shell puts the system's folders before the test's.
  await writeFile(join(root, ".bash_profile"), `export PATH='${env.PATH}' FROM_SHELL=yes\n`);
  /** @param {boolean} on */
  const setPort = (on) => writeFile(join(state, "config.toml"), `[desktop]\nenabled = ${String(on)}\n`);
  if (port) {
    await setPort(true);
  }
  /** @type {import("../../mods/collie/flows/host.js").FlowHost} */
  const host = {
    exec: async (program, args, { cwd, timeout }) => {
      const child = Bun.spawn([program, ...args], {
        env,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        ...(cwd === undefined ? {} : { cwd }),
        ...(timeout === undefined ? {} : { timeout }),
      });
      const [stdout, stderr, code] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ]);
      return { kind: "exited", code, stdout, stderr };
    },
    connect: connectTo,
    readFile: (path) =>
      readFile(path, "utf8").then(
        (text) => ({ kind: "text", text }),
        () => ({ kind: "absent" }),
      ),
    watchFolder: (path) => {
      const ending = new AbortController();
      const changed = new Promise((/** @type {(paths: string[]) => void} */ resolve) => {
        const watcher = watch(path, { recursive: true, signal: ending.signal }, (_event, file) => {
          resolve([join(path, file ?? "")]);
          watcher.close();
        });
        ending.signal.addEventListener("abort", () => {
          resolve([]);
        });
      });
      return Object.assign(changed, {
        cancel: () => {
          ending.abort();
        },
      });
    },
    sleep: (ms) => Bun.sleep(ms),
    now: () => Date.now(),
    visible: () => true,
    wait: (promise) => promise,
    apart: (work) => work(host),
  };
  const scratch = {
    host,
    machine,
    state,
    setPort,
    /** @param {string[]} args */
    async collie(...args) {
      const outcome = await host.exec("collie", args, { on: null, cwd: root });
      assert.ok(outcome.kind === "exited" && outcome.code === 0, `collie ${args.join(" ")} failed: ${JSON.stringify(outcome)}`);
      return outcome.stdout;
    },
    /** Ends the daemon as a crash would. */
    async kill() {
      // On macOS it is in /usr/sbin, which is not on the test's PATH.
      const found = await host.exec(Bun.which("lsof") ?? "lsof", ["-t", join(state, "collie.sock")], { on: null });
      const pid = found.kind === "exited" ? Number(found.stdout.trim()) : NaN;
      assert.ok(Number.isInteger(pid) && pid > 1, `The daemon's process was not found: ${JSON.stringify(found)}`);
      await host.exec("/bin/kill", ["-KILL", String(pid)], { on: null });
    },
    async end() {
      if (existsSync(join(state, "collie.sock"))) {
        // Fails when the daemon was killed and left its socket behind.
        await host.exec("collie", ["daemon", "stop"], { on: null });
      }
      await rm(root, { recursive: true, force: true });
    },
  };
  try {
    const started = await startDaemon(host, machine);
    assert.ok(started.ok, `The daemon did not start: ${JSON.stringify(started)}`);
    assert.equal(started.value.folder, state, "collie uses another state folder than the test's own.");
  } catch (error) {
    await scratch.end();
    throw error;
  }
  return scratch;
}
