import { drainMicrotasks } from "bun:jsc";
import { mock, setSystemTime } from "bun:test";
import vm from "node:vm";
import { handler, InputStand } from "./kit.js";
import { THEME } from "./samples.js";

/**
 * The app as `main.js` and `host.js` see it, with a clock that moves only when
 * a test says so, and with the port of a collie. As in Herdr, what code starts
 * belongs to the panel whose code runs then, and never settles once that panel
 * has closed.
 */

/** @typedef {import("../../mods/collie/core/protocol.js").LogRecord} Printed */
/** @typedef {{ code: number, stdout?: string, stderr?: string }} Printout */
/** @typedef {{ result: unknown } | { error: { code: string, message: string } }} Answer */
/**
 * @typedef {{ sent: Record<string, unknown>[], closed: boolean, say: (...frames: object[]) => void, tell: () => void, drop: () => void }} Peer
 *   `tell`: sends what the followed runs printed since their places. No line before a place is sent again.
 */

/** @typedef {ReturnType<typeof openCopy> & { id: string, mod: string, kind: string }} Overlay */

const START = 1_800_000_000_000;

export const app = {
  now: START,
  /** @type {{ line: string, on: string | null }[]}  Every program the mod started, in order. */
  started: /** @type {{ line: string, on: string | null }[]} */ ([]),
  /** @type {unknown}  What the app gives a panel. */
  given: /** @type {unknown} */ (null),
  /** Where the person is. */
  focused: /** @type {{ space: string, cwd?: string | null, tab?: string, pane?: string | null, terminal?: string }} */ ({
    space: "s-far",
  }),
  /** What the app draws around the docked panel. */
  layout: /** @type {import("../../mods/collie/core/dock.js").LayoutPart} */ ({}),
  /** @type {{ title: string, body?: string, level?: string }[]}  Its small messages, in order. */
  messages: /** @type {{ title: string, body?: string, level?: string }[]} */ ([]),
  /** @type {Map<string, unknown>}  What all mods see. */
  shared: /** @type {Map<string, unknown>} */ (new Map()),
  /** How often a mod wrote that: each time costs a redraw of every mod. */
  sharedWrites: 0,
  /** @type {Overlay[]}  The mods open above everything, the newest last. */
  overlays: /** @type {Overlay[]} */ ([]),
  checked: false,
  zoom: 1,
  /** @type {{ mod: string | null, pane: string, tab: string, focused: boolean, cwd?: string }[]}  The panes of the window. */
  panes: /** @type {{ mod: string | null, pane: string, tab: string, focused: boolean, cwd?: string }[]} */ ([]),
  /** @type {{ section: string, keys: string, action: string }[]}  The app's key bindings. */
  bindings: /** @type {{ section: string, keys: string, action: string }[]} */ ([]),
  /** Whether the window gets to its next frame: a busy one runs timers in between. */
  draws: true,
  /** Whether the window is not hidden. */
  visible: true,
  /** @type {{ id: string, machine: string | null, folder: string | null, tabs: { id: string }[] }[]} */
  spaces: /** @type {{ id: string, machine: string | null, folder: string | null, tabs: { id: string }[] }[]} */ ([
    { id: "s-here", machine: null, folder: null, tabs: [] },
    { id: "s-far", machine: "mini", folder: null, tabs: [] },
  ]),
  /** @type {{ name: string, state: string, host?: string }[]}  What the app's core knows of other machines. */
  machines: /** @type {{ name: string, state: string, host?: string }[]} */ ([]),
  /** @type {Map<string, string>}  By path, on another machine as `mini:/path`. */
  files: /** @type {Map<string, string>} */ (new Map()),
  /** Whether nothing can be read on another machine now. */
  unread: false,
  /** @type {string | null}  The id of the next overlay, for an app that gives one again; else each is new. */
  overlayId: /** @type {string | null} */ (null),
  listening: false,
  /** How long the app takes to connect and to read a file. */
  connectTakes: 0,
  readTakes: 0,
  /** @type {Map<string, Printed[]>}  By run. */
  printed: /** @type {Map<string, Printed[]>} */ (new Map()),
  /** @type {Map<string, string>}  What the mod saved, by name. */
  saved: /** @type {Map<string, string>} */ (new Map()),
  /** Why the app cannot save, if it cannot. */
  unsaved: "",
  copied: "",
  /** @type {string[]}  The addresses it opened. */
  opened: /** @type {string[]} */ ([]),
  /** @type {string[]}  Its own commands that the mod ran. */
  commands: /** @type {string[]} */ ([]),
  /** Why the app refuses its own commands, if it does. */
  refusal: "",
  /** @type {string[]}  The terminals it has. */
  terminals: /** @type {string[]} */ ([]),
  /** @type {Map<string, string>}  Where a link leads, by its own path. */
  links: /** @type {Map<string, string>} */ (new Map()),
  /**
   * @type {Map<string, (args: string[]) => Printout | Promise<Printout>>}
   *   What a program that a test names by a part of its command line prints, and how long it takes. Any other one prints a running daemon.
   */
  programs: /** @type {Map<string, (args: string[]) => Printout | Promise<Printout>>} */ (new Map()),
  /**
   * @type {Map<string, (params: Record<string, unknown>) => Answer | null>}
   *   What collie answers over its port, by method; null for an answer that never comes.
   */
  answers: /** @type {Map<string, (params: Record<string, unknown>) => Answer | null>} */ (new Map()),
  /** @type {number | undefined}  When the daemon that answers was built. */
  built: undefined,
  peers: /** @type {Peer[]} */ ([]),
  get peer() {
    const peer = app.peers.at(-1);
    if (peer === undefined) {
      throw new Error("The mod never connected.");
    }
    return peer;
  },
};

