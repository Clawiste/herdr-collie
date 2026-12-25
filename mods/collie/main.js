import { View } from "gpui-kit";
import { InputState, ScrollHandle, VirtualListScrollHandle } from "gpui-base";
import { checking, nextCommand, settings, theme } from "herdr";
import { FOLLOWING, LogRows } from "./core/log-rows.js";
import { actsOutside } from "./core/commands.js";
import { belongs } from "./core/errand.js";
import { valueOf } from "./core/loaded.js";
import { columnsFrom } from "./core/log-view.js";
import { comparison } from "./core/problems.js";
import { KEPT_RECORDS, RunLog } from "./core/records.js";
import { ErrandCopy } from "./errand.js";
import { openInEditor, whyFailed } from "./flows/editor.js";
import { claim, release, startClaim } from "./flows/errand.js";
import { sharedLink } from "./flows/link.js";
import { findPlace, readRepo } from "./flows/place.js";
import { runTarget } from "./flows/run.js";
import { testsKey } from "./flows/test-reads.js";
import { isAlone, lastUsed, leave, remember, saveChoices, use } from "./flows/used.js";
import {
  choiceStore,
  closePane,
  closePaneKey,
  focusTerminal,
  Host,
  load,
  openTerminal,
  ownErrand,
  ownOverlay,
  panelPanes,
  save,
  terminalNames,
} from "./host.js";
import { contentOf, initialState, reduce, simRows, subject, testsShown } from "./state/reducer.js";
import { columnsIn, LINE_HEIGHT, SAMPLE_LENGTH } from "./ui/log.js";
import { paletteOf } from "./ui/palette.js";
import { showsChosen } from "./ui/problems.js";
import { QUIET_CONNECTING_MS, screen } from "./ui/screen.js";
import { HELP_LINE, simChild } from "./ui/sheets.js";

/**
 * How long a redraw may stay undrawn before the panel counts as hidden. A busy machine draws late too. Longer than `lastUsed` waits: there
 * a person waits for their key, here nobody does, and a panel taken for hidden loses its log.
 */
const UNDRAWN_MS = 5000;
const TICK_MS = 500;
/** The part of a line that may be cut off while the line still counts as in view. */
const SLIVER = 0.05;
/** A wheel's turn has moved the view by then. */
const SCROLLED_MS = 60;
/** How long typed text waits for its rows: making them takes 40 to 60 ms in a full log, longer than a held key takes to repeat. */
const TYPED_MS = 100;
const MINUTE_MS = 60_000;
const MESSAGE_MS = 4000;
/** How long a problem must stay the chosen one before its record is read: a held key takes less to repeat. */
const MOVED_MS = 200;
/** How often a panel that was never drawn looks whether it is now. */
const UNSEEN_MS = 100;
/** The metadata columns' name in Herdr's storage. */
const COLUMNS_KEY = "columns";
/** Holds "hidden" once the person hid the sidebar. */
const SIDEBAR_KEY = "sidebar";
/** Where the build of the daemon that collie warned about is kept: collie says it only once. */
const OUTDATED_KEY = "outdated-build";
/** What Tuist makes a project from. */
const TUIST_FILES = ["Workspace.swift", "Project.swift"];

/**
 * @param {import("./state/reducer.js").Request} request
 * @returns {{ method: string, params: Record<string, unknown> }}  As collie's port takes it.
 */
function asked(request) {
  switch (request.kind) {
    case "stop":
      return { method: "stop", params: { target: request.run, cwd: request.dir } };
    case "release":
    case "renew":
      return { method: `lease.${request.kind}`, params: { id: request.lease } };
    case "sim":
      return { method: "sim.set", params: { target: request.target.name, cwd: request.target.dir, ...request.params } };
  }
}

// Herdr 0.1.21 can abort when a function kept elsewhere captures a waiting task's own variable that leads to what wakes the task.
function wakeUp() {
  let wake = () => undefined;
  return {
    wake: () => {
      wake();
    },
    next: () =>
      new Promise((resolve) => {
        wake = () => {
          resolve(undefined);
        };
      }),
  };
}

/** @type {ReadonlySet<import("./state/reducer.js").Message["kind"]>}  What happens to a panel while the person may be using another one. */
const BY_ITSELF = new Set(/** @type {const} */ (["started", "repo", "tuist", "field-left"]));

