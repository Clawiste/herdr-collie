import { expect, test } from "bun:test";
import { SharedLink } from "../../mods/collie/flows/link.js";
import { process } from "../support/samples.js";

const FILE = '{"protocol":1,"port":4000,"token":"t1"}';
const UNAVAILABLE = '{"error":{"code":"unavailable","message":"no daemon"}}\n';

/** Lets every promise that can settle without the outside world settle. */
async function settled() {
  for (let turn = 0; turn < 300; turn += 1) {
    await Promise.resolve();
  }
}

/**
 * Collie and the window as the link sees them, with a clock that moves only
 * when a test says so. As in Herdr, what code starts belongs to the panel whose
 * code runs then, and never settles once that panel has closed.
 */
function world() {
  /** @type {{ at: number, owner: object, wake: () => void }[]} */
  let timers = [];
  /** @type {Set<object>} */
  const closed = new Set();
  /** The panel whose code runs. */
  let running = {};
  /** @typedef {{ sent: Record<string, unknown>[], closed: boolean, say: (...frames: object[]) => void, drop: () => void }} Peer */
  const world = {
    now: 1_000_000,
    /** @type {string | null} */
    file: FILE,
    visible: true,
    listening: true,
    /** Whether the port answers a `follow`. */
    answering: true,
    /** Whether the port closes each connection at once. */
    hangsUp: false,
    /** How long `collie daemon` takes. */
    startTakes: 0,
    /** @type {{ path: string, settle: (paths: string[]) => void }[]} */
    watches: [],
    /** Whether Herdr refuses to watch a folder. */
    unwatchable: false,
    /** How many watches the link asked for. */
    watched: 0,
    change() {
      for (const { path, settle } of world.watches.splice(0)) {
        settle([`${path}/daemon.log`]);
      }
    },
    /** @type {string[]} */
    ran: [],
    /** @type {{ code: number, stdout: string, stderr: string }} */
    daemon: { code: 0, stdout: '{"running":true,"socket":"/state/collie.sock"}', stderr: "" },
    events: { code: 0, stdout: "{}", stderr: "" },
    /** @type {Peer[]} */
    peers: [],
    /** The most connections that were open together. */
    mostOpen: 0,
    /** @param {object} panel @param {() => void} code */
    as(panel, code) {
      running = panel;
      code();
    },
    /** @param {object} panel */
    close(panel) {
      closed.add(panel);
      timers = timers.filter(({ owner }) => owner !== panel);
    },
    get peer() {
      const peer = world.peers.at(-1);
      if (peer === undefined) {
        throw new Error("The link never connected.");
      }
      return peer;
    },
    /** @param {number} ms */
    async pass(ms) {
      const end = world.now + ms;
      await settled();
      for (;;) {
        const [next] = timers.filter(({ at }) => at <= end).sort((a, b) => a.at - b.at);
        if (next === undefined) {
          break;
        }
        timers = timers.filter((timer) => timer !== next);
        world.now = Math.max(world.now, next.at);
        running = next.owner;
        next.wake();
        await settled();
      }
      world.now = end;
    },
  };
  /** @type {import("../../mods/collie/flows/host.js").FlowHost} */
  const host = {
    exec: async (_program, args) => {
      if (closed.has(running)) {
        return new Promise(() => undefined);
      }
      const verb = args.at(-1) ?? "";
      world.ran.push(verb);
      if (verb === "daemon" && world.startTakes > 0) {
        await host.sleep(world.startTakes);
      }
      return { kind: "exited", ...(verb === "daemon" ? world.daemon : world.events) };
    },
    watchFolder: (path) => {
      world.watched += 1;
      if (world.unwatchable) {
        return Object.assign(Promise.reject(new Error("Too many folders")), { cancel: () => undefined });
      }
      /** @type {(paths: string[]) => void} */
      let settle = () => undefined;
      const changed = new Promise((/** @type {(paths: string[]) => void} */ resolve) => {
        settle = resolve;
      });
      world.watches.push({ path, settle });
      return Object.assign(changed, {
        cancel: () => {
          world.watches = world.watches.filter((watch) => watch.settle !== settle);
          settle([]);
        },
      });
    },
    connect: () => {
      if (closed.has(running)) {
        return new Promise(() => undefined);
      }
      if (!world.listening) {
        return Promise.reject(new Error("Connection refused"));
      }
      const owner = running;
      /** @type {(string | null)[]} */
      const inbox = [];
      let writes = 0;
      let heard = () => undefined;
      /** @param {string | null} text */
      const push = (text) => {
        inbox.push(text);
        heard();
      };
      /** @type {Peer} */
      const peer = {
        sent: [],
        closed: false,
        say: (...frames) => {
          running = owner;
          push(frames.map((frame) => `${JSON.stringify(frame)}\n`).join(""));
        },
        drop: () => {
          running = owner;
          push(null);
        },
      };
      world.peers.push(peer);
      world.mostOpen = Math.max(world.mostOpen, world.peers.filter((each) => !each.closed).length);
      if (world.hangsUp) {
        peer.drop();
      }
      return Promise.resolve({
        write: async (text) => {
          if (closed.has(running)) {
            return new Promise(() => undefined);
          }
          // As in Herdr, a later write can overtake one that is still under way.
          writes += 1;
          for (let turn = writes === 1 ? 5 : 0; turn > 0; turn -= 1) {
            await Promise.resolve();
          }
          /** @type {unknown} */
          const line = JSON.parse(text);
          const request = /** @type {Record<string, unknown>} */ (line);
          peer.sent.push(request);
          if (request["method"] === "follow" && world.answering) {
            peer.say({ id: request["id"], result: true });
          }
        },
        read: async () => {
          while (inbox.length === 0) {
            await new Promise((resolve) => {
              heard = () => {
                resolve(undefined);
              };
            });
          }
          return inbox.shift() ?? null;
        },
        close: () => {
          peer.closed = true;
          push(null);
        },
      });
    },
    readFile: () =>
      closed.has(running)
        ? new Promise(() => undefined)
        : Promise.resolve(world.file === null ? { kind: "absent" } : { kind: "text", text: world.file }),
    sleep: (ms) =>
      new Promise((resolve) => {
        if (closed.has(running)) {
          return;
        }
        timers.push({
          at: world.now + ms,
          owner: running,
          wake: () => {
            resolve(undefined);
          },
        });
      }),
    now: () => world.now,
    visible: () => world.visible,
    wait: (promise) => promise,
    apart: (work) => work(host),
  };
  return Object.assign(world, { host });
}

