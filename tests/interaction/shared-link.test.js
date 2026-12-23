import { expect, test } from "bun:test";
import { SharedLink } from "../../mods/collie/flows/link.js";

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
 * when a test says so.
 */
function world() {
  /** @type {{ at: number, wake: () => void }[]} */
  let timers = [];
  /** @typedef {{ sent: Record<string, unknown>[], closed: boolean, say: (frame: object) => void, drop: () => void }} Peer */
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
        next.wake();
        await settled();
      }
      world.now = end;
    },
  };
  /** @type {import("../../mods/collie/flows/host.js").FlowHost} */
  const host = {
    exec: async (_program, args) => {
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
      if (!world.listening) {
        return Promise.reject(new Error("Connection refused"));
      }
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
        say: (frame) => {
          push(`${JSON.stringify(frame)}\n`);
        },
        drop: () => {
          push(null);
        },
      };
      world.peers.push(peer);
      if (world.hangsUp) {
        peer.drop();
      }
      return Promise.resolve({
        write: async (text) => {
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
    readFile: () => Promise.resolve(world.file),
    sleep: (ms) =>
      new Promise((resolve) => {
        timers.push({
          at: world.now + ms,
          wake: () => {
            resolve(undefined);
          },
        });
      }),
    now: () => world.now,
    visible: () => world.visible,
  };
  return Object.assign(world, { host });
}

/**
 * @param {ReturnType<typeof world>} around
 * @param {SharedLink} link
 * @param {string[]} logs
 */
function open(around, link, logs = []) {
  const panel = { woken: 0 };
  const subscription = link.subscribe({
    logs,
    wake: () => {
      panel.woken += 1;
    },
  });
  void subscription.run?.(around.host);
  return Object.assign(panel, subscription);
}

/** @param {string} cursor @param {object} news */
function message(cursor, news = {}) {
  return { cursor, reset: false, more: false, ...news };
}

/** @param {ReturnType<typeof world>} around @param {string | null} machine */
async function live(around, machine = null) {
  const link = new SharedLink(machine);
  const panel = open(around, link);
  await around.pass(0);
  around.peer.say(message("c1", { reset: true, processes: [{ id: "a-1" }] }));
  await around.pass(0);
  expect(link.connection.kind).toBe("live");
  return { link, panel };
}

/** @param {string} line */
const record = (line, process = "a-1") => ({ process, ts: 1, source: "stdout", line });

test("two panels start collie once and share one connection", async () => {
  const around = world();
  const link = new SharedLink(null);
  const first = open(around, link, ["a-1"]);
  const second = open(around, link, ["b-2"]);
  await around.pass(0);
  around.peer.say(message("c1", { reset: true }));
  await around.pass(0);
  expect(around.ran).toEqual(["daemon"]);
  expect(around.peers.length).toBe(1);
  expect(around.peer.sent.at(-1)).toMatchObject({
    method: "follow",
    params: { logs: ["a-1", "b-2"], holder: "herdr-collie", terminal: null },
  });
  expect([first.run === null, second.run === null]).toEqual([false, true]);
  expect(first.woken).toBeGreaterThan(0);
  expect(second.woken).toBeGreaterThan(0);
});

test("the last panel to close ends the connection, and the next one goes on from the cursor", async () => {
  const around = world();
  const { link, panel } = await live(around);
  const other = open(around, link);
  panel.end();
  await around.pass(1000);
  expect(around.peer.closed).toBe(false);
  other.end();
  expect(around.peer.closed).toBe(true);
  expect(link.connection).toEqual({ kind: "paused" });
  await around.pass(10_000);
  expect(around.peers.length).toBe(1);

  open(around, link);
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
  open(around, link);
  await around.pass(60_000);
  expect(link.connection).toEqual({ kind: "not-installed" });
  expect(around.ran).toEqual(["daemon"]);
  around.daemon = { code: 0, stdout: '{"running":true,"socket":"/state/collie.sock"}', stderr: "" };
  link.tryNow();
  await around.pass(0);
  expect(around.ran).toEqual(["daemon", "daemon"]);
  expect(around.peers.length).toBe(1);
});

test("a daemon that does not start gives its reason", async () => {
  const around = world();
  around.daemon = { code: 1, stdout: "", stderr: '{"error":{"code":"error","message":"no space left"}}' };
  const link = new SharedLink(null);
  open(around, link);
  await around.pass(0);
  expect(link.connection).toEqual({ kind: "not-started", reason: "no space left" });
});

test("a closed panel does not start collie again", async () => {
  const around = world();
  around.daemon = { code: 127, stdout: "", stderr: "" };
  const link = new SharedLink(null);
  const panel = open(around, link);
  await around.pass(0);
  panel.end();
  await around.pass(10_000);
  expect(around.ran).toEqual(["daemon"]);
  expect(link.connection).toEqual({ kind: "paused" });
});

test("a panel reopened after a failed start says so, and only Try again starts collie again", async () => {
  const around = world();
  around.daemon = { code: 1, stdout: "", stderr: '{"error":{"code":"error","message":"no space left"}}' };
  const link = new SharedLink(null);
  const panel = open(around, link);
  await around.pass(0);
  panel.end();
  await around.pass(1000);
  open(around, link);
  await around.pass(10_000);
  expect(link.connection).toEqual({ kind: "not-started", reason: "no space left" });
  expect(around.ran).toEqual(["daemon"]);
  link.tryNow();
  await around.pass(0);
  expect(around.ran).toEqual(["daemon", "daemon"]);
});

test("a start whose answer was lost with its panel is asked again by the next panel, which connects at once", async () => {
  const around = world();
  around.startTakes = Infinity;
  const link = new SharedLink(null);
  const panel = open(around, link);
  await around.pass(500);
  panel.end();
  around.startTakes = 0;
  open(around, link);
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
  open(around, link);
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
  open(around, link);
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
  open(around, link);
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
  open(around, link);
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
  open(around, link);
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
  open(around, link);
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
  open(around, link);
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
  open(around, link);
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
  open(around, link);
  await around.pass(0);
  around.peer.say({ id: null, error: { code: "protocol", message: "no" }, protocol: 2 });
  await around.pass(10_000);
  expect(link.connection).toEqual({ kind: "wrong-protocol", daemon: 2 });
  expect(around.peers.length).toBe(1);
  link.tryNow();
  await around.pass(0);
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
  await around.pass(0);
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
  around.peer.say(message("c2", { processes: [{ id: "b-2" }] }));
  await around.pass(0);
  expect(around.peers.length).toBe(1);
  expect(link.known?.snapshot.processes.size).toBe(2);
});

test("records of a followed run survive a loss of the connection, without a gap or a repeat", async () => {
  const around = world();
  const link = new SharedLink(null);
  open(around, link, ["a-1"]);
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

test("a run whose log was dropped starts again at its newest records", async () => {
  const around = world();
  const link = new SharedLink(null);
  const panel = open(around, link, ["a-1"]);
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
  const panel = open(around, link, ["a-1"]);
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
    around.peer.say(message(`c${String(index)}`, { processes: [{ id: "a-1" }] }));
    await around.pass(20);
  }
  expect(panel.woken - before).toBeGreaterThanOrEqual(3);
  expect(panel.woken - before).toBeLessThanOrEqual(5);
});

test("a panel for another machine never reads this computer's port", async () => {
  const around = world();
  const link = new SharedLink("mini");
  open(around, link);
  await around.pass(10_000);
  expect(link.connection).toMatchObject({ kind: "unreachable", machine: "mini" });
  expect(around.peers.length).toBe(0);
});
