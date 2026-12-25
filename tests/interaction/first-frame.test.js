import { beforeEach, expect, test } from "bun:test";
import { app, openPanel, pass } from "../support/app.js";

/** @returns {Promise<typeof app.started>}  What ran before the first frame. */
async function open() {
  const panel = await openPanel();
  const before = [...app.started];
  panel.draw();
  await pass(0);
  return before;
}

beforeEach(() => {
  app.started.length = 0;
  app.given = null;
  app.checked = false;
});

const DAEMON = "env -u HERDR_PANE_ID -u HC_TERMINAL_ID -u CLAUDE_CODE_SESSION_ID COLLIE_HOLDER=herdr-collie collie --json daemon";

test("nothing runs before the first frame, then the daemon is started as the panel, once", async () => {
  app.given = { cwd: "/code/app", machine: "air" };
  expect(await open()).toEqual([]);
  expect(app.started).toEqual([{ line: DAEMON, on: "air" }]);
});

test("opened without props, the panel asks the machine of the focused space", async () => {
  await open();
  expect(app.started).toEqual([{ line: DAEMON, on: "mini" }]);
});

test("two panels on one machine start its daemon once", async () => {
  app.given = { cwd: "/code/app", machine: "studio" };
  await open();
  await open();
  expect(app.started).toEqual([{ line: DAEMON, on: "studio" }]);
});

test("while Herdr only checks the mod, nothing runs", async () => {
  app.given = { cwd: "/code/app", machine: "unasked" };
  app.checked = true;
  await open();
  expect(app.started).toEqual([]);
});
