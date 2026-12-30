/** The version of collie's messages this panel understands (collie's `docs/events.md`). */
export const PROTOCOL = 1;

/**
 * How far a build is. `total` can be behind `done` while collie only estimates it.
 *
 * @typedef {object} Progress
 * @property {number} done
 * @property {number | null} [total]
 * @property {string} [unit]
 * @property {boolean} [estimated]
 * @property {{ started: number, total: number } | null} [targets]
 */

/**
 * A process as `collie status --json` gives it. Times are Unix milliseconds.
 *
 * @typedef {object} Process
 * @property {string} id
 * @property {string} target
 * @property {string} kind  "server", "app", "build", "test", "task" or "exec".
 * @property {string} dir
 * @property {string} worktree  The top folder of the git worktree that `dir` is in, else `dir`.
 * @property {string | null} [repo]  The git folder that all worktrees of its repo share. None outside git or from an older collie.
 * @property {string | null} [branch]  The git branch of `dir` when it started. None when detached or outside git.
 * @property {"queued" | "building" | "running" | "exited" | "crashed" | "timed-out" | "stopped"} state
 * @property {number | null} code
 * @property {number | null} signal
 * @property {number | null} [pid]
 * @property {string} holder
 * @property {string | null} agent
 * @property {string | null} terminal  The app's terminal it was started from. None is known for a run that another machine sent here.
 * @property {number | null} port
 * @property {Simulator | null} simulator
 * @property {{ name: string, udid: string } | null} device
 * @property {number} since
 * @property {number | null} ended_at
 * @property {number | null} output_at  When it last printed.
 * @property {string} scope  "build-only" for a run that only builds, "some-tests" for one of chosen tests.
 * @property {boolean} blocked  It waits for another program's lock.
 * @property {boolean} awaits_slot
 * @property {number[]} [leases]  The ids of the leases it holds. None for a run that ended.
 * @property {{ name: string, id: string | null } | null} remote  The machine that runs it; no id while it is being sent there.
 * @property {Progress | null} [progress]
 * @property {string | null} [stage]  "unbuilt" when it ended before it was built.
 * @property {TestTotals | null} [tests]  So far, while it runs. None for a run without tests, or whose tests collie cannot read.
 */

/** @typedef {{ passed: number, failed: number, skipped: number, duration_ms: number | null }} TestTotals */

/**
 * @typedef {object} TestResult
 * @property {string} id  What `collie run --only` takes.
 * @property {string} name
 * @property {string[]} path  Its groups from the outside in, then the test itself.
 * @property {"passed" | "failed" | "skipped"} status
 * @property {number | null} [duration_ms]
 * @property {string} process  The run it is from.
 * @property {{ message: string, file?: string | null, line?: number | null, cursor?: string | null } | null} [failure]  `cursor` is its place in that run's log.
 */

/**
 * The tests of one run, or the newest result of each test of a target.
 *
 * @typedef {{ sep: string, tests: TestResult[] }} TestResults  `sep` stands between the parts of a test's path.
 */

/** @typedef {"error" | "warning" | "lint" | "todo"} ProblemKind */

/**
 * @typedef {object} Problem
 * @property {ProblemKind} kind
 * @property {string | null} rule  Such as "E0308".
 * @property {string} path  From the worktree's top folder. Empty for a build that failed without naming a file.
 * @property {number | null} line
 * @property {number | null} col
 * @property {string} message
 * @property {boolean} resolved  The worktree has the file.
 * @property {boolean | null} new  Whether this branch added it; null where that cannot be told.
 * @property {string} [tag]  Of a todo: "TODO", "FIXME" or "HACK".
 * @property {{ target: string, process: string, cursor: string | null, ended_at: number }[] | "scan"} sources
 *   The runs that gave it, with its place in their logs. "scan": it was read from the files.
 */

/**
 * The problems of a worktree, by path and line.
 *
 * @typedef {object} Problems
 * @property {string} root  The worktree's top folder.
 * @property {Problem[]} items
 * @property {Record<ProblemKind, number>} totals
 * @property {Record<ProblemKind, number> | null} new_totals  Null where new ones cannot be told, as on the default branch.
 * @property {{ ref: string | null, builds: Record<string, BaseBuild | null> }} base
 *   The branch that this one started from, and its newest build of each target that was built here.
 * @property {{ scanned_at: number | null, error: string | null }} scan  Of the files, for todos.
 */

/** @typedef {{ ended_at: number, added: Partial<Record<ProblemKind, number>>, fixed: Partial<Record<ProblemKind, number>> }} BaseBuild */

/**
 * A simulator that collie made for a run.
 *
 * @typedef {object} Simulator
 * @property {string} name
 * @property {string} [udid]
 * @property {string} [device]  Its device type, such as "iPhone 17 Pro".
 * @property {string} [runtime]  Such as "iOS 26.5".
 * @property {string[] | null} [slim]  What it leaves in; null when it is not slim.
 */

/**
 * @typedef {object} Lease
 * @property {number} id
 * @property {string} resource  "build", "simulator", "device", "port" or the name of a service.
 * @property {string} holder
 * @property {string | null} agent
 * @property {number} acquired_at
 * @property {string | null} [name]
 * @property {number | null} [port]
 * @property {string | null} [process]  The run it is for.
 * @property {object | null} [service]
 * @property {Simulator | null} [simulator]
 * @property {{ name: string, udid: string } | null} [device]
 */

