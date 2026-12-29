import { ago } from "./age.js";
import { printable, wrap } from "./log-rows.js";
import { oneLine } from "./test-tree.js";

/** @typedef {import("./protocol.js").Problem} Problem */
/** @typedef {import("./protocol.js").ProblemKind} ProblemKind */
/** @typedef {import("./protocol.js").Problems} Problems */

/**
 * Which problems the person wants to see.
 *
 * @typedef {object} ProblemsView
 * @property {boolean} onlyNew  Only those that this branch added.
 * @property {ProblemKind | null} kind  Null for every kind.
 * @property {ReadonlySet<string>} flipped  The files that are folded the other way than they start.
 */

/**
 * @typedef {{ kind: "file", key: string, path: string, problems: Problem[], counts: Record<ProblemKind, number>, targets: string[],
 *       unfolded: boolean }
 *   | { kind: "problem", key: string, problem: Problem, label: string }} ProblemRow
 *   `path` is empty for builds that failed without naming a file. `problems` are those the view shows, by line, also while the file is
 *   folded. `targets` are those with a problem in the file.
 */

/** @type {readonly ProblemKind[]} */
export const PROBLEM_KINDS = ["error", "warning", "lint", "todo"];

const LABEL_LENGTH = 500;
/** A family emoji is one sign of up to eleven UTF-16 units over two cells. */
const CELL_LENGTH = 8;

/**
 * Each file and, while it is unfolded, its problems by line. Files with errors come first, then those with new problems, then by count and
 * path. A file with an error or a new problem starts unfolded.
 *
 * @param {readonly Problem[]} items
 * @param {ProblemsView} view
 * @returns {ProblemRow[]}
 */
export function problemRows(items, { onlyNew, kind, flipped }) {
  /** @type {Map<string, Problem[]>} */
  const byPath = new Map();
  for (const problem of items) {
    const file = byPath.get(problem.path);
    if (file === undefined) {
      byPath.set(problem.path, [problem]);
    } else {
      file.push(problem);
    }
  }
  const files = [...byPath].flatMap(([path, all]) => {
    const shown = all.filter((problem) => (!onlyNew || problem.new === true) && (kind === null || problem.kind === kind));
    if (shown.length === 0) {
      return [];
    }
    const counts = { error: 0, warning: 0, lint: 0, todo: 0 };
    for (const problem of shown) {
      counts[problem.kind] += 1;
    }
    return [{ path, all, shown, counts, rank: counts.error > 0 ? 0 : 1, fresh: shown.some((problem) => problem.new === true) }];
  });
  files.sort(
    (a, b) => a.rank - b.rank || Number(b.fresh) - Number(a.fresh) || b.shown.length - a.shown.length || (a.path < b.path ? -1 : 1),
  );
  return files.flatMap(({ path, all, shown, counts, fresh }) => {
    const unfolded = (counts.error > 0 || fresh) !== flipped.has(path);
    /** @type {ProblemRow} */
    const file = {
      kind: "file",
      key: `file\t${path}`,
      path,
      problems: shown.sort((a, b) => (a.line ?? -1) - (b.line ?? -1)),
      counts,
      targets: [...new Set(all.flatMap(({ sources }) => (sources === "scan" ? [] : sources.map(({ target }) => target))))],
      unfolded,
    };
    /** @type {Map<string, number>} */
    const seen = new Map();
    return [
      file,
      ...(unfolded ? shown : []).map((problem) => {
        const key = JSON.stringify([path, problem.line, problem.col, problem.kind, problem.rule, problem.message]);
        const again = seen.get(key) ?? 0;
        seen.set(key, again + 1);
        return /** @type {const} */ ({
          kind: "problem",
          key: `${key}${String(again)}`,
          problem,
          label: oneLine(printable(problem.message.slice(0, LABEL_LENGTH))),
        });
      }),
    ];
  });
}

/**
 * What the view's name says beside it: the errors and warnings, how many of them this branch added, and how bad the worst of those is.
 * Where nothing can be told to be new, the worst of all counts.
 *
 * @param {Problems} problems
 */
export function problemCounts({ totals, new_totals: added }) {
  const { error, warning } = added ?? totals;
  return {
    errors: totals.error,
    warnings: totals.warning,
    fresh: added === null ? 0 : added.error + added.warning,
    worst: error > 0 ? /** @type {const} */ ("error") : warning > 0 ? /** @type {const} */ ("warning") : null,
  };
}

