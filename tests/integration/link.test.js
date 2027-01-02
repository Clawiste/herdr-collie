import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { valueOf } from "../../mods/collie/core/loaded.js";
import { LogRows } from "../../mods/collie/core/log-rows.js";
import { comparison } from "../../mods/collie/core/problems.js";
import { SharedLink, startDaemon } from "../../mods/collie/flows/link.js";
import { runTarget } from "../../mods/collie/flows/run.js";
import { openTcpLink } from "../../mods/collie/flows/tcp-link.js";
import { testsKey } from "../../mods/collie/flows/test-reads.js";
import { MIXED_TESTS, fakeCargo } from "../support/cargo.js";
import { scratchCollie } from "../support/collie.js";
import { drawPanel, knowing } from "../support/panel.js";
import { IOS, IPHONE, fakeXcode } from "../support/xcode.js";

const SLOW_MS = 120_000;
const DEADLINE_MS = 60_000;

/** @typedef {Awaited<ReturnType<typeof scratchCollie>>} Scratch */

/**
 * @param {string} what
 * @param {() => boolean} look
 */
async function until(what, look) {
  const deadline = Date.now() + DEADLINE_MS;
  while (!look()) {
    if (Date.now() >= deadline) {
      throw new Error(`Timed out waiting for ${what}.`);
    }
    await Bun.sleep(20);
  }
}

/** @type {(() => void)[]} */
let endings = [];
beforeEach(() => {
  endings = [];
});
afterEach(() => {
  for (const end of endings) {
    end();
  }
});

/**
 * One panel on a scratch collie.
 *
 * @param {Scratch} collie
 * @param {string[]} logs
 * @param {() => void} wake
 */
function panel(collie, logs = [], wake = () => undefined) {
  let connections = 0;
  /** @type {string[]} */
  const ran = [];
  const link = new SharedLink(collie.machine);
  const subscription = link.subscribe({ logs, wake });
  /** @type {import("../../mods/collie/flows/host.js").FlowHost} */
  const host = {
    ...collie.host,
    connect: (port, held) => {
      connections += 1;
      return collie.host.connect(port, held);
    },
    exec: (program, args, options) => {
      ran.push(args.at(-1) ?? "");
      return collie.host.exec(program, args, options);
    },
  };
  void subscription.takeRun()?.(host);
  endings.push(() => {
    subscription.end();
  });
  return {
    link,
    ran,
    subscription,
    follow: subscription.follow,
    connections: () => connections,
    /** @type {(kind: import("../../mods/collie/flows/link.js").Connection["kind"]) => Promise<void>} */
    becomes: async (kind) => {
      await until(`the connection to be ${kind}, it is ${JSON.stringify(link.connection)}`, () => link.connection.kind === kind);
    },
  };
}

/**
 * @param {string} name
 * @param {{ port?: boolean, machine?: string | null }} options
 * @param {(collie: Scratch) => Promise<void>} work
 */
function onCollie(name, options, work) {
  return async () => {
    const collie = await scratchCollie(name, options);
    try {
      await work(collie);
    } finally {
      await collie.end();
    }
  };
}

/**
 * What the panel does the same, whichever way it reaches collie: over the port here, by collie's program on another machine.
 *
 * @param {string} title
 * @param {string} name
 * @param {(collie: Scratch) => Promise<void>} work
 */
function both(title, name, work) {
  test(`${title}, on this computer`, onCollie(name, { port: true }, work), SLOW_MS);
  test(`${title}, on another machine`, onCollie(`${name}-r`, { machine: "far" }, work), SLOW_MS);
}

/** @param {LogRows | null} rows */
function textsOf(rows) {
  return Array.from({ length: rows?.count ?? 0 }, (_, index) => rows?.at(index)).flatMap((row) => (row?.kind === "text" ? [row] : []));
}

