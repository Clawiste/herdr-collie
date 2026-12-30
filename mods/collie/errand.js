import { div } from "gpui-kit";
import { ScrollHandle } from "gpui-base";
import { theme } from "herdr";
import { belongs } from "./core/errand.js";
import { carryOut, claimChoosing, press, release } from "./flows/errand.js";
import { Job } from "./core/pieces.js";
import { lastUsed, rememberedChoices } from "./flows/used.js";
import { choiceStore, Host, keys, openErrand, tell } from "./host.js";
import { moved, subject } from "./state/reducer.js";
import { paletteOf } from "./ui/palette.js";
import { pickBox, questionBox } from "./ui/sheets.js";

/** @typedef {import("./core/errand.js").Errand} Errand */
/** @typedef {import("gpui-kit").Context} Context */

/**
 * A press of the same key within this time is the key still being held: Herdr does not say so, and a held `cmd-.` would stop one run
 * after another. macOS waits at most 1.8 s before a held key repeats, and a busy machine passes a press on late.
 */
const HELD_MS = 2500;
/** How often it looks whether Herdr cut it off. It takes two looks to tell. */
const WATCH_MS = 1000;
/** A dialog grows with what is in it, past the window. So a list that is higher than this gets a height, and scrolls. */
const LONG_HEIGHT = 400;
const MOST_ROWS = 12;

/** @param {unknown} error */
function tellFailed(error) {
  // Herdr logs an error object as `{}`, and its `stack` lacks the message.
  console.log(error instanceof Error ? `${String(error)}\n${error.stack ?? ""}` : String(error));
  tell({ title: "couldn't do what the key asked for", body: error instanceof Error ? error.message : String(error), level: "error" });
}

/**
 * A copy of the mod that is no panel: it does what a global key asked for, unseen, or shows the question or the list that it led to.
 */
export class ErrandCopy {
  /** The chosen row of a list. */
  at = 0;
  scroll = ScrollHandle.new();
  /** Drawn since it last asked for that. */
  drawn = false;

  /**
   * @param {Errand} errand
   * @param {NonNullable<ReturnType<typeof import("./host.js").ownOverlay>>} overlay
   * @param {import("gpui-kit").FocusHandle} focus
   */
  constructor(errand, overlay, focus) {
    this.errand = errand;
    this.focus = focus;
    this.overlay = overlay;
  }

  /** @param {import("gpui-kit").AsyncContext} cx */
  begin(cx) {
    const { errand } = this;
    if (errand.does === "ask" || errand.does === "pick") {
      claimChoosing(this);
      this.focus.focus();
      return;
    }
    try {
      this.work(errand, cx);
    } catch (error) {
      tellFailed(error);
      this.overlay.close();
    }
  }

  /**
   * Does what the key asked for, unseen.
   *
   * @param {Exclude<Errand, { does: "ask" | "pick" }>} errand
   * @param {import("gpui-kit").AsyncContext} cx
   */
  work(errand, cx) {
    const { id, close } = this.overlay;
    const job = new Job();
    let isDone = false;
    const lookWhetherCut = () => {
      if (!job.isCut()) {
        return;
      }
      const begun = keys.begun.get(id);
      if (!isDone && begun) {
        tell({
          title: `Herdr interrupted Collie while ${begun}`,
          body: "That may go on, but how it ends is not said here. Look in Collie.",
          level: "warning",
        });
      } else if (!isDone) {
        tell({ title: "Herdr interrupted Collie, so nothing was done", body: "Press the key again.", level: "warning" });
      }
      isDone = true;
      job.halt();
      release(this);
      close();
    };
    const watch = cx.timer.every(WATCH_MS, lookWhetherCut);
    const opened = new Host(cx);
    opened.takeOver();
    const at = { machine: opened.machine(), folder: opened.folder() };
    const before = keys.begun.get(id);
    keys.begun.set(id, before ?? null);
    let held = false;
    if (before === undefined && errand.does !== "start" && errand.does !== "end") {
      const now = opened.now();
      held = Math.abs(now - (keys.pressed.get(errand.does) ?? -Infinity)) < HELD_MS;
      keys.pressed.set(errand.does, now);
    }
    cx.spawn(async (own) => {
      const began = (/** @type {string} */ what) => {
        keys.begun.set(id, what);
      };
      const host = Object.assign(new Host(own, job), { notify: tell, open: openErrand, began });
      try {
        // Until this copy's own timer, Herdr counts its programs as those of the copy that opened it, and ends them with that one.
        await host.sleep(1);
        if (before === null) {
          tell({ title: "Collie was reloaded, so nothing was done", body: "Press the key again.", level: "warning" });
        } else if (before !== undefined) {
          tell({
            title: `Collie was reloaded while ${before}`,
            body: "That goes on, but how it ends is not said here. Look in Collie.",
            level: "warning",
          });
        } else if (errand.does === "start" || errand.does === "end") {
          await carryOut(host, errand, this);
        } else if (!held) {
          this.drawn = false;
          own.notify();
          const used = await lastUsed(host, this);
          if (used.kind === "given-up") {
            tell({ title: "Herdr's window did not draw in time, so nothing was done", body: "Press the key again.", level: "warning" });
            return;
          }
          const panel = used.kind === "panel" ? used.panel : null;
          const state = panel?.state ?? null;
          const selected = state && subject(state);
          const isElsewhere =
            panel?.docked && state?.chosen?.chosenBy === "panel" && selected !== null && !belongs(selected.dir, state.place);
          const hasNoneToStop = errand.does === "stop" && (state?.aim ?? state?.chosen)?.chosenBy === "panel" && selected?.live === null;
          await press(
            host,
            errand.does,
            {
              ...at,
              panel: panel === null || selected === null || isElsewhere || hasNoneToStop ? null : { machine: panel.machine, selected },
              choices: rememberedChoices(choiceStore),
            },
            this,
          );
        }
      } catch (error) {
        tellFailed(error);
      } finally {
        isDone = true;
        release(this);
        close();
        watch.cancel();
      }
    });
  }

