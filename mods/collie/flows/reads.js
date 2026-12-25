import { valueOf } from "../core/loaded.js";

/** @typedef {import("../core/protocol.js").Process} Process */
/** @typedef {import("../core/protocol.js").Target} Target */
/** @typedef {{ targets: Target[], history: Process[], sims: import("../core/protocol.js").Simulators }} Answers */
/** @typedef {keyof Answers} Read */
/** @typedef {{ [Name in Read]: import("../core/loaded.js").Loaded<Answers[Name]> }} FolderReads */
/** @typedef {(answer: import("../core/result.js").Result<unknown, import("../core/protocol.js").CollieError>) => void} Settle */

/** @type {readonly Read[]} */
const NAMES = ["targets", "history", "sims"];

/** @type {FolderReads} */
export const NOTHING_READ = { targets: { kind: "idle" }, history: { kind: "idle" }, sims: { kind: "idle" } };

/**
 * What an answer holds. `history` answers `{ runs }`, `targets` `{ targets }`.
 *
 * @type {{ [Name in Read]: (result: unknown) => Answers[Name] }}
 */
const VALUES = {
  targets: (result) => /** @type {{ targets: Target[] }} */ (result).targets,
  history: (result) => /** @type {{ runs: Process[] }} */ (result).runs,
  sims: (result) => /** @type {Answers["sims"]} */ (result),
};

/**
 * What collie was asked about the folders of the open panels. Panels on one folder share an answer: whoever wants it, and however many
 * of them, it is read once for what happened until then.
 */
export class Reads {
  /** @type {Map<string, { reads: FolderReads, wantedAt: Record<Read, number>, askedAt: Record<Read, number> }>}  By folder. */
  #folders = new Map();

  /** @param {string} folder */
  of(folder) {
    return this.#folders.get(folder)?.reads ?? NOTHING_READ;
  }

  /**
   * @param {string} folder
   * @param {Read} name
   * @param {number} at  Unix milliseconds: an answer that was asked for before this does not count.
   */
  want(folder, name, at) {
    const entry = this.#folders.get(folder) ?? {
      reads: NOTHING_READ,
      wantedAt: { targets: 0, history: 0, sims: 0 },
      askedAt: { targets: 0, history: 0, sims: 0 },
    };
    this.#folders.set(folder, entry);
    entry.wantedAt[name] = Math.max(entry.wantedAt[name], at);
  }

  /** @param {number} at  Everything that was read may have changed by then. */
  wantAll(at) {
    for (const [folder, { wantedAt }] of this.#folders) {
      for (const name of NAMES.filter((each) => wantedAt[each] > 0)) {
        this.want(folder, name, at);
      }
    }
  }

  /**
   * @param {ReadonlyMap<string, Process>} before
   * @param {import("../core/protocol.js").Message} message  What changed since.
   * @param {number} at
   */
  heed(before, { processes = [], gone = [] }, at) {
    // A run that starts or ends can change its targets: a build makes a project, a simulator is taken.
    const turned = processes.filter((run) => {
      const last = before.get(run.id);
      return last === undefined || (last.ended_at === null) !== (run.ended_at === null);
    });
    for (const [folder, { wantedAt }] of this.#folders) {
      const here = turned.some(({ worktree }) => folder === worktree || folder.startsWith(`${worktree}/`));
      if (here && wantedAt.targets > 0) {
        this.want(folder, "targets", at);
      }
      if (gone.length > 0 && wantedAt.history > 0) {
        this.want(folder, "history", at);
      }
    }
  }

  /** @param {ReadonlySet<string>} folders  Those of the open panels. */
  keep(folders) {
    for (const folder of [...this.#folders.keys()].filter((each) => !folders.has(each))) {
      this.#folders.delete(folder);
    }
  }

  /**
   * Asks for what is wanted and not on its way.
   *
   * @param {(method: Read, params: { cwd: string }, settle: Settle) => void} ask
   * @param {() => void} changed
   * @param {number} at  Unix milliseconds.
   */
  send(ask, changed, at) {
    for (const [folder, entry] of this.#folders) {
      for (const name of NAMES) {
        if (entry.reads[name].kind !== "loading" && entry.wantedAt[name] > entry.askedAt[name]) {
          entry.askedAt[name] = Math.max(at, entry.wantedAt[name]);
          this.#start(entry, folder, name, ask, changed);
        }
      }
    }
  }

  /**
   * @template {Read} Name
   * @param {{ reads: FolderReads, askedAt: Record<Read, number> }} entry
   * @param {string} folder
   * @param {Name} name
   * @param {(method: Read, params: { cwd: string }, settle: Settle) => void} ask
   * @param {() => void} changed
   */
  #start(entry, folder, name, ask, changed) {
    const before = entry.reads[name];
    const last = valueOf(before);
    /** @param {import("../core/loaded.js").Loaded<Answers[Read]>} loaded */
    const set = (loaded) => {
      entry.reads = /** @type {FolderReads} */ ({ ...entry.reads, [name]: loaded });
      changed();
    };
    set({ kind: "loading", last });
    ask(name, { cwd: folder }, (answer) => {
      const kept = valueOf(entry.reads[name]);
      const newer = kept !== null && kept !== last;
      if (!answer.ok && answer.error.code === "closed") {
        // The connection ended first: the next one asks again.
        entry.askedAt[name] = 0;
        set(newer ? { kind: "ready", value: kept } : before);
      } else if (!answer.ok) {
        set({ kind: "failed", last: kept, error: answer.error.message });
      } else {
        // `choose` put in a choice that collie stored after it was asked: that one counts, and it is asked again.
        set({ kind: "ready", value: newer ? kept : VALUES[name](answer.value) });
      }
    });
  }

  /**
   * Puts a stored simulator choice into the targets that were read. They are read again only when that is under way or failed.
   *
   * @param {string} folder
   * @param {{ name: string, dir: string }} target
   * @param {import("../core/protocol.js").SimChoice} sim
   * @param {number} at  Unix milliseconds.
   */
  choose(folder, target, sim, at) {
    const entry = this.#folders.get(folder);
    if (entry === undefined || entry.reads.targets.kind === "idle") {
      return;
    }
    const { targets } = entry.reads;
    const value = valueOf(targets)?.map((each) => (each.name === target.name && each.dir === target.dir ? { ...each, sim } : each)) ?? null;
    if (targets.kind !== "ready") {
      entry.reads = { ...entry.reads, targets: { ...targets, last: value } };
      this.want(folder, "targets", at);
    } else if (value !== null) {
      entry.reads = { ...entry.reads, targets: { kind: "ready", value } };
    }
  }
}