export default class Collie extends View {
  /** @type {ErrandCopy | null}  Null in a panel. */
  errand = null;
  /** @type {ReturnType<typeof ownOverlay>}  Null in a pane. */
  overlay = null;
  /** @type {import("./flows/link.js").SharedLink | null} */
  link = null;
  /** @type {string | null}  Where the panel's folder is; null for this computer. */
  machine = null;
  /** @type {number | null}  The outdated daemon's build, as it is in Herdr's storage. */
  keptBuild = null;
  /** @type {import("./flows/link.js").Subscription | null} */
  subscription = null;
  /** @type {import("gpui-kit").FocusHandle | null} */
  focus = null;
  /** @type {import("./ui/screen.js").Scrolls | null} */
  scrolls = null;
  /** @type {import("./ui/screen.js").Inputs | null} */
  inputs = null;
  /** @type {import("./state/reducer.js").PanelState | null} */
  state = null;
  /** @type {LogRows | null}  The chosen run's log, as lines. */
  rows = null;
  /** @type {RunLog | null}  The chosen run's log from a failed test on, in place of its newest records. */
  excerpt = null;
  /** The log's area and the width of one character, in points; 0 until they are laid out. */
  area = { width: 0, height: 0 };
  character = 0;
  /** Of the problems' list, in points; 0 until it is laid out. */
  listWidth = 0;
  /** The panel's, in the window's pixels, since a change of the zoom alone tells no new size; 0 until it is laid out. */
  size = { width: 0, height: 0 };
  /** Where in the help the line is that the keys brought into view, in points. */
  helpLine = 0;
  /** True from a scroll that the panel asked for until it is laid out: the position read before is an old one. */
  scrolling = false;
  /** The last redraw had the log in it: else its scroll position is an old one. */
  showsLog = false;
  /** @type {import("./state/reducer.js").PanelState["problems"] | null}  As last drawn; null from a scroll that the panel asked for until it is drawn. */
  problemsDrawn = null;
  /** Counts the choices of what the log shows, so that only the last problem's record is read. */
  records = 0;
  /** A look at where the wheel went is on its way. */
  looking = false;
  /** The filter or the search was typed into and the rows are still those of the text before. */
  outdated = false;
  /** @type {number | null}  When the oldest redraw was asked for that has not been drawn. */
  undrawnSince = null;
  hidden = false;
  /** @type {string[]}  The worktrees whose repo is still to be read. */
  unread = [];
  /** @type {Set<import("./flows/reads.js").Read>}  What collie is still to be asked for. */
  unasked = new Set();
  /** The files are still to be read again for todos. */
  rescans = false;
  /** A file is on its way into the editor. */
  editing = false;
  /** The folder has no target: whether Tuist could make some is still to be found out. */
  seeksTuist = false;
  /** Whose tests the link was last told to read, by `testsKey`. */
  testsRead = "";
  /**
   * What collie answered since the last look.
   *
   * @type {(Extract<import("./state/reducer.js").Message, { kind: "answered" }>
   *   | { kind: "excerpt", log: RunLog, result: Parameters<import("./flows/reads.js").Settle>[0], failed: string | null })[]}
   *   `failed`: what to say instead of collie's own reason.
   */
  answers = [];
  /** When time alone makes what is on screen wrong. */
  redrawAt = Infinity;
  /** @type {() => void} */
  wake = () => undefined;
  /** No program runs before the person sees the panel. */
  drawn = false;
  /** @type {import("./ui/screen.js").Actions} */
  actions = {
    tryNow: () => {
      this.link?.tryNow();
    },
    open: (url, cx) => {
      cx.open_url(url);
    },
    copy: (text, cx) => {
      cx.write_to_clipboard(text);
    },
    choose: (run, cx) => {
      this.act({ kind: "run-pressed", run }, cx);
    },
    scrolled: (cx) => {
      this.lookSoon(cx);
    },
    tell: (message, cx) => {
      this.act(message, cx);
    },
    lookAgain: () => {
      this.look();
    },
    resized: (size, cx) => {
      this.size = size;
      this.redraw(cx);
    },
    header: {
      key: (keystroke, cx) => {
        this.act({ kind: "key", keystroke }, cx);
      },
      frame: (does, cx) => {
        this.act({ kind: "frame-pressed", does }, cx);
      },
      run: (cx) => {
        this.act({ kind: "button-pressed", does: "run" }, cx);
      },
      slim: (cx) => {
        this.act({ kind: "slim-pressed" }, cx);
      },
    },
    sheet: {
      key: (keystroke, cx) => {
        this.act({ kind: "key", keystroke }, cx);
      },
      pick: (at, cx) => {
        this.act({ kind: "row-picked", at }, cx);
      },
      close: (cx) => {
        this.act({ kind: "close" }, cx);
      },
    },
    log: {
      press: (key, cx) => {
        if (this.outdated) {
          this.readLog(cx);
        }
        const { rows, state } = this;
        if (rows !== null && state !== null) {
          const page = this.page();
          const top = rows.top(this.placeOnScreen(rows, state.log), page);
          const record = Number.parseFloat(key);
          use(this);
          this.dispatch({ kind: "log-pressed", log: rows.pressed(key, top, page) }, cx);
          if (rows.folds(record)) {
            this.dispatch({ kind: "fold-pressed", record }, cx);
          }
          this.redraw(cx);
        }
      },
      level: (level, cx) => {
        this.act({ kind: "level", level }, cx);
      },
      source: (source, cx) => {
        this.act({ kind: "source", source }, cx);
      },
      open: (what, cx) => {
        this.act({ kind: "open", what }, cx);
      },
      clear: (cx) => {
        this.act({ kind: "key", keystroke: "c" }, cx);
      },
      toEnd: (cx) => {
        this.act({ kind: "key", keystroke: "end" }, cx);
      },
      scrolled: (cx) => {
        this.lookSoon(cx);
      },
      resized: ({ width, height }, cx) => {
        const zoom = Number(settings()["zoom"] ?? 1);
        this.area = { width: width / zoom, height: height / zoom };
        this.scrolling = true;
        this.readLog(cx);
        this.scrollLog();
        this.redraw(cx);
      },
      measured: (width, cx) => {
        this.character = width / Number(settings()["zoom"] ?? 1) / SAMPLE_LENGTH;
        this.readLog(cx);
        this.redraw(cx);
      },
    },
    problems: {
      resized: ({ width }, cx) => {
        this.listWidth = width / Number(settings()["zoom"] ?? 1);
        this.redraw(cx);
      },
    },
    columns: {
      flip: (column, cx) => {
        this.act({ kind: "column-pressed", column }, cx);
      },
      close: (cx) => {
        this.act({ kind: "close" }, cx);
      },
    },
  };
  /** @type {(event: { keystroke: string }, cx: import("gpui-kit").Context) => void} */
  keyPressed = ({ keystroke }, cx) => {
    const opened = this.state?.open;
    this.act({ kind: "key", keystroke }, cx);
    if (this.state?.open !== opened) {
      // Herdr types a key that nobody took into the focused input, and that may be the one the key just opened.
      cx.stop_propagation();
    }
  };

