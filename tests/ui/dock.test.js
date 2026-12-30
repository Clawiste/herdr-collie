import { expect, test } from "bun:test";
import { withoutShell } from "../../mods/collie/core/actions.js";
import { reduce } from "../../mods/collie/state/reducer.js";
import { AT, drawPanel, knowing } from "../support/panel.js";
import { problem, problems, process, target } from "../support/samples.js";

const WIDTHS = [280, 368, 900];
const MINUTE = 60_000;
const KNOWN = knowing(
  [
    process("web-1", { port: 8080, since: AT - 12 * MINUTE, output_at: AT }),
    process("unit-3", { kind: "test", since: AT - 5 * MINUTE, state: "crashed", code: 101, ended_at: AT - 4 * MINUTE }),
  ],
  {},
  {
    targets: [target("web"), target("unit", { kind: "test" })],
    problems: { kind: "ready", value: problems([problem("src/money.rs", 90, { message: "strict comparison" })]) },
  },
);
const PROBLEMS = { ...KNOWN, state: reduce(KNOWN.state, { kind: "key", keystroke: "p" }).state };

/** @type {[string, Partial<Parameters<typeof drawPanel>[0]>][]} */
const VIEWS = [
  ["the log", KNOWN],
  ["the problems", PROBLEMS],
  ["a folder with nothing in it", knowing([])],
  ["loading", { connection: { kind: "connecting", since: AT - 300 } }],
  ["an error", { connection: { kind: "gone", lastTryAt: AT } }],
];

/** @param {number} width @param {Partial<Parameters<typeof drawPanel>[0]>} shown */
function docked(width, shown) {
  return drawPanel({ dock: "/code/app", width, height: 800, cells: { width: width - 40, character: 7 }, ...shown });
}

for (const [view, shown] of VIEWS) {
  test.each(WIDTHS)(`docked, ${view} at %d`, (width) => {
    expect(docked(width, shown)).toMatchSnapshot();
  });
}

test.each(WIDTHS)("docked at %d, every view has the header of Files and none has a close button or a border of its own", (width) => {
  for (const [, shown] of VIEWS) {
    const [panel = "", header = "", ...rest] = docked(width, shown).split("\n");
    expect(panel).not.toMatch(/border|bg\(/);
    expect(header).toContain("h(32)");
    expect(header).not.toContain("border");
    expect(rest.slice(0, 4).join("\n")).toMatch(/"Collie"[^]*"app"/);
    expect(rest.join("\n")).not.toContain("collie-quit");
  }
});

test.each([280, 368])("docked at %d, why the shell's variables are missing is whole in the message's tooltip", (width) => {
  const text = `started web ${withoutShell({ shell: "zsh", why: "late" })}`;
  const { state } = reduce(KNOWN.state, { kind: "said", text, until: AT + 1000 });
  expect(docked(width, { ...KNOWN, state })).toContain(`tooltip("${text}")`);
});

test("docked, a panel with nothing else to show explains why, as the full pane does", () => {
  for (const [connection, code] of /** @type {const} */ ([
    [{ kind: "port-off" }, "~/.config/collie/config.toml"],
    [{ kind: "wrong-protocol", daemon: 0 }, "collie daemon stop"],
    [{ kind: "refused-token" }, "desktop.json"],
    [{ kind: "gone", lastTryAt: AT }, "collie daemon"],
  ])) {
    expect(docked(280, { connection })).toContain(`"${code}"`);
  }
  expect(docked(280, knowing([]))).toContain('"collie.toml"');
  const failed = docked(280, { connection: { kind: "not-started", reason: "no space left" } });
  expect(failed.match(/"space"|space left/g)).toHaveLength(1);
});

test("docked, a state over data that is still shown stays a short banner", () => {
  const drawn = docked(280, { ...KNOWN, connection: { kind: "port-off" } });
  expect(drawn).toContain("Collie's port was turned off in its config.");
  expect(drawn).not.toContain("config.toml");
});

test.each(WIDTHS)("docked at %d, the rows of a list are those of Files", (width) => {
  const history = [process("web-9", { state: "exited", code: 0, ended_at: AT - MINUTE })];
  const { known, state } = knowing([], {}, { history });
  const opened = { known, state: reduce(state, { kind: "key", keystroke: "3" }).state };
  const row = docked(width, opened)
    .split("\n")
    .find((line) => line.includes('id("collie-run-web-9")'));
  expect(row).toContain("h(26) mx(6) px(8)");
  expect(row).toContain("rounded(7)");
});
