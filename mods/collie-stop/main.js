import { div, View } from "gpui-kit";
import { checking, closeOverlay, openOverlay, props } from "herdr";

// Herdr's `mod.open` gives a mod no props, and closes one that is still open. So this one only hands the key on, and is gone at once.
export default class extends View {
  /** @override */
  init() {
    if (checking()) {
      return;
    }
    /** @type {unknown} */
    const given = props();
    const { overlay } = /** @type {{ overlay: string }} */ (given);
    openOverlay({ mod: "collie", props: { does: "stop" }, kind: "window", width: 1, height: 1, frame: "none", at: { x: 0, y: 0 } });
    closeOverlay(overlay);
  }

  /** @override */
  render() {
    return div();
  }
}