  /**
   * @override
   * @param {unknown} _props
   * @param {import("gpui-kit").AsyncContext} cx
   */
  init(_props, cx) {
    const focus = cx.focus_handle();
    this.focus = focus;
    this.scrolls = {
      list: ScrollHandle.new(),
      log: VirtualListScrollHandle.new(),
      report: VirtualListScrollHandle.new(),
      problems: VirtualListScrollHandle.new(),
      tabs: {
        targets: VirtualListScrollHandle.new(),
        tests: VirtualListScrollHandle.new(),
        history: VirtualListScrollHandle.new(),
        dibs: VirtualListScrollHandle.new(),
      },
      sims: ScrollHandle.new(),
      help: ScrollHandle.new(),
    };
    this.inputs = {
      filter: this.logInput("filter", "level=warn text"),
      search: this.logInput("search", "search"),
      device: this.input("device", "type to filter"),
    };
    // `herdr-app check` runs init for real; it must not start programs.
    if (checking()) {
      return;
    }
    const overlay = ownOverlay();
    const errand = ownErrand();
    if (errand !== null && overlay !== null) {
      this.errand = new ErrandCopy(errand, overlay, focus);
      this.errand.begin(cx);
      return;
    }
    this.overlay = overlay;
    if (overlay !== null) {
      // Herdr leaves the keyboard where it is when it opens a window.
      focus.focus();
    }
    use(this);
    cx.spawn(async (own) => {
      const host = new Host(own);
      for (;;) {
        const command = await nextCommand();
        if (command === "focus") {
          use(this);
          focus.focus();
          this.look();
          continue;
        }
        if (isAlone() || actsOutside(command) || this.state?.open) {
          if (isAlone() || (await lastUsed(host)) === this) {
            this.act({ kind: "key", keystroke: command }, own);
          }
          continue;
        }
        this.dispatch({ kind: "key", keystroke: command }, own);
        this.redraw(own);
        own.spawn(async (asking) => {
          if ((await lastUsed(new Host(asking))) === this) {
            this.used();
          }
        });
      }
    });
    const openedAt = Date.now();
    const opened = new Host(cx);
    opened.takeOver();
    const machine = opened.machine();
    const folder = opened.folder();
    const link = sharedLink(machine);
    this.link = link;
    this.machine = machine;
    link.outdatedBuild ??= Number(load(OUTDATED_KEY)) || null;
    this.keptBuild = link.outdatedBuild;
    cx.spawn(async (own) => {
      const host = new Host(own);
      // Not a promise that `render` settles: panels drawn together would go on as one panel's code, and end with that panel.
      while (!this.drawn) {
        await host.sleep(UNSEEN_MS);
      }
      opened.namePanes();
      const { wake, next } = wakeUp();
      let changed = next();
      this.wake = wake;
      const subscription = link.subscribe({ logs: [], wake });
      this.subscription = subscription;
      own.spawn((ticking) => this.tick(ticking, subscription));
      const place = machine === null ? await findPlace(host, folder, machine) : { folder, root: folder, repo: folder };
      this.state = initialState(place, openedAt, columnsFrom(load(COLUMNS_KEY)), load(SIDEBAR_KEY) !== "hidden");
      this.look();
      // Starts no timer: another panel's code may have woken it, and Herdr would end the timer with that panel.
      for (;;) {
        for (const answer of this.answers.splice(0)) {
          if (answer.kind === "answered") {
            this.dispatch(answer, own);
          } else if (this.excerpt === answer.log) {
            this.fillExcerpt(answer, own);
          }
        }
        if (!this.hidden) {
          const now = Date.now();
          this.read(own);
          this.redraw(own);
          this.redrawAt = now + this.steady(now);
        }
        await changed;
        changed = next();
      }
    });
  }

