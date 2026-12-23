import { View } from "gpui-kit";
import { checking, nextCommand, settings, theme } from "herdr";
import { sharedLink } from "./flows/link.js";
import { Host } from "./host.js";
import { paletteOf } from "./ui/palette.js";
import { QUIET_CONNECTING_MS, screen } from "./ui/screen.js";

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
    // `herdr-app check` runs init for real; it must not start programs.
    if (checking()) {
      return;
    }
    cx.spawn(async () => {
      for (;;) {
        if ((await nextCommand()) === "focus") {
          focus.focus();
        }
      }
    });
    const link = sharedLink(new Host(cx).machine());
    this.link = link;
    cx.spawn(async (own) => {
      await this.firstFrame;
      const { wake, next } = wakeUp();
      let changed = next();
      const subscription = link.subscribe({ logs: [], wake });
      this.subscription = subscription;
      const { run } = subscription;
      if (run !== null) {
        cx.spawn((task) => run(new Host(task)), { owner: null });
      }
      for (;;) {
        own.notify();
        const { connection } = link;
        const quietFor = connection.kind === "connecting" ? connection.since + QUIET_CONNECTING_MS - Date.now() : 0;
        await (quietFor > 0 ? Promise.race([changed, own.sleep(quietFor)]) : changed);
        changed = next();
      }
    });
  }

  /** @override */
  close() {
    this.subscription?.end();
  }

  /** @override */
  render() {
    this.drawn();
    const { connection, known } = this.link ?? { connection: /** @type {const} */ ({ kind: "paused" }), known: null };
    const panel = screen(
      { connection, known, now: Date.now() },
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
      },
      paletteOf(theme()),
      String(settings()["font_family"]),
    );
    return this.focus === null ? panel : panel.track_focus(this.focus);
  }
}
