/**
 * One line of execution: code that waits, goes on, and waits again. Herdr 0.1.21 ends a piece of a mod's code between two waits when it
 * takes longer than about 0.5 s. It says nothing, and neither `catch` nor `finally` runs. So the code notes each wait: a strand that
 * stands still and waits for nothing was cut off, however long another one has been waiting.
 */
class Strand {
  #isWaiting = false;
  #woken = 0;
  /** `#woken` at the last look that found it waiting for nothing. */
  #idleAt = -1;
  #isHalted = false;

  /**
   * @template {Promise<unknown>} T
   * @param {T} promise
   * @returns {T}  The same one, to be awaited at once; once halted, one that never settles.
   */
  wait(promise) {
    if (this.#isHalted) {
      return /** @type {T} */ (new Promise(() => undefined));
    }
    const woken = () => {
      this.#isWaiting = false;
      this.#woken += 1;
    };
    // First: cut off at this call, the strand must not look as if it waited.
    promise.then(woken, woken);
    this.#isWaiting = true;
    return promise;
  }

  /** @returns {boolean}  True from the second look on at which it stood still: at the first one its next piece may be about to run. */
  isCut() {
    const stoodStill = !this.#isWaiting && this.#idleAt === this.#woken;
    this.#idleAt = this.#isWaiting ? -1 : this.#woken;
    return stoodStill;
  }

  /** Whatever still runs of it ends at its next wait. */
  halt() {
    this.#isHalted = true;
  }
}

/** Work with one end, made of one strand or of several that go on side by side. It was cut off as soon as one of them was. */
export class Job {
  /** @type {Set<Strand>} */
  #strands = new Set();
  /** Stands for the job until its first strand begins: Herdr may cut off what was to begin it. */
  #beforeFirst = new Strand();
  #isHalted = false;

  /** @returns {Strand}  Part of the job until `end`. */
  begin() {
    const strand = new Strand();
    if (this.#isHalted) {
      strand.halt();
    }
    this.#strands.add(strand);
    return strand;
  }

  /** @param {Strand} strand */
  end(strand) {
    this.#strands.delete(strand);
  }

  isCut() {
    const strands = this.#strands.size === 0 ? [this.#beforeFirst] : [...this.#strands];
    return strands.filter((strand) => strand.isCut()).length > 0;
  }

  /** So that it cannot live on beside the one that takes its place. */
  halt() {
    this.#isHalted = true;
    for (const strand of this.#strands) {
      strand.halt();
    }
  }
}

/** @typedef {(cx: import("gpui-kit").AsyncContext) => void} WhenCut */

/** The jobs under way of one copy of the mod, and what to do about each one that was cut off. */
export class Jobs {
  /** @type {Map<unknown, { job: Job, whenCut: WhenCut }>}  By place. */
  #underWay = new Map();

  /**
   * @param {WhenCut} whenCut
   * @param {unknown} [place]  A job takes the place of the one that is there, in one step: there are never two of them, and never none.
   * @returns {Job}  Under way until `end`.
   */
  begin(whenCut, place = {}) {
    const job = new Job();
    this.#underWay.get(place)?.job.halt();
    this.#underWay.set(place, { job, whenCut });
    return job;
  }

  /** @param {Job} job  Nothing happens when another one has taken its place. */
  end(job) {
    for (const [place, each] of this.#underWay) {
      if (each.job === job) {
        this.#underWay.delete(place);
      }
    }
  }

  /** @param {Job} job  False once it has ended or another one has taken its place. */
  has(job) {
    return [...this.#underWay.values()].some((each) => each.job === job);
  }

  /**
   * To be called from a timer that goes on whatever is cut off.
   *
   * @returns {[Job, WhenCut][]}  Those that were cut off. Each is found again until `end`.
   */
  cut() {
    return [...this.#underWay.values()].filter(({ job }) => job.isCut()).map(({ job, whenCut }) => [job, whenCut]);
  }
}
