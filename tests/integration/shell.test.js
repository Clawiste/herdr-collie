import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { runTarget } from "../../mods/collie/flows/run.js";
import { process as row } from "../support/samples.js";

const SCRATCH = resolve(import.meta.dir, "../../.tmp");
const SLOW_MS = 60_000;
/** After the 10 s that a shell gets, on a busy computer. */
const STOPPED_MS = 25_000;
/** Which of the shells this computer has, with the file that a login and interactive one reads from an empty home. */
const SHELLS = [
  { name: "zsh", file: ".zshrc" },
  { name: "bash", file: ".bash_profile" },
  { name: "fish", file: ".config/fish/config.fish" },
].flatMap((shell) => {
  const path = Bun.which(shell.name);
  return path === null ? [] : [{ ...shell, path }];
});
/** `/bin/sh` is bash on macOS and dash on Debian and Ubuntu, and the script has to work in both. */
const WATCHERS = ["/bin/sh", "/bin/dash"].filter((path) => existsSync(path));
const CASES = SHELLS.flatMap((shell) => WATCHERS.map((watcher) => ({ ...shell, watcher, id: `${shell.name}-${basename(watcher)}` })));
/** A program in front of another one, which then has a session of its own, as collie's daemon and an ssh-agent have. */
const OWN_SESSION = "perl -MPOSIX -e 'setsid; exec @ARGV'";
const RUN = row("web-1");
const ANSWER = JSON.stringify(RUN);
/** @type {{ name: string, only: string[] }} */
const WEB = { name: "web", only: [] };
/** What tells one hanging program from all others on this computer. */
let marks = process.pid * 100;

/**
 * A home whose collie writes down how it was called.
 *
 * @param {string} name
 * @param {{ shell: string, watcher?: string, file?: string, startup?: string, collie?: string, installed?: boolean, state?: string,
 *   slowed?: readonly [string, string] }} options  `watcher`: what runs the script in place of `/bin/sh`. `startup`: what is in the shell's
 *   file. `collie`: what the program does once it wrote that down. `state`: Herdr's own COLLIE_STATE_DIR. `slowed`: a text of the
 *   script, and the same with a wait in it.
 */
async function home(
  name,
  { shell, watcher = "/bin/sh", file = ".bash_profile", startup = "", collie = `echo '${ANSWER}'`, installed = true, state, slowed },
) {
  const root = join(SCRATCH, `shell-${name}`);
  await rm(root, { recursive: true, force: true });
  await mkdir(join(root, "app"), { recursive: true });
  await mkdir(join(root, "bin"));
  await mkdir(join(root, ".config/fish"), { recursive: true });
  await writeFile(join(root, file), startup);
  if (installed) {
    const told = '"$PWD" "$FROM_SHELL" "$COLLIE_HOLDER" "$HC_SCOPE$HERDR_PANE_ID" "${COLLIE_STATE_DIR-not set}"';
    const noted = `{ printf '%s\\0' ${told} "$@"; echo; } >> '${root}/calls'`;
    await writeFile(join(root, "bin/collie"), `#!/bin/sh\n${noted}\n${collie}\n`, { mode: 0o755 });
  }
  if (watcher === "/bin/dash" && Bun.which("setsid") === null) {
    // Where sh is dash there is setsid, and dash gives no process group without a terminal.
    await writeFile(join(root, "bin/setsid"), `#!/bin/sh\nexec ${OWN_SESSION} "$@"\n`, { mode: 0o755 });
  }
  const folder = await realpath(join(root, "app"));
  /** @type {import("bun").Subprocess[]} */
  const started = [];
  /** @type {import("../../mods/collie/flows/host.js").FlowHost["exec"]} */
  const exec = async (program, args, { cwd = root }) => {
    const argv = [program, ...args].map((arg) => arg.replaceAll("/bin/sh", watcher));
    if (slowed !== undefined && program === "/bin/sh") {
      expect(argv[2]).toContain(slowed[0]);
      argv[2] = String(argv[2]).replace(slowed[0], () => slowed[1]);
    }
    const child = Bun.spawn(argv, {
      cwd,
      env: {
        HOME: root,
        PATH: `${root}/bin:/usr/bin:/bin`,
        SHELL: shell,
        HC_SCOPE: "herdr",
        HERDR_PANE_ID: "t1",
        ...(state === undefined ? {} : { COLLIE_STATE_DIR: state }),
      },
      stdin: "ignore",
      detached: true,
      stdout: "pipe",
      stderr: "pipe",
    });
    started.push(child);
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    return { kind: "exited", code, stdout, stderr };
  };
  return {
    started,
    run: (target = WEB) => runTarget({ exec }, null, { ...target, dir: folder }, false),
    folder,
    calls: async () => {
      const text = await readFile(join(root, "calls"), "utf8").catch(() => "");
      return text
        .split("\0\n")
        .filter((call) => call !== "")
        .map((call) => {
          const [cwd, fromShell, holder, dropped, state, ...args] = call.split("\0");
          return { cwd, fromShell, holder, dropped, state, args };
        });
    },
    end: () => rm(root, { recursive: true, force: true }),
  };
}