test(
  "the panel leaves a running daemon alone, and learns its state folder",
  onCollie("link", {}, async (collie) => {
    const { ino } = await stat(join(collie.state, "collie.sock"));
    expect(await startDaemon(collie.host, null)).toEqual({ ok: true, value: { folder: collie.state, outdated: false } });
    expect((await stat(join(collie.state, "collie.sock"))).ino).toBe(ino);
  }),
  SLOW_MS,
);

test(
  "a killed daemon and a stopped one are both said, never restarted, and the panel is back once a new one runs",
  onCollie("gone", { port: true }, async (collie) => {
    const { link, ran, becomes } = panel(collie);
    await becomes("live");
    const { known } = link;
    await collie.kill();
    await becomes("gone");
    expect(link.known?.at).toBeGreaterThanOrEqual(Number(known?.at));
    expect(ran).toEqual(["daemon", "events"]);

    await collie.collie("daemon");
    await becomes("live");
    await collie.collie("daemon", "stop");
    await becomes("gone");
    expect(ran.filter((verb) => verb === "daemon")).toEqual(["daemon"]);
  }),
  SLOW_MS,
);

test(
  "with the port off the panel says so, and connects by itself once the config is saved; turned off again, it says so again",
  onCollie("off", {}, async (collie) => {
    const { becomes } = panel(collie);
    await becomes("port-off");
    await collie.setPort(true);
    await becomes("live");
    await collie.setPort(false);
    await becomes("port-off");
  }),
  SLOW_MS,
);

test(
  "collie refuses a wrong token, and the panel is back once the file is right",
  onCollie("token", { port: true }, async (collie) => {
    const file = join(collie.state, "desktop.json");
    await until("the port", () => Bun.file(file).size > 0);
    const right = await readFile(file, "utf8");
    await writeFile(file, right.replace(/"token":\s*"[^"]*"/, `"token":"${"0".repeat(64)}"`));
    const { becomes, connections } = panel(collie);
    await becomes("refused-token");
    expect(connections()).toBe(2);
    await writeFile(file, right);
    await becomes("live");
  }),
  SLOW_MS,
);

test(
  "a collie that speaks another protocol says which",
  onCollie("proto", { port: true }, async (collie) => {
    // Collie's own refusal, with the number of a later release.
    const server = createServer((socket) => {
      socket.once("data", () => {
        socket.end('{"id":null,"error":{"code":"protocol","message":"this daemon speaks protocol 2"},"protocol":2}\n');
      });
    });
    await new Promise((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        resolve(undefined);
      });
    });
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    const file = join(collie.state, "desktop.json");
    await until("the port", () => Bun.file(file).size > 0);
    await writeFile(file, JSON.stringify({ protocol: 2, port, token: "0".repeat(64) }));
    try {
      const { link, becomes } = panel(collie);
      await becomes("wrong-protocol");
      expect(link.connection).toEqual({ kind: "wrong-protocol", daemon: 2 });
    } finally {
      server.close();
    }
  }),
  SLOW_MS,
);