  /**
   * @param {import("./state/reducer.js").Field} field
   * @param {string} placeholder
   */
  input(field, placeholder) {
    const input = InputState.new({ placeholder });
    input.on("change", (_event, cx) => {
      this.act({ kind: "typed", field, text: input.value() }, cx);
    });
    return input;
  }

  /**
   * One that stays on screen beside the log.
   *
   * @param {import("./state/reducer.js").LogField} field
   * @param {string} placeholder
   */
  logInput(field, placeholder) {
    const input = this.input(field, placeholder);
    input.on("focus", (_event, cx) => {
      this.act({ kind: "field-focused", field }, cx);
    });
    input.on("blur", (_event, cx) => {
      this.act({ kind: "field-left", field }, cx);
    });
    return input;
  }

  /**
   * What the panel does by itself: keeps the link up when no other panel does, reads the repos of new worktrees, notices that it is
   * hidden, and redraws what time alone has changed.
   *
   * @param {import("gpui-kit").AsyncContext} cx
   * @param {import("./flows/link.js").Subscription} subscription
   */
  async tick(cx, subscription) {
    const host = new Host(cx);
    let wasHidden = false;
    for (;;) {
      if (wasHidden && !this.hidden) {
        this.look();
      }
      wasHidden = this.hidden;
      const folder = this.state?.place.folder;
      const askedAt = Date.now();
      if (this.rescans && folder !== undefined) {
        this.rescans = false;
        subscription.rescan(folder, askedAt);
      }
      if (this.unasked.size > 0 && folder !== undefined) {
        subscription.want(folder, [...this.unasked], askedAt);
        this.unasked.clear();
      }
      const tests = this.state === null ? [] : testsShown(this.state);
      const keys = tests.map(testsKey).join("\n");
      if (!this.hidden && keys !== this.testsRead) {
        this.testsRead = keys;
        subscription.showTests(tests, Date.now());
      }
      if (this.seeksTuist && folder !== undefined) {
        this.seeksTuist = false;
        cx.spawn(async (own) => {
          const reader = new Host(own);
          for (const file of TUIST_FILES) {
            if ((await reader.readFile(`${folder}/${file}`, null)) !== null) {
              this.act({ kind: "tuist", file }, own);
              return;
            }
          }
          this.act({ kind: "tuist", file: null }, own);
        });
      }
      const run = subscription.takeRun();
      if (run !== null) {
        cx.spawn((task) => run(new Host(task)));
      }
      for (const worktree of this.unread.splice(0)) {
        cx.spawn(async (own) => {
          const repo = await readRepo(new Host(own), worktree, null);
          this.act({ kind: "repo", worktree, repo }, own);
        });
      }
      const now = Date.now();
      saveChoices(choiceStore, now);
      if (!this.hidden && this.undrawnSince !== null && now - this.undrawnSince >= UNDRAWN_MS) {
        this.hidden = true;
        subscription.follow([]);
      }
      if (!this.hidden && now >= this.redrawAt) {
        this.wake();
      }
      await host.sleep(TICK_MS);
    }
  }

  /**
   * How long what is on screen stays true when collie says nothing new.
   *
   * @param {number} now
   */
  steady(now) {
    const message = this.state?.message;
    if (message && message.until > now) {
      return message.until - now;
    }
    const connection = this.link?.connection;
    if (connection?.kind === "connecting" && now - connection.since < QUIET_CONNECTING_MS) {
      return connection.since + QUIET_CONNECTING_MS - now;
    }
    if (this.state === null) {
      return MINUTE_MS;
    }
    const { rows, past, leases, tab, problems } = this.state;
    const content = contentOf(this.state);
    const read = content?.kind === "problems" ? valueOf(content.read) : null;
    const problem = problems.rows[problems.at];
    const builtAt = problem?.kind === "problem" && problem.problem.sources !== "scan" ? problem.problem.sources[0]?.ended_at : null;
    const baseAt = read !== null && problems.view.onlyNew ? comparison(read)?.builtAt : null;
    const young =
      (content?.kind === "report" && now - (content.run.ended_at ?? 0) < MINUTE_MS) ||
      (read !== null && [read.scan.scanned_at, builtAt, baseAt].some((at) => now - (at ?? 0) < MINUTE_MS)) ||
      rows.some((row) => row.kind === "run" && now - row.run.since < MINUTE_MS) ||
      (tab === "dibs" && leases.some((lease) => now - lease.acquired_at < MINUTE_MS)) ||
      (tab === "history" && past.some((row) => row.kind === "run" && now - (row.run.ended_at ?? 0) < MINUTE_MS));
    return young ? 10_000 : MINUTE_MS;
  }