/** The ids of the programs whose command line has that text. @param {string} text */
function running(text) {
  return new TextDecoder()
    .decode(Bun.spawnSync(["ps", "-A", "-ww", "-o", "pid=,args="]).stdout)
    .split("\n")
    .filter((line) => line.includes(text))
    .map((line) => parseInt(line, 10));
}

/** Lines that hang, and a look whether anything of them still runs. */
function hanging() {
  marks += 1;
  const sleep = `sleep 9${String(marks)}`;
  return {
    line: `${sleep} & ${sleep}`,
    sleep,
    left: () => running(sleep).length,
    end: () => {
      for (const pid of running(sleep)) {
        process.kill(pid, "SIGKILL");
      }
    },
  };
}

/** @param {() => boolean} look @param {number} within */
async function until(look, within = STOPPED_MS) {
  const deadline = Date.now() + within;
  while (!look()) {
    expect(Date.now()).toBeLessThan(deadline);
    await Bun.sleep(50);
  }
}

test("this computer has at least one shell to test", () => {
  expect(SHELLS).not.toEqual([]);
});

for (const { name, file, path, watcher, id } of CASES) {
  /** @param {string} variable @param {string} value */
  const exported = (variable, value) => (name === "fish" ? `set -gx ${variable} ${value}` : `export ${variable}=${value}`);

  test.concurrent(
    `${id}: collie gets the variables of the shell's files, the target's folder and each argument whole`,
    async () => {
      const startup = [
        "echo welcome",
        'echo \'{"id":"no","target":"noise"}\'',
        'echo \'{"error":{"code":"held","message":"noise"}}\' >&2',
        exported("FROM_SHELL", "yes"),
        exported("COLLIE_HOLDER", "somebody"),
        exported("HC_SCOPE", "again"),
        exported("HERDR_PANE_ID", "t9"),
        "cd /",
        "printf 'no line end'",
        "printf 'no line end' >&2",
      ].join("\n");
      const collie = `echo '{"warning":"the daemon runs an older build than this collie"}' >&2; echo '${ANSWER}'`;
      const scratch = await home(`${id}-ok`, { shell: path, watcher, file, startup, collie });
      const odd = `-a 'b' "c" $(touch x) \`id\` ; é\\`;
      expect(await scratch.run({ name: odd, only: ["", odd, "*"] })).toEqual({
        ran: { kind: "started", run: RUN },
        outdated: true,
      });
      expect(await scratch.calls()).toEqual([
        {
          cwd: scratch.folder,
          fromShell: "yes",
          holder: "herdr-collie",
          dropped: "",
          state: "not set",
          args: ["--json", "run", odd, "--only=", `--only=${odd}`, "--only=*"],
        },
      ]);
      await scratch.end();
    },
    SLOW_MS,
  );

  test.concurrent(
    `${id}: collie asks the daemon that Herdr's own variables name, whatever the shell's files say`,
    async () => {
      const startup = `${exported("COLLIE_STATE_DIR", "/of/the/shell")}\n${exported("FROM_SHELL", "yes")}`;
      for (const state of ["/of/my herdr", "", undefined]) {
        const scratch = await home(`${id}-state`, { shell: path, watcher, file, startup, ...(state === undefined ? {} : { state }) });
        await scratch.run();
        expect(await scratch.calls()).toMatchObject([{ fromShell: "yes", state: state ?? "not set" }]);
        await scratch.end();
      }
    },
    SLOW_MS,
  );

  test.concurrent(
    `${id}: a refusal of collie is told as before, and a missing collie is not a missing shell`,
    async () => {
      const collie = 'echo \'{"error":{"code":"held","message":"web is held by you"}}\' >&2; exit 1';
      const held = await home(`${id}-held`, { shell: path, watcher, file, collie });
      expect(await held.run()).toEqual({ ran: { kind: "held", refusal: "web is held by you" }, outdated: false });
      expect(await held.calls()).toHaveLength(1);
      const missing = await home(`${id}-none`, { shell: path, watcher, file, installed: false });
      expect(await missing.run()).toEqual({ ran: { kind: "failed", text: "collie is not installed" }, outdated: false });
      await Promise.all([held.end(), missing.end()]);
    },
    SLOW_MS,
  );

  test.concurrent(
    `${id}: a shell that ends or hangs in its files is given up, and the target is started once without them`,
    async () => {
      const { line, left } = hanging();
      const ends = await home(`${id}-ends`, { shell: path, watcher, file, startup: "exec true" });
      const hangs = await home(`${id}-hangs`, { shell: path, watcher, file, startup: `${exported("FROM_SHELL", "yes")}\n${line}` });
      const [ended, late] = await Promise.all([ends.run(), hangs.run()]);
      expect(ended.ran).toEqual({ kind: "started", run: RUN, without: { shell: name, why: "ended" } });
      expect(late.ran).toEqual({ kind: "started", run: RUN, without: { shell: name, why: "late" } });
      expect(left()).toBe(0);
      for (const scratch of [ends, hangs]) {
        expect(await scratch.calls()).toMatchObject([{ cwd: scratch.folder, fromShell: "", holder: "herdr-collie", dropped: "" }]);
        await scratch.end();
      }
    },
    SLOW_MS,
  );

  test.concurrent(
    `${id}: a shell whose time is over runs no further line, however long its end takes`,
    async () => {
      const { line, sleep, left } = hanging();
      const startup = [exported("FROM_SHELL", "yes"), `${OWN_SESSION} ${sleep} &`, line, "echo further >>~/further"].join("\n");
      const kill = 'kill -s KILL -- "$2" "-$2"';
      const scratch = await home(`${id}-further`, { shell: path, watcher, file, startup, slowed: [kill, `sleep 2\n  ${kill}`] });
      expect((await scratch.run()).ran).toEqual({ kind: "started", run: RUN, without: { shell: name, why: "late" } });
      expect(left()).toBe(0);
      expect(existsSync(join(scratch.folder, "../further"))).toBe(false);
      expect(await scratch.calls()).toMatchObject([{ cwd: scratch.folder, fromShell: "", holder: "herdr-collie", dropped: "" }]);
      await scratch.end();
    },
    SLOW_MS,
  );

  test.concurrent(
    `${id}: a collie that takes longer than the shell may is waited for, asked once, and keeps what it started`,
    async () => {
      const daemon = hanging();
      const collie = `${OWN_SESSION} ${daemon.sleep} >/dev/null 2>&1 & sleep 12; echo '${ANSWER}'`;
      const scratch = await home(`${id}-slow`, { shell: path, watcher, file, collie });
      expect((await scratch.run()).ran).toEqual({ kind: "started", run: RUN });
      expect(await scratch.calls()).toHaveLength(1);
      expect(daemon.left()).toBe(1);
      daemon.end();
      await scratch.end();
    },
    SLOW_MS,
  );

  test.concurrent(
    `${id}: when the call is ended after collie started, collie ends and the daemon that it started stays`,
    async () => {
      for (const signal of /** @type {const} */ (["SIGTERM", "SIGHUP"])) {
        const [daemon, asked] = [hanging(), hanging()];
        const collie = `${OWN_SESSION} ${daemon.sleep} >/dev/null 2>&1 &\nexec ${asked.sleep}`;
        const scratch = await home(`${id}-ended`, { shell: path, watcher, file, collie });
        void scratch.run();
        await until(() => daemon.left() === 1 && asked.left() === 1);
        process.kill(-Number(scratch.started.at(-1)?.pid), signal);
        await until(() => asked.left() === 0, 5000);
        await Bun.sleep(500);
        expect(daemon.left()).toBe(1);
        daemon.end();
        await scratch.end();
      }
    },
    SLOW_MS,
  );

  test.concurrent(
    `${id}: when the call is ended while the shell hangs, nothing of it stays and nothing starts`,
    async () => {
      // A call that is asked to end cleans up at once; of one that is killed, the time limit does it.
      for (const { signal, within } of /** @type {const} */ ([
        { signal: "SIGTERM", within: 5000 },
        { signal: "SIGKILL", within: STOPPED_MS },
      ])) {
        const { line, left } = hanging();
        const scratch = await home(`${id}-cut`, { shell: path, watcher, file, startup: line });
        void scratch.run();
        await until(() => left() > 0);
        process.kill(-Number(scratch.started.at(-1)?.pid), signal);
        await until(() => left() === 0, within);
        expect(await scratch.calls()).toEqual([]);
        await scratch.end();
      }
    },
    SLOW_MS,
  );
}