/**
 * @param {ReturnType<typeof world>} around
 * @param {SharedLink} link
 * @param {string[]} logs
 */
async function open(around, link, logs = []) {
  const counted = { woken: 0 };
  const subscription = link.subscribe({
    logs,
    wake: () => {
      counted.woken += 1;
    },
  });
  const tick = async () => {
    for (;;) {
      void subscription.takeRun()?.(around.host);
      await around.host.sleep(500);
    }
  };
  around.as(counted, () => void tick());
  await settled();
  return Object.assign(counted, {
    /** @param {string[]} runs */
    follow: (runs) => {
      around.as(counted, () => {
        subscription.follow(runs);
      });
    },
    /** @param {import("../../mods/collie/flows/reads.js").Read[]} names */
    want: (names) => {
      around.as(counted, () => {
        subscription.want("/code/app", names, around.now, "panel");
      });
    },
    tryNow: () => {
      around.as(counted, () => {
        link.tryNow();
      });
    },
    end: () => {
      around.close(counted);
      around.as(counted, subscription.end);
    },
  });
}

/** @param {string} cursor @param {object} news */
function message(cursor, news = {}) {
  return { cursor, reset: false, more: false, ...news };
}

/** @param {ReturnType<typeof world>} around @param {string | null} machine */
async function live(around, machine = null) {
  const link = new SharedLink(machine);
  const panel = await open(around, link);
  await around.pass(0);
  around.peer.say(message("c1", { reset: true, processes: [process("a-1")] }));
  await around.pass(0);
  expect(link.connection.kind).toBe("live");
  return { link, panel };
}

/** @param {string} line */
const record = (line, process = "a-1") => ({ process, ts: 1, source: "stdout", line });

test("two panels start collie once and share one connection", async () => {
  const around = world();
  const link = new SharedLink(null);
  const first = await open(around, link, ["a-1"]);
  const second = await open(around, link, ["b-2"]);
  await around.pass(0);
  around.peer.say(message("c1", { reset: true }));
  await around.pass(500);
  expect(around.ran).toEqual(["daemon"]);
  expect(around.peers.length).toBe(1);
  expect(around.peer.sent.at(-1)).toMatchObject({
    method: "follow",
    params: { logs: ["a-1", "b-2"], holder: "herdr-collie", terminal: null },
  });
  expect(first.woken).toBeGreaterThan(0);
  expect(second.woken).toBeGreaterThan(0);
});

/** Answers what is open, and says how often collie was asked. @param {ReturnType<typeof world>} around @param {"targets" | "history"} name */
async function readsOf(around, name) {
  const asked = around.peer.sent.filter(({ method }) => method === name);
  around.peer.say({ id: asked.at(-1)?.["id"], result: { targets: [], runs: [] } });
  await around.pass(1000);
  return asked.length;
}

test("a run that ends on a later page, or is gone, has collie asked again", async () => {
  const around = world();
  const link = new SharedLink(null);
  const panel = await open(around, link);
  panel.want(["targets", "history"]);
  await around.pass(0);
  around.peer.say(message("c1", { reset: true, more: true, processes: [process("a-1")] }));
  await around.pass(1000);
  expect(await readsOf(around, "targets")).toBe(1);
  expect(await readsOf(around, "history")).toBe(1);
  around.peer.say(message("c2", { more: true, processes: [process("a-1", { port: 80 })] }));
  await around.pass(1000);
  expect(await readsOf(around, "targets")).toBe(1);
  around.peer.say(message("c3", { processes: [process("a-1", { state: "exited", ended_at: 9 })] }));
  await around.pass(1000);
  expect(await readsOf(around, "targets")).toBe(2);
  around.peer.say(message("c4", { gone: ["a-1"] }));
  await around.pass(1000);
  expect(await readsOf(around, "history")).toBe(2);
});