both("every line of a flood arrives, in order, with its accents, while the panel draws it", "flood", async (collie) => {
  const lines = 20_000;
  const script = `i=0; while [ $i -lt ${String(lines)} ]; do j=0; while [ $j -lt 500 ]; do echo "$i \u017elu\u0165ou\u010dk\u00fd \u72ac \u{1f415}"; i=$((i+1)); j=$((j+1)); done; sleep 0.1; done; sleep 60`;
  /** @type {(() => void) | null} */
  let draw = null;
  const { link, follow, becomes, connections } = panel(collie, [], () => draw?.());
  await becomes("live");
  /** @type {unknown} */
  const started = JSON.parse(await collie.collie("--json", "exec", "--name", "flood", "--", "/bin/sh", "-c", script));
  expect(started).toBeObject();
  await until("the run", () => link.known?.snapshot.processes.size === 1);
  const [run = ""] = link.known?.snapshot.processes.keys() ?? [];
  const state = knowing([]).state;
  const all = { ...state.view, columns: [] };
  const some = { ...state.view, filter: "7 \u017dLU\u0164OU\u010cK\u00dd \u72ac", search: "77" };
  /** @type {LogRows | null} */
  let whole = null;
  /** @type {LogRows | null} */
  let narrowed = null;
  let drawings = 0;
  draw = () => {
    const log = link.log(run);
    if (log === null) {
      return;
    }
    if (whole?.log !== log || narrowed === null) {
      whole = new LogRows(log, 120, all, null);
      narrowed = new LogRows(log, 120, some, null);
    }
    whole.update(all);
    narrowed.update(some);
    drawPanel({ ...knowing([...(link.known?.snapshot.processes.values() ?? [])]), log: narrowed });
    drawings += 1;
  };
  follow([run]);
  await until(`${String(lines)} lines, there are ${String(link.log(run)?.added)}`, () => {
    const newest = link.log(run)?.records().at(-1)?.line ?? "";
    return newest.startsWith(`${String(lines - 1)} `);
  });
  const log = link.log(run);
  const records = log?.records().map(({ line }) => line) ?? [];
  expect(records.length).toBe(5000);
  expect(records).toEqual(
    Array.from({ length: 5000 }, (_, index) => `${String(lines - 5000 + index)} \u017elu\u0165ou\u010dk\u00fd \u72ac \u{1f415}`),
  );
  expect(log?.added).toBe(lines);
  expect(connections()).toBe(collie.machine === null ? 1 : 0);
  expect(drawings).toBeGreaterThan(2);
  draw();
  expect(textsOf(whole).map(({ text }) => text)).toEqual(records);
  const kept = textsOf(narrowed);
  expect(kept.length).toBe(500);
  expect(kept.map(({ text }) => text)).toEqual(records.filter((line) => line.includes("7 \u017e")));
  expect(kept.filter(({ hit }) => hit).map(({ text }) => text)).toEqual(
    records.filter((line) => line.includes("7 \u017e") && line.includes("77")),
  );
});

both("a followed run keeps its lines when collie's daemon starts anew, and none comes twice", "again", async (collie) => {
  const script = `i=0; while [ $i -lt 30 ]; do echo "line $i"; i=$((i+1)); done; sleep 60`;
  await collie.collie("--json", "exec", "--name", "lines", "--", "/bin/sh", "-c", script);
  const { link, follow, becomes } = panel(collie);
  await becomes("live");
  await until("the run", () => link.known?.snapshot.processes.size === 1);
  const [run = ""] = link.known?.snapshot.processes.keys() ?? [];
  follow([run]);
  const lines = () => (link.log(run)?.records() ?? []).map(({ line }) => line).filter((line) => line.startsWith("line "));
  const all = Array.from({ length: 30 }, (_, index) => `line ${String(index)}`);
  await until("the run's lines", () => lines().length === all.length);
  expect(lines()).toEqual(all);

  await collie.collie("daemon", "stop");
  await becomes("gone");
  const stopped = Date.now();
  await collie.collie("daemon");
  await becomes("live");
  await until("a whole answer of the new daemon", () => link.completeAt >= stopped);
  await Bun.sleep(2000);
  expect(lines()).toEqual(all);
});

