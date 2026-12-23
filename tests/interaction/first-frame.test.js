import { beforeEach, expect, mock, test } from "bun:test";
import { THEME } from "../support/samples.js";

/** @type {{ line: string, on: string | null }[]}  Every program the mod starts, in order. */
const started = [];
/** @type {unknown}  What the app gives the panel. */
let given = null;
let checked = false;

await mock.module("herdr", () => ({
  checking: () => checked,
  /** @param {string} program @param {string[]} args @param {{ on: string | null }} options */
  exec: (program, args, { on }) => {
    started.push({ line: [program, ...args].join(" "), on });
    return Promise.resolve({ code: 0, stdout: '{"running":true,"socket":"/state/collie.sock"}', stderr: "" });
  },
  focused: () => ({ space: "s-far" }),
  nextCommand: () => new Promise(() => undefined),
  props: () => given,
  readTextFile: () => Promise.resolve(null),
  spaces: () => [
    { id: "s-here", machine: null },
    { id: "s-far", machine: "mini" },
  ],
  settings: () => ({ font_family: "JetBrains Mono" }),
  theme: () => THEME,
  watchFolder: () => Object.assign(new Promise(() => undefined), { cancel: () => undefined }),
  window: () => ({ visible: true }),
}));
await mock.module("net", () => ({ connect: () => Promise.reject(new Error("Connection refused")) }));

const { default: Collie } = await import("../../mods/collie/main.js");

const cx = /** @type {import("gpui-kit").AsyncContext} */ (
  /** @type {unknown} */ ({
    focus_handle: () => ({ focus: () => undefined }),
    notify: () => undefined,
    sleep: () => new Promise(() => undefined),
    /** @param {(cx: unknown) => Promise<void>} work */
    spawn: (work) => {
      void work(cx);
    },
  })
);

/** Lets every promise that can settle without the outside world settle. */
async function settled() {
  for (let turn = 0; turn < 50; turn += 1) {
    await Promise.resolve();
  }
}

async function open() {
  const view = new Collie();
  view.init({}, cx);
  await settled();
  const before = [...started];
  view.render();
  await settled();
  return before;
}

beforeEach(() => {
  started.length = 0;
  given = null;
  checked = false;
});

const DAEMON = "env -u HERDR_PANE_ID -u HC_TERMINAL_ID -u CLAUDE_CODE_SESSION_ID COLLIE_HOLDER=herdr-collie collie --json daemon";

test("nothing runs before the first frame, then the daemon is started as the panel, once", async () => {
  given = { cwd: "/code/app", machine: null };
  expect(await open()).toEqual([]);
  expect(started).toEqual([{ line: DAEMON, on: null }]);
});

test("opened without props, the panel asks the machine of the focused space", async () => {
  await open();
  expect(started).toEqual([{ line: DAEMON, on: "mini" }]);
});

test("two panels on one machine start its daemon once", async () => {
  given = { cwd: "/code/app", machine: "studio" };
  await open();
  await open();
  expect(started).toEqual([{ line: DAEMON, on: "studio" }]);
});

test("while Herdr only checks the mod, nothing runs", async () => {
  given = { cwd: "/code/app", machine: "unasked" };
  checked = true;
  await open();
  expect(started).toEqual([]);
});