  /** @param {Errand} next */
  goOn(next) {
    release(this);
    openErrand(next);
    this.overlay.close();
  }

  /** @param {number} at */
  pick(at) {
    const { errand } = this;
    const row = errand.does === "pick" ? errand.rows[at] : undefined;
    if (errand.does === "pick" && row !== undefined) {
      const { machine, place } = errand;
      this.goOn({ does: "start", machine, place, start: { name: row.name, dir: row.dir }, take: false });
    }
  }

  /**
   * @param {string} keystroke
   * @param {Context} cx
   */
  key(keystroke, cx) {
    const { errand } = this;
    if (keystroke === "escape" || (keystroke === "n" && errand.does === "ask")) {
      release(this);
      this.overlay.close();
    } else if (errand.does === "ask" && keystroke === "y") {
      this.goOn(errand.then);
    } else if (errand.does === "pick" && keystroke === "enter") {
      this.pick(this.at);
    } else if (errand.does === "pick") {
      this.at = moved({ kind: "runtimes", at: this.at }, keystroke, errand.rows.length) ?? this.at;
      this.scroll.scroll_to_item(this.at);
      cx.notify();
    }
  }

  close() {
    keys.begun.delete(this.overlay.id);
    if (this.errand.does === "ask" || this.errand.does === "pick") {
      // Whoever answered has let go of the key that led here.
      keys.pressed.clear();
    }
    release(this);
  }

  render() {
    this.drawn = true;
    const { errand } = this;
    if (errand.does !== "ask" && errand.does !== "pick") {
      return div();
    }
    const palette = paletteOf(theme());
    const shown =
      errand.does === "ask"
        ? questionBox(
            {
              title: errand.title,
              text: errand.text,
              answers: [
                { label: "Cancel", key: "n", main: false },
                { label: errand.yes, key: "y", main: true },
              ],
            },
            (keystroke, cx) => {
              this.key(keystroke, cx);
            },
            palette,
          )
        : pickBox(
            {
              title: errand.title,
              at: this.at,
              list: {
                rows: errand.rows.map(({ name, dir, facts }) => ({
                  id: `${dir}/${name}`,
                  name,
                  facts,
                  current: false,
                  pick: { ok: true },
                })),
                split: errand.rows.length,
                total: errand.rows.length,
              },
              input: null,
              empty: "",
            },
            (at) => {
              this.pick(at);
            },
            this.scroll,
            palette,
          );
    const frame = div()
      .id("collie-errand")
      .text_color(palette.foreground)
      .track_focus(this.focus)
      .on_key_down(({ keystroke }, cx) => {
        this.key(keystroke, cx);
        cx.stop_propagation();
      })
      .child(shown);
    return errand.does === "pick" && errand.rows.length > MOST_ROWS ? frame.h(LONG_HEIGHT) : frame;
  }
}