test("the first news after a reconnect has collie asked again when a run ended in it", async () => {
  const around = world();
  const { link, panel } = await live(around);
  panel.want(["targets"]);
  await around.pass(1000);
  expect(await readsOf(around, "targets")).toBe(1);
  around.peer.drop();
  await around.pass(1000);
  expect(around.peers.length).toBe(2);
  expect(link.connection.kind).toBe("live");
  expect(await readsOf(around, "targets")).toBe(1);
  await around.pass(10_000);
  around.peer.say(message("c2", { processes: [process("a-1", { state: "exited", ended_at: 9 })] }));
  await around.pass(1000);
  expect(await readsOf(around, "targets")).toBe(2);
});

test("the last panel to close ends the connection, and the next one goes on from the cursor", async () => {
  const around = world();
  const { link, panel } = await live(around);
  const other = await open(around, link);
  other.end();
  await around.pass(1000);
  expect(around.peer.closed).toBe(false);
  panel.end();
  expect(around.peer.closed).toBe(true);
  expect(link.connection).toEqual({ kind: "paused" });
  await around.pass(10_000);
  expect(around.peers.length).toBe(1);

  await open(around, link);
  await around.pass(0);
  expect(around.peers.length).toBe(2);
  expect(around.peer.sent[0]).toMatchObject({ since: "c1" });
  expect(around.ran).toEqual(["daemon"]);
});

test("the hello reaches collie before everything else", async () => {
  const around = world();
  await live(around);
  expect(around.peer.sent.map(({ protocol, method }) => protocol ?? method)).toEqual([1, "follow"]);
});

test("collie not installed: said at once, and Try again asks again", async () => {
  const around = world();
  around.daemon = { code: 127, stdout: "", stderr: "" };
  const link = new SharedLink(null);
  await open(around, link);
  await around.pass(60_000);
  expect(link.connection).toEqual({ kind: "not-installed" });
  expect(around.ran).toEqual(["daemon"]);
  around.daemon = { code: 0, stdout: '{"running":true,"socket":"/state/collie.sock"}', stderr: "" };
  link.tryNow();
  await around.pass(500);
  expect(around.ran).toEqual(["daemon", "daemon"]);
  expect(around.peers.length).toBe(1);
});

test("a daemon that does not start gives its reason", async () => {
  const around = world();
  around.daemon = { code: 1, stdout: "", stderr: '{"error":{"code":"error","message":"no space left"}}' };
  const link = new SharedLink(null);
  await open(around, link);
  await around.pass(0);
  expect(link.connection).toEqual({ kind: "not-started", reason: "no space left" });
});

test("a closed panel does not start collie again", async () => {
  const around = world();
  around.daemon = { code: 127, stdout: "", stderr: "" };
  const link = new SharedLink(null);
  const panel = await open(around, link);
  await around.pass(0);
  panel.end();
  await around.pass(10_000);
  expect(around.ran).toEqual(["daemon"]);
  expect(link.connection).toEqual({ kind: "not-installed" });
});

test("a panel reopened while collie is gone says so at once, and connects by itself once collie is back", async () => {
  const around = world();
  const { link, panel } = await live(around);
  around.listening = false;
  around.events = { code: 1, stdout: "", stderr: UNAVAILABLE };
  around.peer.drop();
  await around.pass(20_000);
  expect(link.connection.kind).toBe("gone");
  panel.end();
  await around.pass(10_000);
  expect(link.connection.kind).toBe("gone");
  await open(around, link);
  expect(link.connection.kind).toBe("gone");
  around.listening = true;
  await around.pass(3000);
  expect(link.connection.kind).toBe("live");
});

test("answers for left folders stay until the last panel that asked for them has gone", async () => {
  const around = world();
  const { link, panel } = await live(around);
  const first = link.keepLeft(10);
  const second = link.keepLeft(10);
  panel.want(["targets"]);
  await around.pass(500);
  expect(await readsOf(around, "targets")).toBe(1);
  panel.end();
  first();
  expect(link.reads("/code/app").targets.kind).toBe("ready");
  second();
  expect(link.reads("/code/app").targets.kind).toBe("idle");
});

test("a panel reopened after a failed start says so, and only Try again starts collie again", async () => {
  const around = world();
  around.daemon = { code: 1, stdout: "", stderr: '{"error":{"code":"error","message":"no space left"}}' };
  const link = new SharedLink(null);
  const panel = await open(around, link);
  await around.pass(0);
  panel.end();
  await around.pass(1000);
  await open(around, link);
  await around.pass(10_000);
  expect(link.connection).toEqual({ kind: "not-started", reason: "no space left" });
  expect(around.ran).toEqual(["daemon"]);
  link.tryNow();
  await around.pass(500);
  expect(around.ran).toEqual(["daemon", "daemon"]);
});

test("a start whose answer was lost with its panel is asked again by the next panel, which connects at once", async () => {
  const around = world();
  around.startTakes = Infinity;
  const link = new SharedLink(null);
  const panel = await open(around, link);
  await around.pass(500);
  panel.end();
  around.startTakes = 0;
  await open(around, link);
  await around.pass(0);
  around.peer.say(message("c1", { reset: true }));
  await around.pass(0);
  expect(link.connection.kind).toBe("live");
  expect(around.ran).toEqual(["daemon", "daemon"]);
});

