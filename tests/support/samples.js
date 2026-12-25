/** Every colour of the app's theme, each written as its own name. */
export const THEME = /** @type {Record<string, string>} */ (new Proxy({}, { get: (_target, name) => `#${String(name)}` }));

/**
 * A run as collie gives it: a server in `/code/app` that the panel started a minute after the epoch.
 *
 * @param {string} id
 * @param {Partial<import("../../mods/collie/core/protocol.js").Process>} different
 * @returns {import("../../mods/collie/core/protocol.js").Process}
 */
export function process(id, different = {}) {
  return {
    id,
    target: id.replace(/-\d+$/, ""),
    kind: "server",
    dir: "/code/app",
    worktree: "/code/app",
    state: "running",
    code: null,
    signal: null,
    holder: "herdr-collie",
    agent: null,
    port: null,
    simulator: null,
    device: null,
    since: 60_000,
    ended_at: null,
    output_at: null,
    scope: "",
    blocked: false,
    awaits_slot: false,
    remote: null,
    ...different,
  };
}
