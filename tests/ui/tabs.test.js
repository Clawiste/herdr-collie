import { describe, expect, test } from "bun:test";
import { reduce } from "../../mods/collie/state/reducer.js";
import { textIn } from "../support/kit.js";
import { AT, drawPanel, knowing } from "../support/panel.js";
import { choice, process, SIMULATORS, target } from "../support/samples.js";

/** @typedef {import("../../mods/collie/state/reducer.js").Message} Message */

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const TARGETS = [
  target("web"),
  target("ios", { kind: "app", sim: choice() }),
  target("api"),
  target("gen", { kind: "build" }),
  target("docs", { dir: "/code/app/docs" }),
];
const WEB = process("web-1", { port: 8080, since: AT - 12 * MINUTE, leases: [4] });

/** @param {string} id @param {Parameters<typeof process>[1]} different */
function past(id, different) {
  return process(id, { state: "exited", code: 0, since: AT - 2 * DAY, ended_at: AT - 2 * DAY + 72_000, ...different });
}
const HOUR = 60 * MINUTE;
const HISTORY = [
  past("core tests-9", {
    state: "crashed",
    code: 101,
    ended_at: AT - 4 * MINUTE,
    tests: { passed: 41, failed: 2, skipped: 0, duration_ms: 1800 },
  }),
  past("cargo clippy-8", { kind: "exec", ended_at: AT - 11 * MINUTE }),
  past("api-7", { state: "stopped", code: null, ended_at: AT - 16 * MINUTE }),
  past("worker-6", { state: "crashed", code: 65, ended_at: AT - 2 * HOUR }),
  past("api-5", {
    state: "crashed",
    code: null,
    signal: 9,
    ended_at: AT - 3 * HOUR,
    worktree: "/code/export",
    dir: "/code/export",
    branch: "feature/export",
  }),
  past("ios-app-4", {
    kind: "build",
    ended_at: AT - 12 * HOUR - 34 * MINUTE,
    worktree: "/code/login",
    dir: "/code/login/ios",
    branch: "fix/login",
  }),
  past("shop-3", { ended_at: AT - 13 * HOUR, worktree: "/code/shop", dir: "/code/shop" }),
  past("unit-2", { scope: "some-tests" }),
];
/** @type {Message[]} */
const REPOS = ["/code/export", "/code/login"].map((worktree) => ({ kind: "repo", worktree, repo: "/code/app/.git" }));
const LEASE = { id: 4, resource: "port", port: 8080, holder: "herdr-collie", agent: null, acquired_at: AT - 12 * MINUTE };
const LEASES = [
  LEASE,
  {
    id: 5,
    resource: "simulator",
    simulator: { name: "collie-ios-1", udid: "U-1", device: "iPhone 17 Pro", runtime: "iOS 26.5" },
    holder: "claude:12",
    agent: "reviewer",
    acquired_at: AT - MINUTE,
  },
  {
    id: 6,
    resource: "simulator",
    simulator: { name: "collie-pad", udid: "U-2", device: "iPad Air", runtime: "iOS 26.5" },
    holder: "claude:12",
    agent: null,
    acquired_at: AT - 20 * MINUTE,
  },
];
const IOS_RUN = process("ios-app-2", {
  kind: "app",
  state: "building",
  progress: { done: 31, total: 126, unit: "crates" },
  since: AT - 2 * MINUTE,
  output_at: AT,
  leases: [5],
});
const WAITING = process("docs-3", { state: "queued", awaits_slot: true, holder: "claude:12", since: AT - MINUTE });
/** Two runs that hold something, one that waits, and a dib and a waiting agent without a run. */
const HOLDING = [WEB, IOS_RUN, WAITING];
const BUILDS = {
  cap: 2,
  running: ["ios-app-2"],
  short_of: null,
  remote: { host: "macmini", cap: 2, running: 1, queued: 0 },
};
const QUEUE = [{ resource: "device", holder: "claude:14", agent: null, device: { name: "Test phone" } }];

/** @param {ReturnType<typeof knowing>} what @param {Message[]} messages  What the person does. */
function shown({ known, state }, ...messages) {
  return { known, state: messages.reduce((last, message) => reduce(last, message).state, state) };
}

/** @param {string} keystroke @returns {Message} */
function key(keystroke) {
  return { kind: "key", keystroke };
}

/** The rows of the running list, without what is around them. @param {string} drawing */
function runningList(drawing) {
  return /^( *).*id\("collie-running"\).*\n(?:\1 .*\n)*/m.exec(drawing)?.[0];
}