test("a port that is off is said after the file had time to appear, and the panel connects once it does", async () => {
  const around = world();
  around.file = null;
  const link = new SharedLink(null);
  await open(around, link);
  await around.pass(5000);
  expect(link.connection.kind).toBe("connecting");
  await around.pass(2000);
  expect(link.connection).toEqual({ kind: "port-off" });
  await around.pass(30_000);
  expect(around.ran).toEqual(["daemon", "events"]);
  around.file = FILE;
  await around.pass(2000);
  around.peer.say(message("c1", { reset: true }));
  await around.pass(0);
  expect(link.connection.kind).toBe("live");
});

test("a killed daemon: the data stays, collie is asked once, and nothing starts a new daemon", async () => {
  const around = world();
  const { link } = await live(around);
  const lastUpdate = link.known?.at;
  around.listening = false;
  around.events = { code: 1, stdout: "", stderr: UNAVAILABLE };
  await around.pass(3000);
  around.peer.drop();
  await around.pass(0);
  expect(link.connection).toEqual({ kind: "connecting", since: around.now });
  await around.pass(10_000);
  expect(link.connection.kind).toBe("gone");
  expect(link.connection.kind === "gone" && around.now - link.connection.lastTryAt).toBeLessThan(2001);
  expect(link.known?.at).toBe(lastUpdate);
  expect(link.known?.snapshot.processes.size).toBe(1);
  expect(around.ran).toEqual(["daemon", "events"]);

  around.listening = true;
  around.file = '{"protocol":1,"port":4001,"token":"t2"}';
  await around.pass(2000);
  expect(around.peer.sent[0]).toMatchObject({ token: "t2", since: "c1" });
});

test("a quiet collie is live again once it answers, and the last update stays when it was", async () => {
  const around = world();
  const { link } = await live(around);
  const lastUpdate = Number(link.known?.at);
  await around.pass(1000);
  around.peer.drop();
  await around.pass(500);
  expect(around.peers.length).toBe(2);
  expect(link.connection).toEqual({ kind: "live", lastMessageAt: lastUpdate });
  expect(link.known?.at).toBe(lastUpdate);
  const answeredAt = around.now;
  await around.pass(25_000);
  expect(link.connection).toEqual({ kind: "silent", lastMessageAt: answeredAt });
});

test("collie stopped while the window was hidden is asked about again, whatever was wrong before", async () => {
  const around = world();
  around.file = null;
  const link = new SharedLink(null);
  await open(around, link);
  await around.pass(7000);
  expect(link.connection).toEqual({ kind: "port-off" });
  around.file = FILE;
  await around.pass(2000);
  around.peer.say(message("c1", { reset: true }));
  await around.pass(0);
  expect(link.connection.kind).toBe("live");
  around.visible = false;
  await around.pass(1000);
  around.file = null;
  around.events = { code: 1, stdout: "", stderr: UNAVAILABLE };
  around.visible = true;
  await around.pass(10_000);
  expect(link.connection.kind).toBe("gone");
  expect(around.ran).toEqual(["daemon", "events", "events"]);
});

test("a cut-off error is shown as it is, and the panel goes on trying", async () => {
  const around = world();
  around.listening = false;
  around.events = { code: 1, stdout: "", stderr: '{"error":{"code":"un' };
  const link = new SharedLink(null);
  await open(around, link);
  await around.pass(3000);
  expect(link.connection).toMatchObject({ kind: "retrying", reason: 'Collie doesn\'t answer: {"error":{"code":"un' });
  around.listening = true;
  await around.pass(2000);
  expect(around.peers.length).toBe(1);
});

test("a port that hangs up before a word from collie counts as no collie, and is tried every 2 seconds", async () => {
  const around = world();
  around.hangsUp = true;
  around.events = { code: 1, stdout: "", stderr: UNAVAILABLE };
  const link = new SharedLink(null);
  await open(around, link);
  await around.pass(0);
  expect(link.connection.kind).toBe("gone");
  await around.pass(10_000);
  expect(around.peers.length).toBe(6);
  expect(around.ran).toEqual(["daemon", "events"]);
});

test("while the daemon is gone, a change in collie's folder asks again, not sooner than 10 seconds after the last time", async () => {
  const around = world();
  const { link } = await live(around);
  around.listening = false;
  around.events = { code: 1, stdout: "", stderr: UNAVAILABLE };
  around.peer.drop();
  await around.pass(3000);
  expect(link.connection.kind).toBe("gone");
  expect(around.watches.map(({ path }) => path)).toEqual(["/state"]);
  around.events = { code: 0, stdout: "{}", stderr: "" };
  around.change();
  await around.pass(5000);
  expect(link.connection.kind).toBe("gone");
  expect(around.ran).toEqual(["daemon", "events"]);
  await around.pass(5000);
  expect(link.connection).toEqual({ kind: "port-off" });
  expect(around.watches).toEqual([]);
  await around.pass(30_000);
  expect(around.ran).toEqual(["daemon", "events", "events"]);
});