test(
  "an answer longer than one line is joined, and a refused request leaves the connection up",
  onCollie("parts", { port: true }, async (collie) => {
    const script = `i=0; while [ $i -lt 3000 ]; do echo "$i ${"x".repeat(200)}"; i=$((i+1)); done; sleep 60`;
    await collie.collie("--json", "exec", "--name", "long", "--", "/bin/sh", "-c", script);
    const { link: shared, becomes } = panel(collie);
    await becomes("live");
    await until("the run", () => shared.known?.snapshot.processes.size === 1);
    const [run = ""] = shared.known?.snapshot.processes.keys() ?? [];
    await Bun.sleep(2000);
    /** @type {unknown} */
    const written = JSON.parse(await readFile(join(collie.state, "desktop.json"), "utf8"));
    const endpoint = /** @type {{ port: number, token: string }} */ (written);
    const opened = await openTcpLink(collie.host, endpoint, { since: null, logs: [], tail: 1 }, { socket: null });
    if (!opened.ok) {
      throw new Error(opened.error);
    }
    const link = opened.value;
    let open = true;
    const reading = (async () => {
      while (open) {
        open = (await link.next(collie.host)).kind !== "closed";
      }
    })();
    expect(await link.request("no.such.method", {})).toMatchObject({ ok: false });
    const answer = await link.request("logs", { process: run, tail: 3000 });
    expect(answer.ok).toBe(true);
    expect(JSON.stringify(answer).length).toBeGreaterThan(512 * 1024);
    expect(open).toBe(true);
    link.close();
    await reading;
  }),
  SLOW_MS,
);

test(
  "on another machine a killed daemon is said and not restarted, and no line is lost once a new one runs",
  onCollie("gone-r", { machine: "far" }, async (collie) => {
    const { link, ran, follow, becomes } = panel(collie);
    await becomes("live");
    await collie.collie("--json", "exec", "--name", "lines", "--", "/bin/sh", "-c", "echo one; sleep 60");
    await until("the run", () => link.known?.snapshot.processes.size === 1);
    const [run = ""] = link.known?.snapshot.processes.keys() ?? [];
    follow([run]);
    const lines = () => (link.log(run)?.records() ?? []).map(({ line }) => line).filter((line) => line === "one");
    await until("the line", () => lines().length === 1);
    await collie.kill();
    await becomes("gone");
    expect(link.known).not.toBeNull();
    await collie.collie("daemon");
    await becomes("live");
    expect(lines()).toEqual(["one"]);
    expect(ran.filter((verb) => verb === "daemon")).toEqual(["daemon"]);
  }),
  SLOW_MS,
);

test(
  "on a quiet machine the log of a run that ended comes at once, not with the next heartbeat",
  onCollie("quiet-r", { machine: "far" }, async (collie) => {
    const { link, follow, becomes } = panel(collie);
    await becomes("live");
    await collie.collie("--json", "exec", "--name", "done", "--", "/bin/sh", "-c", "echo it ended");
    await until("its end", () => [...(link.known?.snapshot.processes.values() ?? [])].some(({ ended_at }) => ended_at !== null));
    const [run = ""] = link.known?.snapshot.processes.keys() ?? [];
    await Bun.sleep(2000);
    const chosen = Date.now();
    follow([run]);
    await until(
      "its log",
      () =>
        link
          .log(run)
          ?.records()
          .some(({ line }) => line === "it ended") === true,
    );
    expect(Date.now() - chosen).toBeLessThan(3000);
  }),
  SLOW_MS,
);

const TASKS = `[tasks.web]
cmd = "echo up; sleep 60"

[tasks.once]
cmd = "exit 3"
`;

/** A panel on a folder with targets. @param {Scratch} collie @param {string} toml */
async function project(collie, toml) {
  const folder = join(collie.state, "../app");
  await mkdir(folder);
  await writeFile(join(folder, "collie.toml"), toml);
  // Without one, collie goes up and also lists the scripts of a package.json that lies in /tmp.
  await writeFile(join(folder, "package.json"), "{}");
  const { link, subscription, becomes } = panel(collie);
  await becomes("live");
  await until("a whole answer", () => link.known !== null);
  const reads = () => link.reads(folder);
  return {
    folder,
    link,
    reads,
    subscription,
    showTests: subscription.showTests,
    live: () => [...(link.known?.snapshot.processes.values() ?? [])].filter(({ ended_at }) => ended_at === null),
    /** @param {import("../../mods/collie/flows/reads.js").Read} name */
    read: async (name) => {
      subscription.want(folder, [name], Date.now(), "panel");
      await until(name, () => ["ready", "failed"].includes(reads()[name].kind));
    },
    /** @type {(method: string, params: Record<string, unknown>) => Promise<import("../../mods/collie/core/result.js").Result<unknown, import("../../mods/collie/core/protocol.js").CollieError>>} */
    ask: (method, params) =>
      new Promise((resolve) => {
        subscription.ask(method, params, resolve);
      }),
  };
}

