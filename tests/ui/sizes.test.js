import { expect, test } from "bun:test";
import { LogRows } from "../../mods/collie/core/log-rows.js";
import { RunLog } from "../../mods/collie/core/records.js";
import { testsKey } from "../../mods/collie/flows/test-reads.js";
import { reduce } from "../../mods/collie/state/reducer.js";
import { AT, drawPanel, knowing } from "../support/panel.js";
import { choice, problem, problems, process, result, SIMULATORS, target } from "../support/samples.js";

/** @typedef {import("../../mods/collie/state/reducer.js").Message} Message */

const MINUTE = 60_000;
const SIZES = /** @type {const} */ ([
  [280, 800],
  [368, 800],
  [519, 800],
  [520, 800],
  [859, 800],
  [860, 800],
  [1400, 800],
  [280, 300],
  [520, 240],
  [1400, 200],
]);

const LONG = "a-target-with-a-very-long-name-\u6587\u5b57";
const RUNS = [
  process("web-1", { target: LONG, port: 8080, since: AT - 12 * MINUTE, output_at: AT }),
  process("cargo test-2", { kind: "exec", agent: "reviewer", holder: "claude:12", since: AT - 9 * MINUTE }),
  process("unit-3", {
    kind: "test",
    since: AT - 5 * MINUTE,
    state: "crashed",
    code: 101,
    ended_at: AT - 4 * MINUTE,
    tests: { passed: 1200, failed: 34, skipped: 5, duration_ms: 1800 },
  }),
];
const TARGETS = [target(LONG), target("unit", { kind: "test" }), target("app", { kind: "app" })];
const PROBLEMS = problems([
  problem("Sources/A/Very/Long/Path/CartView.swift", 12, { kind: "warning", message: "variable 'cart' was never mutated", new: true }),
  problem("src/money.rs", 90, { kind: "lint", rule: "clippy::float_cmp", message: "strict comparison of `f32`" }),
  problem("src/cart.rs", 3, { kind: "todo", tag: "TODO", message: "read the tax rate from the config", new: null }),
]);

function log() {
  const lines = new RunLog();
  for (const [ts, line] of ["listening on 8080", "GET /cart 200", "slow query"].entries()) {
    lines.append({ process: "web-1", ts, line });
  }
  lines.caughtUp = true;
  return new LogRows(lines, 40, { ...knowing([]).state.view, columns: [] }, 48213);
}

/** @param {string} keystroke @returns {Message} */
function key(keystroke) {
  return { kind: "key", keystroke };
}

/** @type {Message} */
const RESULTS = {
  kind: "tests",
  results: new Map(
    /** @type {const} */ ([testsKey({ kind: "target", name: "unit", dir: "/code/app" }), testsKey({ kind: "run", id: "unit-3" })]).map(
      (of) => [
        of,
        {
          kind: "ready",
          value: {
            sep: "::",
            tests: [
              result("a::one", "passed", { process: "unit-3" }),
              result("a::two", "failed", { process: "unit-3", failure: { message: "timed out", cursor: "at-1" } }),
            ],
          },
        },
      ],
    ),
  ),
};

/** @type {[string, Message[]][]} */
const VIEWS = [
  ["the log", []],
  ["the log with a filter being typed", [key("f")]],
  ["the lists hidden", [key("z")]],
  ["the ended runs open", [key("3")]],
  ["the tests", [RESULTS, key("1"), { kind: "typed", field: "target", text: "unit" }, key("enter"), key("2"), key("j")]],
  ["the list of targets", [key("1")]],
  ["the problems", [key("p")]],
  ["the help", [key("?")]],
];

/**
 * The screen in short: what has a fixed size, what can be clicked, and every text, in their order.
 *
 * @param {string} tree
 */
function outline(tree) {
  return tree
    .split("\n")
    .flatMap((line) => {
      const [, indent = "", text] = /^( *)(".*")$/.exec(line) ?? [];
      if (text !== undefined) {
        return [`${indent}${text}`];
      }
      const said = line.match(/(?<= )(id|w|h)\((?!"100%"|1\))[^)]*\)/g) ?? [];
      return said.length === 0 ? [] : [`${/^ */.exec(line)?.[0] ?? ""}${said.join(" ")}`];
    })
    .join("\n");
}