test("a folder that changes all the time asks at most every 10 seconds", async () => {
  const around = world();
  await live(around);
  around.listening = false;
  around.events = { code: 1, stdout: "", stderr: "busy" };
  around.peer.drop();
  await around.pass(3000);
  for (let second = 0; second < 30; second += 1) {
    around.change();
    await around.pass(1000);
  }
  const asked = around.ran.filter((verb) => verb === "events").length;
  expect(asked).toBeGreaterThanOrEqual(3);
  expect(asked).toBeLessThanOrEqual(4);
});

test("collie's folder is watched only while the window shows that the daemon is gone", async () => {
  const around = world();
  const { link, panel } = await live(around);
  expect(around.watches).toEqual([]);
  around.listening = false;
  around.events = { code: 1, stdout: "", stderr: UNAVAILABLE };
  around.peer.drop();
  await around.pass(3000);
  around.visible = false;
  await around.pass(2000);
  expect(around.watches).toEqual([]);
  around.visible = true;
  await around.pass(12_000);
  expect(link.connection.kind).toBe("gone");
  expect(around.watches.length).toBe(1);
  panel.end();
  expect(around.watches).toEqual([]);
});

test("a watch that Herdr ends is started again without asking collie", async () => {
  const around = world();
  const { link } = await live(around);
  around.listening = false;
  around.events = { code: 1, stdout: "", stderr: UNAVAILABLE };
  around.peer.drop();
  await around.pass(12_000);
  for (const { settle } of around.watches.splice(0)) {
    settle([]);
  }
  await around.pass(20_000);
  expect(link.connection.kind).toBe("gone");
  expect(around.watches.length).toBe(1);
  expect(around.watched).toBe(2);
  expect(around.ran).toEqual(["daemon", "events"]);
  around.change();
  await around.pass(8000);
  expect(around.ran).toEqual(["daemon", "events", "events"]);
});

test("a folder Herdr cannot watch is tried once per retry, without asking collie", async () => {
  const around = world();
  await live(around);
  around.listening = false;
  around.unwatchable = true;
  around.events = { code: 1, stdout: "", stderr: UNAVAILABLE };
  around.peer.drop();
  await around.pass(1000);
  expect(around.watched).toBe(1);
  await around.pass(20_000);
  expect(around.watched).toBe(11);
  expect(around.ran).toEqual(["daemon", "events"]);
});

test.each(["vanished", "changed"])("a refused file that %s in between is tried again when it is back", async (how) => {
  const around = world();
  const link = new SharedLink(null);
  await open(around, link);
  await around.pass(0);
  around.peer.say({ id: null, error: { code: "protocol", message: "no" }, protocol: 2 });
  await around.pass(0);
  expect(link.connection.kind).toBe("wrong-protocol");
  around.listening = false;
  around.file = how === "vanished" ? null : '{"protocol":1,"port":4000,"token":"t2"}';
  await around.pass(2000);
  around.listening = true;
  around.file = FILE;
  await around.pass(2000);
  expect(around.peers.length).toBe(2);
});

test.each(["missing", "dead"])("a refused token is forgotten once the file or the port is %s", async (how) => {
  const around = world();
  const refusal = { id: null, error: { code: "bad_token", message: "no" }, protocol: 1 };
  const link = new SharedLink(null);
  await open(around, link);
  await around.pass(0);
  around.peer.say(refusal);
  await around.pass(0);
  around.listening = how === "missing";
  around.file = how === "missing" ? null : FILE;
  await around.pass(500);
  around.listening = true;
  around.file = FILE;
  await around.pass(2000);
  expect(around.peers.length).toBe(2);
  around.peer.say(refusal);
  await around.pass(500);
  expect(link.connection.kind).not.toBe("refused-token");
  expect(around.peers.length).toBe(3);
});

test("a refused token is read again once, then said, and a new file is tried by itself", async () => {
  const around = world();
  const refusal = { id: null, error: { code: "bad_token", message: "no" }, protocol: 1 };
  const link = new SharedLink(null);
  await open(around, link);
  await around.pass(0);
  around.peer.say(refusal);
  await around.pass(400);
  expect(link.connection.kind).toBe("connecting");
  await around.pass(200);
  expect(around.peers.length).toBe(2);
  around.peer.say(refusal);
  await around.pass(20_000);
  expect(link.connection).toEqual({ kind: "refused-token" });
  expect(around.peers.length).toBe(2);
  around.file = '{"protocol":1,"port":4000,"token":"t2"}';
  await around.pass(2000);
  expect(around.peers.length).toBe(3);
});

test("a token refused after the window was hidden is read again once more", async () => {
  const around = world();
  const refusal = { id: null, error: { code: "bad_token", message: "no" }, protocol: 1 };
  const link = new SharedLink(null);
  await open(around, link);
  await around.pass(0);
  around.peer.say(refusal);
  await around.pass(500);
  around.peer.say(message("c1", { reset: true }));
  await around.pass(0);
  around.visible = false;
  await around.pass(1000);
  around.answering = false;
  around.visible = true;
  await around.pass(500);
  expect(around.peers.length).toBe(3);
  around.peer.say(refusal);
  await around.pass(500);
  expect(link.connection.kind).toBe("connecting");
  expect(around.peers.length).toBe(4);
});

