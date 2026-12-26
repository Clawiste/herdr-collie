import { expect, test } from "bun:test";
import { AT, drawPanel, knowing } from "../support/panel.js";
import { target } from "../support/samples.js";

const KNOWN = knowing([], {}, { targets: [target("web")] });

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
];

/** @type {[string, import("../../mods/collie/flows/link.js").Connection][]}  On another machine. */
const TROUBLES_THERE = [
  ["another machine", { kind: "unreachable", machine: "macmini", lastTryAt: AT, reason: "macmini is unreachable: cannot reach 10.0.0.9" }],
  ["a login that a person must type", { kind: "needs-login", machine: "macmini" }],
  ["another machine is frozen", { kind: "no-answer", machine: "macmini", since: AT - 65_000 }],
  ["no collie there", { kind: "not-found", machine: "macmini" }],
  ["a collie there without collie events", { kind: "too-old", machine: "macmini", version: "0.4.0" }],
  ["an older collie there", { kind: "wrong-protocol", daemon: 0 }],
  ["a newer collie there", { kind: "wrong-protocol", daemon: 2 }],
  ["the daemon there is gone", { kind: "gone", lastTryAt: AT }],
  ["the daemon there did not start", { kind: "not-started", reason: "no space left" }],
];

/**
 * @param {import("../../mods/collie/flows/link.js").Connection} connection
 * @param {typeof KNOWN | null} known
 * @param {string | null} machine
 */
function draw(connection, known, machine = null) {
  return drawPanel({ connection, machine, ...known });
}

test.each(TROUBLES)("%s, with nothing to show yet", (_name, connection) => {
  expect(draw(connection, null)).toMatchSnapshot();
});

test.each(TROUBLES)("%s, over the last known data", (_name, connection) => {
  expect(draw(connection, KNOWN)).toMatchSnapshot();
});

test.each(TROUBLES_THERE)("%s, with nothing to show yet", (_name, connection) => {
  expect(draw(connection, null, "macmini")).toMatchSnapshot();
});

test.each(TROUBLES_THERE)("%s, over the last known data", (_name, connection) => {
  expect(draw(connection, KNOWN, "macmini")).toMatchSnapshot();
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