both("a target runs, runs again and stops, and is then in the history", "run", async (collie) => {
  const { folder, reads, live, read, ask } = await project(collie, TASKS);
  await read("targets");
  expect(reads().targets).toMatchObject({ kind: "ready", value: [{ name: "once" }, { name: "web" }] });

  const web = { name: "web", dir: folder, only: [] };
  const first = await runTarget(collie.host, collie.machine, web, false);
  expect(first).toMatchObject({ ran: { kind: "started", run: { target: "web", holder: "herdr-collie" } }, outdated: false });
  await until("the run", () => live().length === 1);
  const again = await runTarget(collie.host, collie.machine, web, false);
  expect(again.ran.kind).toBe("started");
  expect(again.ran).not.toEqual(first.ran);
  await until("the second run alone", () => live().length === 1 && live()[0]?.id !== idOf(first));

  expect(await ask("stop", { target: idOf(again), cwd: folder })).toMatchObject({ ok: true });
  await until("the end of the run", () => live().length === 0);
  expect(await ask("stop", { target: "no-such-run", cwd: folder })).toMatchObject({ ok: false });
  const none = await runTarget(collie.host, collie.machine, { name: "gone", dir: folder, only: [] }, false);
  expect(none.ran.kind === "failed" && none.ran.text).toStartWith("no target gone in ");

  await runTarget(collie.host, collie.machine, { name: "once", dir: folder, only: [] }, false);
  await collie.host.exec("collie", ["wait", "--until", "exited", "once"], { on: null, cwd: folder });
  await read("history");
  const { history } = reads();
  const ended = history.kind === "ready" ? history.value : [];
  expect(ended.map(({ target, state, code }) => [target, state, code ?? null])).toContainEqual(["once", "crashed", 3]);
  expect(ended.map(({ id }) => id)).toContain(idOf(again));
});

both("the stop of a run reads the targets again", "stop", async (collie) => {
  const { folder, reads, live, read, ask } = await project(collie, TASKS);
  /** @param {string} added */
  const shows = (added) => {
    const { targets } = reads();
    return targets.kind === "ready" && targets.value.some(({ name }) => name === added);
  };
  await read("targets");
  await writeFile(join(folder, "collie.toml"), `${TASKS}\n[tasks.first]\ncmd = "true"\n`);
  const web = await runTarget(collie.host, collie.machine, { name: "web", dir: folder, only: [] }, false);
  await until("the targets after the start", () => live().length === 1 && shows("first"));
  await writeFile(join(folder, "collie.toml"), `${TASKS}\n[tasks.second]\ncmd = "true"\n`);
  expect(await ask("stop", { target: idOf(web), cwd: folder })).toMatchObject({ ok: true });
  await until("the targets after the stop", () => shows("second"));
});

both("a run has the variables of the person's shell, and its name reaches collie as it is", "vars", async (collie) => {
  const name = `it's "$(x)" now`;
  const { folder, link, subscription } = await project(
    collie,
    `[tasks.${JSON.stringify(name)}]\ncmd = "echo from the shell: $FROM_SHELL"\n`,
  );
  const run = idOf(await runTarget(collie.host, collie.machine, { name, dir: folder, only: [] }, false));
  subscription.follow([run]);
  const lines = () => (link.log(run)?.records() ?? []).map(({ line }) => line);
  await until("its line", () => lines().some((line) => line.startsWith("from the shell")));
  expect(lines()).toContain("from the shell: yes");
});

