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
 * An error that the build `app-1` gave.
 *
 * @param {string} path
 * @param {number | null} line
 * @param {Partial<import("../../mods/collie/core/protocol.js").Problem>} different
 * @returns {import("../../mods/collie/core/protocol.js").Problem}
 */
export function problem(path, line, different = {}) {
  return {
    kind: "error",
    rule: null,
    path,
    line,
    col: null,
    message: "cannot find 'total' in scope",
    resolved: true,
    new: false,
    sources: different.kind === "todo" ? "scan" : [{ target: "app", process: "app-1", cursor: "at-1", ended_at: 60_000 }],
    ...different,
  };
}

/**
 * What collie knows of `/code/app`, on a branch from `origin/main` that has a build to compare with.
 *
 * @param {import("../../mods/collie/core/protocol.js").Problem[]} items
 * @param {Partial<import("../../mods/collie/core/protocol.js").Problems>} different
 * @returns {import("../../mods/collie/core/protocol.js").Problems}
 */
export function problems(items, different = {}) {
  /** @param {typeof items} some */
  const count = (some) => {
    const counts = { error: 0, warning: 0, lint: 0, todo: 0 };
    for (const { kind } of some) {
      counts[kind] += 1;
    }
    return counts;
  };
  return {
    root: "/code/app",
    items,
    totals: count(items),
    new_totals: count(items.filter((item) => item.new === true)),
    base: { ref: "origin/main", builds: { app: { ended_at: 60_000, added: { error: 1 }, fixed: { warning: 2 } } } },
    scan: { scanned_at: 60_000, error: null },
    ...different,
  };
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
