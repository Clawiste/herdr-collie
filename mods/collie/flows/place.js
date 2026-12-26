import { repoOf } from "../core/repos.js";

/**
 * The repo of a worktree, by its `.git` alone: no program runs for it.
 *
 * @param {Pick<import("./host.js").FlowHost, "readFile">} host
 * @param {string} worktree
 * @param {string | null} machine
 * @returns {Promise<string | null>}  Null when the machine was not reached.
 */
export async function readRepo(host, worktree, machine) {
  const pointer = await host.readFile(`${worktree}/.git`, machine);
  return pointer.kind === "not-reached" ? null : repoOf(worktree, pointer.kind === "text" ? pointer.text : null);
}

/**
 * The git worktree a folder is in; the folder itself when it is in none.
 *
 * @param {Pick<import("./host.js").FlowHost, "exec" | "readFile">} host
 * @param {string} opened  Links in it are resolved: collie names every folder without them.
 * @param {string | null} machine
 * @returns {Promise<import("../core/sections.js").Place | null>}  Null when the machine was not reached.
 */
export async function findPlace(host, opened, machine) {
  const resolved = await host.exec("/bin/pwd", ["-P"], { on: machine, cwd: opened });
  // It does not start in a folder that is gone.
  if (machine !== null && resolved.kind === "not-run" && resolved.reason !== "not-started") {
    return null;
  }
  const folder = (resolved.kind === "exited" && resolved.code === 0 && resolved.stdout.replace(/\n$/, "")) || opened;
  for (let root = folder; root !== ""; root = root.slice(0, root.lastIndexOf("/"))) {
    const pointer = await host.readFile(`${root}/.git`, machine);
    const head = pointer.kind === "absent" ? await host.readFile(`${root}/.git/HEAD`, machine) : pointer;
    if (head.kind === "not-reached") {
      return null;
    }
    if (head.kind === "text") {
      return { folder, root, repo: repoOf(root, pointer.kind === "text" ? pointer.text : null) };
    }
  }
  return { folder, root: folder, repo: repoOf(folder, null) };
}