/** @param {Awaited<ReturnType<typeof runTarget>>} outcome */
function idOf({ ran }) {
  return String(ran.kind === "started" ? ran.run?.id : null);
}

both(
  "tests are counted while they run and read once they ended, and a rerun of the failed one updates only that one",
  "tests",
  async (collie) => {
    const { folder, link, showTests, ask } = await project(collie, "");
    await fakeCargo(join(collie.state, "../bin"), folder, { tests: MIXED_TESTS });
    const target = { name: "cargo test", dir: folder };
    const all = /** @type {const} */ ({ kind: "target", ...target });
    /** @param {import("../../mods/collie/flows/test-reads.js").TestsOf} of */
    const read = (of) => {
      const loaded = link.tests.get(testsKey(of));
      return loaded?.kind === "ready" ? loaded.value : undefined;
    };
    const statuses = () => read(all)?.tests.map(({ id, status }) => [id, status]);
    showTests([all], Date.now());
    await until("the answer that there is no result", () => read(all) === null);

    await writeFile(join(folder, "paused"), "");
    const started = await runTarget(collie.host, collie.machine, { ...target, only: [] }, false);
    const id = idOf(started);
    const run = () => link.known?.snapshot.processes.get(id);
    await until("the live counts", () => run()?.tests?.passed === 3);
    expect(run()).toMatchObject({ kind: "test", ended_at: null, tests: { passed: 3, failed: 1, skipped: 1 } });
    expect(read(all)).toBeNull();
    await rm(join(folder, "paused"));
    await until("the results", () => (read(all)?.tests.length ?? 0) > 0);
    expect(run()).toMatchObject({ state: "crashed", code: 101 });
    const one = /** @type {const} */ ({ kind: "run", id });
    showTests([all, one], Date.now());
    await until("the run's own results", () => read(one) !== undefined);
    expect(statuses()).toEqual([
      ["cart::adds", "passed"],
      ["cart::sum::converts", "skipped"],
      ["cart::sum::rounds", "failed"],
      ["ko\u0161\u00edk::p\u0159id\u00e1_\u72ac", "passed"],
      ["stock::counts", "passed"],
    ]);
    const failed = read(one)?.tests.find(({ status }) => status === "failed");
    expect(failed).toMatchObject({
      path: ["cart", "sum", "rounds"],
      failure: { file: "src/cart.rs", line: 41, message: "assertion failed: the sum is not rounded" },
    });
    const from = await ask("logs", { since: failed?.failure?.cursor });
    const { records } = /** @type {{ records: { line: string }[] }} */ (from.ok ? from.value : { records: [] });
    expect(records[0]?.line).toStartWith("thread 'cart::sum::rounds' panicked at src/cart.rs:41:9:");

    await runTarget(collie.host, collie.machine, { ...target, only: ["cart::sum::rounds"] }, false);
    await until("the rerun's result", () => statuses()?.[2]?.[1] === "passed");
    expect(statuses()).toHaveLength(5);
    expect(read(one)?.tests.filter(({ status }) => status === "failed")).toHaveLength(1);
  },
);

both("collie keeps a target that another holds, until it is told to take it over", "take", async (collie) => {
  const { folder, live } = await project(collie, TASKS);
  const web = { name: "web", dir: folder, only: [] };
  await collie.host.exec("env", ["COLLIE_HOLDER=claude:12", "collie", "--json", "run", "web"], { on: null, cwd: folder });
  await until("the other's run", () => live().length === 1);
  const [theirs] = live();
  expect(theirs?.holder).toBe("claude:12");

  const refused = await runTarget(collie.host, collie.machine, web, false);
  expect(refused.ran.kind === "held" && refused.ran.refusal).toContain("claude:12");
  expect(live().map(({ id }) => id)).toEqual([String(theirs?.id)]);

  const taken = await runTarget(collie.host, collie.machine, web, true);
  expect(taken.ran).toMatchObject({ kind: "started", run: { holder: "herdr-collie" } });
  await until("the panel's run alone", () => live().length === 1 && live()[0]?.holder === "herdr-collie");
});

