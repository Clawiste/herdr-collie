/**
 * A part of Herdr's layout, as far as it matters here.
 *
 * @typedef {{
 *   id?: string,
 *   type?: string,
 *   active?: string,
 *   hidden?: boolean,
 *   content?: { mod?: string, props?: { bare?: boolean } },
 *   children?: LayoutPart[],
 * }} LayoutPart
 */

/** @typedef {{ machine: string | null, folder: string }} Location  `machine`: null for this computer. */

/**
 * The folder that the focused pane is in, as Herdr's Files and Changes choose it.
 *
 * @param {readonly { active: boolean, folder: string | null, machine: string | null }[]} spaces
 * @param {{ pane: string | null, terminal: string | null, cwd: string | null } | null} focused
 * @param {readonly { pane: string, cwd: string | null }[]} panes
 * @returns {Location | null}  Null when nothing there has a folder.
 */
export function locationOf(spaces, focused, panes) {
  const space = spaces.find(({ active }) => active);
  const pane = panes.find((each) => each.pane === focused?.pane);
  const folder = [pane?.cwd, focused?.cwd, space?.folder].find((each) => each);
  if (!folder) {
    return null;
  }
  if (focused?.pane !== null) {
    return { folder, machine: space?.machine ?? null };
  }
  const [machine, ...rest] = focused.terminal?.split("/") ?? [];
  return { folder, machine: rest.length > 0 ? (machine ?? null) : null };
}

/**
 * @param {LayoutPart} part
 * @returns {LayoutPart[][]}  From `part` down to each block that holds a docked panel.
 */
function waysIn(part) {
  if (part.content?.mod === "collie" && part.content.props?.bare === true) {
    return [[part]];
  }
  return (part.children ?? []).flatMap((child) => waysIn(child).map((way) => [part, ...way]));
}

/** @param {readonly LayoutPart[]} way */
function isOpen(way) {
  return way.every((part, index) => {
    const next = way[index + 1];
    return part.hidden !== true && (part.type !== "stack" || (part.active ?? part.children?.[0]?.id) === next?.id);
  });
}

/**
 * Whether the layout has a docked panel on show: Herdr keeps one alive while its column is hidden or shows another block. One that is not
 * found counts as shown, so that a layout of an unknown shape still gets a panel that works.
 *
 * @param {LayoutPart} layout
 */
export function isDockOpen(layout) {
  const ways = waysIn(layout);
  return ways.length === 0 || ways.some(isOpen);
}

/**
 * What to hide so that the docked panel is gone from the screen: its block and all around it that shows nothing beside it.
 *
 * @param {LayoutPart} layout
 * @returns {string | null}  An id; null when the layout gives no name to it, or is nothing else.
 */
export function dockColumn(layout) {
  const ways = waysIn(layout);
  const parts = [...(ways.find(isOpen) ?? ways[0] ?? [])].reverse();
  const last = parts.findIndex((_part, index) => {
    const around = parts[index + 1];
    return around === undefined || (around.type !== "stack" && (around.children ?? []).length > 1);
  });
  return last === parts.length - 1 ? null : (parts[last]?.id ?? null);
}
