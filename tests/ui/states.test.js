import { expect, test } from "bun:test";
import { paletteOf } from "../../mods/collie/ui/palette.js";
import { screen } from "../../mods/collie/ui/screen.js";
import { drawn } from "../support/kit.js";
import { THEME } from "../support/samples.js";

const AT = new Date(2026, 0, 2, 14, 2, 11).getTime();
const KNOWN = {
  snapshot: { processes: new Map([["a-1", { id: "a-1" }]]), leases: [], queue: [], builds: null },
  cursor: "c1",
  at: AT,
};
const ACTIONS = { tryNow: () => undefined, open: () => undefined, copy: () => undefined };

/** @type {[string, import("../../mods/collie/flows/link.js").Connection][]} */
const TROUBLES = [
  ["connecting for longer than 300 ms", { kind: "connecting", since: AT - 300 }],
  ["silent", { kind: "silent", lastMessageAt: AT }],
  ["the daemon is gone", { kind: "gone", lastTryAt: AT }],
  ["collie does not answer", { kind: "retrying", lastTryAt: AT, reason: "Collie doesn't answer: timed out" }],
  ["not installed", { kind: "not-installed" }],
  ["did not start", { kind: "not-started", reason: "no space left" }],
  ["port off", { kind: "port-off" }],
  ["an older collie", { kind: "wrong-protocol", daemon: 0 }],
  ["a newer collie", { kind: "wrong-protocol", daemon: 2 }],
  ["token refused", { kind: "refused-token" }],
  ["another machine", { kind: "unreachable", machine: "macmini", lastTryAt: AT, reason: "It is asleep." }],
];

/**
 * @param {import("../../mods/collie/flows/link.js").Connection} connection
 * @param {typeof KNOWN | null} known
 */
function draw(connection, known) {
  return drawn(screen({ connection, known, now: AT }, ACTIONS, paletteOf(THEME), "JetBrains Mono"));
}

test.each(TROUBLES)("%s, with nothing to show yet", (_name, connection) => {
  expect(draw(connection, null)).toMatchSnapshot();
});

test.each(TROUBLES)("%s, over the last known data", (_name, connection) => {
  expect(draw(connection, KNOWN)).toMatchSnapshot();
});

test("live, the panel shows the data and nothing else", () => {
  expect(draw({ kind: "live", lastMessageAt: AT }, KNOWN)).toMatchSnapshot();
});

test("a short reconnect and a hidden window change nothing on screen", () => {
  const live = draw({ kind: "live", lastMessageAt: AT }, KNOWN);
  expect(draw({ kind: "connecting", since: AT - 299 }, KNOWN)).toBe(live);
  expect(draw({ kind: "paused" }, KNOWN)).toBe(live);
});

test("for the first 300 ms the panel is empty", () => {
  expect(draw({ kind: "connecting", since: AT - 299 }, null)).toBe(draw({ kind: "paused" }, null));
});
