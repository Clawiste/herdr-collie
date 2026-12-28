import { isOf } from "../core/actions.js";
import { valueOf } from "../core/loaded.js";
import { targetKey } from "../core/test-tree.js";

/** @typedef {import("../core/protocol.js").Process} Process */
/** @typedef {import("../core/test-tree.js").Results} Results */

/**
 * Whose tests: those of one ended run, or the newest result of each test of a target.
 *
 * @typedef {{ kind: "run", id: string } | { kind: "target", name: string, dir: string }} TestsOf
 */

/** @typedef {{ of: TestsOf, wantedAt: number, pressedAt: number, askedAt: number }} Entry  `pressedAt`: when the person asked for it last. */

/** @param {TestsOf} of */
export function testsKey(of) {
  return of.kind === "run" ? `run ${of.id}` : `target ${targetKey(of)}`;
}

/** @param {TestsOf} of */
function paramsOf(of) {
  return of.kind === "run" ? { process: of.id } : { target: of.name, cwd: of.dir };
}

/** The test results that the open panels show. Panels that show the same share an answer. */
export class TestReads {
  /** @type {Map<string, Entry>} */
  #entries = new Map();
  /** @type {ReadonlyMap<string, Results>}  By `testsKey`; another map after each change. */
  results = new Map();

  /**
   * @param {readonly TestsOf[]} shown  By any panel. Nothing more is asked about the rest.
   * @param {number} at  Unix milliseconds. What was read already stays as it is, but what could not be read is asked again.
   * @param {number} others  How many results of the rest stay, so that a panel that comes back to them shows them at once.
   */
  show(shown, at, others = 0) {
    /** @type {Map<string, Entry>} */
    const entries = new Map();
    for (const of of shown) {
      const key = testsKey(of);
      const entry = this.#entries.get(key) ?? { of, wantedAt: at, pressedAt: 0, askedAt: 0 };
      entry.wantedAt = this.results.get(key)?.kind === "failed" ? Math.max(entry.wantedAt, at) : entry.wantedAt;
      entries.set(key, entry);
    }
    const left = [...this.#entries.keys()].filter((key) => !entries.has(key));
    this.#entries = entries;
    const results = new Map(this.results);
    for (const key of left) {
      const value = valueOf(results.get(key) ?? { kind: "idle" });
      results.delete(key);
      if (value !== null) {
        results.set(key, { kind: "ready", value });
      }
    }
    const rest = [...results.keys()].filter((key) => !entries.has(key));
    const old = rest.slice(0, Math.max(0, rest.length - others));
    for (const key of old) {
      results.delete(key);
    }
    if (left.length > 0 || old.length > 0) {
      this.results = results;
    }
  }

  /**
   * @param {number} at  What the targets' tests gave may have changed by then. An ended run's results stay as they are.
   * @param {import("./reads.js").WantedBy} by
   */
  wantAll(at, by) {
    for (const [key, entry] of this.#entries) {
      if (entry.of.kind === "target" || this.results.get(key)?.kind === "failed") {
        entry.wantedAt = Math.max(entry.wantedAt, at);
        entry.pressedAt = by === "person" ? Math.max(entry.pressedAt, at) : entry.pressedAt;
      }
    }
  }

  /**
   * @param {ReadonlyMap<string, Process>} before
   * @param {import("../core/protocol.js").Message} message  What changed since.
   * @param {number} at
   */
  heed(before, { processes = [] }, at) {
    const ended = processes.filter((run) => run.ended_at !== null && (before.get(run.id)?.ended_at ?? null) === null);
    for (const entry of this.#entries.values()) {
      const { of } = entry;
      if (of.kind === "target" && ended.some((run) => isOf(run, of))) {
        entry.wantedAt = Math.max(entry.wantedAt, at);
      }
    }
  }

  /**
   * Asks for what is wanted and not on its way.
   *
   * @param {(method: "tests", params: Record<string, unknown>, settle: import("./reads.js").Settle) => void} ask
   * @param {() => void} changed
   * @param {number} at  Unix milliseconds.
   * @param {number} checkedAt  Up to when collie's daemon is known to run. What the panel wants since then stays back, since asking starts a
   *   daemon that somebody stopped. What the person asks for does not.
   * @returns {number}  Since when the newest of what stays back is wanted; 0 for none.
   */
  send(ask, changed, at, checkedAt) {
    let heldBack = 0;
    for (const [key, entry] of this.#entries) {
      const before = this.results.get(key) ?? { kind: "idle" };
      if (before.kind === "loading" || entry.wantedAt <= entry.askedAt) {
        continue;
      }
      if (entry.wantedAt > checkedAt && entry.pressedAt <= entry.askedAt) {
        heldBack = Math.max(heldBack, entry.wantedAt);
      } else {
        entry.askedAt = Math.max(at, entry.wantedAt);
        /** @param {Results} loaded */
        const set = (loaded) => {
          if (this.#entries.get(key) === entry) {
            this.results = new Map([...this.results, [key, loaded]]);
            changed();
          }
        };
        const last = valueOf(before);
        // First, as in `Reads`.
        ask("tests", paramsOf(entry.of), (answer) => {
          if (answer.ok) {
            set({ kind: "ready", value: /** @type {import("../core/protocol.js").TestResults} */ (answer.value) });
          } else if (answer.error.code === "not_found") {
            set({ kind: "ready", value: null });
          } else if (answer.error.code === "closed") {
            // The connection ended first: the next one asks again, by itself and not for the person.
            entry.askedAt = 0;
            entry.pressedAt = 0;
            set(before);
          } else {
            set({ kind: "failed", last, error: answer.error.message });
          }
        });
        set({ kind: "loading", last });
      }
    }
    return heldBack;
  }
}
