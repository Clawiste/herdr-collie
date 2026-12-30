import { holding, isOf, newestRun, starting, stopping, subjectOf } from "./actions.js";
import { ok } from "./result.js";
import { HOLDER, inside, isOwn } from "./sections.js";
import { targetRows } from "./targets.js";

/** @typedef {import("./protocol.js").Process} Process */
/** @typedef {import("./protocol.js").Target} Target */
/** @typedef {import("./actions.js").Subject} Subject */
/** @typedef {import("./sections.js").Place} Place */
/** @typedef {{ name: string, dir: string }} Named */
/** @typedef {"run" | "test" | "stop"} Deed  What one of the keys that work everywhere asks for. */

/**
 * The target last chosen in a panel for a folder.
 *
 * @typedef {{ machine: string | null, folder: string, target: Named }} Choice
 */

/**
 * What a copy of the mod that is no panel was opened for. `place` is where the person was when they pressed the key.
 *
 * @typedef {{ does: "start", machine: string | null, place: Place, start: Named, take: boolean }
 *   | { does: "end", machine: string | null, place: Place, run: Named & { id: string } }} Job
 */
/** @typedef {Named & { facts: string }} PickRow */
/**
 * @typedef {{ does: Deed }
 *   | Job
 *   | { does: "ask", title: string, text: string, yes: string, then: Job }
 *   | { does: "pick", title: string, rows: PickRow[], machine: string | null, place: Place }} Errand
 */

/** @typedef {{ place: Place, remembered: Named | null, targets: readonly Target[], runs: readonly Process[] }} Known  Both targets and runs as collie just said. */

/** Folders come and go, and each write saves them all. */
const MOST_CHOICES = 100;
const DEEDS = ["run", "test", "stop", "start", "end", "ask", "pick"];

/**
 * @param {unknown} props
 * @returns {Errand | null}  Null for a panel.
 */
export function errandIn(props) {
  return typeof props === "object" && props !== null && "does" in props && DEEDS.includes(String(props.does))
    ? /** @type {Errand} */ (props)
    : null;
}

/**
 * @param {unknown} value  As it was stored, maybe by another version.
 * @returns {Choice[]}
 */
export function choicesIn(value) {
  const choices = /** @type {(Partial<Choice> | null)[]} */ (Array.isArray(value) ? value : []);
  return /** @type {Choice[]} */ (
    choices.filter(
      (each) => typeof each?.folder === "string" && typeof each.target?.name === "string" && typeof each.target.dir === "string",
    )
  );
}

/**
 * @param {readonly Choice[]} choices  The newest first.
 * @param {Choice} choice
 * @returns {readonly Choice[]}  `choices` itself when it says so already. Only a choice that nears the end, where it would be dropped, comes
 *   to the front again: each change is a write to disk.
 */
export function withChoice(choices, choice) {
  const { machine, folder, target } = choice;
  const at = choices.findIndex((each) => each.machine === machine && each.folder === folder);
  const same = choices[at]?.target;
  if (at < MOST_CHOICES / 2 && same?.name === target.name && same.dir === target.dir) {
    return choices;
  }
  return [choice, ...choices.filter(({ machine, folder }) => machine !== choice.machine || folder !== choice.folder)].slice(
    0,
    MOST_CHOICES,
  );
}

/**
 * Whether a target belongs to a folder: it is in or below it, or in a folder above it whose targets collie offers there too.
 *
 * @param {string} dir
 * @param {Place} place
 */
export function belongs(dir, { folder, root }) {
  return inside(folder, dir) || (inside(root, dir) && inside(dir, folder));
}

/**
 * The one for the folder itself, else for the nearest folder above it in the same worktree whose target is of the folder as well.
 *
 * @param {readonly Choice[]} choices
 * @param {string | null} machine
 * @param {Place} place
 * @returns {Named | null}
 */
export function choiceFor(choices, machine, place) {
  const near = choices.filter(
    (choice) =>
      choice.machine === machine &&
      (choice.folder === place.folder ||
        (inside(place.root, choice.folder) && inside(choice.folder, place.folder) && inside(choice.target.dir, place.folder))),
  );
  return near.sort((left, right) => right.folder.length - left.folder.length)[0]?.target ?? null;
}

/**
 * @param {Deed} does
 * @param {Subject | null} selected  In the panel that the person used last.
 * @returns {Subject | null}  Null when that does not say what to work on.
 */
