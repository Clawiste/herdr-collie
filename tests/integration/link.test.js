import { afterEach, beforeEach, expect, test } from "bun:test";
import { readFile, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { LogRows } from "../../mods/collie/core/log-rows.js";
import { SharedLink, startDaemon } from "../../mods/collie/flows/link.js";
import { openTcpLink } from "../../mods/collie/flows/tcp-link.js";
import { scratchCollie } from "../support/collie.js";
import { drawPanel, knowing } from "../support/panel.js";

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
  const link = new SharedLink(null);
  const subscription = link.subscribe({ logs, wake });
  /** @type {import("../../mods/collie/flows/host.js").FlowHost} */
  const host = {
    ...collie.host,
    connect: (port) => {
      connections += 1;
      return collie.host.connect(port);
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
 * @param {{ port?: boolean }} options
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

/** @param {LogRows | null} rows */
function textsOf(rows) {
  return Array.from({ length: rows?.count ?? 0 }, (_, index) => rows?.at(index)).flatMap((row) => (row?.kind === "text" ? [row] : []));
}

test(
  "the panel leaves a running daemon alone, and learns its state folder",
  onCollie("link", {}, async (collie) => {
    const { ino } = await stat(join(collie.state, "collie.sock"));
    expect(await startDaemon(collie.host, null)).toEqual({ ok: true, value: collie.state });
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

test(
  "every line of a flood arrives, in order, with its accents, while the panel draws it",
  onCollie("flood", { port: true }, async (collie) => {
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
    expect(connections()).toBe(1);
    expect(drawings).toBeGreaterThan(2);
    draw();
    expect(textsOf(whole).map(({ text }) => text)).toEqual(records);
    const kept = textsOf(narrowed);
    expect(kept.length).toBe(500);
    expect(kept.map(({ text }) => text)).toEqual(records.filter((line) => line.includes("7 \u017e")));
    expect(kept.filter(({ hit }) => hit).map(({ text }) => text)).toEqual(
      records.filter((line) => line.includes("7 \u017e") && line.includes("77")),
    );
  }),
  SLOW_MS,
);

test(
  "a followed run keeps its lines when collie's daemon starts anew, and none comes twice",
  onCollie("again", { port: true }, async (collie) => {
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
  }),
  SLOW_MS,
);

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
    const opened = await openTcpLink(collie.host, endpoint, { since: null, logs: [], tail: 1 });
    if (!opened.ok) {
      throw new Error(opened.error);
    }
    const link = opened.value;
    let open = true;
    const reading = (async () => {
      while (open) {
        open = (await link.next()).kind !== "closed";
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
