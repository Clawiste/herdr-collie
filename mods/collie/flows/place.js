import { repoOf } from "../core/repos.js";

/**
 * The repo of a worktree, by its `.git` alone: no program runs for it.
 *
 * @param {import("./host.js").FlowHost} host
 * @param {string} worktree
 * @param {string | null} machine
 */
export async function readRepo(host, worktree, machine) {
  return repoOf(worktree, await host.readFile(`${worktree}/.git`, machine));
}

/**
 * The git worktree a folder is in; the folder itself when it is in none.
 *
 * @param {import("./host.js").FlowHost} host
 * @param {string} folder
 * @param {string | null} machine
 * @returns {Promise<import("../core/sections.js").Place>}
 */
export async function findPlace(host, folder, machine) {
  for (let root = folder; root !== ""; root = root.slice(0, root.lastIndexOf("/"))) {
    const pointer = await host.readFile(`${root}/.git`, machine);
    if (pointer !== null || (await host.readFile(`${root}/.git/HEAD`, machine)) !== null) {
      return { root, repo: repoOf(root, pointer) };
    }
  }
  return { root: folder, repo: repoOf(folder, null) };
}
