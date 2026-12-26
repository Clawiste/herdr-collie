import { valueOf } from "../core/loaded.js";

/** @typedef {import("../core/protocol.js").Process} Process */
/** @typedef {import("../core/protocol.js").Target} Target */
/** @typedef {{ targets: Target[], history: Process[], sims: import("../core/protocol.js").Simulators, problems: import("../core/protocol.js").Problems }} Answers */
/** @typedef {keyof Answers} Read */
/** @typedef {{ cwd: string, rescan?: true }} ReadParams  `rescan`: read the files again too, for the todos. */
/** @typedef {{ [Name in Read]: import("../core/loaded.js").Loaded<Answers[Name]> }} FolderReads */
/** @typedef {(answer: import("../core/result.js").Result<unknown, import("../core/protocol.js").CollieError>) => void} Settle */

/** @type {readonly Read[]} */
const NAMES = ["targets", "history", "sims", "problems"];

/** @type {FolderReads} */
export const NOTHING_READ = { targets: { kind: "idle" }, history: { kind: "idle" }, sims: { kind: "idle" }, problems: { kind: "idle" } };

/**
 * What an answer holds. `history` answers `{ runs }`, `targets` `{ targets }`.
 *
 * @type {{ [Name in Read]: (result: unknown) => Answers[Name] }}
 */
const VALUES = {
  targets: (result) => /** @type {{ targets: Target[] }} */ (result).targets,
  history: (result) => /** @type {{ runs: Process[] }} */ (result).runs,
  sims: (result) => /** @type {Answers["sims"]} */ (result),
  problems: (result) => /** @type {Answers["problems"]} */ (result),
};

/**
 * What collie was asked about the folders of the open panels. Panels on one folder share an answer: whoever wants it, and however many
 * of them, it is read once for what happened until then.
 */
export class Reads {
  /** @type {Map<string, { reads: FolderReads, wantedAt: Record<Read, number>, askedAt: Record<Read, number>, rescan: boolean }>}  By folder. */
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
      wantedAt: { targets: 0, history: 0, sims: 0, problems: 0 },
      askedAt: { targets: 0, history: 0, sims: 0, problems: 0 },
      rescan: false,
    };
    this.#folders.set(folder, entry);
    entry.wantedAt[name] = Math.max(entry.wantedAt[name], at);
    return entry;
  }

  /**
   * Wants the problems, with the files read again for todos.
   *
   * @param {string} folder
   * @param {number} at  Unix milliseconds.
   */
  rescan(folder, at) {
    this.want(folder, "problems", at).rescan = true;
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
      const here = turned.filter(({ worktree }) => folder === worktree || folder.startsWith(`${worktree}/`));
      if (here.length > 0 && wantedAt.targets > 0) {
        this.want(folder, "targets", at);
      }
      if (wantedAt.problems > 0 && here.some((run) => run.ended_at !== null && run.kind !== "exec")) {
        this.rescan(folder, at);
      }
      if (gone.length > 0 && wantedAt.history > 0) {
        this.want(folder, "history", at);
      }
    }
  }

  /**
   * @param {ReadonlySet<string>} folders  Those of the open panels. For the others nothing more is asked.
   * @param {number} others  Of how many of the others the last answers stay, so that whoever comes back sees them at once.
   */
  keep(folders, others) {
    for (const [folder, entry] of [...this.#folders]) {
      if (folders.has(folder)) {
        this.#folders.delete(folder);
        this.#folders.set(folder, entry);
      } else {
        entry.wantedAt = { targets: 0, history: 0, sims: 0, problems: 0 };
        entry.rescan = false;
      }
    }
    const left = [...this.#folders.keys()].filter((folder) => !folders.has(folder));
    for (const folder of left.slice(0, Math.max(0, left.length - others))) {
      this.#folders.delete(folder);
    }
  }

  /**
   * Asks for what is wanted and not on its way.
   *
   * @param {(method: Read, params: ReadParams, settle: Settle) => void} ask
   * @param {() => void} changed
   * @param {number} at  Unix milliseconds.
   */
  send(ask, changed, at) {
    for (const [folder, entry] of this.#folders) {
      for (const name of NAMES) {
        const isWanted = entry.wantedAt[name] > entry.askedAt[name] || (name === "problems" && entry.rescan);
        if (entry.reads[name].kind !== "loading" && isWanted) {
          entry.askedAt[name] = Math.max(at, entry.wantedAt[name]);
          this.#start(entry, folder, name, ask, changed);
        }
      }
    }
  }

  /**
   * @template {Read} Name
   * @param {{ reads: FolderReads, askedAt: Record<Read, number>, rescan: boolean }} entry
   * @param {string} folder
   * @param {Name} name
   * @param {(method: Read, params: ReadParams, settle: Settle) => void} ask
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
    const rescan = name === "problems" && entry.rescan;
    if (rescan) {
      entry.rescan = false;
    }
    ask(name, rescan ? { cwd: folder, rescan } : { cwd: folder }, (answer) => {
      const kept = valueOf(entry.reads[name]);
      const newer = kept !== null && kept !== last;
      if (!answer.ok && answer.error.code === "closed") {
        // The connection ended first: the next one asks again.
        entry.askedAt[name] = 0;
        entry.rescan ||= rescan;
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