/** @type {{ at: number, owner: object, wake: () => void }[]} */
let timers = [];
/** @type {Set<object>} */
const closed = new Set();
/** @type {{ given?: unknown, opener?: object, copy?: object }}  The panel whose code runs. */
let running = {};
let overlaysOpened = 0;
/** @type {Set<() => void>}  How to draw the panels that asked for it. */
const undrawn = new Set();
/** @type {{ owner: object, settle: (name: string) => void }[]}  The panels that wait for a command. */
let commanded = [];
/** @type {object | null}  The panel that has the keyboard. As seen in Herdr 0.1.21, taking it leaves the mark in `app.panes` where it is. */
let keyboard = null;
/** @type {object | null}  The panel that took the keyboard or got a key last: the person may have clicked into it. */
let typedIn = null;

/** How many cuts are still to come. */
let cuts = 0;
let inPiece = false;
/** @type {typeof globalThis & { __piece?: () => void }} */
const forScript = globalThis;
const script = new vm.Script("globalThis.__piece()");

/**
 * Runs a piece of the mod's code as Herdr does: one that is cut off ends there, and neither `catch` nor `finally` runs. Only `cutOff` cuts
 * it off: if a time limit did, a busy computer would do that too, anywhere. So the limit here fails the test.
 *
 * @param {() => void} work
 */
function piece(work) {
  if (cuts === 0) {
    work();
    return;
  }
  const isNested = inPiece;
  let isCut = false;
  forScript.__piece = work;
  inPiece = true;
  try {
    script.runInThisContext({ breakOnSigint: true, timeout: 10_000 });
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : null;
    if (code === "ERR_SCRIPT_EXECUTION_TIMEOUT") {
      throw new Error("A piece of the mod's code ran too long: over 10 s.", { cause: error });
    }
    if (code !== "ERR_SCRIPT_EXECUTION_INTERRUPTED") {
      throw error;
    }
    isCut = true;
  } finally {
    inPiece = isNested;
    if (!isNested) {
      // After `breakOnSigint`, Bun 1.4.5 ignores ctrl-c until a listener has come and gone.
      const listener = () => undefined;
      process.on("SIGINT", listener).off("SIGINT", listener);
    }
  }
  if (isNested && isCut) {
    cutOff();
  }
}

/** Ends the piece that runs, and with it the one that it runs in. */
function cutOff() {
  // The app goes on with the other pieces that were due.
  drainMicrotasks();
  process.kill(process.pid, "SIGINT");
  for (;;) {
    // Until the signal arrives.
  }
}