  /** Has collie say anew what it does not tell by itself. */
  look() {
    this.unasked.add("targets").add("history").add("problems");
  }

  /** @param {import("gpui-kit").Context} cx */
  redraw(cx) {
    if (this.hidden) {
      return;
    }
    this.undrawnSince ??= Date.now();
    cx.notify();
  }

  /**
   * Takes over what the link has now.
   *
   * @param {import("gpui-kit").Context} cx
   */
  read(cx) {
    const { link } = this;
    if (link !== null && link.outdatedBuild !== this.keptBuild) {
      this.keptBuild = link.outdatedBuild;
      save(OUTDATED_KEY, String(link.outdatedBuild));
    }
    if (link !== null && link.known !== null && this.state !== null) {
      const { processes, leases } = link.known.snapshot;
      const completeAt = link.current ? Date.now() : link.completeAt;
      this.dispatch({ kind: "processes", processes, leases, terminals: terminalNames(this.state.terminals), completeAt }, cx);
      const reads = link.reads(this.state.place.folder);
      if (reads !== this.state.reads) {
        this.dispatch({ kind: "reads", reads }, cx);
      }
      if (link.tests !== this.state.results) {
        this.dispatch({ kind: "tests", results: link.tests }, cx);
      }
    }
    this.readLog(cx);
  }

  /** How many whole lines of the log are in view. */
  page() {
    return Math.max(1, Math.floor(this.area.height / LINE_HEIGHT + SLIVER));
  }

  /**
   * Where the log is after the person may have moved it by the wheel or the scroll bar.
   *
   * @param {LogRows} rows
   * @param {import("./core/log-rows.js").LogPlace} place
   */
  placeOnScreen(rows, place) {
    if (!this.showsLog || rows.count === 0 || rows.hidesAll) {
      return place;
    }
    const offset = this.scrolls?.log.offset().y ?? 0;
    const height = this.scrolls?.log.viewport_size().height ?? 0;
    const resizing = Math.abs(height - this.page() * LINE_HEIGHT) > 1;
    const top = Math.ceil(offset / LINE_HEIGHT - SLIVER);
    return this.scrolling || resizing || top === rows.top(place, this.page()) ? place : rows.scrolledTo(place, top, this.page());
  }

  /** @param {import("gpui-kit").Context} cx */
  readLog(cx) {
    const { state, link, area, character } = this;
    const log = state?.chosen ? (this.excerpt ?? link?.log(state.chosen.id)) : null;
    if (!state || !log || area.width === 0 || character === 0) {
      return;
    }
    this.outdated = false;
    const columns = columnsIn(area.width, character);
    const pid = state.chosen?.pid ?? null;
    const shown = this.rows;
    const place = shown === null ? state.log : this.placeOnScreen(shown, state.log);
    this.dispatch({ kind: "log-scrolled", log: place }, cx);
    if (shown !== null && shown.log !== log) {
      const { cleared, expanded, marks } = state.view;
      const numbered = cleared > 0 || marks.length > 0 || (expanded.kind === "some" && expanded.records.size > 0);
      const rows = numbered && !log.caughtUp ? null : new LogRows(log, columns, state.view, pid);
      const found = rows?.found(place, shown.log) ?? null;
      if (rows !== null && found !== null && (rows.count > 0 || log.caughtUp)) {
        this.rows = rows;
        this.dispatch({ kind: "log-moved", log: found }, cx);
        if (numbered) {
          this.scrolling = true;
          this.dispatch({ kind: "view-moved", view: rows.viewOf(state.view, shown.log) }, cx);
        }
        this.scrollLog();
        return;
      }
    }
    const kept = shown?.log ?? log;
    if (shown?.shows(kept, columns, state.view, pid) !== true) {
      this.rows = new LogRows(kept, columns, state.view, pid);
      this.scrollLog();
      return;
    }
    const wasEmpty = shown.count === 0;
    const { added, dropped } = shown.update(state.view);
    if (place.kind === "following" || wasEmpty ? added > 0 : dropped > 0) {
      this.scrollLog();
    }
  }

  /**
   * @param {Extract<Collie["answers"][number], { kind: "excerpt" }>} answer
   * @param {import("gpui-kit").Context} cx
   */
  fillExcerpt({ log, result, failed }, cx) {
    if (result.ok) {
      const { records } = /** @type {{ records: import("./core/protocol.js").LogRecord[] }} */ (result.value);
      for (const record of records.slice(0, KEPT_RECORDS)) {
        log.append(record);
      }
      log.caughtUp = true;
    } else {
      this.excerpt = null;
      this.rows = null;
      this.dispatch({ kind: "log-moved", log: FOLLOWING }, cx);
      this.say(failed ?? result.error.message, cx);
    }
  }

