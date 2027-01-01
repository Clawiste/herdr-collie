import { View } from "gpui-kit";
import { InputState, ScrollHandle, VirtualListScrollHandle } from "gpui-base";
import { checking, nextCommand, settings, theme } from "herdr";
import { urlThere } from "./core/actions.js";
import { FOLLOWING, LogRows } from "./core/log-rows.js";
import { actsOutside, commandOf, opensField, waitsAs } from "./core/commands.js";
import { isSameDib } from "./core/dibs.js";
import { belongs } from "./core/errand.js";
import { recentFrom } from "./core/history.js";
import { isWide, searchHint } from "./core/layout.js";
import { valueOf } from "./core/loaded.js";
import { columnsFrom } from "./core/log-view.js";
import { Jobs } from "./core/pieces.js";
import { comparison } from "./core/problems.js";
import { KEPT_RECORDS, RunLog } from "./core/records.js";
import { fail } from "./core/result.js";
import { ErrandCopy } from "./errand.js";
import { openInEditor, whyFailed } from "./flows/editor.js";
import { claim, release, startClaim } from "./flows/errand.js";
import { callsOn, inTurns } from "./flows/exec-link.js";
import { sharedLink } from "./flows/link.js";
import { findPlace, readRepo } from "./flows/place.js";
import { runTarget } from "./flows/run.js";
import { testsKey } from "./flows/test-reads.js";
import { isAlone, lastUsed, leave, remember, saveChoices, UNDRAWN_MS, use } from "./flows/used.js";
import {
  choiceStore,
  closePane,
  closePaneKey,
  focusTerminal,
  forgetOrigin,
  hideDock,
  Host,
  hostNameOf,
  isDocked,
  isDockShown,
  isReplaced,
  load,
  location,
  openTerminal,
  ownErrand,
  ownOverlay,
  panelPanes,
  save,
  tell,
  terminalNames,
} from "./host.js";
import { blockOf, contentOf, initialState, isTyped, reduce, simRows, subject, testsShown, withRecent } from "./state/reducer.js";
import { columnsIn, LEFT, LINE_HEIGHT, RIGHT, SAMPLE_LENGTH } from "./ui/log.js";
import { paletteOf } from "./ui/palette.js";
import { messageEnd, messageOf, selectedText, showsChosen } from "./ui/problems.js";
import { QUIET_CONNECTING_MS, screen } from "./ui/screen.js";
import { HELP_LINE, simChild } from "./ui/sheets.js";
import { listed, placeOfDib, RECENT, rowOfRun } from "./ui/sidebar.js";

const TICK_MS = 500;
/** How often a panel looks whether Herdr cut some of its code off. It takes two looks to tell. */
const WATCH_MS = 1000;
/** How often a docked panel that is not on screen looks what is to be saved. A drawing wakes it. */
const HIDDEN_TICK_MS = 5000;
/** The part of a line that may be cut off while the line still counts as in view. */
const SLIVER = 0.05;
/** A wheel's turn has moved the view by then. */
const SCROLLED_MS = 60;
/** How often the log scrolls on while text is dragged past its edge. */
const PAST_EDGE_MS = 50;
/** How long typed text waits for its rows: making them takes 40 to 60 ms in a full log, longer than a held key takes to repeat. */
const TYPED_MS = 100;
const MINUTE_MS = 60_000;
const MESSAGE_MS = 4000;
/** For a message that is long and that the person may have to act on. */
const LONG_MESSAGE_MS = 20_000;
/** How long a problem must stay the chosen one before its record is read: a held key takes less to repeat. */
const MOVED_MS = 200;
/** How often a panel that was never drawn looks whether it is now. */
const UNSEEN_MS = 100;
/** How long a docked panel must stay on a folder before anything is read for it: who goes through many panes ends on one. */
const SETTLE_MS = 150;
/** Of how many folders a docked panel keeps what it showed. Each may hold a full log. */
const LEFT_VIEWS = 5;
/** Of how many folders, and of how many runs and targets, collie's last answers stay for a docked panel that comes back. */
const LEFT_ANSWERS = 10;
/** The metadata columns' name in Herdr's storage. */
const COLUMNS_KEY = "columns";
/** Holds "hidden" once the person hid the sidebar. */
const SIDEBAR_KEY = "sidebar";
/** Holds "open" or "folded", as the person last left the ended runs. */
const RECENT_KEY = "recent";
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
      return { method: `lease.${request.kind}`, params: { id: request.lease, take: true } };
    case "sim":
      return { method: "sim.set", params: { target: request.target.name, cwd: request.target.dir, ...request.params } };
    case "pin":
      return { method: "pin.set", params: { target: request.target.name, cwd: request.target.dir, pinned: request.pinned } };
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

/** @typedef {import("./ui/screen.js").Selection} Selection */

/**
 * @param {Selection["from"]} one
 * @param {Selection["from"]} other
 */
function isSameEnd(one, other) {
  return "record" in one && "record" in other
    ? one.record === other.record && one.part === other.part && one.column === other.column
    : "line" in one && "line" in other && one.line === other.line && one.column === other.column;
}

/**
 * @param {Host} host
 * @param {string | null} machine
 */
function lookupsOn(host, machine) {
  return machine === null ? host : inTurns(host, callsOn(machine).lookups);
}

/**
 * Reads again until the machine was reached, and only while collie answers from there.
 *
 * @template T
 * @param {Host} host
 * @param {import("./flows/link.js").SharedLink | null} link
 * @param {() => Promise<T | null>} read  Null when the machine was not reached.
 * @returns {Promise<T>}
 */
async function untilReached(host, link, read) {
  for (;;) {
    const found = await read();
    if (found !== null) {
      return found;
    }
    do {
      await host.sleep(TICK_MS);
    } while (link?.connection.kind !== "live");
  }
}

/**
 * Where a docked panel is.
 *
 * @typedef {{ key: string, folder: string, since: number, entered: boolean }} At
 *   `key`: the folder with its machine. `entered`: collie was asked about it since the panel came there or was last shown.
 */

/**
 * What a docked panel showed of a folder it left, for when it comes back.
 *
 * @typedef {{ state: import("./state/reducer.js").PanelState | null, rows: LogRows | null, excerpt: RunLog | null, seeksTuist: boolean }} LeftView
 */

/** @typedef {Parameters<import("./flows/link.js").Subscription["ask"]>} Question */

/** @type {ReadonlySet<import("./state/reducer.js").Message["kind"]>}  What happens to a panel while the person may be using another one. */
const BY_ITSELF = new Set(/** @type {const} */ (["started", "answered", "repo", "tuist", "field-left"]));

/** @type {Set<Collie>}  Those whose `close` has begun and not ended. */
const closing = new Set();

/** What a copy still held when Herdr cut its `close` off would be held for ever: nothing calls it again. */
function finishClosing() {
  for (const copy of closing) {
    try {
      copy.close();
    } catch (error) {
      // It would fail at each later try too, and with it whatever calls this.
      closing.delete(copy);
      console.log(String(error));
    }
  }
}

