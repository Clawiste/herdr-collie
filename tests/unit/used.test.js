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

/** A panel that got the command: it looks again only when the test says so. @param {{ drawn: boolean }} [witness] */
function asker(witness) {
  /** @type {(() => void)[]} */
  const looks = [];
  /** @type {import("../../mods/collie/flows/used.js").LastUsed | null} */
  let answer = null;
  const host = {
    now: () => now,
    sleep: () =>
      new Promise((/** @type {(value: void) => void} */ resolve) => {
        looks.push(resolve);
      }),
  };
  void lastUsed(host, witness).then((used) => {
    answer = used;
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
    answered: () => {
      if (answer === null) {
        return "not yet";
      }
      const { panel } = answer.kind === "panel" ? answer : { panel: null };
      return panel === null ? answer.kind : panels.indexOf(panel);
    },
    answer: () => answer,
  };
}

test("while the window draws nothing, no panel is passed over, however often one looks", async () => {
  const only = asker();
  await only.look(40);
  expect(only.answered()).toBe("not yet");
  draws(0);
  draws(2);
  await only.look();
  expect(only.answered()).toBe(2);
});

test("a window that draws nothing for five seconds is given up, and all who asked get that one answer", async () => {
  const [first, second] = [asker(), asker()];
  now += 4999;
  await first.look();
  expect(first.answered()).toBe("not yet");
  now += 1;
  await first.look();
  await second.look();
  expect([first.answered(), second.answered()]).toEqual(["given-up", "given-up"]);
  expect(first.answer()).toBe(second.answer());
});

test("a frame that came after more than five seconds still counts", async () => {
  const only = asker();
  now += 6000;
  draws(2);
  await only.look();
  expect(only.answered()).toBe(2);
});

test("something else that was drawn tells that no panel is on screen, after the same looks as ever", async () => {
  const witness = { drawn: false };
  const only = asker(witness);
  await only.look(20);
  expect(only.answered()).toBe("not yet");
  witness.drawn = true;
  await only.look(14);
  expect(only.answered()).toBe("not yet");
  await only.look();
  expect(only.answered()).toBe("none");
});

test("a panel that was drawn and waits for its next drawing counts as on screen", async () => {
  const only = asker();
  draws(0);
  await only.look();
  panels[0]?.wake();
  await only.look(14);
  expect(only.answered()).toBe(0);
});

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
