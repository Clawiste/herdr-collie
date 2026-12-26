import { afterEach, beforeEach, expect, test } from "bun:test";
import { lastUsed, leave, use } from "../../mods/collie/flows/used.js";

/** @typedef {import("../../mods/collie/flows/used.js").UsedPanel} UsedPanel */

let now = 0;
/** @type {UsedPanel[]} */
let panels = [];

beforeEach(() => {
  // Far from the times of other tests: they share the question.
  now += 1e15;
  panels = [panel(), panel(), panel()];
  panels.forEach(use);
});
afterEach(() => {
  panels.forEach(leave);
});

/** @returns {UsedPanel} */
function panel() {
  /** @type {UsedPanel} */
  const made = {
    machine: null,
    docked: false,
    drawn: true,
    undrawnSince: null,
    wake: () => {
      made.undrawnSince = now;
    },
    state: null,
  };
  return made;
}

/** @param {number} at */
function draws(at) {
  const drawn = panels[at];
  if (drawn !== undefined) {
    drawn.undrawnSince = null;
  }
}

/** A panel that got the command: it looks again only when the test says so. */
function asker() {
  /** @type {(() => void)[]} */
  const looks = [];
  /** @type {{ panel: UsedPanel | null } | null} */
  let answer = null;
  const host = {
    now: () => now,
    sleep: () =>
      new Promise((/** @type {(value: void) => void} */ resolve) => {
        looks.push(resolve);
      }),
  };
  void lastUsed(host).then((panel) => {
    answer = { panel };
  });
  return {
    look: async (times = 1) => {
      for (let time = 0; time < times; time += 1) {
        looks.splice(0).forEach((wake) => {
          wake();
        });
        await new Promise((resolve) => {
          setImmediate(resolve);
        });
      }
    },
    answered: () => (answer === null ? "not yet" : panels.findIndex((each) => each === answer?.panel)),
  };
}

test("all that got one command get one answer, also when a panel draws between their looks", async () => {
  const [first, second] = [asker(), asker()];
  draws(0);
  await first.look(15);
  draws(1);
  await second.look(15);
  expect([first.answered(), second.answered()]).toEqual([0, 0]);
});

test("the answer stays when the panel that got it is used and waits to be drawn again", async () => {
  const [first, second] = [asker(), asker()];
  draws(0);
  draws(1);
  await first.look(15);
  const [, acting] = panels;
  if (acting !== undefined) {
    use(acting);
    acting.wake();
  }
  await second.look(15);
  expect([first.answered(), second.answered()]).toEqual([1, 1]);
});

test("the one used last ends the wait as soon as it is drawn", async () => {
  const only = asker();
  await only.look();
  expect(only.answered()).toBe("not yet");
  draws(2);
  await only.look();
  expect(only.answered()).toBe(2);
});

test("a machine that takes seconds for each frame still finds the one used last", async () => {
  const [first, second] = [asker(), asker()];
  draws(0);
  for (let frame = 0; frame < 3; frame += 1) {
    now += 2000;
    await first.look();
  }
  draws(2);
  await first.look();
  await second.look();
  expect([first.answered(), second.answered()]).toEqual([2, 2]);
});

test("a later command asks anew, and so does one after the clock was set back", async () => {
  const first = asker();
  draws(2);
  await first.look();
  for (const passed of [300, -3_600_000]) {
    now += passed;
    const next = asker();
    draws(1);
    await next.look(15);
    expect(next.answered()).toBe(1);
  }
});
