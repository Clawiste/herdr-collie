import { expect, test } from "bun:test";
import { Jobs } from "../../mods/collie/core/pieces.js";

const never = () => new Promise(() => undefined);

test("a job that waits is never cut off, however often one looks", async () => {
  const jobs = new Jobs();
  const strand = jobs.begin(() => undefined).begin();
  /** @type {(value: string) => void} */
  let answer = () => undefined;
  const asked = strand.wait(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  for (let looks = 0; looks < 700; looks += 1) {
    expect(jobs.cut()).toEqual([]);
  }
  answer("done");
  expect(await asked).toBe("done");
});

test("a job that stands still and waits for nothing is cut off at the second look, and is found until it ends", () => {
  const jobs = new Jobs();
  const job = jobs.begin(() => undefined);
  job.begin();
  expect(jobs.cut()).toEqual([]);
  expect(jobs.cut().map(([each]) => each)).toEqual([job]);
  expect(jobs.cut().map(([each]) => each)).toEqual([job]);
  jobs.end(job);
  expect(jobs.cut()).toEqual([]);
});

test("a job that went on between two looks is not cut off", async () => {
  const jobs = new Jobs();
  const strand = jobs.begin(() => undefined).begin();
  for (let looks = 0; looks < 5; looks += 1) {
    expect(jobs.cut()).toEqual([]);
    await strand.wait(Promise.resolve());
  }
});

test("a job is cut off when one of its strands is, although another one waits", () => {
  const jobs = new Jobs();
  const job = jobs.begin(() => undefined);
  void job.begin().wait(never());
  const other = job.begin();
  jobs.cut();
  expect(jobs.cut()).toHaveLength(1);
  job.end(other);
  expect(jobs.cut()).toEqual([]);
});

test("a halted job that was only slow does not go on beside the one that took its place", async () => {
  const jobs = new Jobs();
  const job = jobs.begin(() => undefined);
  const strand = job.begin();
  /** @type {string[]} */
  const did = [];
  const loop = async () => {
    for (;;) {
      await strand.wait(Promise.resolve());
      did.push("step");
      if (did.length === 2) {
        job.halt();
      }
    }
  };
  void loop();
  await new Promise((resolve) => {
    setTimeout(resolve, 5);
  });
  expect(did).toEqual(["step", "step"]);
  let late = false;
  void job
    .begin()
    .wait(Promise.resolve())
    .then(() => {
      late = true;
    });
  await new Promise((resolve) => {
    setTimeout(resolve, 5);
  });
  expect(late).toBe(false);
});

test("a job that was cut off at the very call that begins its wait is found: it does not look as if it waited for ever", () => {
  const jobs = new Jobs();
  const job = jobs.begin(() => undefined);
  const strand = job.begin();
  // Herdr can cut the code off at `then` in `wait`, before it does anything. Nothing after that call runs, as when it throws.
  const cut = never();
  cut.then = () => {
    throw new Error("cut off");
  };
  expect(() => strand.wait(cut)).toThrow("cut off");
  jobs.cut();
  expect(jobs.cut().map(([each]) => each)).toEqual([job]);
});

test("a job whose first strand never began is found", () => {
  const jobs = new Jobs();
  const job = jobs.begin(() => undefined);
  expect(jobs.cut()).toEqual([]);
  expect(jobs.cut().map(([each]) => each)).toEqual([job]);
});

test("a job takes the place of the one before, which is halted and can end nothing any more", async () => {
  const jobs = new Jobs();
  const old = jobs.begin(() => undefined, "loop");
  const strand = old.begin();
  const next = jobs.begin(() => undefined, "loop");
  let late = false;
  void strand.wait(Promise.resolve()).then(() => {
    late = true;
  });
  await new Promise((resolve) => {
    setTimeout(resolve, 5);
  });
  expect(late).toBe(false);
  jobs.end(old);
  expect([jobs.has(old), jobs.has(next)]).toEqual([false, true]);
});