  /** Brings the log to where the state says it is. */
  scrollLog() {
    const { rows, state, scrolls } = this;
    if (rows === null || state === null || scrolls === null || rows.count === 0 || rows.hidesAll) {
      return;
    }
    this.scrolling = true;
    if (state.log.kind === "following") {
      scrolls.log.scroll_to_bottom();
    } else {
      const page = this.page();
      const top = rows.top(state.log, page);
      // Herdr moves a list only until the row is in view. The view is a whole page, so with its last row at the bottom, `top` is on top.
      const goesUp = top * LINE_HEIGHT < scrolls.log.offset().y;
      scrolls.log.scroll_to_item(goesUp ? top : Math.min(rows.count, top + page) - 1);
    }
  }

  /**
   * @param {import("./state/reducer.js").Message} message
   * @param {import("gpui-kit").Context} cx
   */
  dispatch(message, cx) {
    if (this.outdated && message.kind !== "typed") {
      this.readLog(cx);
    }
    if (this.state === null) {
      return;
    }
    const { view, open } = this.state;
    const { state, effects } = reduce(this.state, message);
    this.state = state;
    if (state.open !== open && (state.open?.kind === "runtimes" || state.open?.kind === "devices")) {
      this.scrolls?.sims.scroll_to_item(simChild(simRows(state, subject(state), state.open), state.open.at));
    }
    if (state.open !== open && state.open?.kind === "help") {
      this.helpLine = 0;
      this.scrolls?.help.scroll_to_item(0);
    }
    const isReplaced = effects.some(({ kind }) => kind === "follow" || kind === "read-from" || kind === "read-record");
    if (state.view !== view && this.rows !== null && !this.hidden && !isReplaced) {
      if (message.kind === "typed") {
        this.readTypedSoon(cx);
      } else {
        this.readLog(cx);
      }
    }
    for (const effect of effects) {
      this.perform(effect, cx);
    }
  }

  /**
   * What the person did, or a program answered: takes it over and draws it.
   *
   * @param {import("./state/reducer.js").Message} message
   * @param {import("gpui-kit").Context} cx
   */
  act(message, cx) {
    this.dispatch(message, cx);
    this.redraw(cx);
    if (!BY_ITSELF.has(message.kind)) {
      this.used();
    }
  }

  /** The person works in this panel: the keys that work anywhere go by it, and by what is chosen in it. */
  used() {
    use(this);
    const { machine, state } = this;
    const chosen = state === null ? null : subject(state);
    if (state !== null && chosen !== null && belongs(chosen.dir, state.place)) {
      remember({ machine, folder: state.place.folder, target: { name: chosen.name, dir: chosen.dir } }, Date.now());
    }
  }

  /**
   * @param {string} text
   * @param {import("gpui-kit").Context} cx
   */
  say(text, cx) {
    const until = Date.now() + MESSAGE_MS;
    this.dispatch({ kind: "said", text, until }, cx);
    this.redrawAt = Math.min(this.redrawAt, until);
  }

