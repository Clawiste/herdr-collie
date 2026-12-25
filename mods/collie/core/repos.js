/**
 * The repo of a git worktree, so worktrees of one repo can be told from other projects.
 *
 * @param {string} worktree
 * @param {string | null} pointer  The text of its `.git` file; null when `.git` is a folder or cannot be read.
 * @returns {string}  The folder that git shares between the repo's worktrees.
 */
export function repoOf(worktree, pointer) {
  const target = pointer === null ? undefined : /^gitdir: (.+)$/m.exec(pointer)?.[1]?.trim();
  if (target === undefined) {
    return `${worktree}/.git`;
  }
  const folder = resolved(target.startsWith("/") ? target : `${worktree}/${target}`);
  return /^(.+)\/worktrees\/[^/]+$/.exec(folder)?.[1] ?? folder;
}

/** @param {string} path  Absolute. */
function resolved(path) {
  /** @type {string[]} */
  const parts = [];
  for (const part of path.split("/")) {
    if (part === "..") {
      parts.pop();
    } else if (part !== "" && part !== ".") {
      parts.push(part);
    }
  }
  return `/${parts.join("/")}`;
}
