import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { ago } from "../core/age.js";
import { badge, progress, quiet, waiting, who } from "../core/sections.js";
import { secondaryButton } from "./buttons.js";
import { progressBar, toneColor } from "./drawing.js";

/**
 * What the chosen run is and does.
 *
 * @param {{ run: import("../core/protocol.js").Process, here: boolean, snapshot: import("../core/snapshot.js").Snapshot, now: number }} shown
 *   `here` is false for a run outside the panel's worktree.
 * @param {import("./buttons.js").Press} onMark
 * @param {import("./palette.js").Palette} palette
 */
export function header({ run, here, snapshot, now }, onMark, palette) {
  const line = h_flex()
    .flex_none()
    .w_full()
    .flex_wrap()
    .items_center()
    .gap(10)
    .px(14)
    .py(12)
    .border_b(1)
    .border_color(palette.border)
    .text_size(13)
    .line_height("18px")
    .text_color(palette.muted)
    .child(div().text_size(16).font_weight(650).text_color(palette.foreground).child(run.target));
  const marking = [div().flex_1(), secondaryButton("collie-mark", "\u2691 Mark", palette, onMark)];
  const folder = here ? [] : [div().text_color(palette.dim).child(run.dir)];
  // Collie drops a run from its list some time after it ended; one that is gone without an end was lost with its daemon.
  if (run.ended_at === null && !snapshot.processes.has(run.id)) {
    return line.child("not running").children(folder).children(marking);
  }
  const made = progress(run);
  const silent = quiet(run, now);
  const waits = run.ended_at === null ? waiting(run, snapshot) : null;
  const facts = [
    ...(run.scope === "build-only" ? ["build only"] : []),
    who(run),
    run.ended_at === null ? `up ${ago(now - run.since)}` : `took ${ago(run.ended_at - run.since)}`,
  ];
  return line
    .child(div().text_color(toneColor(run, palette)).child(badge(run)))
    .children(made?.share === null || made?.share === undefined ? [] : [progressBar(made.share, palette)])
    .children(made === null ? [] : [div().child(made.text)])
    .children(silent === null ? [] : [div().text_color(palette.working).child(silent)])
    .child(facts.join(" · "))
    .children(waits === null ? [] : [div().text_color(palette.working).child(waits)])
    .children(folder)
    .children(marking);
}