  /**
   * @param {import("./state/reducer.js").Effect} effect
   * @param {import("gpui-kit").Context} cx
   */
  perform(effect, cx) {
    switch (effect.kind) {
      case "read-repo":
        // Not here: another panel's code may have woken this one, and Herdr would end the read with that panel.
        this.unread.push(effect.worktree);
        break;
      case "follow":
        this.records += 1;
        this.excerpt = null;
        this.rows = null;
        this.scrolls?.report.scroll_to_item(0);
        if (!this.hidden) {
          this.subscription?.follow(effect.run === null ? [] : [effect.run]);
          this.readLog(cx);
        }
        break;
      case "reveal": {
        const rows = this.state?.rows ?? [];
        const index = rows.findIndex((row) => row.kind === "run" && row.run.id === effect.run);
        if (index !== -1) {
          this.scrolls?.list.scroll_to_item(index === 1 && rows[0]?.kind === "section" ? 0 : index);
        }
        break;
      }
      case "reveal-row":
        if (this.state !== null) {
          this.scrolls?.tabs[this.state.tab].scroll_to_item(effect.row);
        }
        break;
      case "reveal-failure":
        this.scrolls?.report.scroll_to_item(effect.at);
        break;
      case "read-from": {
        this.records += 1;
        this.excerpt = effect.cursor === null ? null : new RunLog();
        this.rows = null;
        const log = this.excerpt;
        if (log !== null) {
          this.subscription?.ask("logs", { since: effect.cursor }, (result) => {
            this.answers.push({ kind: "excerpt", log, result, failed: null });
            this.wake();
          });
        }
        this.readLog(cx);
        break;
      }
      case "read-record": {
        const log = effect.cursor === null ? null : new RunLog();
        this.excerpt = log;
        this.rows = null;
        this.scrolls?.report.scroll_to_item(0);
        this.records += 1;
        const { records } = this;
        cx.spawn(async (own) => {
          await own.sleep(MOVED_MS);
          const run = this.state?.chosen ?? null;
          if (this.records !== records || run === null) {
            return;
          }
          if (!this.hidden) {
            this.subscription?.follow([run.id]);
          }
          if (log !== null && this.excerpt === log) {
            this.subscription?.ask("logs", { since: effect.cursor }, (result) => {
              this.answers.push({ kind: "excerpt", log, result, failed: "log no longer kept" });
              this.wake();
            });
          }
          this.readLog(own);
          this.redraw(own);
        });
        break;
      }
      case "want":
        // Not here either: what this writes to collie would end with that panel too.
        for (const name of effect.names) {
          this.unasked.add(name);
        }
        break;
      case "want-sims":
        if (this.state !== null && this.link?.reads(this.state.place.folder).sims.kind === "idle") {
          this.unasked.add("sims");
        }
        break;
      case "find-tuist":
        this.seeksTuist = true;
        break;
      case "start": {
        const { start, take, turn } = effect;
        const { link, machine } = this;
        const claimed = startClaim(machine, start);
        cx.spawn(async (own) => {
          if (!claim(claimed, this)) {
            const text = `${start.name} is already starting`;
            this.act({ kind: "started", start, turn, ran: { kind: "failed", text }, now: Date.now() }, own);
            return;
          }
          const { ran, outdated } = await runTarget(new Host(own), machine, start, take);
          release(this, claimed);
          link?.heedWarning(outdated);
          this.wake();
          this.act({ kind: "started", start, turn, ran, now: Date.now() }, own);
        });
        break;
      }
      case "ask": {
        const { request } = effect;
        const { method, params } = asked(request);
        this.subscription?.ask(method, params, (result) => {
          this.answers.push({ kind: "answered", request, result });
          this.wake();
        });
        break;
      }
      case "keep-problem":
      case "reveal-problem":
        if (
          this.scrolls !== null &&
          (effect.kind === "reveal-problem" || this.problemsDrawn === null || showsChosen(this.problemsDrawn, this.scrolls.problems))
        ) {
          this.problemsDrawn = null;
          this.scrolls.problems.scroll_to_item(effect.at);
        }
        break;
      case "rescan":
        // As for "want".
        this.rescans = true;
        break;
      case "edit": {
        if (this.editing) {
          break;
        }
        this.editing = true;
        this.say("opening\u2026", cx);
        cx.spawn(async (own) => {
          try {
            const said = await openInEditor(new Host(own), effect, openTerminal);
            if (said === null) {
              this.dispatch({ kind: "said", text: "", until: 0 }, own);
            } else {
              this.say(said, own);
            }
          } catch (error) {
            this.say(`couldn't open ${effect.path}: ${error instanceof Error ? error.message : String(error)}`, own);
          } finally {
            this.editing = false;
          }
          this.redraw(own);
        });
        break;
      }
      case "store-sim":
        if (this.state !== null) {
          this.link?.choose(this.state.place.folder, effect.target, effect.sim, Date.now());
        }
        break;
      case "browse": {
        const { opening } = effect;
        if (opening.kind === "port") {
          cx.open_url(opening.url);
          this.say(`opened ${opening.url}`, cx);
          break;
        }
        cx.spawn(async (own) => {
          const failure = whyFailed(await new Host(own).exec("open", [opening.url], { on: null }));
          this.say(failure === null ? `opened DeviceHub on ${opening.name}` : `couldn't open ${opening.name}: ${failure}`, own);
          this.redraw(own);
        });
        break;
      }
      case "focus-terminal":
        focusTerminal(effect.terminal);
        break;
      case "say":
        this.say(effect.text, cx);
        break;
      case "move-log": {
        const { rows, state } = this;
        if (rows !== null && state !== null) {
          const log = rows.moved(this.placeOnScreen(rows, state.log), effect.move, this.page());
          if (log === null) {
            this.say("no further match", cx);
          } else {
            this.dispatch({ kind: "log-moved", log }, cx);
            this.scrollLog();
          }
        }
        break;
      }
      case "fold": {
        const { rows, state } = this;
        const record = rows === null || state === null ? null : rows.cursor(this.placeOnScreen(rows, state.log));
        if (record !== null && rows?.folds(record) === true) {
          this.dispatch({ kind: "fold-pressed", record }, cx);
        }
        break;
      }
      case "show-cursor": {
        const { rows, state } = this;
        if (rows !== null && state !== null) {
          this.dispatch({ kind: "log-moved", log: rows.revealed(state.log, this.page()) }, cx);
          this.scrollLog();
        }
        break;
      }
      case "mark":
      case "clear": {
        const log = this.rows?.log ?? (this.state?.chosen ? this.link?.log(this.state.chosen.id) : null);
        const added = log?.added;
        if (added !== undefined && effect.kind === "mark") {
          this.dispatch({ kind: "marked", after: added, ts: Date.now() }, cx);
        } else if (added !== undefined) {
          this.scrolling = true;
          this.dispatch({ kind: "cleared", from: added }, cx);
        }
        break;
      }
      case "copy": {
        const { rows, state } = this;
        const record = rows === null || state === null ? null : rows.cursor(this.placeOnScreen(rows, state.log));
        const line = record === null ? undefined : rows?.log.at(record)?.line;
        if (line !== undefined) {
          cx.write_to_clipboard(line);
          this.say("copied the record", cx);
        }
        break;
      }
      case "type":
        if (effect.field === "device") {
          this.inputs?.device.set_value("");
        }
        this.inputs?.[effect.field].focus();
        break;
      case "stop-typing":
        this.focus?.focus();
        break;
      case "empty-fields":
        this.inputs?.filter.set_value("");
        this.inputs?.search.set_value("");
        break;
      case "save-columns": {
        const saved = save(COLUMNS_KEY, JSON.stringify(effect.columns));
        if (!saved.ok) {
          this.say(`couldn't save the metadata choice: ${saved.error}`, cx);
        }
        break;
      }
      case "save-sidebar": {
        const saved = save(SIDEBAR_KEY, effect.shown ? "shown" : "hidden");
        if (!saved.ok) {
          this.say(`couldn't save whether the lists are shown: ${saved.error}`, cx);
        }
        break;
      }
      case "scroll-help": {
        const help = this.scrolls?.help;
        if (help !== undefined) {
          const top = help.offset().y;
          const below = Math.min(help.content_size().height - HELP_LINE, top + help.viewport_size().height);
          this.helpLine = Math.max(0, effect.by === 1 ? below : top - HELP_LINE);
          help.scroll_to_item(0);
        }
        break;
      }
      case "quit": {
        const { overlay } = this;
        if (overlay !== null) {
          overlay.close();
          break;
        }
        const [only, ...others] = panelPanes();
        if (only !== undefined && others.length === 0) {
          closePane(only.pane);
          break;
        }
        this.say(`${closePaneKey() ?? "Close pane in the palette"} closes Herdr's focused pane: can't tell the Collie panes apart`, cx);
        break;
      }
    }
  }

