import { View } from "gpui-kit";
import { ScrollHandle, VirtualListScrollHandle } from "gpui-base";
import { checking, nextCommand, settings, theme } from "herdr";
import { LogRows } from "./core/log-rows.js";
import { sharedLink } from "./flows/link.js";
import { findPlace, readRepo } from "./flows/place.js";
import { Host } from "./host.js";
import { initialState, reduce } from "./state/reducer.js";
import { columnsIn, LINE_HEIGHT, SAMPLE_LENGTH } from "./ui/log.js";
import { paletteOf } from "./ui/palette.js";
import { QUIET_CONNECTING_MS, screen } from "./ui/screen.js";

/** How long a redraw may stay undrawn before the panel counts as hidden. A busy machine draws late too. */
const UNDRAWN_MS = 5000;
const TICK_MS = 500;
/** The part of a line that may be cut off while the line still counts as in view. */
const SLIVER = 0.05;
/** A wheel's turn has moved the view by then. */
const SCROLLED_MS = 60;
const MINUTE_MS = 60_000;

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

export default class Collie extends View {
  /** @type {import("./flows/link.js").SharedLink | null} */
  link = null;
  /** @type {import("./flows/link.js").Subscription | null} */
  subscription = null;
  /** @type {import("gpui-kit").FocusHandle | null} */
  focus = null;
  /** @type {import("./ui/screen.js").Scrolls | null} */
  scrolls = null;
  /** @type {import("./state/reducer.js").PanelState | null} */
  state = null;
  /** @type {LogRows | null}  The chosen run's log, as lines. */
  rows = null;
  /** The log's area and the width of one character, in points; 0 until they are laid out. */
  area = { width: 0, height: 0 };
  character = 0;
  /** True from a scroll that the panel asked for until it is laid out: the position read before is an old one. */
  scrolling = false;
  /** A look at where the wheel went is on its way. */
  looking = false;
  /** @type {number | null}  When the oldest redraw was asked for that has not been drawn. */
  undrawnSince = null;
  hidden = false;
  /** @type {string[]}  The worktrees whose repo is still to be read. */
  unread = [];
  /** When time alone makes what is on screen wrong. */
  redrawAt = Infinity;
  /** @type {() => void} */
  wake = () => undefined;
  /** @type {() => void} */
  drawn = () => undefined;
  /** Settles once the first frame is built: no program runs before the person sees the panel. */
  firstFrame = new Promise((/** @type {(value: undefined) => void} */ resolve) => {
    this.drawn = () => {
      resolve(undefined);
    };
  });

