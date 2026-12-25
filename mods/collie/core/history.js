import { ago, lasted } from "./age.js";
import { inside } from "./sections.js";
import { ending } from "./targets.js";

/** @typedef {import("./protocol.js").Process} Process */

const SECTIONS = /** @type {const} */ (["this worktree", "other worktrees", "other projects"]);

/** @typedef {(typeof SECTIONS)[number]} PastSection */
/** @typedef {{ kind: "section", section: PastSection } | { kind: "run", run: Process, section: PastSection }} PastRow */

/**
 * The ended runs, newest first in each section, and the sections' names once there is more than this worktree's.
 *
 * @param {Iterable<Process>} processes  Those collie still lists.
 * @param {readonly Process[]} history  Those it only keeps the logs of. A run can be in both.
 * @param {import("./sections.js").Place} place
 * @param {ReadonlyMap<string, string | null>} repos  The repo of each worktree; null while it is not known yet.
 * @returns {PastRow[]}
 */
export function historyRows(processes, history, place, repos) {
  const listed = [...processes];
  const known = new Set(listed.map(({ id }) => id));
  const ended = [...listed.filter((run) => run.ended_at !== null), ...history.filter(({ id }) => !known.has(id))]
    .sort((left, right) => right.since - left.since)
    .map((run) => {
      /** @type {PastSection} */
      const section = inside(place.root, run.dir)
        ? "this worktree"
        : repos.get(run.worktree) === place.repo
          ? "other worktrees"
          : "other projects";
      return { run, section };
    });
  const onlyHere = ended.every(({ section }) => section === "this worktree");
  return SECTIONS.flatMap((section) => {
    const runs = ended.filter((row) => row.section === section).map(({ run }) => /** @type {const} */ ({ kind: "run", run, section }));
    return runs.length === 0 || onlyHere ? runs : [/** @type {const} */ ({ kind: "section", section }), ...runs];
  });
}

/**
 * @param {Extract<PastRow, { kind: "run" }>} row
 * @param {number} now
 * @returns {{ note: string | null, end: ReturnType<typeof ending>, facts: string, here: boolean }}
 */
export function pastRun({ run, section }, now) {
  const here = section === "this worktree";
  const at = run.ended_at ?? run.since;
  const facts = [`${ago(now - at)} ago`, lasted(at - run.since), ...(here ? [] : [run.dir.split("/").at(-1) ?? run.dir])];
  const note = run.scope === "some-tests" ? "(only)" : run.scope === "build-only" ? "(build only)" : null;
  return { note, end: ending(run), facts: facts.join(" \u00b7 "), here };
}
