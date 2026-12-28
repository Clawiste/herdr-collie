import { startKey, takeOver, newestRun, unanswered, withoutShell, withReason } from "../core/actions.js";
import { beginning, called, choiceFor, ending, meant, pickRows, usual } from "../core/errand.js";
import { fail, ok } from "../core/result.js";
import { noTargets } from "../core/targets.js";
import { callCollie, notInstalled } from "./collie.js";
import { clockAhead, onOurClock } from "./exec-link.js";
import { sharedLink } from "./link.js";
import { findPlace } from "./place.js";
import { runTarget } from "./run.js";

/** @typedef {import("../core/errand.js").Errand} Errand */
/** @typedef {import("../core/errand.js").Job} Job */
/** @typedef {import("../core/protocol.js").Process} Process */
/** @typedef {import("./host.js").ErrandHost} ErrandHost */

/** A start that takes longer says so: the person sees nothing else of it. */
const SLOW_MS = 1000;
/** The runs that collie remembers: enough to find the last test run between other ones. */
const PAST_RUNS = 50;
/** Taken from the key until it is clear what to do, a question or list to the person included. */
const CHOOSING = "choosing";

/** @type {Map<string, { order: object, by: object }>}  What is being done, by whom: nothing is done twice at once, whichever copy was asked. */
const doing = new Map();
/** @type {Map<string, number>}  The targets found missing, and when. A run started later says otherwise. */
const gone = new Map();

/**
 * @param {string} what
 * @param {object} order
 * @param {object} [by]  Who gave the order, which may give several at once.
 * @returns {boolean}  False while it is already being done.
 */
export function claim(what, order, by = order) {
  if (doing.has(what)) {
    return false;
  }
  doing.set(what, { order, by });
  return true;
}

/** @param {object} ended  An order, or who gave some. Repeated, it takes nothing from a newer one. */
export function release(ended) {
  for (const [what, { order, by }] of doing) {
    if (order === ended || by === ended) {
      doing.delete(what);
    }
  }
}

/** @param {object} by  The question or list that a key led to: until it is answered, other presses do nothing. */
export function claimChoosing(by) {
  doing.set(CHOOSING, { order: by, by });
}

/**
 * @param {string | null} machine
 * @param {{ name: string, dir: string }} target
 */
export function startClaim(machine, target) {
  return `${machine ?? ""}:${startKey(target)}`;
}

/**
 * @param {import("./host.js").FlowHost} host
 * @param {string[]} args
 * @param {{ on: string | null, cwd?: string }} at
 * @returns {Promise<import("../core/result.js").Result<Record<string, unknown>, string>>}
 */
async function ask(host, args, at) {
  const answer = await callCollie(host, args, at);
  switch (answer.kind) {
    case "done":
      sharedLink(at.on).heedWarning(answer.outdated);
      try {
        /** @type {unknown} */
        const said = JSON.parse(answer.stdout);
        return ok(/** @type {Record<string, unknown>} */ (said));
      } catch {
        return fail("collie answered something that this version does not know");
      }
    case "failed":
      sharedLink(at.on).heedWarning(answer.outdated);
      return fail(answer.error.message);
    case "not-installed":
      return fail(notInstalled(at.on));
    case "not-run":
      return fail(answer.text);
  }
}

/**
 * @param {ErrandHost} host
 * @param {string[]} args  `status` names every run that collie still holds, of all folders; `history` those of one folder.
 * @param {{ on: string | null, cwd?: string }} at
 * @returns {Promise<import("../core/result.js").Result<Process[], string>>}
 */
async function runsIn(host, args, at) {
  const { on } = at;
  const [answer, clock] = await host.wait(
    Promise.all([host.apart((own) => ask(own, args, at)), on === null ? ok(0) : host.apart((own) => clockAhead(own, on))]),
  );
  const runs = answer.ok ? (answer.value["processes"] ?? answer.value["runs"] ?? []) : [];
  return answer.ok ? ok(/** @type {Process[]} */ (onOurClock(runs, clock.ok ? clock.value : 0))) : answer;
}

/**
 * @param {ErrandHost} host
 * @param {Extract<Job, { does: "start" }>} job
 * @param {object} by
 */
async function start(host, { machine, place, start, take }, by) {
  const name = called(start, place);
  if (!claim(startClaim(machine, start), by)) {
    host.notify({ title: `${name} is already starting`, level: "info" });
    return;
  }
  host.began(`starting ${name}`);
  const running = host.apart((own) => runTarget(own, machine, { ...start, only: [] }, take));
  const quick = await host.wait(Promise.race([running.then(() => true), host.apart((own) => own.sleep(SLOW_MS)).then(() => false)]));
  if (!quick) {
    host.notify({ title: `starting ${name}`, level: "info" });
  }
  const { ran, outdated } = await host.wait(running);
  sharedLink(machine).heedWarning(outdated);
  switch (ran.kind) {
    case "started":
      host.notify(
        ran.without === undefined
          ? { title: `started ${name}`, level: "success" }
          : { title: `started ${name}`, body: withoutShell(ran.without), level: "warning" },
      );
      break;
    case "held": {
      const live = await runsIn(host, ["status"], { on: machine });
      const { title, text } = takeOver({ verb: "Run", ...start, only: [] }, ran.refusal, live.ok ? live.value : [], {
        root: place.root,
        now: host.now(),
      });
      if (claim(CHOOSING, by)) {
        host.open({ does: "ask", title, text, yes: "Take over", then: { does: "start", machine, place, start, take: true } });
      } else {
        host.notify({ title: `couldn't start ${name}`, body: `${text} To be asked, press the key again.`, level: "warning" });
      }
      break;
    }
    case "timeout": {
      const live = await runsIn(host, ["status"], { on: machine });
      host.notify(
        live.ok
          ? {
              title: unanswered(name, newestRun(live.value, start)),
              ...(ran.without === undefined ? {} : { body: withoutShell(ran.without) }),
              level: "warning",
            }
          : { title: `collie does not say whether ${name} started`, body: withReason(live.error, ran.without), level: "warning" },
      );
      break;
    }
    case "failed": {
      const folder = await host.exec("test", ["-d", start.dir], { on: machine, timeout: 3_000 });
      const folderGone = folder.kind === "exited" && folder.code === 1;
      // Collie's code `not_found` also stands for a device that is not connected.
      if (folderGone || ran.text.startsWith(`no target ${start.name} in `)) {
        gone.set(startClaim(machine, start), host.now());
      }
      host.notify({
        title: `couldn't start ${name}`,
        body: folderGone ? `its folder is gone: ${start.dir}` : withReason(ran.text, ran.without),
        level: "error",
      });
    }
  }
}