test("another protocol number is said with the daemon's own, and Try again connects again", async () => {
  const around = world();
  const link = new SharedLink(null);
  await open(around, link);
  await around.pass(0);
  around.peer.say({ id: null, error: { code: "protocol", message: "no" }, protocol: 2 });
  await around.pass(10_000);
  expect(link.connection).toEqual({ kind: "wrong-protocol", daemon: 2 });
  expect(around.peers.length).toBe(1);
  link.tryNow();
  await around.pass(500);
  expect(around.peers.length).toBe(2);
});

test("a cursor collie refuses is given up", async () => {
  const around = world();
  const { link } = await live(around);
  around.peer.drop();
  await around.pass(500);
  around.peer.say({ id: null, error: { code: "bad_request", message: "no" }, protocol: 1 });
  await around.pass(0);
  expect(link.known).toBeNull();
  expect(link.connection.kind).toBe("connecting");
  expect(around.peer.sent[0]).not.toHaveProperty("since");
  around.peer.say(message("c2", { reset: true }));
  await around.pass(0);
  expect(link.connection.kind).toBe("live");
});

test("25 seconds without a message are said, and stay said until one comes", async () => {
  const around = world();
  const { link } = await live(around);
  const heardAt = link.known?.at;
  await around.pass(20_000);
  around.peer.say(message("c1"));
  await around.pass(24_000);
  expect(link.connection.kind).toBe("live");
  around.answering = false;
  await around.pass(1500);
  expect(link.connection).toEqual({ kind: "silent", lastMessageAt: Number(heardAt) + 20_000 });
  await around.pass(1000);
  expect(around.peers.length).toBe(2);
  expect(around.peers[0]?.closed).toBe(true);
  expect(link.connection.kind).toBe("silent");
  around.peer.say(message("c1"));
  await around.pass(0);
  expect(link.connection.kind).toBe("live");
});

test("Try now on a silent collie ends the quiet connection and connects at once", async () => {
  const around = world();
  const { link } = await live(around);
  around.answering = false;
  await around.pass(26_100);
  expect(link.connection.kind).toBe("silent");
  expect(around.peers.length).toBe(2);
  link.tryNow();
  await around.pass(500);
  expect(around.peers[1]?.closed).toBe(true);
  expect(around.peers.length).toBe(3);
});

test("a hidden window has no connection, and goes on from the cursor when it is back", async () => {
  const around = world();
  const { link } = await live(around);
  around.visible = false;
  await around.pass(1000);
  expect(around.peer.closed).toBe(true);
  expect(link.connection).toEqual({ kind: "paused" });
  await around.pass(60_000);
  expect(around.peers.length).toBe(1);
  around.visible = true;
  await around.pass(500);
  expect(around.peers.length).toBe(2);
  expect(around.peer.sent[0]).toMatchObject({ since: "c1" });
});

test("a request collie could not read does not end the connection", async () => {
  const around = world();
  const { link } = await live(around);
  around.peer.say({ id: null, error: { code: "bad_request", message: "no" } });
  around.peer.say(message("c2", { processes: [process("b-2")] }));
  await around.pass(0);
  expect(around.peers.length).toBe(1);
  expect(link.known?.snapshot.processes.size).toBe(2);
});

test("records of a followed run survive a loss of the connection, without a gap or a repeat", async () => {
  const around = world();
  const link = new SharedLink(null);
  await open(around, link, ["a-1"]);
  await around.pass(0);
  expect(around.peer.sent[0]).toMatchObject({ logs: [], tail: 5000 });
  around.peer.say(message("c1", { reset: true, records: [record("one")] }));
  around.peer.drop();
  await around.pass(500);
  expect(around.peer.sent[0]).toMatchObject({ since: "c1", logs: ["a-1"] });
  around.peer.say(message("c2", { records: [record("two")] }));
  await around.pass(0);
  expect(
    link
      .log("a-1")
      ?.records()
      .map(({ line }) => line),
  ).toEqual(["one", "two"]);
});

test("a reset replaces the runs and leaves the records alone, on an open connection and on a new one", async () => {
  const around = world();
  const link = new SharedLink(null);
  await open(around, link, ["a-1"]);
  await around.pass(0);
  around.peer.say(message("c1", { reset: true, processes: [process("a-1")], records: [record("one")] }));
  around.peer.say(message("c2", { reset: true, processes: [process("b-2")], records: [record("two")] }));
  await around.pass(0);
  expect([...(link.known?.snapshot.processes.keys() ?? [])]).toEqual(["b-2"]);
  expect(linesOf(link, "a-1")).toEqual(["one", "two"]);
  const log = link.log("a-1");
  around.peer.drop();
  await around.pass(500);
  expect(around.peer.sent[0]).toMatchObject({ since: "c2", logs: ["a-1"] });
  around.peer.say(message("c3", { reset: true, records: [record("three")] }));
  await around.pass(0);
  expect(link.known?.snapshot.processes.size).toBe(0);
  expect(linesOf(link, "a-1")).toEqual(["one", "two", "three"]);
  expect(link.log("a-1")).toBe(log);
});