/** @param {readonly [number, number]} size @param {Message[]} messages */
function drawing([width, height], messages) {
  const { known, state } = knowing(RUNS, {}, { targets: TARGETS, problems: { kind: "ready", value: PROBLEMS } });
  return drawPanel({
    known,
    state: messages.reduce((last, message) => reduce(last, message).state, state),
    log: log(),
    width,
    height,
    cells: { width: width - 40, character: 7 },
  });
}

for (const [view, messages] of VIEWS) {
  test.each(SIZES)(`${view} at %d by %d`, (width, height) => {
    expect(outline(drawing([width, height], messages))).toMatchSnapshot();
  });
}

test("with the lists hidden and no run, the header says so and shows them again", () => {
  const { known, state } = knowing([], {}, { targets: TARGETS });
  const hidden = drawPanel({ known, state: reduce(state, key("z")).state });
  expect(hidden).toMatch(/id\("collie-running"\).*on_click\(fn\)\n +"nothing running"/);
});

test.each(SIZES)("the log, the running list, the help and the close button are there at %d by %d", (width, height) => {
  const drawn = drawing([width, height], []);
  expect(drawn).toContain("collie-log-area");
  expect(drawn).toContain("collie-help");
  expect(drawn).toContain("collie-quit");
  expect(drawn).toContain("collie-running-block");
});

test.each(VIEWS)("whatever can be clicked has a hover colour, unless it is chosen: %s", (_view, messages) => {
  for (const size of SIZES) {
    const plain = drawing(size, messages)
      .split("\n")
      .filter((line) => line.includes("on_click(fn)") && !line.includes("hover("));
    // A click beside a sheet closes it, one between its rows does nothing, and what is chosen already has a colour of its own.
    const without = ['id("collie-sheet")', 'id("collie-pick-list")', 'bg("#selected")', 'border_b(2) border_color("#accent")'];
    expect(plain.filter((line) => !without.some((part) => line.includes(part)))).toEqual([]);
  }
});

test.each([
  [250, "/", "collie-search", "collie-filter"],
  [280, "f", "collie-filter", "collie-search"],
])("in a narrow log of %d the field that is typed into gets the row: %s", (width, opens, typed, other) => {
  const drawn = drawing([width, 800], [key(opens)]);
  expect(outline(drawn)).toContain(`id("${typed}") w(${String(width - 28)})`);
  expect(drawn).not.toContain(`id("${other}")`);
  expect(drawn).not.toContain("collie-clear");
  const wider = drawing([368, 800], [key(opens)]);
  expect(wider).toContain(`id("${typed}")`);
  expect(wider).toContain("collie-clear");
});

test("a pane of a quarter window names its search field by the key alone, as a docked panel does", () => {
  expect(drawing([250, 800], [])).toContain('"placeholder":"/"');
  expect(drawing([368, 800], [])).toContain('"placeholder":"search"');
});

test("with 712 points for the content, the tools stand in one row with the widest counts", () => {
  const lines = new RunLog();
  const levels = /** @type {const} */ (["error", "warn", "info"]);
  for (let ts = 0; ts < 5000; ts += 1) {
    lines.append({ process: "web-1", ts, line: "x", level: levels[ts % 3] ?? "info" });
  }
  const { known, state } = knowing(RUNS);
  const drawn = drawPanel({ known, state, log: new LogRows(lines, 40, state.view, 0), width: 1002, height: 800 });
  for (const label of ["Err 1667", "Warn 1667", "Info 1666", "Clear", "Filter"]) {
    expect(drawn).toContain(`"${label}"`);
  }
  const [, search] = /id\("collie-search"\) w\(([\d.]+)\)/.exec(outline(drawn)) ?? [];
  expect(Number(search)).toBeGreaterThanOrEqual(90);
});

