import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { cp, mkdir, realpath, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { startDaemon } from "../../mods/collie/flows/link.js";

const REPO = resolve(import.meta.dir, "../..");
const SCRATCH = join(REPO, ".tmp");

/** The collie the tests run: `COLLIE_BIN`, else the one on PATH. It must be one with `events`. */
export async function testedCollie() {
  const found = Bun.env["COLLIE_BIN"] ?? Bun.which("collie");
  assert.ok(found !== null, "The tests need collie: put it on PATH, or set COLLIE_BIN to its full path.");
  const { exitCode } = Bun.spawnSync([found, "events", "--help"], { stdout: "ignore", stderr: "ignore" });
  assert.equal(exitCode, 0, `${found} has no \`collie events\`. Set COLLIE_BIN to a newer collie.`);
  return realpath(found);
}

/**
 * A running daemon of the test's own, with an empty state folder and home.
 *
 * @param {string} name  Short: the socket's path must fit in 103 bytes.
 */
export async function scratchCollie(name) {
  const root = join(SCRATCH, name);
  const state = join(root, "s");
  await rm(root, { recursive: true, force: true });
  await mkdir(state, { recursive: true });
  await mkdir(join(root, "bin"));
  await cp(await testedCollie(), join(root, "bin/collie"));
  const env = {
    HOME: root,
    PATH: `${join(root, "bin")}:/usr/bin:/bin`,
    COLLIE_STATE_DIR: state,
  };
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
  };
  const scratch = {
    host,
    state,
    async end() {
      if (existsSync(join(state, "collie.sock"))) {
        await host.exec("collie", ["daemon", "stop"], { on: null });
      }
      await rm(root, { recursive: true, force: true });
    },
  };
  try {
    assert.deepEqual(await startDaemon(host, null), { ok: true, value: state }, "collie uses another state folder than the test's own.");
  } catch (error) {
    await scratch.end();
    throw error;
  }
  return scratch;
}