test("a run whose log was dropped starts again at its newest records", async () => {
  const around = world();
  const link = new SharedLink(null);
  const panel = await open(around, link, ["a-1"]);
  await around.pass(0);
  around.peer.say(message("c1", { reset: true, records: [record("old")] }));
  await around.pass(0);
  panel.follow(["b-2"]);
  await around.pass(0);
  expect(link.log("a-1")).toBeNull();
  around.peer.say(message("c2"));
  around.peer.drop();
  panel.follow(["a-1"]);
  await around.pass(500);
  expect(around.peer.sent[0]).toMatchObject({ logs: [] });
  around.peer.say(message("c3", { records: [record("new")] }));
  await around.pass(0);
  expect(
    link
      .log("a-1")
      ?.records()
      .map(({ line }) => line),
  ).toEqual(["new"]);
});

test("the log a panel showed last is kept, and starts afresh when it is followed again", async () => {
  const around = world();
  const link = new SharedLink(null);
  const panel = await open(around, link, ["a-1"]);
  await around.pass(0);
  around.peer.say(message("c1", { reset: true, records: [record("one")] }));
  await around.pass(0);
  panel.follow([]);
  await around.pass(0);
  expect(link.log("a-1")?.added).toBe(1);
  panel.follow(["a-1"]);
  await around.pass(0);
  around.peer.say(message("c2", { records: [record("one"), record("two")] }));
  await around.pass(0);
  expect(
    link
      .log("a-1")
      ?.records()
      .map(({ line }) => line),
  ).toEqual(["one", "two"]);
});

test("a stream of news wakes a panel at most twice a second, and a heartbeat does not", async () => {
  const around = world();
  const { panel } = await live(around);
  await around.pass(1000);
  const before = panel.woken;
  around.peer.say(message("c1"));
  await around.pass(1000);
  expect(panel.woken).toBe(before);
  for (let index = 0; index < 100; index += 1) {
    around.peer.say(message(`c${String(index)}`, { processes: [process("a-1")] }));
    await around.pass(20);
  }
  expect(panel.woken - before).toBeGreaterThanOrEqual(3);
  expect(panel.woken - before).toBeLessThanOrEqual(5);
});

/** @param {SharedLink} link @param {string} run */
const linesOf = (link, run) =>
  link
    .log(run)
    ?.records()
    .map(({ line }) => line);

test("the panel that keeps the link up closes: the other one goes on, one connection at a time, no record lost or repeated", async () => {
  const around = world();
  const link = new SharedLink(null);
  const first = await open(around, link, ["a-1"]);
  const second = await open(around, link, ["a-1"]);
  await around.pass(0);
  around.peer.say(message("c1", { reset: true, processes: [process("a-1")], records: [record("one")] }));
  await around.pass(0);
  const old = around.peer;
  old.say(message("c2", { records: [record("two")] }));
  first.end();
  expect(old.closed).toBe(true);
  await around.pass(500);
  expect(around.peers.length).toBe(2);
  expect(around.peer.sent[0]).toMatchObject({ since: "c1", logs: ["a-1"] });
  around.peer.say(message("c2", { records: [record("two")] }));
  await around.pass(0);
  expect(link.connection.kind).toBe("live");
  expect(linesOf(link, "a-1")).toEqual(["one", "two"]);
  await around.pass(60_000);
  expect(around.mostOpen).toBe(1);
  expect(around.ran).toEqual(["daemon"]);
  second.end();
  expect(link.connection).toEqual({ kind: "paused" });
});

test("a closed panel does not take the connection over, and the other one connects again", async () => {
  const around = world();
  const link = new SharedLink(null);
  const closing = link.subscribe({ logs: [], wake: () => undefined });
  void closing.takeRun()?.(around.host);
  await open(around, link);
  expect(around.peers.length).toBe(1);
  closing.end();
  expect(closing.takeRun()).toBeNull();
  await around.pass(500);
  expect(around.peers.length).toBe(2);
});

test("the panel that starts collie closes before the answer: the other one asks again", async () => {
  const around = world();
  around.startTakes = 5000;
  const link = new SharedLink(null);
  const first = await open(around, link);
  await open(around, link);
  await around.pass(1000);
  first.end();
  around.startTakes = 0;
  await around.pass(500);
  expect(around.ran).toEqual(["daemon", "daemon"]);
  expect(around.peers.length).toBe(1);
});

test("the panel that shows a failed start closes: the other one still shows it, and its Try again starts collie", async () => {
  const around = world();
  around.daemon = { code: 127, stdout: "", stderr: "" };
  const link = new SharedLink(null);
  const first = await open(around, link);
  const second = await open(around, link);
  await around.pass(1000);
  first.end();
  await around.pass(10_000);
  expect(link.connection).toEqual({ kind: "not-installed" });
  expect(around.ran).toEqual(["daemon"]);
  second.tryNow();
  await around.pass(500);
  expect(around.ran).toEqual(["daemon", "daemon"]);
});