/**
 * Lets the piece of code be cut off that makes the next fitting call of a method, before that call does anything.
 *
 * @template {object} T
 * @param {T} object
 * @param {keyof T & string} method
 * @param {(...args: any[]) => boolean} [fits]
 * @returns {{ done: boolean }}  Whether it has been cut off.
 */
export function cutAt(object, method, fits = () => true) {
  const cut = { done: false };
  const own = Object.getOwnPropertyDescriptor(object, method);
  const real = /** @type {(...args: unknown[]) => unknown} */ (object[method]);
  cuts += 1;
  Object.defineProperty(object, method, {
    configurable: true,
    writable: true,
    /** @this {unknown} @param {unknown[]} args */
    value(...args) {
      if (cut.done || !inPiece || !fits(...args)) {
        return real.apply(this, args);
      }
      if (own === undefined) {
        Reflect.deleteProperty(object, method);
      } else {
        Object.defineProperty(object, method, own);
      }
      cut.done = true;
      cuts -= 1;
      cutOff();
    },
  });
  return cut;
}

/** What the mod calls all the time. Herdr can cut its code off at each of these calls. */
const CALLED = /** @type {const} */ ([
  [Map.prototype, ["get", "set", "delete"]],
  [Set.prototype, ["add", "has", "delete"]],
  [Array.prototype, ["push", "shift", "filter", "map", "flatMap", "find", "includes"]],
  [Promise.prototype, ["then"]],
  [Date, ["now"]],
]);

/**
 * Lets the mod's code be cut off at each place in turn where a function calls something, itself or through others: a test calls this with
 * the places it has had until none is left.
 *
 * @param {string} name  Of the function.
 * @param {Set<string>} had  The places where it was cut off before. The new one is added.
 * @returns {{ readonly place: string | null, end: () => void }}  Where it was cut off; null when it was not. `end` is to be called.
 */
export function cutInside(name, had) {
  /** @type {string | null} */
  let place = null;
  let isLooking = false;
  const inside = new RegExp(`at (async )?${name} \\(`);
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 60;
  cuts += 1;
  const look = () => {
    if (place !== null || isLooking || !inPiece) {
      return false;
    }
    isLooking = true;
    const [, , caller = "", ...rest] = (new Error().stack ?? "").split("\n").slice(1);
    const at = /mods\/collie\/((main|host|errand|core\/pieces|flows\/[a-z-]+)\.js:\d+:\d+)/.exec(caller)?.[1];
    const isNew = at !== undefined && inside.test([caller, ...rest].join("\n")) && !had.has(at);
    if (isNew) {
      had.add(at);
      place = at;
      cuts -= 1;
    }
    isLooking = false;
    return isNew;
  };
  const undo = [
    ...CALLED,
    ...[Collie.prototype, Host.prototype, Job.prototype, Reflect.getPrototypeOf(new Job().begin()) ?? {}].map(
      (object) => /** @type {const} */ ([object, Object.getOwnPropertyNames(object)]),
    ),
  ].flatMap(([object, methods]) =>
    methods.flatMap((method) => {
      const own = Object.getOwnPropertyDescriptor(object, method);
      const real = /** @type {unknown} */ (own?.value);
      if (own === undefined || typeof real !== "function" || method === "constructor") {
        return [];
      }
      void Object.defineProperty(object, method, {
        ...own,
        /** @this {unknown} @param {unknown[]} args */
        value(...args) {
          if (look()) {
            cutOff();
          }
          return /** @type {unknown} */ (Reflect.apply(real, this, args));
        },
      });
      return [() => void Object.defineProperty(object, method, own)];
    }),
  );
  return {
    get place() {
      return place;
    },
    end: () => {
      cuts -= place === null ? 1 : 0;
      Error.stackTraceLimit = limit;
      for (const each of undo) {
        each();
      }
    },
  };
}

