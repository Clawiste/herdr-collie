import { expect, test } from "bun:test";
import { FrameReader, helloLine } from "../../mods/collie/core/protocol.js";

const MESSAGE = { cursor: "c1", reset: true, more: false };

test("a line cut anywhere and several lines in one read give the same frames", () => {
  const wire = `${JSON.stringify(MESSAGE)}\n${JSON.stringify({ id: 1, result: [1], built: 17 })}\n`;
  const frames = [
    { kind: "message", message: MESSAGE },
    { kind: "answer", id: 1, built: 17, result: { ok: true, value: [1] } },
  ];
  expect(new FrameReader().push(wire)).toEqual(/** @type {never} */ (frames));
  const reader = new FrameReader();
  expect(Array.from(wire, (character) => reader.push(character)).flat()).toEqual(/** @type {never} */ (frames));
});

test("the parts of a long answer are joined, also when a message comes between them", () => {
  const answer = JSON.stringify({ id: 7, result: { text: "\u017elu\u0165" } }).replace(
    /[^ -~]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
  const lines = [{ id: 7, part: answer.slice(0, 20), more: true }, MESSAGE, { id: 7, part: answer.slice(20), more: false }].map(
    (line) => `${JSON.stringify(line)}\n`,
  );
  expect(new FrameReader().push(lines.join(""))).toEqual([
    { kind: "message", message: MESSAGE },
    { kind: "answer", id: 7, built: null, result: { ok: true, value: { text: "\u017elu\u0165" } } },
  ]);
});

test("a refused hello carries the daemon's protocol, an unreadable request does not", () => {
  const error = { code: "protocol", message: "no" };
  expect(new FrameReader().push(`${JSON.stringify({ id: null, error, protocol: 2 })}\n${JSON.stringify({ id: null, error })}\n`)).toEqual([
    { kind: "error", error, protocol: 2 },
    { kind: "error", error, protocol: null },
  ]);
});

test("the hello names no cursor when there is none", () => {
  expect(JSON.parse(helloLine({ token: "t", since: null, logs: [], tail: 5 }))).toEqual({
    protocol: 1,
    token: "t",
    logs: [],
    log_group_ms: 500,
    tail: 5,
  });
});
