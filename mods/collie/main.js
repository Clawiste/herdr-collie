import { View } from "gpui-kit";
import { checking, nextCommand, theme } from "herdr";
import { startDaemon } from "./flows/link.js";
import { Host } from "./host.js";
import { paletteOf } from "./ui/palette.js";
import { connecting } from "./ui/states.js";

/** @type {Set<string | null>}  Machines whose daemon was asked to start. Herdr loads a module once per window, so all panels share it. */
const asked = new Set();

export default class Collie extends View {
  host = new Host();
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
    const machine = this.host.machine();
    cx.spawn(async () => {
      await this.firstFrame;
      if (!asked.has(machine)) {
        asked.add(machine);
        await startDaemon(this.host, machine);
      }
    });
  }

  /** @override */
  render() {
    this.drawn();
    const panel = connecting(paletteOf(theme()));
    return this.focus === null ? panel : panel.track_focus(this.focus);
  }
}