test("the tools have one All and every level and source, the sources further away, at every width", () => {
  for (const width of [280, 368, 519, 700, 860, 1002, 1400]) {
    const drawn = drawing([width, 800], []);
    expect(drawn.match(/"All"/g)).toHaveLength(1);
    for (const id of ["level-error", "level-warn", "level-info", "source-build", "source-stdout", "source-stderr"]) {
      expect(drawn).toContain(`id("collie-${id}")`);
    }
    expect(drawn).toContain("gap(16)");
    expect(drawn).toContain('tooltip("Search the log (/)")');
  }
});

test("a message that is cut is whole in its tooltip", () => {
  const text = "couldn't stop web: the daemon said something very long about it, \u6587\u5b57 included";
  const { known, state } = knowing(RUNS);
  const said = reduce(state, { kind: "said", text, until: AT + 1000 }).state;
  expect(drawPanel({ known, state: said, width: 280, height: 800 })).toContain(`tooltip("${text}")`);
  expect(drawPanel({ known, state: said, width: 1400, height: 800 })).not.toContain(`tooltip("${text}")`);
});

test("header facts that are cut are whole in a tooltip", () => {
  const holder = "a-very-long-name-".repeat(8);
  const { known, state } = knowing([process("web-1", { holder, since: AT - MINUTE })]);
  for (const width of [280, 520]) {
    const tooltip = drawPanel({ known, state, width, height: 800 })
      .split("\n")
      .find((line) => line.includes('id("collie-fact-') && line.includes("tooltip(") && line.includes(holder));
    expect(tooltip).toBeDefined();
  }
});

test("a simulator's names and notes that are cut are whole in a tooltip", () => {
  const device = "iPhone 17 Pro Max with a very long name that nobody can read at this width";
  const simulator = { name: "collie-app", udid: "U-1", device: "iPad Pro", runtime: "iOS 26.4" };
  const notes = "running: iPad Pro \u00b7 26.4 \u00b7 applies on next run (r to restart)";
  /** @param {string} device_name @param {number} width */
  const at = (device_name, width) => {
    const { known, state } = knowing(
      [process("app-1", { since: AT - MINUTE, simulator })],
      {},
      { targets: [target("app", { kind: "app", sim: choice({ device_name }) })], sims: SIMULATORS },
    );
    return drawPanel({ known, state, width, height: 800 });
  };
  expect(at("iPhone 17 Pro", 520)).toContain(`id("collie-sim-note") tooltip("${notes}")`);
  expect(at("iPhone 17 Pro", 1800)).not.toContain(`tooltip("${notes}")`);
  for (const width of [280, 520]) {
    expect(at(device, width)).toContain(`tooltip("${device} \u00b7 ${notes}")`);
  }
});

test("a simulator's note names r only for a run that r restarts", () => {
  const simulator = { name: "collie-app", udid: "U-1", device: "iPad Pro", runtime: "iOS 26.4" };
  /** @param {string} kind @param {string | null} away */
  const drawn = (kind, away = null) => {
    const run = process("app-1", { kind, since: AT - MINUTE, simulator });
    const { known, state } = knowing([run], {}, { targets: [target("app", { kind: "app", sim: choice() })], sims: SIMULATORS });
    return drawPanel({ known, state: reduce(state, { kind: "away", machine: away }).state, width: 1800, height: 800 });
  };
  expect(drawn("app")).toContain("applies on next run (r to restart)");
  for (const drawing of [drawn("exec"), drawn("app", "mini")]) {
    expect(drawing).toContain("applies on next run");
    expect(drawing).not.toContain("r to restart");
  }
});

test("a simulator's line keeps its two lists and both switches at every width", () => {
  for (const [width] of SIZES) {
    const { known, state } = knowing(
      [process("app-1", { since: AT - MINUTE })],
      {},
      { targets: [target("app", { kind: "app", sim: choice({ device_name: "iPhone 17 Pro Max with a long name" }) })], sims: SIMULATORS },
    );
    const drawn = drawPanel({ known, state, width, height: 800 });
    for (const id of ["collie-runtime", "collie-device", "collie-head", "collie-slim"]) {
      expect(drawn).toContain(id);
    }
  }
});
