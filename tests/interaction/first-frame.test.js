import { beforeEach, expect, test } from "bun:test";
import { app, openPanel, pass } from "../support/app.js";

/** @returns {Promise<typeof app.started>}  What ran before the first frame. */
async function open() {
  const panel = await openPanel();
  const before = [...app.started];
  panel.draw();
  await pass(100);
  return before;
}

function daemonsStarted() {
  return app.started.filter(({ line }) => line === DAEMON).map(({ on }) => on);
}

beforeEach(() => {
  app.started.length = 0;
  app.given = null;
  app.checked = false;
});

const DAEMON =
  "env -u HC_SCOPE -u HERDR_PANE_ID -u HC_TERMINAL_ID -u CLAUDE_CODE_SESSION_ID COLLIE_HOLDER=herdr-collie collie --json daemon";

test("nothing runs before the first frame, then the daemon is started as the panel, once", async () => {
  app.given = { cwd: "/code/app", machine: "air" };
  expect(await open()).toEqual([]);
  expect(app.started[0]).toEqual({ line: DAEMON, on: "air" });
  expect(daemonsStarted()).toEqual(["air"]);
});

test("opened without props, the panel asks the machine of the focused space", async () => {
  await open();
  expect(daemonsStarted()).toEqual(["mini"]);
});

test("two panels on one machine start its daemon once", async () => {
  app.given = { cwd: "/code/app", machine: "studio" };
  await open();
  await open();
  expect(daemonsStarted()).toEqual(["studio"]);
});

test.each([0, 1])("of two panels drawn at once, closing number %i leaves the other one working", async (closing) => {
  app.given = { cwd: "/code/app", machine: `drawn-${String(closing)}` };
  app.started.length = 0;
  const panels = [await openPanel(), await openPanel()];
  for (const panel of panels) {
    panel.draw();
  }
  panels[closing]?.close();
  await pass(1000);
  expect(daemonsStarted()).toEqual([`drawn-${String(closing)}`]);
});

test("a panel that closes right after its first frame starts nothing, and the next one works", async () => {
  app.given = { cwd: "/code/app", machine: "brief" };
  const panel = await openPanel();
  panel.draw();
  await panel.closeLate();
  expect(daemonsStarted()).toEqual([]);
  await open();
  expect(daemonsStarted()).toEqual(["brief"]);
});

test("while Herdr only checks the mod, nothing runs", async () => {
  app.given = { cwd: "/code/app", machine: "unasked" };
  app.checked = true;
  await open();
  expect(app.started).toEqual([]);
});