/**
 * How this branch's builds compare with those of the branch it started from.
 *
 * @typedef {object} Comparison
 * @property {string} base  That branch, without its remote.
 * @property {{ sign: "+" | "\u2212", kind: ProblemKind, count: number }[]} parts  Empty when both are the same.
 * @property {number | null} builtAt  Its newest build; null when no target has one to compare with.
 * @property {string[]} missing  The targets without one.
 */

/**
 * @param {Problems} problems
 * @returns {Comparison | null}  Null when there is no such branch.
 */
export function comparison({ base }) {
  if (base.ref === null) {
    return null;
  }
  const builds = Object.values(base.builds).flatMap((build) => build ?? []);
  const parts = [/** @type {const} */ (["+", "added"]), /** @type {const} */ (["\u2212", "fixed"])].flatMap(([sign, side]) =>
    PROBLEM_KINDS.map((kind) => ({ sign, kind, count: builds.reduce((sum, build) => sum + (build[side][kind] ?? 0), 0) })),
  );
  return {
    base: base.ref.replace(/^origin\//, ""),
    parts: parts.filter(({ kind, count }) => kind !== "todo" && count > 0),
    builtAt: builds.length === 0 ? null : Math.max(...builds.map(({ ended_at: at }) => at)),
    missing: Object.entries(base.builds).flatMap(([target, build]) => (build === null ? [target] : [])),
  };
}

/**
 * Why there is no problem to show.
 *
 * @param {Problems | null} problems  Null when collie gave none yet.
 * @param {boolean} onlyNew
 */
export function noProblems(problems, onlyNew) {
  if (problems === null || (problems.items.length === 0 && Object.keys(problems.base.builds).length === 0)) {
    return "no builds in this worktree yet \u00b7 u to scan TODOs";
  }
  return onlyNew ? "nothing new on this branch" : "no problems";
}

/**
 * Where a problem is and where it comes from.
 *
 * @param {Problem} problem
 * @param {number | null} scannedAt
 * @param {number} now
 */
export function problemFacts({ path, line, resolved, sources, new: fresh }, scannedAt, now) {
  const [source] = sources === "scan" ? [] : sources;
  return [
    ...(path === "" ? [] : [`${placeOf(path, line)}${resolved ? "" : " (not found in this worktree)"}`]),
    source === undefined ? `scan ${ago(now - (scannedAt ?? now))} ago` : `${source.target} build ${ago(now - source.ended_at)} ago`,
    ...(fresh === true ? ["new on this branch"] : []),
  ].join(" \u00b7 ");
}

/**
 * @param {string} path
 * @param {number | null} line
 */
export function placeOf(path, line) {
  return line === null ? path : `${path}:${String(line)}`;
}

/**
 * A problem as text to copy, with its whole message, such as `src/api.ts:42:7: error: Type 'string' is not a number (ts2322)`.
 *
 * @param {Problem} problem
 */
export function problemText({ kind, rule, path, line, col, message, tag }) {
  const place = line === null || col === null ? placeOf(path, line) : `${placeOf(path, line)}:${String(col)}`;
  const sign = kind === "todo" ? (tag ?? "TODO") : kind;
  return `${path === "" ? "" : `${place}: `}${sign}: ${message}${rule === null ? "" : ` (${rule})`}`;
}

/**
 * Lines that break at a space where there is one.
 *
 * @param {string} text  A single line.
 * @param {number} columns
 */
export function wrapWords(text, columns) {
  /** @type {string[]} */
  const lines = [];
  let start = 0;
  for (;;) {
    const near = text.slice(start, start + columns * CELL_LENGTH);
    const [line = ""] = wrap(near, columns, false);
    const end = start + line.length;
    if (end >= text.length) {
      return [...lines, line];
    }
    const space = text[end] === " " ? line.length : line.lastIndexOf(" ");
    const breaks = line.slice(0, Math.max(0, space)).trim() !== "";
    lines.push(breaks ? line.slice(0, space) : line);
    start += breaks ? space + 1 : line.length;
  }
}

/**
 * A path that fits, without its middle where it is too long: its end tells the most.
 *
 * @param {string} path
 * @param {number} columns
 */
export function elide(path, columns) {
  if (wrap(path, columns, false).length === 1) {
    return path;
  }
  const head = Math.max(1, Math.floor((columns - 1) / 3));
  const [end = ""] = wrap(Array.from(path).reverse().join(""), Math.max(1, columns - 1 - head), false);
  return `${wrap(path, head, false)[0] ?? ""}\u2026${Array.from(end).reverse().join("")}`;
}