both("an agent's dibs are renewed and released", "dibs", async (collie) => {
  const { link, folder, ask } = await project(collie, TASKS);
  const held = () => link.known?.snapshot.leases ?? [];
  await collie.host.exec("env", ["COLLIE_HOLDER=claude:12", "collie", "--json", "dibs", "acquire", "port"], { on: null, cwd: folder });
  await until("the dibs", () => held().length === 1);
  const id = Number(held()[0]?.id);
  expect(await ask("lease.renew", { id, take: true })).toMatchObject({ ok: true, value: { id, holder: "claude:12" } });
  expect(held().length).toBe(1);
  expect(await ask("lease.release", { id, take: true })).toMatchObject({ ok: true, value: { released: [{ id }] } });
  await until("the dibs to go", () => held().length === 0);
  expect(await ask("lease.release", { id, take: true })).toMatchObject({ ok: false, error: { code: "not_found" } });
});

both("the simulators are read, and a choice is stored for its target", "sims", async (collie) => {
  const { folder, reads, read, ask } = await project(collie, "");
  await fakeXcode(join(collie.state, "../bin"), folder);

  await read("targets");
  expect(reads().targets).toMatchObject({
    kind: "ready",
    value: [{ name: "Shop", sim: { device_name: "iPhone 17 Pro", default: true } }],
  });
  await read("sims");
  expect(reads().sims).toMatchObject({
    kind: "ready",
    value: { runtimes: [{ id: IOS, name: "iOS 26.5" }], physical: [{ name: "Test phone" }] },
  });

  const stored = await ask("sim.set", { target: "Shop", cwd: folder, runtime: IOS, device: IPHONE });
  expect(stored).toMatchObject({ ok: true, value: { target: "Shop", sim: { device_name: "iPhone 17e", default: false } } });
  expect(await ask("sim.set", { target: "Shop", cwd: folder, head: true })).toMatchObject({
    ok: true,
    value: { sim: { device_name: "iPhone 17e", head: true } },
  });
});

both("a pin is stored for the repository and taken away again; a collie without pins says nothing of them", "pins", async (collie) => {
  const { folder, ask } = await project(collie, TASKS);
  const pinned = async () => {
    const answer = await ask("targets", { cwd: folder });
    const { targets } = /** @type {{ targets: import("../../mods/collie/core/protocol.js").Target[] }} */ (answer.ok ? answer.value : {});
    return targets.find(({ name }) => name === "web")?.pinned;
  };
  const before = await pinned();
  const stored = await ask("pin.set", { target: "web", cwd: folder, pinned: true });
  if (before === undefined) {
    expect(stored).toMatchObject({ ok: false });
    expect(await pinned()).toBeUndefined();
    return;
  }
  expect(stored).toEqual({ ok: true, value: { target: "web", pinned: true } });
  expect(await pinned()).toBe(true);
  expect(await ask("pin.set", { target: "web", cwd: folder, pinned: false })).toEqual({
    ok: true,
    value: { target: "web", pinned: false },
  });
  expect(await pinned()).toBe(false);
  expect(await ask("pin.set", { target: "nope", cwd: folder, pinned: true })).toMatchObject({ ok: false });
});

/** A target whose build says what the file `said` of its folder holds, and fails when that has an error in it. */
const LINT = `[tasks.lint]
cmd = "cat said; ! grep -q error said"
`;