/**
 * Starts or stops what a key, an answer or a choice from the list named.
 *
 * @param {ErrandHost} host
 * @param {Job} job
 * @param {object} by  Held by it until `release`.
 */
export async function carryOut(host, job, by) {
  if (job.does === "start") {
    await start(host, job, by);
    return;
  }
  const { machine, place, run } = job;
  const name = called(run, place);
  if (!claim(`${machine ?? ""}:stop ${run.id}`, by)) {
    host.notify({ title: `${name} is already stopping`, level: "info" });
    return;
  }
  host.began(`stopping ${name}`);
  const stopped = await ask(host, ["stop", "--", run.id], { on: machine, cwd: run.dir });
  host.notify(
    stopped.ok ? { title: `stopped ${name}`, level: "success" } : { title: `couldn't stop ${name}`, body: stopped.error, level: "error" },
  );
}

/**
 * One press of a key that works everywhere.
 *
 * @param {ErrandHost} host
 * @param {import("../core/errand.js").Deed} does
 * @param {{
 *   machine: string | null,
 *   folder: string,
 *   panel: { machine: string | null, selected: import("../core/actions.js").Subject } | null,
 *   choices: readonly import("../core/errand.js").Choice[],
 * }} from  Where the person is, and what is selected in the panel that they used last.
 * @param {object} by
 */
export async function press(host, does, from, by) {
  if (!claim(CHOOSING, by)) {
    return;
  }
  const here = await findPlace(host, from.folder, from.machine);
  const selected = meant(does, from.panel?.selected ?? null);
  const machine = selected === null ? from.machine : (from.panel?.machine ?? null);
  // Folders of another machine have nothing to do with this one's: none is near.
  const place = machine === from.machine ? here : { folder: "", root: "", repo: "" };
  if (place === null) {
    host.notify({ title: `couldn't look into ${from.folder}`, body: `${String(machine)} did not answer.`, level: "error" });
    return;
  }
  let subject = selected;
  if (subject === null) {
    if (place.folder === "") {
      host.notify({ title: "no folder to look in", body: "Focus a terminal in your project first.", level: "info" });
      return;
    }
    const at = { on: machine, cwd: place.folder };
    const offered = does === "stop" ? ok({ targets: [] }) : await ask(host, ["targets"], at);
    if (!offered.ok) {
      const { title, text } = noTargets(place.folder, offered.error, null);
      host.notify({ title, body: text, level: "error" });
      return;
    }
    const folder = place.folder.split("/").at(-1) ?? "";
    let runs = await runsIn(host, ["status"], { on: machine });
    if (runs.ok && does !== "stop") {
      const past = await runsIn(host, ["history", "--limit", String(PAST_RUNS)], at);
      runs = past.ok
        ? ok(
            [...runs.value, ...past.value].filter(
              (run) => run.since > (gone.get(startClaim(machine, { name: run.target, dir: run.dir })) ?? -Infinity),
            ),
          )
        : past;
    }
    if (!runs.ok) {
      host.notify({ title: `couldn't look up the runs of ${folder}`, body: runs.error, level: "error" });
      return;
    }
    /** @type {import("../core/errand.js").Known} */
    const known = {
      place,
      remembered: choiceFor(from.choices, machine, place),
      targets: /** @type {import("../core/protocol.js").Target[]} */ (offered.value.targets ?? []),
      runs: runs.value,
    };
    subject = usual(does, known);
    if (subject === null) {
      const rows = pickRows(does, known);
      if (does === "stop") {
        host.notify({ title: `nothing is running in ${folder}`, level: "info" });
      } else if (rows.length === 0) {
        host.notify({ title: `no ${does === "test" ? "test " : ""}target in ${folder}`, level: "info" });
      } else {
        host.open({ does: "pick", title: does === "test" ? "Run a test" : "Run a target", rows, machine, place });
      }
      return;
    }
  }
  const next = does === "stop" ? ending(subject, { machine, place, now: host.now() }) : beginning(subject, { machine, place });
  if (!next.ok) {
    host.notify({ title: next.error, level: "info" });
  } else if (next.value.does === "ask") {
    host.open(next.value);
  } else {
    release(by);
    await carryOut(host, next.value, by);
  }
}