  /**
   * After the wheel moved a list: draws what depends on where it is now.
   *
   * @param {import("gpui-kit").Context} cx
   */
  lookSoon(cx) {
    if (this.looking) {
      return;
    }
    this.looking = true;
    cx.spawn(async (own) => {
      await own.sleep(SCROLLED_MS);
      this.looking = false;
      if (this.rows !== null && this.state !== null) {
        this.dispatch({ kind: "log-scrolled", log: this.placeOnScreen(this.rows, this.state.log) }, own);
      }
      this.redraw(own);
    });
  }

  /**
   * After typing: makes the rows once, for the text that is there by then.
   *
   * @param {import("gpui-kit").Context} cx
   */
  readTypedSoon(cx) {
    if (this.outdated) {
      return;
    }
    this.outdated = true;
    cx.spawn(async (own) => {
      await own.sleep(TYPED_MS);
      if (this.outdated) {
        this.readLog(own);
        this.redraw(own);
      }
    });
  }

  /** @override */
  close() {
    if (this.errand !== null) {
      this.errand.close();
      return;
    }
    this.subscription?.end();
    leave(this);
    release(this);
    saveChoices(choiceStore, Infinity);
  }

  /** @override */
  render() {
    if (this.errand !== null) {
      return this.errand.render();
    }
    this.drawn = true;
    this.undrawnSince = null;
    const showedLog = this.showsLog;
    this.showsLog = (this.link?.known ?? null) !== null && this.state !== null && contentOf(this.state)?.kind === "logs";
    if (this.showsLog && !showedLog) {
      this.scrollLog();
    }
    this.scrolling = false;
    this.problemsDrawn = this.state?.problems ?? null;
    if (this.hidden) {
      this.hidden = false;
      this.subscription?.follow(this.state?.chosen ? [this.state.chosen.id] : []);
      this.wake();
    }
    const { connection, outdated, known } = this.link ?? {
      connection: /** @type {const} */ ({ kind: "paused" }),
      outdated: false,
      known: null,
    };
    const { rows, state, scrolls } = this;
    const zoom = Number(settings()["zoom"] ?? 1);
    const panel = screen(
      {
        connection,
        outdated,
        known,
        state,
        log: rows,
        listView: { offset: scrolls?.list.offset().y ?? 0, height: scrolls?.list.viewport_size().height ?? 0 },
        page: this.page(),
        below: rows === null || state === null ? 0 : rows.below(state.log, this.page()),
        width: this.size.width / zoom,
        height: this.size.height / zoom,
        helpLine: this.helpLine,
        cells: { width: this.listWidth, character: this.character },
        now: Date.now(),
      },
      this.actions,
      scrolls,
      this.inputs,
      paletteOf(theme()),
      String(settings()["font_family"]),
    );
    if (this.overlay !== null) {
      // Herdr drags a window by every press that nothing in it took, also when a text is selected.
      panel.on_mouse_down("left", (_event, cx) => {
        cx.stop_propagation();
      });
    }
    return this.focus === null ? panel : panel.track_focus(this.focus).on_key_down(this.keyPressed);
  }
}