test("the panel that waits to try again closes: the other one goes on trying, and watches collie's folder", async () => {
  const around = world();
  const { link, panel } = await live(around);
  await open(around, link);
  around.listening = false;
  around.events = { code: 1, stdout: "", stderr: UNAVAILABLE };
  around.peer.drop();
  await around.pass(3000);
  expect(link.connection.kind).toBe("gone");
  expect(around.watches.length).toBe(1);
  panel.end();
  expect(around.watches).toEqual([]);
  expect(link.connection.kind).toBe("gone");
  await around.pass(3000);
  expect(around.watches.length).toBe(1);
  around.listening = true;
  await around.pass(2000);
  expect(around.peers.length).toBe(2);
});

test("Try now in one panel outlives that panel, when another one keeps the link up", async () => {
  const around = world();
  const link = new SharedLink(null);
  await open(around, link);
  const second = await open(around, link);
  await around.pass(0);
  around.peer.say({ id: null, error: { code: "protocol", message: "no" }, protocol: 2 });
  await around.pass(100);
  second.tryNow();
  await settled();
  second.end();
  await around.pass(500);
  expect(around.peers.length).toBe(2);
  around.peer.say(message("c1", { reset: true }));
  await around.pass(0);
  expect(link.connection.kind).toBe("live");
});

test("a panel that closes leaves only the others' runs followed, and following goes on working", async () => {
  const around = world();
  const link = new SharedLink(null);
  const first = await open(around, link, ["a-1"]);
  const second = await open(around, link, ["b-2"]);
  await around.pass(0);
  around.peer.say(message("c1", { reset: true }));
  await around.pass(0);
  second.end();
  await around.pass(500);
  expect(around.peer.sent.at(-1)).toMatchObject({ params: { logs: ["a-1"] } });
  first.follow(["c-3"]);
  await around.pass(0);
  expect(around.peer.sent.at(-1)).toMatchObject({ params: { logs: ["c-3"] } });
  expect(around.peers.length).toBe(1);
});

test("what another panel follows is written by the panel that keeps the link up, so a panel that closes holds up no write", async () => {
  const around = world();
  const { link, panel } = await live(around);
  const second = await open(around, link);
  const third = await open(around, link);
  await around.pass(500);
  const written = around.peer.sent.length;
  second.follow(["b-2"]);
  await settled();
  expect(around.peer.sent.length).toBe(written);
  second.end();
  third.follow(["c-3"]);
  await around.pass(500);
  expect(around.peer.sent.at(-1)).toMatchObject({ method: "follow", params: { logs: ["c-3"] } });
  panel.follow(["d-4"]);
  await around.pass(0);
  expect(around.peer.sent.at(-1)).toMatchObject({ method: "follow", params: { logs: ["d-4", "c-3"] } });
  expect(around.peers.length).toBe(1);
});

test("Try again pressed before another panel has taken the link over is not lost", async () => {
  const around = world();
  around.daemon = { code: 127, stdout: "", stderr: "" };
  const link = new SharedLink(null);
  const first = await open(around, link);
  const second = await open(around, link);
  await around.pass(1000);
  first.end();
  second.tryNow();
  await around.pass(1000);
  expect(around.ran).toEqual(["daemon", "daemon"]);
});

test("a run that changes state wakes a panel at once", async () => {
  const around = world();
  const { panel } = await live(around);
  await around.pass(1000);
  around.peer.say(message("c2", { processes: [process("a-1", { port: 8080 })] }));
  await around.pass(0);
  const before = panel.woken;
  around.peer.say(message("c3", { processes: [process("a-1", { state: "crashed", ended_at: 2 })] }));
  await around.pass(0);
  expect(panel.woken).toBe(before + 1);
});

test("in a flood that always has a next message, panels are still woken and a hidden window still ends the connection", async () => {
  const around = world();
  const link = new SharedLink(null);
  const panel = await open(around, link, ["a-1"]);
  await around.pass(0);
  around.peer.say(message("c1", { reset: true, more: true }));
  await around.pass(1000);
  const before = panel.woken;
  around.peer.say(
    ...Array.from({ length: 5000 }, (_, index) => message(`f${String(index)}`, { more: true, records: [record(String(index))] })),
  );
  await around.pass(2000);
  expect(link.log("a-1")?.added).toBeLessThan(5000);
  expect(panel.woken - before).toBeGreaterThanOrEqual(3);
  expect(panel.woken - before).toBeLessThanOrEqual(5);
  expect(link.log("a-1")?.caughtUp).toBe(false);
  around.visible = false;
  await around.pass(1000);
  expect(link.log("a-1")?.added).toBeLessThan(5000);
  expect(around.peer.closed).toBe(true);
});

test("a log counts as caught up once collie has nothing more to send", async () => {
  const around = world();
  const link = new SharedLink(null);
  await open(around, link, ["a-1"]);
  await around.pass(0);
  around.peer.say(message("c1", { reset: true, more: true }));
  await around.pass(0);
  expect(link.log("a-1")?.caughtUp).toBe(false);
  around.peer.say(message("c2"));
  await around.pass(0);
  expect(link.log("a-1")?.caughtUp).toBe(true);
});