/** @param {object} frame  Printed as collie prints it: with a code for every sign that is not ASCII. */
function ascii(frame) {
  return JSON.stringify(frame).replace(/[^ -~]/g, (sign) => `\\u${sign.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

/** @param {string} run */
function linesOf(run) {
  return app.printed.get(run) ?? [];
}

/** @param {typeof running} owner */
function isGone(owner) {
  return closed.has(owner) || (owner.opener !== undefined && closed.has(owner.opener));
}

/** @param {number} ms */
function sleep(ms) {
  return new Promise((resolve) => {
    const owner = running.copy ?? running;
    if (!closed.has(owner)) {
      timers.push({
        at: app.now + ms,
        owner,
        wake: () => {
          resolve(undefined);
        },
      });
    }
  });
}

/**
 * @template T
 * @param {() => T | Promise<T>} work
 * @returns {Promise<T>}
 */
function owned(work) {
  return isGone(running) ? new Promise(() => undefined) : Promise.resolve(work());
}

async function connect() {
  if (app.connectTakes > 0) {
    await sleep(app.connectTakes);
  }
  return owned(() => {
    if (!app.listening) {
      throw new Error("Connection refused");
    }
    const owner = running;
    /** @type {(Uint8Array | null)[]} */
    const inbox = [];
    let heard = () => undefined;
    /** @param {string | null} text */
    const push = (text) => {
      inbox.push(text === null ? null : new TextEncoder().encode(text));
      heard();
    };
    /** How many lines of each followed run were sent. */
    const places = /** @type {Map<string, number>} */ (new Map());
    /** @type {Peer} */
    const peer = {
      sent: [],
      closed: false,
      say: (...frames) => {
        running = owner;
        push(frames.map((frame) => `${ascii(frame)}\n`).join(""));
      },
      tell: () => {
        const records = [...places].flatMap(([run, place]) => linesOf(run).slice(place));
        for (const run of places.keys()) {
          places.set(run, linesOf(run).length);
        }
        if (records.length > 0) {
          const cursor = [...places].map(([run, place]) => `${run}@${String(place)}`).join("/");
          peer.say({ more: false, protocol: 1, cursor, records });
        }
      },
      drop: () => {
        running = owner;
        push(null);
      },
    };
    app.peers.push(peer);
    return {
      /** @param {string} text */
      write: (text) =>
        owned(() => {
          /** @type {unknown} */
          const line = JSON.parse(text);
          const request = /** @type {Record<string, unknown>} */ (line);
          const hello = peer.sent.length === 0;
          peer.sent.push(request);
          if (hello) {
            const { since, logs, tail } = /** @type {{ since?: string, logs: string[], tail: number }} */ (line);
            for (const run of logs) {
              const place = since?.split("/").find((part) => part.startsWith(`${run}@`));
              places.set(run, place === undefined ? Math.max(0, linesOf(run).length - tail) : Number(place.slice(run.length + 1)));
            }
          } else if (request["method"] === "follow") {
            const { logs } = /** @type {{ params: { logs: string[] } }} */ (line).params;
            for (const run of [...places.keys()].filter((each) => !logs.includes(each))) {
              places.delete(run);
            }
            for (const run of logs.filter((each) => !places.has(each))) {
              places.set(run, Math.max(0, linesOf(run).length - Number(peer.sent[0]?.["tail"])));
            }
            push(`${JSON.stringify({ id: request["id"], built: app.built, result: {} })}\n`);
          } else {
            const { method, params } = /** @type {{ method: string, params: Record<string, unknown> }} */ (line);
            const answer = app.answers.get(method)?.(params) ?? null;
            if (answer !== null) {
              push(`${ascii({ id: request["id"], built: app.built, ...answer })}\n`);
            }
          }
          peer.tell();
        }),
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
    };
  });
}

/** @param {{ mod: string, props?: object, kind?: string }} spec */
function openOverlay({ mod, props = {}, kind = "dialog" }) {
  const made = mods.get(mod)?.();
  if (made === undefined) {
    throw new Error(`There is no mod ${mod}.`);
  }
  const { overlay } = /** @type {{ overlay?: string }} */ (props);
  overlaysOpened += 1;
  const id = overlay ?? app.overlayId ?? `o${String(overlaysOpened)}`;
  const copy = openCopy(made, { ...props, overlay: id });
  app.overlays.push(Object.assign(copy, { id, mod, kind }));
  undrawn.add(copy.draw);
  // As in Herdr, a copy's programs belong to its opener until the copy's own first timer; the timer is the copy's.
  const opener = running;
  copy.start({ given: copy.given, opener, copy });
  running = opener;
  return id;
}

await mock.module("herdr", () => ({
  checking: () => app.checked,
  /** @param {string} id */
  closeOverlay: (id) => {
    const [overlay] = app.overlays.splice(
      app.overlays.findIndex((each) => each.id === id),
      app.overlays.some((each) => each.id === id) ? 1 : 0,
    );
    const caller = running;
    overlay?.close();
    running = caller;
  },
  /** @param {string} program @param {string[]} args @param {{ on: string | null, cwd?: string }} options */
  exec: (program, args, { on, cwd = "" }) =>
    owned(async () => {
      const line = [program, ...args].join(" ");
      if (app.unread && on !== null && program.startsWith("/bin/")) {
        throw new Error("The machine is out of reach");
      }
      if (program === "/bin/pwd") {
        return { code: 0, stdout: `${app.links.get(cwd) ?? cwd}\n`, stderr: "" };
      }
      if (program === "/bin/cat") {
        const text = app.files.get(`${String(on)}:${String(args[0])}`);
        return { code: text === undefined ? 1 : 0, stdout: text ?? "", stderr: "" };
      }
      app.started.push({ line, on });
      const [, printout] = [...app.programs].find(([part]) => line.includes(part)) ?? [];
      const owner = running;
      try {
        const printed =
          printout === undefined ? { code: 0, stdout: '{"running":true,"socket":"/state/collie.sock"}' } : await printout(args);
        return { stdout: "", stderr: "", ...printed };
      } finally {
        running = owner;
        if (isGone(owner)) {
          await new Promise(() => undefined);
        }
      }
    }),
  focused: () => app.focused,
  /** @param {string[]} args */
  hc: (args) =>
    owned(() => {
      app.started.push({ line: `hc ${args.join(" ")}`, on: null });
      return { code: 0, stdout: JSON.stringify({ machines: app.machines }), stderr: "" };
    }),
  keys: () => app.bindings,
  layout: () => app.layout,
  nextCommand: () =>
    new Promise((settle) => {
      commanded.push({ owner: running, settle });
    }),
  /** @param {{ title: string }} message */
  notify: (message) => {
    app.messages.push(message);
  },
  openOverlay,
  panes: () => app.panes,
  props: () => running.given ?? app.given,
  /** @param {string} path */
  readTextFile: async (path) => {
    if (app.readTakes > 0) {
      await sleep(app.readTakes);
    }
    return owned(() => app.files.get(path) ?? null);
  },
  /** @param {string} name @param {object} args */
  run: (name, args) => {
    if (app.refusal !== "") {
      throw new Error(app.refusal);
    }
    app.commands.push(`${name} ${JSON.stringify(args)}`);
  },
  spaces: () => app.spaces.map((space) => ({ ...space, active: space.id === app.focused.space })),
  /** @param {string} key @param {unknown} value */
  setShared: (key, value) => {
    app.sharedWrites += 1;
    app.shared.set(key, structuredClone(value));
  },
  /** @param {string} key */
  shared: (key) => app.shared.get(key) ?? null,
  settings: () => ({ font_family: "JetBrains Mono", zoom: app.zoom }),
  terminals: () => app.terminals.map((address) => ({ address })),
  theme: () => THEME,
  watchFolder: () => Object.assign(new Promise(() => undefined), { cancel: () => undefined }),
  window: () => ({ visible: app.visible }),
}));
await mock.module("net", () => ({ connect }));

Object.assign(globalThis, {
  localStorage: {
    /** @param {string} key */
    getItem: (key) => app.saved.get(key) ?? null,
    /** @param {string} key @param {string} value */
    setItem: (key, value) => {
      if (app.unsaved !== "") {
        throw new Error(app.unsaved);
      }
      app.saved.set(key, value);
    },
  },
});

export const { default: Collie } = await import("../../mods/collie/main.js");
const { Job } = await import("../../mods/collie/core/pieces.js");
const { Host } = await import("../../mods/collie/host.js");
const { default: Run } = await import("../../mods/collie-run/main.js");
const { default: Test } = await import("../../mods/collie-test/main.js");
const { default: Stop } = await import("../../mods/collie-stop/main.js");

/** @typedef {Partial<InstanceType<typeof Collie>> & Pick<InstanceType<typeof Collie>, "init" | "render">} Copy */

const mods = new Map(
  /** @type {[string, () => Copy][]} */ ([
    ["collie", () => new Collie()],
    ["collie-run", () => new Run()],
    ["collie-test", () => new Test()],
    ["collie-stop", () => new Stop()],
  ]),
);

/** Lets every promise that can settle without the outside world settle. */
async function settled() {
  if (cuts > 0) {
    piece(drainMicrotasks);
  }
  for (let turn = 0; turn < 300; turn += 1) {
    await Promise.resolve();
  }
}

function draw() {
  if (!app.draws) {
    return;
  }
  for (const each of undrawn) {
    each();
  }
}

/** @param {number} ms */
export async function pass(ms) {
  const end = app.now + ms;
  await settled();
  draw();
  await settled();
  for (;;) {
    const [next] = timers.filter(({ at }) => at <= end).sort((a, b) => a.at - b.at);
    if (next === undefined) {
      break;
    }
    timers = timers.filter((timer) => timer !== next);
    app.now = Math.max(app.now, next.at);
    setSystemTime(app.now);
    running = next.owner;
    next.wake();
    await settled();
    draw();
    await settled();
  }
  app.now = end;
  setSystemTime(end);
}

/** @param {Printed[]} records  What runs print now. It reaches the panels that follow them. */
export function print(records) {
  for (const record of records) {
    const earlier = app.printed.get(record.process);
    if (earlier === undefined) {
      app.printed.set(record.process, [record]);
    } else {
      earlier.push(record);
    }
  }
  for (const peer of app.peers.filter((each) => !each.closed)) {
    peer.tell();
  }
  hearThere();
}

/** @type {Set<() => void>}  The calls of `collie events` that wait for news. */
const listeners = new Set();

function hearThere() {
  for (const listener of listeners) {
    listener();
  }
  listeners.clear();
}

/**
 * Collie on another machine, which answers `collie events` as its program does: at once when there is something new, else when the
 * timeout is over. Its cursor is the number of the last frame and the place in each log, such as `2/web-1@14`.
 */
export function collieThere() {
  /** @type {object[]} */
  const frames = [];
  app.programs.set("--json events", async (args) => {
    const owner = running;
    /** @param {string} name */
    const all = (name) => args.flatMap((arg) => (arg.startsWith(`--${name}=`) ? [arg.slice(name.length + 3)] : []));
    const [seen = "0", ...places] = (all("since")[0] ?? "0").split("/");
    const at = Number(seen);
    const end = app.now + Number.parseInt(all("timeout")[0] ?? "0", 10);
    const logs = all("logs").map((run) => {
      const place = places.find((each) => each.startsWith(`${run}@`));
      return {
        run,
        place: place === undefined ? Math.max(0, linesOf(run).length - Number(all("tail")[0])) : Number(place.slice(run.length + 1)),
      };
    });
    for (;;) {
      running = owner;
      const records = logs.flatMap(({ run, place }) => linesOf(run).slice(place));
      const frame = frames[at];
      if (frame !== undefined || records.length > 0 || app.now >= end) {
        const cursor = [String(Math.min(at + 1, frames.length)), ...logs.map(({ run }) => `${run}@${String(linesOf(run).length)}`)].join(
          "/",
        );
        const page = { more: at + 1 < frames.length, protocol: 1, cursor, ...frame, ...(records.length > 0 ? { records } : {}) };
        return { code: 0, stdout: `${ascii(page)}\n` };
      }
      await Promise.race([
        new Promise((resolve) => {
          listeners.add(() => {
            resolve(undefined);
          });
        }),
        sleep(end - app.now),
      ]);
    }
  });
  return {
    /** @param {object} news  What it says next, as a message over the port. */
    say: async (news) => {
      frames.push(news);
      hearThere();
      await pass(1000);
    },
  };
}

/**
 * A reload of the mod, for the copies above everything: each is opened anew with what it was opened for. The old one is not told, and its
 * tasks end.
 *
 * @returns {Promise<Overlay[]>}  The old ones. The mod's modules are not loaded anew here, so a test closes these at its end.
 */
export async function reloadOverlays() {
  const old = app.overlays.splice(0);
  for (const { mod, kind, given, drop } of old) {
    drop();
    running = {};
    openOverlay({ mod, kind, props: /** @type {object} */ (given) });
  }
  await pass(0);
  return old;
}

/**
 * A command of the app, which reaches every open panel.
 *
 * @param {string} name
 * @param {boolean} [newestFirst]  Panels wait in the order in which they were opened, unless a test wants the other one.
 */
export async function command(name, newestFirst = false) {
  const waiting = commanded.filter(({ owner }) => !closed.has(owner));
  if (newestFirst) {
    waiting.reverse();
  }
  commanded = [];
  for (const { owner, settle } of waiting) {
    running = owner;
    settle(name);
    await settled();
  }
  await pass(0);
}

/** @param {string} mod  Opened by a key, wherever the person is. */
export async function globalKey(mod) {
  running = {};
  openOverlay({ mod, kind: "window" });
  await pass(0);
}

/** Opens a panel. It is not drawn yet, so it has started nothing. */
export async function openPanel() {
  const panel = openCopy(new Collie(), app.given);
  panel.start();
  await settled();
  return panel;
}

/**
 * @param {Copy} view
 * @param {unknown} given
 */
function openCopy(view, given) {
  /** @type {unknown} */
  let tree = null;
  const panel = {
    given,
    /** @param {typeof running} [as] */
    start: (as) => {
      setSystemTime(app.now);
      running = as ?? panel;
      if (view instanceof Collie) {
        piece(() => {
          view.init({}, cx);
        });
      } else {
        view.init({}, cx);
      }
      if (view.inputs) {
        panel.input("filter").cx = cx;
        panel.input("search").cx = cx;
        panel.input("target").cx = cx;
        panel.input("device").cx = cx;
      }
    },
    /** Whether the app draws it: not in a tab behind another one. */
    shown: true,
    /** How often it was drawn. */
    drawings: 0,
    /** How often it asked to be drawn. */
    asked: 0,
    get tree() {
      return tree;
    },
    /** How far down the log is scrolled, in points. */
    get logOffset() {
      return view.scrolls?.log.offset().y ?? 0;
    },
    /** The row of the running list that the mod last asked to bring into view. */
    get revealed() {
      return /** @type {import("./kit.js").Scroll | undefined} */ (/** @type {unknown} */ (view.scrolls?.list))?.wanted;
    },
    /** The same, of the list that a global key opened. */
    get revealedInPick() {
      return /** @type {import("./kit.js").Scroll | undefined} */ (/** @type {unknown} */ (view.errand?.scroll))?.wanted;
    },
    /** @param {string | null} id @param {string} name @param {unknown[]} args  Without the context, which the app adds. */
    does: async (id, name, ...args) => {
      running = panel;
      piece(() => {
        handler(tree, id, name)(...args, cx);
      });
      await pass(0);
    },
    /** Whether the last key press went on to the app after the panel. */
    passed: true,
    /** @param {string} keystroke */
    press: (keystroke) => {
      panel.passed = true;
      typedIn = panel;
      return panel.does(null, "on_key_down", { keystroke, ...(keystroke.length === 1 ? { key_char: keystroke } : {}) });
    },
    /** The row that the mod last asked to bring into view, of a tab's list. @param {"history" | "dibs"} tab */
    revealedIn: (tab) => /** @type {import("./kit.js").Scroll | undefined} */ (/** @type {unknown} */ (view.scrolls?.tabs[tab]))?.wanted,
    /** The same, of the report's list, since `wheelReport`. */
    get revealedInReport() {
      return /** @type {import("./kit.js").Scroll | undefined} */ (/** @type {unknown} */ (view.scrolls?.report))?.wanted;
    },
    /** The scroll handle of the report's list, of the problems' or of a list to pick from. @param {"report" | "problems" | "sims"} which */
    scrollOf: (which) => /** @type {import("./kit.js").Scroll} */ (/** @type {unknown} */ (view.scrolls?.[which])),
    /** @param {number} y  Where the wheel moves the report's list to. */
    wheelReport: (y) => {
      if (view.scrolls) {
        Object.assign(view.scrolls.report, { y, wanted: null });
      }
    },
    /** @param {"filter" | "search" | "target" | "device"} field */
    input: (field) => /** @type {InputStand} */ (/** @type {unknown} */ (view.inputs?.[field])),
    /** What the person types into the input that has the focus. @param {string} text @param {number} ms  How long nothing else happens. */
    type: async (text, ms = 100) => {
      const input = [panel.input("filter"), panel.input("search"), panel.input("target"), panel.input("device")].find(
        (each) => each.focused,
      );
      if (input === undefined) {
        throw new Error("No input has the focus.");
      }
      running = panel;
      input.type(text);
      await pass(ms);
    },
    /** Gives the log its place on screen, with characters 7 points wide. @param {number} width @param {number} height */
    layOut: async (width, height) => {
      if (view.scrolls) {
        view.scrolls.log = Object.assign(view.scrolls.log, { height });
      }
      await panel.does("collie-log-sample", "on_size_change", { width: 700, height: 18 });
      await panel.does("collie-log-area", "on_size_change", { width, height });
    },
    /** Gives the panel its size, in the window's pixels. @param {number} width @param {number} height */
    size: async (width, height) => {
      await panel.does("collie-panel", "on_size_change", { width, height });
      await pass(500);
    },
    /** The scroll handle of the help. */
    get helpScroll() {
      return /** @type {import("./kit.js").Scroll} */ (/** @type {unknown} */ (view.scrolls?.help));
    },
    get hasKeyboard() {
      return keyboard === panel;
    },
    /** @param {number} y  Where the log is from now on, without a word to the mod. */
    moveLog: (y) => {
      if (view.scrolls) {
        Object.assign(view.scrolls.log, { y });
      }
    },
    /** @param {number} y  Where the wheel moves the log to. */
    wheelTo: async (y) => {
      panel.moveLog(y);
      await panel.does("collie-log-area", "on_scroll_wheel", {});
      await pass(100);
    },
    draw: () => {
      if (panel.shown && !closed.has(panel)) {
        undrawn.delete(panel.draw);
        panel.drawings += 1;
        running = panel;
        piece(() => {
          tree = view.render(/** @type {import("gpui-kit").Context} */ (/** @type {unknown} */ (cx)));
        });
      }
    },
    /** Ends its tasks, without a word to the mod. */
    drop: () => {
      closed.add(panel);
      timers = timers.filter(({ owner }) => owner !== panel);
      undrawn.delete(panel.draw);
    },
    close: () => {
      panel.drop();
      running = panel;
      piece(() => {
        view.close?.();
      });
    },
    /** As `close`, but its timers go off once more before its tasks end, as seen in Herdr 0.1.21. */
    closeLate: async () => {
      running = panel;
      view.close?.();
      const late = timers.filter(({ owner }) => owner === panel);
      timers = timers.filter(({ owner }) => owner !== panel);
      for (const { wake } of late) {
        running = panel;
        wake();
        await settled();
      }
      panel.drop();
    },
  };
  const cx = /** @type {import("gpui-kit").AsyncContext} */ (
    /** @type {unknown} */ ({
      focus_handle: () => ({
        focus: () => {
          keyboard = panel;
          typedIn = panel;
          InputStand.leave();
        },
        is_focused: () => typedIn === panel,
      }),
      stop_propagation: () => {
        panel.passed = false;
      },
      /** @param {string} text */
      write_to_clipboard: (text) => {
        app.copied = text;
      },
      /** @param {string} url */
      open_url: (url) => {
        app.opened.push(url);
      },
      notify: () => {
        panel.asked += 1;
        undrawn.add(panel.draw);
      },
      sleep,
      timer: {
        /** @param {number} ms @param {(cx: unknown) => void} work */
        every: (ms, work) => {
          const owner = running.copy ?? running;
          let isOn = true;
          const wait = () => {
            if (isOn && !closed.has(owner)) {
              timers.push({
                at: app.now + ms,
                owner,
                wake: () => {
                  // As seen in Herdr 0.1.21, a call that is cut off does not end the timer.
                  piece(() => {
                    work(cx);
                  });
                  wait();
                },
              });
            }
          };
          wait();
          return {
            cancel: () => {
              isOn = false;
            },
          };
        },
      },
      /** @param {(cx: unknown) => Promise<void>} work */
      spawn: (work) => {
        void work(cx);
      },
    })
  );
  return panel;
}
