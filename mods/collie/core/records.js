/** How many of a run's newest records the panel keeps. */
export const KEPT_RECORDS = 5000;

/** The newest records of one run. */
export class RunLog {
  /** @type {import("./protocol.js").LogRecord[]}  Full, it is a ring: the oldest is at `added % KEPT_RECORDS`. */
  #kept = [];
  #added = 0;
  /** Everything the run had printed when it was followed is here: an empty log is not one on its way. */
  caughtUp = false;

  /** How many records ever came, so it says what changed since a reader looked. */
  get added() {
    return this.#added;
  }

  /** @param {import("./protocol.js").LogRecord} record */
  append(record) {
    this.#kept[this.#added % KEPT_RECORDS] = record;
    this.#added += 1;
  }

  /** The number of the oldest record that is still kept; the first record that ever came is 0. */
  get oldest() {
    return Math.max(0, this.#added - KEPT_RECORDS);
  }

  /**
   * @param {number} number
   * @returns {import("./protocol.js").LogRecord | undefined}
   */
  at(number) {
    return number < this.oldest ? undefined : this.#kept[number % KEPT_RECORDS];
  }

  /** @returns {import("./protocol.js").LogRecord[]}  Oldest first. */
  records() {
    const oldest = this.#added > KEPT_RECORDS ? this.#added % KEPT_RECORDS : 0;
    return [...this.#kept.slice(oldest), ...this.#kept.slice(0, oldest)];
  }
}