describe.each([280, 700, 1400])("at %d", (width) => {
  const what = shown(knowing([WEB], {}, { targets: TARGETS, history: HISTORY }), ...REPOS);
  /** @param {Message[]} messages */
  const list = (...messages) => runningList(drawPanel({ ...shown(what, ...messages), width, height: 800 }));

  test("the folded ended runs are one line, about the last of them", () => {
    expect(list()).toMatchSnapshot();
  });

  test("the open ended runs say how each one ended, and in which other worktree", () => {
    expect(list(key("3"), { kind: "run-pressed", run: "worker-6" })).toMatchSnapshot();
  });

  const holding = knowing(HOLDING, { leases: LEASES, queue: QUEUE, builds: BUILDS }, { targets: TARGETS, history: HISTORY });
  /** @param {Message[]} messages */
  const held = (...messages) => runningList(drawPanel({ ...shown(holding, ...messages), width, height: 800 }));

  test("what the runs hold, who waits, and what is held without a run", () => {
    expect(held()).toMatchSnapshot();
  });

  test("the selected dib has its buttons in its place, under a run and without one", () => {
    expect(held(key("4"), key("4"))).toMatchSnapshot();
    expect(held(key("4"), key("4"), key("4"))).toMatchSnapshot();
  });

  test("the selected dib has both buttons and its whole name in a tooltip, however long that is", () => {
    const device = "iPad Pro 13-inch (M4) with a long name of its own";
    const leases = LEASES.map((lease) => ("simulator" in lease ? { ...lease, simulator: { ...lease.simulator, device } } : lease));
    const long = knowing(HOLDING, { leases, queue: QUEUE, builds: BUILDS }, { targets: TARGETS, history: HISTORY });
    for (const presses of [2, 3]) {
      const messages = Array.from({ length: presses }, () => key("4"));
      const drawing = runningList(drawPanel({ ...shown(long, ...messages), width, height: 800 }));
      expect(drawing).toContain('id("collie-renew")');
      expect(drawing).toContain('id("collie-release")');
      expect(drawing).toContain(`tooltip("${device} · 26.5`);
    }
  });

  test("a dib that is gone leaves no row selected but the run on show", () => {
    const { snapshot } = holding.known;
    const drawing = held(key("4"), key("4"), {
      ...snapshot,
      kind: "processes",
      leases: LEASES.filter(({ id }) => id !== 5),
      terminals: new Set(),
      completeAt: AT,
    });
    expect(drawing).not.toContain("collie-release");
    expect(drawing).not.toContain("iPhone 17 Pro");
    expect(drawing?.match(/bg\("#selected"\)/g)).toHaveLength(1);
  });
});

test.each([280, 700])("folded at %d, the running list is one line that says how many run and how many wait", (width) => {
  const what = knowing(HOLDING, { leases: LEASES, builds: BUILDS }, { targets: TARGETS, history: HISTORY });
  const drawing = drawPanel({ ...shown(what, key("z")), width, height: 800 });
  expect(drawing).toContain('"\u25b8 RUNNING \u00b7 3"');
  expect(drawing).toContain('"1 waiting"');
  expect(drawing).not.toContain("RECENT");
  expect(drawing).not.toContain('id("collie-running")');
});

test("more ended runs are offered only while there are some, and one of only some tests says so", () => {
  const what = shown(knowing([WEB], {}, { targets: TARGETS, history: HISTORY }), ...REPOS, key("3"));
  expect(drawPanel(what)).toContain('"\u2193 more"');
  const all = drawPanel(shown(what, { kind: "more-pressed" }));
  expect(all).not.toContain('"\u2193 more"');
  expect(all).toContain('"(only)"');
  expect(all).not.toContain('"shop"');
});