both("a branch's build says what is new since main, and an exec adds nothing", "problems", async (collie) => {
  const { folder, link, subscription } = await project(collie, LINT);
  const branch = join(collie.state, "../app.fix");
  /** @param {string[]} args */
  const git = async (...args) => {
    const names = ["-c", "user.name=test", "-c", "user.email=test@localhost"];
    const done = await collie.host.exec("git", [...names, ...args], { on: null, cwd: folder });
    expect(done).toMatchObject({ kind: "exited", code: 0 });
  };
  /** @param {string} at */
  const build = async (at) => {
    await runTarget(collie.host, collie.machine, { name: "lint", dir: at, only: [] }, false);
    await collie.host.exec("collie", ["wait", "--until", "exited", "lint"], { on: null, cwd: at });
  };
  const known = () => valueOf(link.reads(branch).problems);
  const seen = () => known()?.items.map(({ kind, path, line, rule, new: fresh }) => [kind, path, line, rule, fresh]) ?? [];

  await writeFile(join(folder, "cart.rs"), "one\n// TODO read the tax rate\nthree\n");
  await writeFile(join(folder, "said"), "cart.rs:1:1: warning: unused variable\n");
  await git("init", "-q", "-b", "main");
  await git("add", ".");
  await git("commit", "-q", "-m", "first");
  await git("worktree", "add", "-q", "-b", "fix", branch);
  await build(folder);

  subscription.want(branch, ["problems"], Date.now(), "panel");
  await until("the todo of a branch without builds", () => seen().length === 1);
  expect(seen()).toEqual([["todo", "cart.rs", 2, null, false]]);

  await writeFile(join(branch, "cart.rs"), "one\n// TODO read the tax rate\nthree\nfour\nfive\n// FIXME k\u016f\u0148 \u72ac\n");
  const said = [
    "cart.rs:1:1: warning: unused variable",
    "cart.rs:4:1: error: cannot find total",
    "cart.rs:5:3: warning: Empty String Violation: Prefer isEmpty (empty_string)",
    "gone.rs:7:1: warning: never read",
  ];
  await writeFile(join(branch, "said"), `${said.join("\n")}\n`);
  await collie.host.exec("collie", ["exec", "--name", "other", "--", "echo", "cart.rs:3:1: error: of an exec"], {
    on: null,
    cwd: branch,
  });
  await build(branch);
  await until("the build's problems, without being asked for", () => seen().length === 6);
  expect(new Set(seen())).toEqual(
    new Set([
      ["warning", "cart.rs", 1, null, false],
      ["error", "cart.rs", 4, null, true],
      ["lint", "cart.rs", 5, "empty_string", true],
      ["warning", "gone.rs", 7, null, false],
      ["todo", "cart.rs", 2, null, false],
      ["todo", "cart.rs", 6, null, true],
    ]),
  );
  expect(known()?.items.find(({ path }) => path === "gone.rs")?.resolved).toBe(false);
  const answer = known();
  expect(answer?.new_totals).toEqual({ error: 1, warning: 0, lint: 1, todo: 1 });
  expect(answer === null ? null : comparison(answer)).toMatchObject({
    base: "main",
    parts: [
      { sign: "+", kind: "error", count: 1 },
      { sign: "+", kind: "warning", count: 1 },
      { sign: "+", kind: "lint", count: 1 },
    ],
    missing: [],
  });

  await writeFile(join(branch, "cart.rs"), "one\n");
  subscription.want(branch, ["problems"], Date.now(), "panel");
  await until("an answer that keeps the last scan", () => link.reads(branch).problems.kind === "ready" && known() !== answer);
  expect(seen().filter(([kind]) => kind === "todo")).toHaveLength(2);
  subscription.rescan(branch, Date.now());
  await until("the new scan", () => seen().every(([kind]) => kind !== "todo"));
});

both("a mistake in collie.toml is a failed read, and the next one after the fix works", "toml", async (collie) => {
  const { folder, reads, read } = await project(collie, "[tasks.web\n");
  await read("targets");
  const { targets } = reads();
  expect(targets.kind === "failed" && targets.error).toContain("collie.toml");
  await writeFile(join(folder, "collie.toml"), TASKS);
  await Bun.sleep(5);
  await read("targets");
  await until("the targets", () => reads().targets.kind === "ready");
});