/**
 * Who waits for what.
 *
 * @typedef {object} Waiter
 * @property {string} resource
 * @property {string} holder
 * @property {string | null} agent
 * @property {string | null} [name]
 * @property {number | null} [preferred]  The port it asked for.
 * @property {string | null} [process]
 * @property {{ name: string } | null} [device]
 */

/**
 * What a target runs on.
 *
 * @typedef {object} SimChoice
 * @property {string} device
 * @property {string} device_name
 * @property {string} runtime
 * @property {string} runtime_name
 * @property {boolean} default  Nobody chose it.
 * @property {boolean} installed
 * @property {boolean} head
 * @property {boolean} template
 * @property {string[] | null} [slim]  What it leaves in; null when it is not slim.
 * @property {PhysicalDevice | null} [physical]
 */

/**
 * @typedef {object} PhysicalDevice
 * @property {string} udid
 * @property {string} name
 * @property {string | null} [model]
 * @property {string | null} [os]
 * @property {string} state
 */

/**
 * @typedef {object} Target
 * @property {string} name
 * @property {string} dir
 * @property {string} kind
 * @property {{ kind: string }[]} [needs]
 * @property {SimChoice | null} [sim]  Null when no runtime is installed. Absent when it needs no simulator.
 * @property {boolean} [pinned]  Absent from a collie that has no pins.
 */

/** @typedef {{ id: string, name: string }} DeviceType */
/** @typedef {{ id: string, name: string, devices: DeviceType[] }} Runtime */
/** @typedef {{ runtimes: Runtime[], physical: PhysicalDevice[] }} Simulators */

/**
 * The build slots, here and on the machine that collie forwards builds to.
 *
 * @typedef {object} Builds
 * @property {number} cap
 * @property {string[]} running
 * @property {string | null} short_of  "CPU", "memory" or "CPU and memory".
 * @property {{ host: string, error?: string | null, cap?: number, running?: number, queued?: number } | null} [remote]
 */

/**
 * @typedef {object} LogRecord
 * @property {string} process  The id of the run it comes from.
 * @property {number} ts  Unix milliseconds.
 * @property {"error" | "warn" | "info" | "debug"} [level]
 * @property {"build" | "stdout" | "stderr"} [source]
 * @property {string} line
 */

/**
 * What changed since the last message. A key without news is absent.
 *
 * @typedef {object} Message
 * @property {string} cursor
 * @property {boolean} reset  Forget what you had: everything comes again.
 * @property {boolean} more
 * @property {Process[]} [processes]
 * @property {string[]} [gone]
 * @property {Lease[]} [leases]
 * @property {Waiter[]} [queue]
 * @property {Builds} [builds]
 * @property {LogRecord[]} [records]
 */

/** @typedef {{ code: string, message: string }} CollieError */

/**
 * One line of collie's, or an answer joined from its parts.
 *
 * @typedef {{ kind: "message", message: Message }
 *   | { kind: "answer", id: number, built: number | null, result: import("./result.js").Result<unknown, CollieError> }
 *   | { kind: "error", error: CollieError, protocol: number | null }} Frame
 *   `built` is when the daemon that answers was built.
 *   An `error` names no request: a refused hello, which carries the daemon's protocol, or a request line collie could not read.
 */

/**
 * @param {{ token: string, since: string | null, logs: string[], tail: number }} hello
 * @returns {string}
 */
export function helloLine({ token, since, logs, tail }) {
  return `${JSON.stringify({ protocol: PROTOCOL, token, ...(since === null ? {} : { since }), logs, log_group_ms: 500, tail })}\n`;
}

/** Turns what comes over the wire, cut anywhere, into frames. */
export class FrameReader {
  #rest = "";
  /** @type {Map<number, string>} */
  #parts = new Map();

  /**
   * @param {string} text
   * @returns {Frame[]}  Throws a SyntaxError on a line that is not JSON.
   */
  push(text) {
    const lines = text.split("\n");
    lines[0] = this.#rest + (lines[0] ?? "");
    this.#rest = lines.pop() ?? "";
    return lines.flatMap((line) => this.#frame(line));
  }

  /**
   * @param {string} line
   * @returns {Frame[]}
   */
  #frame(line) {
    /** @type {unknown} */
    const parsed = JSON.parse(line);
    const value =
      /** @type {Message | { id: number, part: string, more: boolean } | { id: number, result: unknown, built?: number } | { id: number | null, error: CollieError, protocol?: number, built?: number }} */ (
        parsed
      );
    if ("cursor" in value) {
      return [{ kind: "message", message: value }];
    }
    if ("part" in value) {
      const joined = (this.#parts.get(value.id) ?? "") + value.part;
      if (value.more) {
        this.#parts.set(value.id, joined);
        return [];
      }
      this.#parts.delete(value.id);
      return this.#frame(joined);
    }
    const built = value.built ?? null;
    if ("result" in value) {
      return [{ kind: "answer", id: value.id, built, result: { ok: true, value: value.result } }];
    }
    return value.id === null
      ? [{ kind: "error", error: value.error, protocol: value.protocol ?? null }]
      : [{ kind: "answer", id: value.id, built, result: { ok: false, error: value.error } }];
  }
}