  /**
   * @override
   * @param {unknown} _props
   * @param {import("gpui-kit").AsyncContext} cx
   */
  init(_props, cx) {
    const focus = cx.focus_handle();
    this.focus = focus;
    this.scrolls = { list: ScrollHandle.new(), log: VirtualListScrollHandle.new() };
    // `herdr-app check` runs init for real; it must not start programs.
    if (checking()) {
      return;
    }
    cx.spawn(async (own) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "focus") {
          focus.focus();
        } else {
          this.dispatch({ kind: "key", keystroke: command }, own);
          this.redraw(own);
        }
      }
    });
    const openedAt = Date.now();
    const opened = new Host(cx);
    opened.takeOver();
    const machine = opened.machine();
    const folder = opened.folder();
    const link = sharedLink(machine);
    this.link = link;
    cx.spawn(async (own) => {
      await this.firstFrame;
      opened.namePanes();
      const { wake, next } = wakeUp();
      let changed = next();
      this.wake = wake;
      const subscription = link.subscribe({ logs: [], wake });
      this.subscription = subscription;
      own.spawn((ticking) => this.tick(ticking, subscription));
      const place = machine === null ? await findPlace(new Host(own), folder, machine) : { root: folder, repo: folder };
      this.state = initialState(place, openedAt);
      // Starts no timer: another panel's code may have woken it, and Herdr would end the timer with that panel.
      for (;;) {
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
   * What the panel does by itself: keeps the link up when no other panel does, reads the repos of new worktrees, notices that it is
   * hidden, and redraws what time alone has changed.
   *
   * @param {import("gpui-kit").AsyncContext} cx
   * @param {import("./flows/link.js").Subscription} subscription
   */
  async tick(cx, subscription) {
    const host = new Host(cx);
    for (;;) {
      const run = subscription.takeRun();
      if (run !== null) {
        cx.spawn((task) => run(new Host(task)));
      }
      for (const worktree of this.unread.splice(0)) {
        cx.spawn(async (own) => {
          const repo = await readRepo(new Host(own), worktree, null);
          this.dispatch({ kind: "repo", worktree, repo }, own);
          this.redraw(own);
        });
      }
      const now = Date.now();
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
    const connection = this.link?.connection;
    if (connection?.kind === "connecting" && now - connection.since < QUIET_CONNECTING_MS) {
      return connection.since + QUIET_CONNECTING_MS - now;
    }
    const young = this.state?.rows.some((row) => row.kind === "run" && now - row.run.since < MINUTE_MS);
    return young === true ? 10_000 : MINUTE_MS;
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
    if (link !== null && link.known !== null) {
      this.dispatch(
        { kind: "processes", processes: link.known.snapshot.processes, completeAt: link.current ? Date.now() : link.completeAt },
        cx,
      );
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
    const offset = this.scrolls?.log.offset().y ?? 0;
    const height = this.scrolls?.log.viewport_size().height ?? 0;
    const resizing = Math.abs(height - this.area.height) > 1;
    const top = Math.ceil(offset / LINE_HEIGHT - SLIVER);
    return this.scrolling || resizing || top === rows.top(place, this.page()) ? place : rows.scrolledTo(place, top, this.page());
  }

  /** @param {import("gpui-kit").Context} cx */
  readLog(cx) {
    const { state, link, area, character } = this;
    const log = state?.chosen ? link?.log(state.chosen.id) : null;
    if (!state || !log || area.width === 0 || character === 0) {
      return;
    }
    const columns = columnsIn(area.width, character);
    const seen = this.rows === null ? state.log : this.placeOnScreen(this.rows, state.log);
    this.dispatch({ kind: "log-scrolled", log: seen }, cx);
    let place = seen;
    let moved = true;
    if (this.rows?.log === log && this.rows.columns === columns) {
      const { added, dropped } = this.rows.update();
      moved = place.kind === "following" ? added > 0 : dropped > 0;
    } else {
      const rows = new LogRows(log, columns);
      const found = this.rows === null ? place : rows.found(place, this.rows.log);
      if (found === null || (rows.count === 0 && !log.caughtUp && this.rows !== null)) {
        return;
      }
      place = found;
      this.rows = rows;
    }
    if (place !== seen) {
      this.dispatch({ kind: "log-moved", log: place }, cx);
    }
    if (moved) {
      this.scrollLog();
    }
  }

  /** Brings the log to where the state says it is. */
  scrollLog() {
    const { rows, state, scrolls } = this;
    if (rows === null || state === null || scrolls === null || rows.count === 0) {
      return;
    }
    this.scrolling = true;
    if (state.log.kind === "following") {
      scrolls.log.scroll_to_bottom();
    } else {
      scrolls.log.scroll_to_item(rows.top(state.log, this.page()), "top");
    }
  }

  /**
   * @param {import("./state/reducer.js").Message} message
   * @param {import("gpui-kit").Context} cx
   */
  dispatch(message, cx) {
    if (this.state === null) {
      return;
    }
    const { state, effects } = reduce(this.state, message);
    this.state = state;
    for (const effect of effects) {
      this.perform(effect, cx);
    }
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
        this.rows = null;
        if (!this.hidden) {
          this.subscription?.follow([effect.run]);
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
      case "move-log": {
        const { rows, state } = this;
        if (rows !== null && state !== null) {
          const log = rows.moved(this.placeOnScreen(rows, state.log), effect.move, this.page());
          this.dispatch({ kind: "log-moved", log }, cx);
          this.scrollLog();
        }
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

  /** @override */
  close() {
    this.subscription?.end();
  }

  /** @override */
  render() {
    this.drawn();
    this.undrawnSince = null;
    this.scrolling = false;
    if (this.hidden) {
      this.hidden = false;
      this.subscription?.follow(this.state?.chosen ? [this.state.chosen.id] : []);
      this.wake();
    }
    const { connection, known } = this.link ?? { connection: /** @type {const} */ ({ kind: "paused" }), known: null };
    const { rows, state, scrolls } = this;
    const zoom = Number(settings()["zoom"] ?? 1);
    const panel = screen(
      {
        connection,
        known,
        state,
        log: rows,
        listView: { offset: scrolls?.list.offset().y ?? 0, height: scrolls?.list.viewport_size().height ?? 0 },
        below: rows === null || state === null ? 0 : rows.below(state.log, this.page()),
        now: Date.now(),
      },
      {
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
          this.dispatch({ kind: "run-pressed", run }, cx);
          this.redraw(cx);
        },
        scrolled: (cx) => {
          this.lookSoon(cx);
        },
        log: {
          press: (key, cx) => {
            if (rows !== null && state !== null) {
              const page = this.page();
              const top = rows.top(this.placeOnScreen(rows, state.log), page);
              this.dispatch({ kind: "log-pressed", log: rows.pressed(key, top, page) }, cx);
              this.redraw(cx);
            }
          },
          scrolled: (cx) => {
            this.lookSoon(cx);
          },
          resized: ({ width, height }, cx) => {
            this.area = { width: width / zoom, height: height / zoom };
            this.scrolling = true;
            this.readLog(cx);
            this.scrollLog();
            this.redraw(cx);
          },
          measured: (width, cx) => {
            this.character = width / zoom / SAMPLE_LENGTH;
            this.readLog(cx);
            this.redraw(cx);
          },
        },
      },
      scrolls,
      paletteOf(theme()),
      String(settings()["font_family"]),
    );
    return this.focus === null
      ? panel
      : panel.track_focus(this.focus).on_key_down(({ keystroke }, cx) => {
          this.dispatch({ kind: "key", keystroke }, cx);
          this.redraw(cx);
        });
  }
}