test("the bottom line names the keys of a selected dib, and what else its release does", () => {
  const what = knowing([WEB], { leases: LEASES }, { targets: TARGETS });
  const hints = (/** @type {Message[]} */ ...messages) =>
    [...drawPanel(shown(what, ...messages)).matchAll(/id\("collie-hint-([^"]+)"\)/g)].map(([, cap]) => cap);
  expect(hints(key("4")).slice(0, 3)).toEqual(["x", "n", "4"]);
  expect(hints()).not.toContain("x");
  expect(drawPanel(shown(what, key("4")))).toContain('"release, stops web"');
  expect(drawPanel(shown(what, key("4"), key("4")))).toContain('"release, deletes the simulator"');
});

test("without dibs and ended runs, the running list has no line about either", () => {
  const live = knowing([WEB]);
  const drawing = drawPanel(shown(live, key("4"), key("3")));
  expect(drawing).not.toContain("held without a run");
  expect(drawing).not.toContain("holds ");
  expect(drawing).not.toContain("RECENT");
});

/** @param {string} error @param {ReturnType<typeof knowing>} what */
function failing(error, what) {
  const { reads } = what.state;
  /** @type {Message} */
  const message = { kind: "reads", reads: { ...reads, targets: { kind: "failed", last: null, error } } };
  return shown(what, message);
}

test("with nothing to show, the whole panel says why", () => {
  expect(drawPanel(knowing([]))).toMatchSnapshot();
  expect(drawPanel(shown(knowing([]), { kind: "tuist", file: "Project.swift" }))).toMatchSnapshot();
  expect(drawPanel(failing("collie.toml: expected `=` at line 3", knowing([])))).toMatchSnapshot();
});

test.each([
  ["the whole panel", []],
  ["the list of targets", [WEB]],
])("the lines that a TOML error quotes keep their spaces and are in the font for code, in %s", (_where, runs) => {
  const quoted = ["  |", "1 | [tasks.web", "  |           ^"];
  const error = ["/code/app/collie.toml: TOML parse error at line 1, column 11", ...quoted, "unclosed table, expected `]`"].join("\n");
  const lines = drawPanel(shown(failing(error, knowing(runs)), key("1"))).split("\n");
  for (const line of quoted) {
    const at = lines.findIndex((each) => each.trim() === JSON.stringify(line));
    expect(lines[at - 1]).toContain('truncate font_family("JetBrains Mono")');
  }
  expect(lines.some((line) => line.trim() === '"unclosed"')).toBe(true);
});

test("with runs to show, a mistake in collie.toml stays in the list of targets", () => {
  const what = failing("collie.toml: expected `=` at line 3", knowing([WEB]));
  expect(drawPanel(what)).not.toContain("collie.toml");
  const drawing = drawPanel(shown(what, key("1")));
  expect(drawing).toContain('"RUNNING \u00b7 1"');
  expect(drawing).toMatchSnapshot();
});

/** @param {string} title */
function inRed(title) {
  return new RegExp(`text_color\\("#blocked"\\)\\n\\s*"${title}"`);
}

test("a read that fails keeps the rows of the one before and says why", () => {
  const what = knowing([WEB], {}, { targets: TARGETS, history: HISTORY });
  const { reads } = what.state;
  /** @type {Message} */
  const failed = {
    kind: "reads",
    reads: {
      ...reads,
      targets: { kind: "failed", last: TARGETS, error: "collie took too long" },
      history: { kind: "failed", last: HISTORY, error: "the database is locked" },
    },
  };
  const inTargets = drawPanel(shown(what, failed, key("1")));
  expect(inTargets).toContain('"docs"');
  expect(textIn(inTargets)).toContain("collie took too long");
  expect(inTargets).not.toContain("No targets found");
  expect(inTargets).toMatch(inRed("couldn't read the targets"));
  const opened = shown(what, failed, key("3"));
  expect(drawPanel(opened)).toContain('"cargo clippy"');
  expect(reduce(shown(what, failed).state, key("3")).effects).toContainEqual({
    kind: "say",
    text: "couldn't read the history: the database is locked",
  });
});

test("on the first screen, with nothing running, the line under the content's tabs has the accent, since that has the keys", () => {
  const ended = { ...WEB, state: /** @type {const} */ ("exited"), code: 0, ended_at: AT - MINUTE };
  const accents = (/** @type {string} */ drawing) => drawing.match(/border_b\(1\) border_color\("#accent"\)/g)?.length;
  const first = knowing([ended], {}, { targets: TARGETS });
  expect(accents(drawPanel(first))).toBe(1);
  expect(accents(drawPanel(shown(first, key("j"))))).toBe(1);
});

test("a target that never ran has the accent under the content's tabs, and the bottom line names only keys that do something there", () => {
  const first = knowing([], {}, { targets: TARGETS });
  const picked = shown(first, key("1"), { kind: "target-picked", name: "api", dir: "/code/app" });
  for (const what of [first, picked]) {
    const drawing = drawPanel(what);
    expect(drawing.match(/border_b\(1\) border_color\("#accent"\)/g)).toHaveLength(1);
    const hints = [...drawing.matchAll(/id\("collie-hint-([^"]+)"\)/g)].map(([, cap]) => cap);
    expect(hints).toEqual(["r", "1", "p"]);
  }
});

test("who waits is news also when the leases stay the same", () => {
  const what = knowing([WEB], { leases: LEASES }, { targets: TARGETS });
  expect(drawPanel(what)).not.toContain("claude:14");
  /** @type {Message} */
  const queued = { ...what.known.snapshot, kind: "processes", queue: QUEUE, terminals: new Set(), completeAt: AT };
  expect(drawPanel(shown(what, queued))).toContain("claude:14");
});

const IOS = target("ios", { kind: "app", sim: choice() });

/** @type {[string, import("../../mods/collie/core/protocol.js").SimChoice, string[]][]} */
const BARS = [
  ["a simulator", choice({ slim: ["photos"] }), ['"iOS 26.5 \u25be"', '"iPhone 17 Pro \u25be"', '"Head off"']],
  ["one that is not installed", choice({ installed: false }), ['"iOS 26.5 (not installed) \u25be"']],
  [
    "a device",
    choice({ physical: { udid: "D-1", name: "Test phone", model: "iPhone 16 Pro", os: "26.5", state: "connected" } }),
    ['"Test phone \u25be"', "iPhone 16 Pro"],
  ],
];

test.each(BARS)("the simulator bar with %s", (_what, sim, texts) => {
  const drawing = drawPanel(knowing([], {}, { targets: [{ ...IOS, sim }], sims: SIMULATORS }));
  for (const text of texts) {
    expect(drawing).toContain(text);
  }
  expect(drawing).toMatchSnapshot();
});

test("the lists of runtimes and devices, and what the device list says when nothing matches", () => {
  const ios = knowing([], {}, { targets: [IOS], sims: SIMULATORS });
  expect(drawPanel(shown(ios, key("i")))).toMatchSnapshot();
  expect(drawPanel(shown(ios, key("d"), { kind: "typed", field: "device", text: "17" }))).toMatchSnapshot();
  expect(drawPanel(shown(ios, key("d"), { kind: "typed", field: "device", text: "watch" }))).toContain("no device matching");
});

test("where a row to pick is too narrow, its facts are cut before its name", () => {
  const drawing = drawPanel({ ...shown(knowing([], {}, { targets: [IOS], sims: SIMULATORS }), key("d")), width: 280, height: 800 });
  const rows = drawing.split("\n").filter((line) => line.includes("truncate") && line.includes("flex_shrink("));
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.every((line) => line.includes("flex_shrink(1000)") && line.includes("text_size(12)"))).toBe(true);
});

test("while collie looks for simulators, the bar and the list say so", () => {
  const { known, state } = knowing([], {}, { targets: [{ ...IOS, sim: null }] });
  const loading = { known, state: { ...state, reads: { ...state.reads, sims: { kind: /** @type {const} */ ("loading"), last: null } } } };
  expect(drawPanel(shown(loading, key("i"))).match(/"loading simulators…"/g)).toHaveLength(2);
});

test("a list opened before the targets are read says that it loads", () => {
  const { known, state } = knowing([process("ios-1", { kind: "app" })]);
  const unread = { known, state: { ...state, reads: { ...state.reads, targets: { kind: /** @type {const} */ ("loading"), last: null } } } };
  for (const opens of ["i", "d"]) {
    expect(drawPanel(shown(unread, key(opens)))).toContain('"loading simulators\u2026"');
  }
});

test("a target that is only built has a Build button in place of Run", () => {
  const drawing = drawPanel(knowing([], {}, { targets: [target("gen", { kind: "build" })] }));
  expect(drawing).toContain('"▶ Build"');
  expect(drawing).not.toContain('"▶ Run"');
});

test("without a runtime the bar says that none is installed", () => {
  const none = knowing([], {}, { targets: [{ ...IOS, sim: null }], sims: { runtimes: [], physical: [] } });
  expect(drawPanel(none)).toContain('"no iOS runtimes installed"');
});

test("the question before a target is taken over", () => {
  const start = { name: "web", dir: "/code/app", only: [] };
  const held = "web is held by claude:12 (reviewer); pass --take to take it over";
  const running = knowing(
    [process("web-1", { holder: "claude:12", agent: "reviewer", since: AT - 12 * MINUTE })],
    {},
    { targets: TARGETS },
  );
  /** @type {Message} */
  const refused = { kind: "started", start: { ...start, verb: "Restart" }, turn: 1, ran: { kind: "held", refusal: held }, now: AT };
  const drawing = drawPanel(shown(running, key("r"), refused));
  expect(drawing).toContain('"Take over web?"');
  expect(drawing).toMatchSnapshot();
});

test("the banner of an older daemon, over a panel that works", () => {
  const drawing = drawPanel({ ...knowing([WEB]), outdated: true });
  expect(drawing).toContain("the daemon is an older build");
  expect(drawing).toContain('"web"');
});