export default class Collie extends View {
  /** @type {ErrandCopy | null}  Null in a panel. */
  errand = null;
  /** @type {ReturnType<typeof ownOverlay>}  Null in a pane. */
  overlay = null;
  /** A block of the layout: it goes with the focused pane from folder to folder, and is connected only while it is on screen. */
  docked = false;
  /** @type {At | null}  Null in any other panel, and until a pane with a folder had the focus. */
  at = null;
  /** @type {Map<string, LeftView>}  By `At.key`; the one left last is the last. */
  left = new Map();
  /** The filter and the search show the text of the folder before. */
  refill = false;
  /** @type {import("./flows/link.js").SharedLink | null} */
  link = null;
  /** @type {string | null}  Where the panel's folder is; null for this computer. */
  machine = null;
  /** @type {number | null}  The outdated daemon's build, as it is in Herdr's storage. */
  keptBuild = null;
  /** @type {{ link: import("./flows/link.js").SharedLink, subscription: import("./flows/link.js").Subscription } | null} */
  joined = null;
  /**
   * What the panel asked before it had a subscription to ask through, in order. `link`: of the machine it was asked on.
   *
   * @type {{ link: import("./flows/link.js").SharedLink | null, question: Question }[]}
   */
  waiting = [];
  /** Whether something the person asked for was dropped while the window was hidden, and that is still to be said. */
  hasDropped = false;
  /** @type {Map<import("./flows/link.js").SharedLink, () => void>}  What ends the keeping of answers for the folders left, on each machine. */
  keeps = new Map();
  /** Counts the ticks that were started: only the last one goes on. */
  ticks = 0;
  /** A drawing has just looked where the focused pane is. */
  wentAlong = false;
  /** @type {import("gpui-kit").FocusHandle | null} */
  focus = null;
  /** @type {import("./ui/screen.js").Scrolls | null} */
  scrolls = null;
  /** @type {import("./ui/screen.js").Inputs | null} */
  inputs = null;
  /** What the empty search field says: an input keeps the text that it was made with. */
  hint = "";
  /** @type {import("./state/reducer.js").PanelState | null} */
  state = null;
  /** @type {import("./core/commands.js").Waiting[]}  Keys that wait until the panel can do what they ask for, in order. */
  early = [];
  /** @type {LogRows | null}  The chosen run's log, as lines. */
  rows = null;
  /** @type {RunLog | null}  The chosen run's log from a failed test on, in place of its newest records. */
  excerpt = null;
  /** The log's area and the width of one character, in points; 0 until they are laid out. */
  area = { width: 0, height: 0 };
  character = 0;
  /** @type {number | null}  How far down the log's area the pointer is, in points; null while it is not there. */
  pointer = null;
  /** @type {string | undefined}  The first Collie pane of the tab that was on screen when the pointer came into the log's area. */
  pointedIn = undefined;
  /** @type {number | null}  The record or mark that the last redraw lit up. */
  lit = null;
  /** @type {Selection | null} */
  selection = null;
  /**
   * What the last left press in the log or the problems became. `clear`: it took the selection off the problem with that key.
   *
   * @type {{ kind: "click" } | { kind: "clear", key: string } | { kind: "drag" }}
   */
  pressed = { kind: "click" };
  /**
   * Where that press began while the button is down on text that can be selected. `at`: where the pointer is in the area, in points.
   *
   * @type {{ start: Selection, at: { x: number, y: number }, scrolls: boolean, pane: string | undefined } | null}
   */
  held = null;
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
  wheelTurns = 0;
  /** The filter or the search was typed into and the rows are still those of the text before. */
  outdated = false;
  /** @type {number | null}  When the oldest redraw was asked for that has not been drawn. */
  undrawnSince = null;
  hidden = false;
  /** @type {{ worktree: string, machine: string | null, key: string | undefined }[]}  The worktrees whose repo is still to be read, and for where (`At.key`). */
  unread = [];
  /** @type {Map<import("./flows/reads.js").Read, import("./flows/reads.js").WantedBy>}  What collie is still to be asked for. */
  unasked = new Map();
  /** No connection yet to the machine that knows which worktree the folder is in: the state takes keys, but nothing of collie's. */
  unplaced = false;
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
   * @type {({ kind: "answered", message: import("./state/reducer.js").Message, key: string | undefined }
   *   |{ kind: "excerpt", log: RunLog, result: Parameters<import("./flows/reads.js").Settle>[0], failed: string | null })[]}
   *   `key`: `At.key` where it was asked. `failed`: what to say instead of collie's own reason.
   */
  answers = [];
  /** How many of `answers` were taken over. */
  answered = 0;
  /** When time alone makes what is on screen wrong. */
  redrawAt = Infinity;
  waker = wakeUp();
  wake = this.waker.wake;
  /** What the panel does in tasks of its own. */
  jobs = new Jobs();
  /** @type {"drawing" | "acting" | null}  What Herdr called the panel for. Never anything but null between two pieces of code, unless it was cut off. */
  underWay = null;
  /**
   * Orders the state has as given and that may not be on their way yet, with `At.key`.
   *
   * @type {Set<{ effect: import("./state/reducer.js").Effect, key: string | undefined, isOwed: boolean }>}
   */
  unsent = new Set();
  /** @type {Collie["waiting"][number] | null}  Taken from `waiting` and not on its way yet. */
  leaving = null;
  /** No program runs before the person sees the panel. */
  drawn = false;
  /** Herdr 0.1.21 may still wake a timer of a panel that has closed. */
  ended = false;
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
      this.look("person");
    },
    resized: (size, cx) => {
      this.size = size;
      const hint = searchHint(size.width / Number(settings()["zoom"] ?? 1));
      if (this.inputs !== null && hint !== this.hint && this.state?.open?.kind !== "search") {
        const old = this.inputs.search;
        this.hint = hint;
        this.inputs.search = this.logInput("search", hint);
        this.inputs.search.set_value(old.value());
        old.release();
      }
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
        if (this.pressed.kind === "drag") {
          return;
        }
        this.during("acting", () => {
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
        });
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
        this.pointer = null;
        this.during("drawing", () => {
          this.scrolling = true;
          this.readLog(cx);
          this.scrollLog();
          this.redraw(cx);
        });
      },
      measured: (width, cx) => {
        this.character = width / Number(settings()["zoom"] ?? 1) / SAMPLE_LENGTH;
        this.during("drawing", () => {
          this.readLog(cx);
          this.redraw(cx);
        });
      },
      pointed: (y, mayScroll, cx) => {
        this.during("drawing", () => {
          if (this.pointer === null) {
            this.pointedIn = panelPanes()[0]?.pane;
          }
          this.pointer = y === null ? null : y / Number(settings()["zoom"] ?? 1);
          if (!this.isDragging() && (mayScroll || this.hovered() !== this.lit)) {
            this.redraw(cx);
          }
        });
      },
    },
    problems: {
      press: (key, cx) => {
        const { pressed } = this;
        if (pressed.kind === "click" || (pressed.kind === "clear" && pressed.key !== key)) {
          this.act({ kind: "problem-pressed", key }, cx);
        } else if (pressed.kind === "clear" && this.selection !== null) {
          this.selection = null;
          use(this);
          this.redraw(cx);
        }
      },
      resized: ({ width }, cx) => {
        this.listWidth = width / Number(settings()["zoom"] ?? 1);
        this.redraw(cx);
      },
    },
    drag: {
      press: (kind, at, cx) => {
        this.during("drawing", () => {
          const zoom = Number(settings()["zoom"] ?? 1);
          const { x, y } = { x: at.x / zoom, y: at.y / zoom };
          if (kind === "log" && this.outdated) {
            this.readLog(cx);
          }
          this.dropSelection();
          const { selection } = this;
          this.held = null;
          this.pressed =
            selection?.kind === "problem" && !isSameEnd(selection.from, selection.to)
              ? { kind: "clear", key: selection.key }
              : { kind: "click" };
          if (x >= (kind === "log" ? this.area.width : this.listWidth) - RIGHT) {
            return;
          }
          if (selection !== null) {
            this.selection = null;
            use(this);
            this.redraw(cx);
          }
          const pointed = this.selectionAt(kind, { x, y });
          if (pointed?.isOver === true) {
            this.held = { start: pointed.selection, at: { x, y }, scrolls: false, pane: panelPanes()[0]?.pane };
          }
        });
      },
      move: ({ x, y }, cx) => {
        const { held } = this;
        if (held !== null) {
          const zoom = Number(settings()["zoom"] ?? 1);
          held.at = { x: x / zoom, y: y / zoom };
          this.during("drawing", () => {
            this.dragTo(held, cx);
            const { start } = held;
            const past = () => (held.at.y < 0 ? held.at.y : Math.max(0, held.at.y - this.area.height));
            if (held.scrolls || start.kind !== "log" || !this.isDragging() || past() === 0) {
              return;
            }
            held.scrolls = true;
            const scroll = async (/** @type {Host} */ host, /** @type {import("gpui-kit").AsyncContext} */ own) => {
              while (this.held === held && this.rows === start.rows && past() !== 0) {
                this.during("drawing", () => {
                  if (this.holdLog(start.rows, Math.sign(past()) * Math.ceil(Math.abs(past()) / (2 * LINE_HEIGHT)), own)) {
                    this.scrollLog();
                    this.dragTo(held, own);
                    this.redraw(own);
                  }
                });
                await host.sleep(PAST_EDGE_MS);
              }
              held.scrolls = false;
            };
            const endDrag = () => {
              this.held = null;
            };
            this.spawn(cx, scroll, endDrag, "past-edge");
          });
        }
      },
      release: (cx) => {
        if (this.held !== null) {
          this.held = null;
          this.redraw(cx);
        }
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
  /** @type {(event: { keystroke: string, key_char?: string, is_held?: boolean }, cx: import("gpui-kit").Context) => void} */
  keyPressed = ({ keystroke, key_char, is_held }, cx) => {
    const kind = commandOf(keystroke)?.kind;
    if (kind === "back" || (kind === "quit" && !this.early.some((each) => each.kind === "field"))) {
      this.early = [];
    }
    if (this.state === null || this.early.length > 0 || (opensField(keystroke) && this.awaitsData)) {
      const waiting = waitsAs(keystroke, key_char, this.early);
      if (keystroke === "backspace" && this.early.at(-1)?.kind === "text") {
        this.early.pop();
        cx.stop_propagation();
      } else if (waiting !== null) {
        this.early.push(waiting);
        cx.stop_propagation();
      }
      if (this.state !== null) {
        this.loop(cx, "early", (host, own) => this.pressWaiting(host, own));
      }
      this.used();
      return;
    }
    if (is_held && kind === "pin") {
      return;
    }
    const opened = this.state.open;
    this.act({ kind: "key", keystroke }, cx);
    if (this.state.open !== opened) {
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
      sims: ScrollHandle.new(),
      help: ScrollHandle.new(),
    };
    this.docked = isDocked();
    this.hint = searchHint(0);
    this.inputs = {
      filter: this.logInput("filter", "level=warn text"),
      search: this.logInput("search", this.hint),
      target: this.input("target", "Type to search"),
      device: this.input("device", "type to filter"),
    };
    // `herdr-app check` runs init for real; it must not start programs.
    if (checking()) {
      return;
    }
    finishClosing();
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
    cx.timer.every(WATCH_MS, (own) => {
      this.watch(own);
    });
    this.heed(cx);
    const openedAt = Date.now();
    const opened = new Host(cx);
    opened.takeOver();
    const { machine, folder } = opened.origin();
    const link = this.linkTo(machine);
    const show = async (/** @type {Host} */ host, /** @type {import("gpui-kit").AsyncContext} */ own) => {
      // Not a promise that `render` settles: panels drawn together would go on as one panel's code, and end with that panel.
      while (!this.drawn) {
        await host.sleep(UNSEEN_MS);
      }
      if (this.ended) {
        return;
      }
      if (this.docked) {
        this.goOnTicking(own);
      } else {
        opened.namePanes();
        this.joined ??= { link, subscription: link.subscribe({ logs: [], wake: this.wake }) };
        this.goOnTicking(own);
        this.settleIn(own, null, folder, machine, openedAt);
      }
      this.keepUp(own);
    };
    this.loop(cx, "show", show);
  }

  /**
   * Does work in a task of its own. When Herdr cuts it off, `watch` finds that and calls `whenCut`.
   *
   * @param {import("gpui-kit").AsyncContext} cx
   * @param {(host: Host, own: import("gpui-kit").AsyncContext) => Promise<void>} work
   * @param {import("./core/pieces.js").WhenCut} whenCut
   * @param {unknown} [place]  As for `Jobs.begin`.
   */
  spawn(cx, work, whenCut, place) {
    const job = this.jobs.begin(whenCut, place);
    cx.spawn(async (own) => {
      if (!this.jobs.has(job)) {
        return;
      }
      try {
        await work(new Host(own, job), own);
      } finally {
        this.jobs.end(job);
      }
    });
  }

  /**
   * As `spawn`, for work that begins again when it was cut off. There is one in each place.
   *
   * @param {import("gpui-kit").AsyncContext} cx
   * @param {string} place
   * @param {(host: Host, own: import("gpui-kit").AsyncContext) => Promise<void>} work
   */
  loop(cx, place, work) {
    this.spawn(
      cx,
      work,
      (again) => {
        this.loop(again, place, work);
      },
      place,
    );
  }

  /**
   * Notes what Herdr called the panel for until it is done.
   *
   * @template T
   * @param {NonNullable<Collie["underWay"]>} what
   * @param {() => T} work
   */
  during(what, work) {
    const before = this.underWay;
    this.underWay = before === "acting" ? before : what;
    try {
      return work();
    } finally {
      this.underWay = before;
    }
  }

  /**
   * Looks whether Herdr cut any of the panel's code off, and sets it going again. It can be cut off itself: then the next look does it all
   * again, so each step is safe to repeat, and what says that one is owed is cleared after it.
   *
   * @param {import("gpui-kit").AsyncContext} cx
   */
  watch(cx) {
    if (this.ended || isReplaced()) {
      return;
    }
    finishClosing();
    const cut = this.jobs.cut();
    if (cut.length === 0 && this.underWay === null) {
      return;
    }
    this.recover(cx, cut.length === 0 && this.underWay === "drawing");
    for (const [job, whenCut] of cut) {
      job.halt();
      whenCut(cx);
      this.wake();
      this.jobs.end(job);
    }
    this.wake();
    this.underWay = null;
  }

  /**
   * Keeps nothing that may be half done: what can be read is read again. What the person asked for may have been done, so it is never
   * sent again: the panel says that its answer was lost.
   *
   * @param {import("gpui-kit").AsyncContext} cx
   * @param {boolean} onlyDrew  Nothing but a drawing was cut off, so the link is as it should be.
   */
  recover(cx, onlyDrew) {
    const wasActing = this.underWay === "acting";
    this.rows = null;
    this.pointer = null;
    this.held = null;
    this.scrolling = false;
    this.looking = false;
    this.outdated = false;
    this.editing = false;
    // Of a hidden panel it says that it is not on screen.
    this.undrawnSince = this.hidden ? this.undrawnSince : null;
    this.refill = true;
    this.testsRead = "";
    if (this.at !== null) {
      this.at.entered = false;
    }
    if (this.excerpt?.caughtUp === false) {
      this.excerpt = null;
      if (this.state !== null) {
        this.state = { ...this.state, log: FOLLOWING };
      }
    }
    if (!onlyDrew) {
      this.joined?.subscription.wasCut();
    }
    this.subscription?.follow(this.hidden || !this.state?.chosen ? [] : [this.state.chosen.id]);
    if (this.state !== null) {
      const { repos, reads } = this.state;
      this.look("panel");
      this.seeksTuist ||= reads.targets.kind === "ready" && reads.targets.value.length === 0;
      for (const [worktree, repo] of repos) {
        if (repo === null) {
          this.perform({ kind: "read-repo", worktree }, cx);
        }
      }
    }
    if (wasActing) {
      this.sayLost(cx);
    }
    const { leaving } = this;
    if (leaving !== null) {
      this.lose([leaving], "Herdr interrupted Collie, so it may not have been sent");
      this.leaving = null;
    }
    for (const order of this.unsent) {
      const { effect, key, isOwed } = order;
      if (isOwed && effect.kind === "start") {
        this.loseStart(effect, key, cx);
      } else if (isOwed && effect.kind === "ask") {
        const { request } = effect;
        const result = fail({ code: "closed", message: "Herdr interrupted Collie, so it may not have been sent" });
        this.reach(key, { kind: "answered", request, result }, cx);
      }
      this.unsent.delete(order);
    }
    this.redraw(cx);
  }

  /** @param {import("gpui-kit").AsyncContext} cx */
  sayLost(cx) {
    this.say("Herdr interrupted Collie: look whether your last key or click did anything", cx, LONG_MESSAGE_MS);
  }

  /**
   * @param {Extract<import("./state/reducer.js").Effect, { kind: "start" }>} effect
   * @param {string | undefined} key  `At.key` where it was asked for.
   * @param {import("gpui-kit").AsyncContext} cx
   */
  loseStart(effect, key, cx) {
    const { start, turn } = effect;
    const text = `Herdr interrupted Collie: look whether ${start.name} started before you start it again`;
    this.reach(key, { kind: "started", start, turn, ran: { kind: "failed", text }, now: Date.now() }, cx);
    release(effect);
  }

  /** @param {import("gpui-kit").AsyncContext} cx  Does what Herdr's commands say. */
  heed(cx) {
    let hasBegun = false;
    this.loop(cx, "heed", async (host, own) => {
      if (hasBegun) {
        this.sayLost(own);
        this.redraw(own);
      }
      hasBegun = true;
      for (;;) {
        const command = await host.wait(nextCommand());
        if (command === "focus") {
          use(this);
          this.focus?.focus();
          this.look("panel");
          continue;
        }
        if (isAlone() || actsOutside(command) || this.state?.open) {
          const used = isAlone() ? null : await lastUsed(host);
          if (used === null || (used.kind === "panel" && used.panel === this)) {
            this.act({ kind: "key", keystroke: command }, own);
          } else if (used.kind === "given-up" && !used.said) {
            tell({ title: "Herdr's window did not draw in time, so Collie did nothing", body: "Press the key again.", level: "warning" });
            used.said = true;
          }
          continue;
        }
        this.dispatch({ kind: "key", keystroke: command }, own);
        this.redraw(own);
        const noteUse = async (/** @type {Host} */ asking) => {
          const used = await lastUsed(asking);
          if (used.kind === "panel" && used.panel === this) {
            this.used();
          }
        };
        this.spawn(own, noteUse, () => undefined);
      }
    });
  }

  /** @param {import("gpui-kit").AsyncContext} cx  Takes over what is new, each time the panel is woken. */
  keepUp(cx) {
    this.loop(cx, "keepUp", async (host, own) => {
      const { next } = this.waker;
      let changed = next();
      // Starts no timer: another panel's code may have woken it, and Herdr would end the timer with that panel.
      for (;;) {
        if (this.refill && this.state !== null) {
          this.inputs?.filter.set_value(this.state.view.filter);
          this.inputs?.search.set_value(this.state.view.search);
          this.refill = false;
        }
        for (let answer = this.answers[this.answered]; answer !== undefined; answer = this.answers[this.answered]) {
          if (answer.kind === "answered") {
            this.reach(answer.key, answer.message, own);
          } else if (this.excerpt === answer.log) {
            this.fillExcerpt(answer, own);
          }
          // No call: cut off at one, it would take over the same answer again, and send again what follows from it.
          this.answered += 1;
        }
        this.answers = [];
        this.answered = 0;
        if (!this.hidden) {
          const now = Date.now();
          this.read(own);
          this.redraw(own);
          this.redrawAt = now + this.steady(now);
        }
        await host.wait(changed);
        changed = next();
      }
    });
  }

  /** @param {import("gpui-kit").AsyncContext} cx */
  goOnTicking(cx) {
    this.loop(cx, "tick", (host, own) => this.tick(host, own));
  }

  /**
   * @param {import("gpui-kit").AsyncContext} cx
   * @param {At | null} at
   * @param {string} folder
   * @param {string | null} machine
   * @param {number} openedAt  As for `begin`.
   */
  settleIn(cx, at, folder, machine, openedAt) {
    this.loop(cx, "settleIn", async (host, own) => {
      await this.begin(host, own, at, folder, machine, openedAt);
      this.pressEarly(own);
      this.wake();
      await this.pressWaiting(host, own);
    });
  }

  /** @param {Host} host @param {import("gpui-kit").AsyncContext} cx */
  async pressWaiting(host, cx) {
    while (this.early.length > 0) {
      await host.sleep(UNSEEN_MS);
      this.pressEarly(cx);
    }
  }

  /** @param {import("gpui-kit").AsyncContext} cx  Does what the waiting keys ask for, once there is a state and what they need. */
  pressEarly(cx) {
    if (this.hidden || this.isAway || !this.focus?.is_focused()) {
      this.early = [];
    }
    if (this.state === null || this.link === null || this.early.length === 0) {
      return;
    }
    this.read(cx);
    if (this.awaitsData && this.early.some(({ kind }) => kind === "field")) {
      return;
    }
    for (let [next] = this.early; next !== undefined; [next] = this.early) {
      this.early = this.early.slice(1);
      const opened = this.state.open?.kind;
      if (next.kind === "key" || next.kind === "field") {
        this.act({ kind: "key", keystroke: next.keystroke }, cx);
      } else if (next.kind === "text") {
        if (opened === "filter" || opened === "search" || opened === "targets" || opened === "devices") {
          this.inputs?.[opened === "targets" ? "target" : opened === "devices" ? "device" : opened].replace(next.text);
        }
      } else if (opened === "filter" || opened === "search") {
        this.act({ kind: "key", keystroke: "enter" }, cx);
      }
    }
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

  /** @param {string | null} machine */
  linkTo(machine) {
    const link = sharedLink(machine);
    this.link = link;
    this.machine = machine;
    if (this.docked && !this.keeps.has(link)) {
      this.keeps.set(link, link.keepLeft(LEFT_ANSWERS));
    }
    link.outdatedBuild ??= Number(load(OUTDATED_KEY)) || null;
    this.keptBuild = link.outdatedBuild;
    return link;
  }

  /**
   * Starts afresh in a folder. One on another machine waits for the connection: without it nobody tells which worktree the folder is in.
   *
   * @param {Host} host
   * @param {import("gpui-kit").AsyncContext} cx
   * @param {At | null} at  Where a docked panel was then: it may have gone on since.
   * @param {string} folder
   * @param {string | null} machine
   * @param {number} openedAt  Unix milliseconds.
   */
  async begin(host, cx, at, folder, machine, openedAt) {
    const isCut = () => machine !== null && this.link?.connection.kind !== "live";
    const isWanted = () => this.at === at && (this.state === null || this.unplaced);
    /** @param {import("./core/sections.js").Place} place */
    const start = (place) =>
      initialState(place, openedAt, columnsFrom(load(COLUMNS_KEY)), load(SIDEBAR_KEY) !== "hidden", recentFrom(load(RECENT_KEY)), machine);
    while (isWanted()) {
      if (isCut()) {
        if (this.state === null) {
          this.state = start({ folder, root: folder, repo: folder });
          this.unplaced = true;
          this.wake();
        }
        this.pressEarly(cx);
        await host.sleep(TICK_MS);
        continue;
      }
      const place = await findPlace(lookupsOn(host, machine), folder, machine);
      if (place === null) {
        await host.sleep(TICK_MS);
      } else if (isWanted() && !isCut()) {
        this.state = this.state === null ? start(place) : { ...this.state, place };
        this.unplaced = false;
        this.look("panel");
      }
    }
  }

  /**
   * Takes a docked panel to where the focused pane is now, as it was left there. Only shows it: `render` calls this, and what is started
   * there may end with another panel.
   */
  goAlong() {
    const next = location();
    const { at, rows, excerpt, seeksTuist } = this;
    const state = this.unplaced ? null : this.state;
    if (next === null) {
      return;
    }
    const key = `${next.machine ?? ""}:${next.folder}`;
    const opened = state?.open ?? null;
    if (key === at?.key || isTyped(opened) || opened?.kind === "take") {
      return;
    }
    if (at !== null) {
      const isWhole = excerpt === null || excerpt.caughtUp;
      this.left.delete(at.key);
      this.left.set(at.key, {
        state: state && { ...state, open: null, message: null, log: isWhole ? state.log : FOLLOWING },
        rows: isWhole ? rows : null,
        excerpt: isWhole ? excerpt : null,
        seeksTuist,
      });
    }
    const back = this.left.get(key) ?? { state: null, rows: null, excerpt: null, seeksTuist: false };
    if (this.link === null || next.machine !== this.machine) {
      this.linkTo(next.machine);
    }
    const recent = recentFrom(load(RECENT_KEY));
    const shown = back.state && {
      ...(recent.kind === back.state.recent.kind ? back.state : withRecent(back.state, recent)),
      sidebar: load(SIDEBAR_KEY) !== "hidden",
      view: { ...back.state.view, columns: columnsFrom(load(COLUMNS_KEY)) },
    };
    const since = Date.now();
    // No call between these: Herdr can cut code off only at a call or a loop, and the folder and its state must change together.
    this.at = { key, folder: next.folder, since, entered: false };
    this.state = shown;
    this.early = [];
    this.rows = back.rows;
    this.excerpt = back.excerpt;
    this.seeksTuist = back.seeksTuist;
    this.records += 1;
    this.rescans = false;
    this.unplaced = false;
    this.outdated = false;
    this.showsLog = false;
    this.problemsDrawn = null;
    this.refill = true;
    this.left.delete(key);
    for (const [old, { state: kept }] of [...this.left].slice(0, -LEFT_VIEWS)) {
      if (kept === null || kept.pending.size === 0) {
        this.left.delete(old);
      } else {
        this.left.set(old, { state: { ...kept, log: FOLLOWING }, rows: null, excerpt: null, seeksTuist: false });
      }
    }
    this.unasked.clear();
    this.scrolls?.list.scroll_to_item(0);
    this.scrolls?.report.scroll_to_item(0);
    this.scrolls?.problems.scroll_to_item(back.state?.problems.at ?? 0);
    this.wake();
  }

  /**
   * What comes before a docked panel's tick: it goes where the focused pane is, asks about a folder once it stays there, and has a
   * connection only while it is on screen.
   *
   * @param {import("gpui-kit").AsyncContext} cx
   * @returns {number}  How long the tick must wait instead, in milliseconds; 0 when it can go on.
   */
  attend(cx) {
    const now = Date.now();
    if ((this.pointer !== null || this.held !== null) && !isDockShown()) {
      this.pointer = null;
      this.held = null;
    }
    if (!this.hidden && this.undrawnSince !== null && now - this.undrawnSince >= TICK_MS && !isDockShown()) {
      this.hidden = true;
      this.undrawnSince = now;
    }
    if (!this.hidden && !this.wentAlong) {
      this.goAlong();
    }
    this.wentAlong = false;
    const { at, link } = this;
    if (this.hidden || this.joined?.link !== link) {
      this.joined?.subscription.end();
      this.joined = null;
      this.testsRead = "";
      this.lose(this.waiting.filter((each) => this.hidden || each.link !== link));
    }
    if (this.hidden || at === null || link === null) {
      this.early = [];
      if (at !== null) {
        at.entered = false;
      }
      return this.hidden ? HIDDEN_TICK_MS : TICK_MS;
    }
    if (Date.now() - at.since < SETTLE_MS) {
      return SETTLE_MS;
    }
    if (!at.entered) {
      at.entered = true;
      const logs = this.state?.chosen ? [this.state.chosen.id] : [];
      if (this.joined === null) {
        this.joined = { link, subscription: link.subscribe({ logs, wake: this.wake }) };
      } else {
        this.joined.subscription.follow(logs);
      }
      this.look("panel");
      if (this.state === null) {
        const { machine } = this;
        this.settleIn(cx, at, at.folder, machine, at.since);
      } else if (link.reads(this.state.place.folder).sims.kind !== "idle" && !this.unasked.has("sims")) {
        this.unasked.set("sims", "panel");
      }
      this.wake();
    }
    return 0;
  }

  /**
   * What the panel does by itself: keeps the link up when no other panel does, reads the repos of new worktrees, notices that it is
   * hidden, and redraws what time alone has changed.
   *
   * @param {Host} host
   * @param {import("gpui-kit").AsyncContext} cx
   */
  async tick(host, cx) {
    let wasHidden = this.ticks > 0;
    this.ticks += 1;
    const { ticks } = this;
    while (!this.ended && this.ticks === ticks) {
      if (this.hasDropped && host.visible()) {
        tell({ title: "The window was hidden before Collie had a connection: what you asked for was not sent.", level: "info" });
        this.hasDropped = false;
      }
      if (!this.docked && this.pointer !== null && panelPanes()[0]?.pane !== this.pointedIn) {
        this.pointer = null;
      }
      if (!this.docked && this.held !== null && panelPanes()[0]?.pane !== this.held.pane) {
        this.held = null;
      }
      const pause = this.docked ? this.attend(cx) : 0;
      const { subscription, link } = this;
      if (pause > 0 || subscription === null || link === null) {
        saveChoices(choiceStore, Date.now());
        await host.sleep(pause || TICK_MS);
        continue;
      }
      if (!this.isConnecting) {
        for (let [next] = this.waiting; next !== undefined; [next] = this.waiting) {
          const rest = this.waiting.slice(1);
          this.leaving = next;
          this.waiting = rest;
          subscription.ask(...next.question);
          this.leaving = null;
        }
      } else if (!host.visible()) {
        this.hasDropped ||= this.hasOrders;
        this.lose(this.waiting);
      }
      const key = this.at?.key;
      if (wasHidden && !this.hidden) {
        this.look("panel");
      }
      wasHidden = this.hidden;
      const folder = this.unplaced ? undefined : this.state?.place.folder;
      const askedAt = Date.now();
      if (this.rescans && folder !== undefined) {
        subscription.rescan(folder, askedAt);
        this.rescans = false;
      }
      if (folder !== undefined) {
        const unasked = [...this.unasked];
        for (const by of /** @type {const} */ (["person", "panel"])) {
          const names = unasked.flatMap(([name, wantedBy]) => (wantedBy === by ? [name] : []));
          if (names.length > 0) {
            subscription.want(folder, names, askedAt, by);
          }
        }
        this.unasked.clear();
      }
      const tests = this.state === null ? [] : testsShown(this.state);
      const keys = tests.map(testsKey).join("\n");
      if (!this.hidden && keys !== this.testsRead) {
        subscription.showTests(tests, Date.now());
        this.testsRead = keys;
      }
      if (this.seeksTuist && folder !== undefined) {
        const { link, machine } = this;
        const seek = async (/** @type {Host} */ reader, /** @type {import("gpui-kit").AsyncContext} */ own) => {
          for (const file of TUIST_FILES) {
            const read = await untilReached(reader, link, async () => {
              const { kind } = await lookupsOn(reader, machine).readFile(`${folder}/${file}`, machine);
              return kind === "not-reached" ? null : kind;
            });
            if (read === "text") {
              this.reach(key, { kind: "tuist", file }, own);
              return;
            }
          }
          this.reach(key, { kind: "tuist", file: null }, own);
        };
        this.spawn(cx, seek, () => {
          this.seeksTuist ||= key === this.at?.key;
        });
        this.seeksTuist = false;
      }
      const run = subscription.takeRun();
      if (run !== null) {
        // `recover` has told the link, and the next tick takes the loop over.
        this.spawn(cx, run, () => undefined);
      }
      for (let [unread] = this.unread; unread !== undefined; [unread] = this.unread) {
        const { worktree, machine, key: where } = unread;
        const { link } = this;
        const find = async (/** @type {Host} */ reader, /** @type {import("gpui-kit").AsyncContext} */ own) => {
          const repo = await untilReached(reader, link, () => readRepo(lookupsOn(reader, machine), worktree, machine));
          this.reach(where, { kind: "repo", worktree, repo }, own);
        };
        this.spawn(cx, find, () => {
          this.unread.push({ worktree, machine, key: where });
        });
        this.unread.shift();
      }
      const now = Date.now();
      saveChoices(choiceStore, now);
      if (!this.hidden && this.undrawnSince !== null && now - this.undrawnSince >= UNDRAWN_MS) {
        // Herdr may have cut the drawing off that was asked for: one more shows the panel again, if it is on screen.
        cx.notify();
        this.hidden = true;
        this.early = [];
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
    const { rows, leases, problems, open } = this.state;
    const content = contentOf(this.state);
    const read = content?.kind === "problems" ? valueOf(content.read) : null;
    const problem = problems.rows[problems.at];
    const builtAt = problem?.kind === "problem" && problem.problem.sources !== "scan" ? problem.problem.sources[0]?.ended_at : null;
    const baseAt = read !== null && problems.view.onlyNew ? comparison(read)?.builtAt : null;
    const young =
      (content?.kind === "tests" && now - (content.run?.ended_at ?? 0) < MINUTE_MS) ||
      (read !== null && [read.scan.scanned_at, builtAt, baseAt].some((at) => now - (at ?? 0) < MINUTE_MS)) ||
      rows.some((row) => {
        const run = row.kind === "recent-folded" ? row.last.run : "run" in row ? row.run : null;
        return run !== null && now - (run.ended_at ?? run.since) < MINUTE_MS;
      }) ||
      (open?.kind === "targets" &&
        open.rows.some(({ run }) => run !== null && run !== "unknown" && now - (run.ended_at ?? run.since) < MINUTE_MS)) ||
      leases.some((lease) => now - lease.acquired_at < MINUTE_MS);
    return young ? 10_000 : MINUTE_MS;
  }

  /** Null too while the subscription is still that of the machine before. */
  get subscription() {
    return this.joined?.link === this.link ? this.joined.subscription : null;
  }

  get isConnecting() {
    const kind = this.link?.connection.kind;
    return kind === "paused" || kind === "connecting";
  }

  /** Whether nothing is on show yet only because collie has not said what there is. A connection that failed ends that. */
  get awaitsData() {
    const { link, state } = this;
    if (link === null || state?.open !== null || state.chosen !== null || state.aim !== null) {
      return false;
    }
    const { kind } = state.reads.targets;
    return this.isConnecting || (link.connection.kind === "live" && (!link.current || kind === "idle" || kind === "loading"));
  }

  /** Whether something the person asked for waits for a connection. A log page is asked for by the panel. */
  get hasOrders() {
    return this.waiting.some(({ question: [method] }) => method !== "logs");
  }

  /** Whether what is said in the panel would not be seen. The layout is asked too, since `hidden` comes late. */
  get isAway() {
    return this.docked && (this.hidden || !isDockShown());
  }

  /**
   * Asks collie over the port, or as soon as there is a subscription with a connection to ask through.
   *
   * @param {Question} question
   */
  ask(...question) {
    const { link, subscription } = this;
    if (subscription === null || this.isConnecting || this.waiting.length > 0) {
      this.waiting.push({ link, question });
    } else {
      subscription.ask(...question);
    }
  }

  /**
   * @param {Collie["waiting"]} lost  What waits for a connection and is not to be sent any more.
   * @param {string} [message]
   */
  lose(lost, message = "There is no connection to collie.") {
    for (const each of lost) {
      const [, , settle] = each.question;
      const rest = this.waiting.filter((other) => other !== each);
      settle(fail({ code: "closed", message }));
      this.waiting = rest;
    }
  }

  /** @param {import("./flows/reads.js").WantedBy} by  Has collie say anew what it does not tell by itself. */
  look(by) {
    for (const name of /** @type {const} */ (["targets", "history", "problems"])) {
      this.unasked.set(name, this.unasked.get(name) === "person" ? "person" : by);
    }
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
      save(OUTDATED_KEY, String(link.outdatedBuild));
      this.keptBuild = link.outdatedBuild;
    }
    if (link !== null && link.known !== null && this.state !== null && !this.unplaced) {
      const { snapshot } = link.known;
      const completeAt = link.current ? Date.now() : link.completeAt;
      this.dispatch({ kind: "processes", ...snapshot, terminals: terminalNames(this.state.terminals), completeAt }, cx);
      const reads = link.reads(this.state.place.folder);
      if (reads !== this.state.reads) {
        this.dispatch({ kind: "reads", reads }, cx);
      }
      if (link.tests !== this.state.results) {
        this.dispatch({ kind: "tests", results: link.tests }, cx);
      }
      const { connection } = link;
      const away =
        connection.kind === "unreachable" || connection.kind === "needs-login" || connection.kind === "no-answer"
          ? connection.machine
          : null;
      if (away !== this.state.away) {
        this.dispatch({ kind: "away", machine: away }, cx);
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

  runningList() {
    const { state, scrolls } = this;
    const beside = isWide(this.size.width / Number(settings()["zoom"] ?? 1));
    return {
      rows: state === null ? [] : listed(state, beside).rows,
      beside,
      view: { offset: scrolls?.list.offset().y ?? 0, height: scrolls?.list.viewport_size().height ?? 0 },
    };
  }

  /** The record or mark under the pointer. */
  hovered() {
    const { rows, state, pointer, scrolls } = this;
    if (rows === null || state === null || pointer === null || scrolls === null || this.isDragging()) {
      return null;
    }
    if (state.open !== null && state.open.kind !== "filter" && state.open.kind !== "search") {
      return null;
    }
    const page = this.page();
    const offset = this.scrolling ? rows.top(state.log, page) * LINE_HEIGHT : scrolls.log.offset().y;
    const inList = pointer - (this.area.height - page * LINE_HEIGHT);
    const index = inList < 0 ? -1 : Math.floor((offset + inList) / LINE_HEIGHT);
    return rows.at(index)?.record ?? null;
  }

  /** The button is down and what it was pressed on became a drag. */
  isDragging() {
    return this.held !== null && this.pressed.kind === "drag";
  }

  /** The chosen problem's message, while it is on show. */
  chosenMessage() {
    const { state, listWidth, character } = this;
    if (state === null || contentOf(state)?.kind !== "problems" || listWidth === 0 || character === 0) {
      return null;
    }
    const { rows, at } = state.problems;
    const row = rows[at];
    return row?.kind === "problem" ? { key: row.key, message: messageOf(row.problem, listWidth, character) } : null;
  }

  /**
   * @param {import("./ui/log.js").Selectable} kind
   * @param {{ x: number, y: number }} at  In the area, in points.
   * @returns {{ selection: Selection, isOver: boolean } | null}  With both ends there, or at the nearest text when that is over none.
   */
  selectionAt(kind, { x, y }) {
    const { rows, state, scrolls, character } = this;
    if (state === null || scrolls === null || character === 0) {
      return null;
    }
    if (kind === "problem") {
      const chosen = this.chosenMessage();
      if (chosen === null) {
        return null;
      }
      const { key, message } = chosen;
      const { end, isOver } = messageEnd(state.problems, message.lines, { x, y }, character, scrolls.problems, this.docked);
      return { selection: { kind, key, columns: message.columns, from: end, to: end }, isOver };
    }
    if (rows === null) {
      return null;
    }
    const height = this.page() * LINE_HEIGHT;
    const offset = this.scrolling ? rows.top(state.log, this.page()) * LINE_HEIGHT : scrolls.log.offset().y;
    const inList = Math.max(0, Math.min(height - 1, y - (this.area.height - height)));
    const end = rows.endAt(Math.floor((offset + inList) / LINE_HEIGHT), (x - LEFT) / character);
    return end === null ? null : { selection: { kind, rows, from: end, to: end }, isOver: true };
  }

  /**
   * Takes the selection to where the pointer is. The press is a drag from the first other cell on.
   *
   * @param {NonNullable<Collie["held"]>} held
   * @param {import("gpui-kit").Context} cx
   */
  dragTo(held, cx) {
    const { start } = held;
    const now = this.selectionAt(start.kind, held.at)?.selection;
    const isSameText =
      start.kind === "log"
        ? now?.kind === "log" && now.rows === start.rows
        : now?.kind === "problem" && now.key === start.key && now.columns === start.columns;
    if (now === undefined || !isSameText) {
      this.held = null;
      this.redraw(cx);
      return;
    }
    const isDrag = this.pressed.kind === "drag";
    if (isSameEnd(now.to, (isDrag && this.selection !== null ? this.selection : start).to)) {
      return;
    }
    if (!isDrag) {
      this.pressed = { kind: "drag" };
      use(this);
      if (start.kind === "problem") {
        this.dispatch({ kind: "problem-dragged" }, cx);
      } else {
        this.holdLog(start.rows, 0, cx);
      }
    }
    this.selection = /** @type {Selection} */ ({ ...now, from: start.from });
    this.redraw(cx);
  }

  /**
   * Keeps the log's view where it is, or so many lines on, also at the very end: new lines would move the text away from the pointer.
   *
   * @param {LogRows} rows
   * @param {number} lines
   * @param {import("gpui-kit").Context} cx
   * @returns {boolean}  Whether the view moves.
   */
  holdLog(rows, lines, cx) {
    if (this.state === null) {
      return false;
    }
    const page = this.page();
    const from = rows.top(this.placeOnScreen(rows, this.state.log), page);
    const top = Math.max(0, Math.min(rows.count - page, from + lines));
    const row = rows.at(top);
    if (row === undefined || (lines !== 0 && top === from)) {
      return false;
    }
    const { record, part } = row;
    this.dispatch({ kind: "log-pressed", log: { kind: "held", cursor: null, top: { record, part } } }, cx);
    return top !== from;
  }

  /** Drops a selection when its text was replaced or a record was chosen. That of the log is kept while something else is on show. */
  dropSelection() {
    const { selection } = this;
    if (selection?.kind === "problem") {
      const chosen = this.chosenMessage();
      if (chosen?.key !== selection.key || chosen.message.columns !== selection.columns) {
        this.selection = null;
      }
    } else if (selection !== null && (selection.rows !== this.rows || this.state?.log.cursor !== null)) {
      this.selection = null;
    }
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
    if (dropped > 0 || (added > 0 && (place.kind === "following" || wasEmpty))) {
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
    const { view, open, lease } = this.state;
    if (
      message.kind === "key" &&
      (message.keystroke === "x" || message.keystroke === "n") &&
      lease !== null &&
      blockOf(this.state) === "dibs"
    ) {
      const { rows, beside, view: inView } = this.runningList();
      const place = placeOfDib(rows, beside, lease, inView);
      if (place.kind === "no-room") {
        this.say("the panel is too low to show the selected dib", cx);
        return;
      }
      if (place.kind === "out-of-view") {
        this.scrolls?.list.scroll_to_item(place.at);
        this.say(`${place.name} was out of view: press ${message.keystroke} again`, cx);
        return;
      }
    }
    const { state, effects } = reduce(this.state, message);
    const orders = effects.map((effect) => ({
      effect,
      key: this.at?.key,
      isOwed: effect.kind === "start" || effect.kind === "ask",
    }));
    for (const order of orders) {
      if (order.isOwed) {
        this.unsent.add(order);
      }
    }
    this.state = state;
    if (state.open !== open && (state.open?.kind === "runtimes" || state.open?.kind === "devices")) {
      this.scrolls?.sims.scroll_to_item(simChild(simRows(state, subject(state), state.open), state.open.at));
    }
    if (
      state.open?.kind === "targets" &&
      state.open.at !== null &&
      (open?.kind !== "targets" || state.open.at !== open.at || state.open.text !== open.text)
    ) {
      this.scrolls?.sims.scroll_to_item(state.open.at);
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
    this.dropSelection();
    for (const order of orders) {
      this.perform(order.effect, cx);
      order.isOwed = false;
      this.unsent.delete(order);
    }
  }

  /**
   * What the person did, or a program answered: takes it over and draws it.
   *
   * @param {import("./state/reducer.js").Message} message
   * @param {import("gpui-kit").Context} cx
   */
  act(message, cx) {
    this.during("acting", () => {
      this.dispatch(message, cx);
      this.redraw(cx);
      if (!BY_ITSELF.has(message.kind)) {
        this.used();
      }
    });
  }

  /**
   * Takes over what a program or collie answered about a folder that a docked panel may have left since: then it changes only what the
   * panel will show there.
   *
   * @param {string | undefined} key  `At.key` where it was asked.
   * @param {import("./state/reducer.js").Message} message
   * @param {import("gpui-kit").Context} cx
   */
  reach(key, message, cx) {
    if (key === this.at?.key) {
      const { isAway } = this;
      const before = this.state?.message;
      this.act(message.kind === "started" && isAway ? { ...message, left: true } : message, cx);
      const said = this.state?.message;
      if (isAway && said && said !== before) {
        tell({ title: said.text, level: "info" });
      }
      return;
    }
    const view = key === undefined ? undefined : this.left.get(key);
    if (key === undefined || !view?.state) {
      return;
    }
    const { state, effects } = reduce(view.state, message.kind === "started" ? { ...message, left: true } : message);
    const isSame = state.chosen?.id === view.state.chosen?.id;
    this.left.set(key, isSame ? { ...view, state } : { ...view, state, rows: null, excerpt: null });
    for (const effect of effects) {
      if (effect.kind === "say") {
        this.report(key, effect.text, cx);
      } else if (effect.kind === "store-sim" || effect.kind === "store-pin") {
        const choice = effect.kind === "store-sim" ? { sim: effect.sim } : { pinned: effect.pinned };
        for (const folder of new Set([state.place.folder, this.state?.place.folder ?? state.place.folder])) {
          sharedLink(state.machine).choose(folder, effect.target, choice, Date.now());
        }
      }
    }
  }

  /**
   * Says how something ended that the person began in a folder: beside the panel once that shows another one or is off screen.
   *
   * @param {string | undefined} key  `At.key` where it began.
   * @param {string} text
   * @param {import("gpui-kit").Context} cx
   */
  report(key, text, cx) {
    if (key === this.at?.key && !this.isAway) {
      this.say(text, cx);
    } else {
      tell({ title: text, level: "info" });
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
   * @param {number} ms  How long it stays.
   */
  say(text, cx, ms = MESSAGE_MS) {
    const until = Date.now() + ms;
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
        this.unread.push({ worktree: effect.worktree, machine: this.machine, key: this.at?.key });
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
        const { rows, beside, view } = this.runningList();
        const index = rowOfRun(rows, beside, effect.run, view);
        if (index !== -1) {
          this.scrolls?.list.scroll_to_item(index);
        }
        break;
      }
      case "reveal-recent": {
        const { rows, view } = this.runningList();
        const fitting = Math.floor((view.height - RECENT.line) / RECENT.run);
        this.scrolls?.list.scroll_to_item(Math.min(rows.length - 1, rows.length - effect.rows + Math.max(0, fitting)));
        break;
      }
      case "reveal-dib": {
        const index = this.runningList().rows.findIndex((row) => "lease" in row && row.lease.id === effect.lease);
        if (index !== -1) {
          this.scrolls?.list.scroll_to_item(index);
        }
        break;
      }
      case "reveal-test":
        this.scrolls?.report.scroll_to_item(effect.row);
        break;
      case "read-from": {
        this.records += 1;
        this.excerpt = effect.cursor === null ? null : new RunLog();
        this.rows = null;
        const log = this.excerpt;
        if (log !== null) {
          this.ask("logs", { since: effect.cursor }, (result) => {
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
        const read = async (/** @type {Host} */ host, /** @type {import("gpui-kit").AsyncContext} */ own) => {
          await host.sleep(MOVED_MS);
          const run = this.state?.chosen ?? null;
          if (this.records !== records || run === null) {
            return;
          }
          if (!this.hidden) {
            this.subscription?.follow([run.id]);
          }
          if (log !== null && this.excerpt === log) {
            this.ask("logs", { since: effect.cursor }, (result) => {
              this.wake();
              this.answers.push({ kind: "excerpt", log, result, failed: "log no longer kept" });
            });
          }
          this.readLog(own);
          this.redraw(own);
        };
        this.spawn(cx, read, () => undefined);
        break;
      }
      case "want":
        // Not here either: what this writes to collie would end with that panel too.
        for (const name of effect.names) {
          this.unasked.set(name, "person");
        }
        break;
      case "want-sims":
        if (this.state !== null && this.link?.reads(this.state.place.folder).sims.kind === "idle") {
          this.unasked.set("sims", effect.by);
        }
        break;
      case "find-tuist":
        this.seeksTuist = true;
        break;
      case "start": {
        const { start, take, turn } = effect;
        const { link, machine } = this;
        const key = this.at?.key;
        const claimed = startClaim(machine, start);
        const begin = async (/** @type {Host} */ host, /** @type {import("gpui-kit").AsyncContext} */ own) => {
          if (!claim(claimed, effect, this)) {
            const text = `${start.name} is already starting`;
            this.reach(key, { kind: "started", start, turn, ran: { kind: "failed", text }, now: Date.now() }, own);
            return;
          }
          const { ran, outdated } = await runTarget(host, machine, start, take);
          release(effect);
          link?.heedWarning(outdated);
          this.wake();
          this.reach(key, { kind: "started", start, turn, ran, now: Date.now() }, own);
        };
        this.spawn(cx, begin, (after) => {
          this.loseStart(effect, key, after);
        });
        break;
      }
      case "ask": {
        const { request } = effect;
        const { method, params } = asked(request);
        const key = this.at?.key;
        /** @type {Question[2]} */
        const settle = (result) => {
          // Last: cut off before it, the question is answered again, and after it, it is not.
          this.wake();
          this.answers.push({ kind: "answered", message: { kind: "answered", request, result }, key });
        };
        if (request.kind === "release" || request.kind === "renew") {
          // Collie gives ids again after a restart, so what waited for a connection could end another dib.
          if (this.subscription === null || this.isConnecting || this.waiting.length > 0) {
            settle(fail({ code: "closed", message: "There is no connection to collie." }));
            break;
          }
          const dib = this.state?.leases.find(({ id }) => id === request.lease);
          if (dib === undefined || !this.link?.known?.snapshot.leases.some((each) => isSameDib(each, dib))) {
            settle(fail({ code: "not_found", message: "that dib is already gone" }));
            break;
          }
        }
        this.ask(method, params, settle);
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
        const { machine } = this;
        // Herdr opens a terminal on the focused space's machine, and takes no other.
        const refusal = () =>
          (location()?.machine ?? null) === machine
            ? null
            : `can't open ${effect.path}: focus a space on ${machine ?? "this computer"} first`;
        const refused = refusal();
        if (refused !== null) {
          this.say(refused, cx);
          break;
        }
        this.editing = true;
        this.say("opening\u2026", cx);
        const key = this.at?.key;
        const edit = async (/** @type {Host} */ host, /** @type {import("gpui-kit").AsyncContext} */ own) => {
          try {
            const said = await openInEditor(host, machine, effect, (argv, folder) => {
              const left = refusal();
              if (left === null) {
                openTerminal(argv, folder);
              }
              return left;
            });
            if (said !== null) {
              this.report(key, said, own);
            } else if (key === this.at?.key) {
              this.dispatch({ kind: "said", text: "", until: 0 }, own);
            }
          } catch (error) {
            this.report(key, `couldn't open ${effect.path}: ${error instanceof Error ? error.message : String(error)}`, own);
          } finally {
            this.editing = false;
          }
          this.redraw(own);
        };
        this.spawn(cx, edit, (after) => {
          this.report(key, `Herdr interrupted Collie: ${effect.path} may not have opened`, after);
        });
        break;
      }
      case "store-sim":
        if (this.state !== null) {
          this.link?.choose(this.state.place.folder, effect.target, { sim: effect.sim }, Date.now());
        }
        break;
      case "store-pin":
        if (this.state !== null) {
          this.link?.choose(this.state.place.folder, effect.target, { pinned: effect.pinned }, Date.now());
        }
        break;
      case "browse": {
        const { opening } = effect;
        if (opening.kind === "port") {
          cx.open_url(opening.url);
          this.say(`opened ${opening.url}`, cx);
          break;
        }
        const key = this.at?.key;
        if (opening.kind === "port-there") {
          const find = async (/** @type {Host} */ host, /** @type {import("gpui-kit").AsyncContext} */ own) => {
            const url = urlThere([await hostNameOf(host, opening.machine), opening.machine], opening.port);
            if (url !== null) {
              own.open_url(url);
            }
            this.report(
              key,
              url === null ? `couldn't open port ${String(opening.port)}: no address for ${opening.machine}` : `opened ${url}`,
              own,
            );
            this.redraw(own);
          };
          this.spawn(cx, find, (after) => {
            this.report(key, `Herdr interrupted Collie: port ${String(opening.port)} may not have opened`, after);
          });
          break;
        }
        const show = async (/** @type {Host} */ host, /** @type {import("gpui-kit").AsyncContext} */ own) => {
          const failure = whyFailed(await host.exec("open", [opening.url], { on: null }));
          this.report(key, failure === null ? `opened DeviceHub on ${opening.name}` : `couldn't open ${opening.name}: ${failure}`, own);
          this.redraw(own);
        };
        this.spawn(cx, show, (after) => {
          this.report(key, `Herdr interrupted Collie: ${opening.name} may not have opened`, after);
        });
        break;
      }
      case "focus-terminal":
        focusTerminal(effect.terminal);
        break;
      case "say":
        this.say(effect.text, cx, effect.isLong === true ? LONG_MESSAGE_MS : MESSAGE_MS);
        break;
      case "move-log": {
        const { rows, state } = this;
        if (rows !== null && state !== null) {
          const log = rows.moved(this.placeOnScreen(rows, state.log), effect.move, this.page());
          if (log === null) {
            this.say("no further match", cx);
          } else {
            this.selection = null;
            this.held = null;
            this.dispatch({ kind: "log-moved", log }, cx);
            this.scrollLog();
          }
        }
        break;
      }
      case "fold": {
        const { rows, state } = this;
        const record = rows === null || state === null ? null : rows.cursor(state.log);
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
      case "copy":
      case "copy-text": {
        this.dropSelection();
        const { rows, state, selection } = this;
        const message = this.chosenMessage()?.message;
        const selected =
          selection?.kind === "problem"
            ? message && selectedText(message, selection)
            : effect.kind === "copy" && selection?.rows.copied(selection);
        const record = rows === null || state === null ? null : rows.cursor(state.log);
        const line = effect.kind === "copy-text" ? effect.text : record === null ? undefined : rows?.log.at(record)?.line;
        if (selected) {
          cx.write_to_clipboard(selected);
          this.say("copied the selection", cx);
        } else if (line === undefined) {
          this.say("nothing to copy", cx);
        } else {
          cx.write_to_clipboard(line);
          this.say(effect.kind === "copy-text" ? effect.said : "copied the record", cx);
        }
        break;
      }
      case "type":
        if (effect.field === "target" || effect.field === "device") {
          this.inputs?.[effect.field].set_value("");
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
          this.say(`couldn't save whether the running list is shown: ${saved.error}`, cx);
        }
        break;
      }
      case "save-recent": {
        const saved = save(RECENT_KEY, effect.recent);
        if (!saved.ok) {
          this.say(`couldn't save whether the recent runs are open: ${saved.error}`, cx);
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
        if (this.docked) {
          if (!hideDock()) {
            this.say("this layout gives the panel no column to hide", cx);
          }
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
    this.wheelTurns += 1;
    if (this.looking) {
      return;
    }
    this.looking = true;
    const look = async (/** @type {Host} */ host, /** @type {import("gpui-kit").AsyncContext} */ own) => {
      let turns;
      do {
        turns = this.wheelTurns;
        this.looking = true;
        await host.sleep(SCROLLED_MS);
        this.looking = false;
        if (this.rows !== null && this.state !== null) {
          this.dispatch({ kind: "log-scrolled", log: this.placeOnScreen(this.rows, this.state.log) }, own);
        }
        this.redraw(own);
      } while (turns !== this.wheelTurns);
    };
    this.spawn(cx, look, () => undefined);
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
    const read = async (/** @type {Host} */ host, /** @type {import("gpui-kit").AsyncContext} */ own) => {
      await host.sleep(TYPED_MS);
      if (this.outdated) {
        this.readLog(own);
        this.redraw(own);
      }
    };
    this.spawn(cx, read, () => undefined);
  }

  /** @override */
  close() {
    closing.add(this);
    if (this.errand === null) {
      this.leave();
    } else {
      this.errand.close();
    }
    closing.delete(this);
  }

  /** Gives back what the panel held. */
  leave() {
    this.ended = true;
    this.held = null;
    this.early = [];
    if (this.hasOrders || this.hasDropped) {
      tell({ title: "Collie's panel closed before it had a connection: what you asked for was not sent.", level: "info" });
      this.waiting = [];
      this.hasDropped = false;
    }
    if (this.overlay !== null) {
      forgetOrigin(this.overlay.id);
    }
    this.joined?.subscription.end();
    for (const end of this.keeps.values()) {
      end();
    }
    leave(this);
    release(this);
    saveChoices(choiceStore, Infinity);
  }

  /**
   * @override
   * @param {import("gpui-kit").Context} cx
   */
  render(cx) {
    if (this.errand !== null) {
      return this.errand.render();
    }
    return this.during("drawing", () => this.draw(cx));
  }

  /** @param {import("gpui-kit").Context} cx */
  draw(cx) {
    this.drawn = true;
    this.undrawnSince = null;
    if (this.docked) {
      this.goAlong();
      this.wentAlong = true;
    }
    const showedLog = this.showsLog;
    this.showsLog = (this.link?.known ?? null) !== null && this.state !== null && contentOf(this.state)?.kind === "logs";
    if (this.showsLog && !showedLog) {
      this.scrollLog();
    }
    if (!this.showsLog || this.hidden) {
      this.pointer = null;
    }
    this.dropSelection();
    if (this.hidden || (this.held !== null && (this.held.start.kind === "log") !== this.showsLog)) {
      this.held = null;
    }
    this.lit = this.hovered();
    this.scrolling = false;
    this.problemsDrawn = this.state?.problems ?? null;
    if (this.hidden) {
      this.hidden = false;
      this.subscription?.follow(this.state?.chosen ? [this.state.chosen.id] : []);
      this.wake();
      if (this.docked) {
        this.loop(cx, "tick", async (host, own) => {
          // Herdr refuses a redraw that is asked for while it draws, and the tick may ask at once.
          await host.sleep(0);
          await this.tick(host, own);
        });
      }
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
        machine: this.machine,
        known: this.unplaced ? null : known,
        state,
        log: rows,
        listView: this.runningList().view,
        page: this.page(),
        below: rows === null || state === null ? 0 : rows.below(state.log, this.page()),
        hovered: this.lit,
        selection: this.selection,
        width: this.size.width / zoom,
        height: this.size.height / zoom,
        helpLine: this.helpLine,
        cells: { width: this.listWidth, character: this.character },
        dock: this.docked ? (this.at?.folder ?? "") : null,
        now: Date.now(),
      },
      this.actions,
      scrolls,
      this.inputs,
      paletteOf(theme(), this.docked),
      String(settings()["font_family"]),
    );
    // Herdr 0.1.21 shows a `.hover` late, unless something else redraws the window. A lit log record has asked for its own drawing.
    panel
      .on_mouse_move((_event, cx) => {
        this.during("drawing", () => {
          if (this.hovered() === null && !this.isDragging()) {
            this.redraw(cx);
          }
        });
      })
      .on_scroll_wheel((_event, cx) => {
        this.during("drawing", () => {
          if (this.hovered() === null) {
            this.redraw(cx);
            this.lookSoon(cx);
          }
        });
      })
      .on_hover((isOver, cx) => {
        if (!isOver) {
          this.during("drawing", () => {
            this.redraw(cx);
          });
        }
      });
    if (this.overlay !== null) {
      // Herdr drags a window by every press that nothing in it took, also when a text is selected.
      panel.on_mouse_down("left", (_event, cx) => {
        cx.stop_propagation();
      });
    }
    return this.focus === null ? panel : panel.track_focus(this.focus).on_key_down(this.keyPressed);
  }
}