export function meant(does, selected) {
  return does === "test" && selected?.kind !== "test" ? null : selected;
}

/**
 * Whether a run's target can be started again. Collie does not list the targets of every folder from here, so of a folder that it did
 * not look into, nothing is known against it.
 *
 * @param {Process} run
 * @param {Known} known
 */
function isStillThere(run, { place, targets }) {
  const beside = targets.filter(({ dir }) => dir === run.dir);
  return run.kind !== "exec" && (beside.length === 0 ? run.dir !== place.folder : beside.some((target) => isOf(run, target)));
}

/**
 * What the key works on when no panel says it: the target last chosen for the folder, else the first pinned one, else that of the last
 * run there of the folder's own worktree. For a stop, a pin or a target that no longer runs does not count: then it is the newest run
 * there that still does.
 *
 * @param {Deed} does
 * @param {Known} known
 * @returns {Subject | null}
 */
export function usual(does, known) {
  const { place, remembered, targets, runs } = known;
  const processes = new Map(runs.map((run) => [run.id, run]));
  if (remembered !== null) {
    const { name, dir } = remembered;
    const target = targets.find((each) => each.name === name && each.dir === dir) ?? null;
    const run = newestRun(runs, remembered);
    const subject = subjectOf(run, target, targets, processes);
    const gone = does === "stop" ? subject?.live === null : target === null && run !== null && !isStillThere(run, known);
    if (subject !== null && !gone && meant(does, subject) !== null) {
      return subject;
    }
  }
  const pin = does === "stop" ? undefined : targets.find(({ pinned, kind }) => pinned === true && (does === "run" || kind === "test"));
  if (pin !== undefined) {
    return subjectOf(newestRun(runs, pin), pin, targets, processes);
  }
  /** @type {Process | null} */
  let last = null;
  for (const run of runs) {
    const fits = does === "stop" ? run.ended_at === null : (does === "run" || run.kind === "test") && isStillThere(run, known);
    if (fits && isOwn(run, place) && belongs(run.dir, place) && (last === null || run.since > last.since)) {
      last = run;
    }
  }
  return subjectOf(last, null, targets, processes);
}

/**
 * @param {Deed} does
 * @param {Known} known
 * @returns {PickRow[]}
 */
export function pickRows(does, { place, targets, runs }) {
  const processes = new Map(runs.map((run) => [run.id, run]));
  return targetRows(targets, processes, null)
    .filter(({ target }) => does !== "test" || target.kind === "test")
    .map(({ target: { name, dir, kind }, text }) => ({
      name,
      dir,
      facts: [
        ...(inside(dir, place.folder) ? [] : [dir.split("/").at(-1) ?? dir]),
        kind,
        ...(text === kind || text === "\u2013" ? [] : [text]),
      ].join(" \u00b7 "),
    }));
}

/**
 * A target in a message that is read away from the panel: with its folder, unless the person is in it.
 *
 * @param {Named} target
 * @param {Place} place
 */
export function called({ name, dir }, { folder }) {
  return inside(dir, folder) ? name : `${name} in ${dir.split("/").at(-1) ?? dir}`;
}

/**
 * @param {Subject} subject
 * @param {{ machine: string | null, place: Place, now: number }} from
 * @returns {import("./result.js").Result<Extract<Errand, { does: "end" | "ask" }>, string>}  Asks first when someone else started the run.
 */
export function ending(subject, { machine, place, now }) {
  const allowed = stopping(subject);
  if (!allowed.ok) {
    return allowed;
  }
  /** @type {Job} */
  const then = { does: "end", machine, place, run: allowed.value };
  return ok(
    subject.live === null || subject.live.holder === HOLDER
      ? then
      : { does: "ask", title: `Stop ${subject.name}?`, text: `${holding(subject.live, place.root, now)}.`, yes: "Stop", then },
  );
}

/**
 * @param {Subject} subject
 * @param {{ machine: string | null, place: Place }} from
 * @returns {import("./result.js").Result<Extract<Job, { does: "start" }>, string>}
 */
export function beginning(subject, { machine, place }) {
  const allowed = starting(subject, [], null);
  return allowed.ok ? ok({ does: "start", machine, place, start: { name: subject.name, dir: subject.dir }, take: false }) : allowed;
}