/** @type {[string, readonly [string, string]][]} */
const SLOWED = [
  ["before the time limit runs", ["&\njob=$!\n", "&\njob=$!\nsleep 1\n"]],
  ["before the script waits", ["while wait", "sleep 1\nwhile wait"]],
  [
    "before the time limit has a session of its own",
    ['$own /bin/sh -c "$stop"', `/bin/sh -c 'sleep 1; exec "$@"' sh $own /bin/sh -c "$stop"`],
  ],
  [
    "just as the time limit stops it",
    ['kill -s USR1 "$watcher" 2>/dev/null || exit', '(kill -s STOP "$$"; sleep 1; kill -s USR1 "$watcher") 2>/dev/null || exit'],
  ],
];

for (const { path, file, watcher, id } of CASES.slice(0, WATCHERS.length)) {
  test.concurrent.each(SLOWED)(
    `${id}: a shell that is ready %s is not ended`,
    async (when, slowed) => {
      const [from, to] = slowed.map((text) => text.replaceAll("/bin/sh", watcher));
      const scratch = await home(`${id}-${String(when.length)}`, {
        shell: path,
        watcher,
        file,
        collie: `sleep 13; echo '${ANSWER}'`,
        slowed: [String(from), String(to)],
      });
      expect((await scratch.run()).ran).toEqual({ kind: "started", run: RUN });
      expect(await scratch.calls()).toHaveLength(1);
      await scratch.end();
    },
    SLOW_MS,
  );

  test.concurrent(
    `${id}: a shell that spins in its files is ended`,
    async () => {
      const scratch = await home(`${id}-spins`, { shell: path, watcher, file, startup: "while :; do :; done" });
      expect((await scratch.run()).ran).toMatchObject({ kind: "started", without: { why: "late" } });
      expect(running(scratch.folder)).toEqual([]);
      expect(await scratch.calls()).toHaveLength(1);
      await scratch.end();
    },
    SLOW_MS,
  );
}

test.each(["/bin/sh", "/no/such/shell", ""])("with %p as the shell, the target starts without it", async (shell) => {
  const scratch = await home("other", { shell, startup: "export FROM_SHELL=yes" });
  expect((await scratch.run()).ran).toEqual({ kind: "started", run: RUN });
  expect(await scratch.calls()).toMatchObject([{ cwd: scratch.folder, fromShell: "", holder: "herdr-collie" }]);
  await scratch.end();
});
