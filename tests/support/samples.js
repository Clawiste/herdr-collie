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
    terminal: null,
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

/**
 * A target of `/code/app`.
 *
 * @param {string} name
 * @param {Partial<import("../../mods/collie/core/protocol.js").Target>} different
 * @returns {import("../../mods/collie/core/protocol.js").Target}
 */
export function target(name, different = {}) {
  return { name, dir: "/code/app", kind: "server", ...different };
}

/**
 * A test of the run `unit-1`, with `::` between the parts of its path.
 *
 * @param {string} id
 * @param {import("../../mods/collie/core/protocol.js").TestResult["status"]} status
 * @param {Partial<import("../../mods/collie/core/protocol.js").TestResult>} different
 * @returns {import("../../mods/collie/core/protocol.js").TestResult}
 */
export function result(id, status = "passed", different = {}) {
  const path = id.split("::");
  return { id, path, name: path.at(-1) ?? id, status, duration_ms: 12, process: "unit-1", failure: null, ...different };
}

/**
 * @param {Partial<import("../../mods/collie/core/protocol.js").SimChoice>} different
 * @returns {import("../../mods/collie/core/protocol.js").SimChoice}
 */
export function choice(different = {}) {
  return {
    device: "iPhone-17-Pro",
    device_name: "iPhone 17 Pro",
    runtime: "iOS-26-5",
    runtime_name: "iOS 26.5",
    default: false,
    installed: true,
    head: false,
    template: false,
    slim: null,
    physical: null,
    ...different,
  };
}

/** @type {import("../../mods/collie/core/protocol.js").Simulators} */
export const SIMULATORS = {
  runtimes: [
    {
      id: "iOS-26-5",
      name: "iOS 26.5",
      devices: [
        { id: "iPhone-17-Pro", name: "iPhone 17 Pro" },
        { id: "iPhone-17e", name: "iPhone 17e" },
        { id: "iPad-Pro-13", name: "iPad Pro 13-inch" },
      ],
    },
    { id: "iOS-18-6", name: "iOS 18.6", devices: [{ id: "iPhone-16", name: "iPhone 16" }] },
  ],
  physical: [
    { udid: "D-1", name: "Test phone", model: "iPhone 16 Pro", os: "26.5", state: "connected" },
    { udid: "D-2", name: "Lab iPad", model: "iPad Air", os: "18.6", state: "unavailable" },
  ],
};
