import { ago } from "./age.js";
import { inside } from "./sections.js";
import { ending } from "./targets.js";

/** @typedef {import("./protocol.js").Process} Process */
/** @typedef {import("./sections.js").RunningRow} RunningRow */

/** @typedef {{ run: Process, elsewhere: string | null }} PastRun  `elsewhere`: for a run of another worktree its branch, else that worktree's folder name. */
/** @typedef {{ kind: "folded" } | { kind: "open", shown: number }} Recent  How the ended runs stand under the live ones. */

/** How many ended runs "recent" shows at first, and how many each "more" adds. */
export const RECENT_STEP = 6;

/**
 * @param {string | null} saved
 * @returns {Recent}
 */
export function recentFrom(saved) {
  return saved === "open" ? { kind: "open", shown: RECENT_STEP } : { kind: "folded" };
}

/**
 * The ended runs of the repo, the last ended first.
 *
 * @param {Iterable<Process>} processes  Those collie still lists.
 * @param {readonly Process[]} history  Those it only keeps the logs of. A run can be in both.
 * @param {import("./sections.js").Place} place
 * @param {ReadonlyMap<string, string | null>} repos  The repo of each worktree; null while it is not known yet.
 * @returns {PastRun[]}
 */
export function pastRuns(processes, history, place, repos) {
  const listed = [...processes];
  const known = new Set(listed.map(({ id }) => id));
  return [...listed.filter((run) => run.ended_at !== null), ...history.filter(({ id }) => !known.has(id))]
    .sort((left, right) => (right.ended_at ?? right.since) - (left.ended_at ?? left.since))
    .flatMap((run) => {
      const isOwn = inside(place.root, run.dir);
      return isOwn || repos.get(run.worktree) === place.repo
        ? [{ run, elsewhere: isOwn ? null : (run.branch ?? run.worktree.split("/").at(-1) ?? run.worktree) }]
        : [];
    });
}

/**
 * What stands under the running ones: nothing without an ended run, else the line of "recent", and its runs while it is open.
 *
 * @param {readonly PastRun[]} past
 * @param {Recent} recent
 * @returns {RunningRow[]}
 */
export function recentRows(past, recent) {
  const [last] = past;
  if (last === undefined) {
    return [];
  }
  return recent.kind === "folded"
    ? [{ kind: "recent-folded", last }]
    : [
        { kind: "recent-open", hasMore: past.length > recent.shown },
        ...past.slice(0, recent.shown).map((each) => /** @type {const} */ ({ kind: "recent-run", ...each })),
      ];
}

/**
 * How an ended run is told: "✗ 2 failed", "✓ built", "■ stopped" or as `ending` has it, and how long ago it ended.
 *
 * @param {Process} run
 * @param {number} now
 * @returns {{ note: string | null, end: ReturnType<typeof ending>, age: string }}
 */
export function pastRun(run, now) {
  const end = ending(run);
  const failed = run.tests?.failed ?? 0;
  return {
    note: run.scope === "some-tests" ? "(only)" : null,
    end:
      run.state === "stopped"
        ? { ...end, text: `${end.text} stopped` }
        : failed > 0 && run.state !== "timed-out"
          ? { text: `\u2717 ${String(failed)} failed`, tone: "bad" }
          : end.tone === "good" && (run.kind === "build" || run.scope === "build-only")
            ? { ...end, text: `${end.text} built` }
            : end,
    age: ago(now - (run.ended_at ?? run.since)),
  };
}
