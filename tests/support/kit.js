import { mock } from "bun:test";

/**
 * Stand-ins for the app's `gpui-kit` and `gpui-base`, which exist only inside
 * the app. They record what a screen builds, so a test can read the tree as
 * text: what is on screen, not pixels.
 *
 * @typedef {object} Recorded
 * @property {string} kind
 * @property {string[]} calls
 * @property {unknown[]} children
 * @property {string | null} id
 * @property {Map<string, (...args: unknown[]) => void>} handlers  By the name of the call that was given them.
 */

/** @type {WeakMap<object, Recorded>} */
const recorded = new WeakMap();

/** @param {unknown} value */
function show(value) {
  return typeof value === "function" ? "fn" : value === undefined ? "undefined" : JSON.stringify(value);
}

/**
 * @param {unknown} value
 * @returns {value is (...args: unknown[]) => void}
 */
function isBuilder(value) {
  return typeof value === "function";
}

/** @param {string} kind */
function element(kind) {
  /** @type {Recorded} */
  const record = { kind, calls: [], children: [], id: null, handlers: new Map() };
  /** @type {object} */
  const proxy = new Proxy(
    {},
    {
      get:
        (_target, name) =>
        /** @param {unknown[]} args */
        (...args) => {
          const [first, second] = args;
          if (name === "child") {
            record.children.push(first);
          } else if (name === "children" && Array.isArray(first)) {
            /** @type {unknown[]} */
            const children = first;
            record.children.push(...children);
          } else if (name === "when" && isBuilder(second)) {
            if (first === true) {
              second(proxy);
            }
          } else if (name === "hover" && isBuilder(first)) {
            const style = element("style");
            first(style);
            record.calls.push(`hover(${recorded.get(style)?.calls.join(" ") ?? ""})`);
          } else {
            if (name === "id") {
              record.id = String(first);
            }
            if (isBuilder(first)) {
              record.handlers.set(String(name), first);
            } else if (isBuilder(second)) {
              record.handlers.set(String(name), second);
            }
            if (name === "track_scroll" && first instanceof Scroll) {
              first.laidOut(record);
              record.calls.push("track_scroll(handle)");
              return proxy;
            }
            record.calls.push(args.length === 0 ? String(name) : `${String(name)}(${args.map(show).join(", ")})`);
          }
          return proxy;
        },
    },
  );
  recorded.set(proxy, record);
  return proxy;
}

/**
 * @param {unknown} tree  What a `ui/` function returned.
 * @param {string} indent
 * @returns {string}  One line per element, its children indented under it.
 */
export function drawn(tree, indent = "") {
  const record = typeof tree === "object" && tree !== null ? recorded.get(tree) : undefined;
  if (record === undefined) {
    return `${indent}${show(tree)}`;
  }
  return [`${indent}${[record.kind, ...record.calls].join(" ")}`, ...record.children.map((child) => drawn(child, `${indent}  `))].join(
    "\n",
  );
}

/** All texts of a drawing in their order, as one line: a text that wraps is drawn word by word. @param {string} drawing */
export function textIn(drawing) {
  return [...drawing.matchAll(/^\s*(".*")$/gm)].map(([, text = ""]) => String(JSON.parse(text))).join(" ");
}

/**
 * What a person or the app does to an element: the function a `ui/` function gave it.
 *
 * @param {unknown} tree
 * @param {string | null} id  Of the element; null for the outermost one.
 * @param {string} name  Such as "on_click".
 * @returns {(...args: unknown[]) => void}
 */
export function handler(tree, id, name) {
  /** @param {unknown} node @returns {Recorded | undefined} */
  const find = (node) => {
    const record = typeof node === "object" && node !== null ? recorded.get(node) : undefined;
    if (record === undefined || id === null || record.id === id) {
      return record;
    }
    for (const child of record.children) {
      const found = find(child);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  };
  const found = find(tree)?.handlers.get(name);
  if (found === undefined) {
    throw new Error(`${id ?? "The outermost element"} has no ${name}.`);
  }
  return found;
}

/** The input that has the focus: one at a time, as in the app. @type {InputStand | null} */
let typing = null;

/** An input of the kit. As in the app, only a change that the person made, or its focus, reaches its handlers. */
export class InputStand {
  /** @type {Map<string, (event: object, cx: unknown) => void>} */
  handlers = new Map();
  text = "";

  /** @param {object} options */
  constructor(options) {
    Object.assign(this, options);
  }
  /** @param {string} event @param {(event: object, cx: unknown) => void} handler */
  on(event, handler) {
    this.handlers.set(event, handler);
  }
  value() {
    return this.text;
  }
  get focused() {
    return typing === this;
  }
  focus() {
    if (!this.focused) {
      InputStand.leave();
      InputStand.enter(this);
    }
  }
  /** @param {InputStand} input */
  static enter(input) {
    typing = input;
    input.tell("focus");
  }
  /** What the focus of anything else does. */
  static leave() {
    const left = typing;
    typing = null;
    left?.tell("blur");
  }
  /** The context of the panel it is in; its test sets it. @type {unknown} */
  cx = null;
  /** @param {string} event */
  tell(event) {
    this.handlers.get(event)?.({}, this.cx);
  }
  /** @param {string} text  What the mod puts in it. */
  set_value(text) {
    this.text = text;
  }
  /** @param {string} text  What the mod types at the cursor, which is at the end here. */
  replace(text) {
    this.type(this.text + text);
  }
  release() {
    return true;
  }
  /** @param {string} text  What the person leaves in it. */
  type(text) {
    this.text = text;
    this.tell("change");
  }
}

/**
 * A scroll handle: as in the app, a scroll that was asked for happens when the list is laid out next, and moves the list only as far as
 * it must to show the whole row.
 */
export class Scroll {
  y = 0;
  height = 0;
  content = 0;
  /** @type {number | "bottom" | null} */
  wanted = null;
  offset() {
    return { x: 0, y: this.y };
  }
  viewport_size() {
    return { width: 0, height: this.height };
  }
  content_size() {
    return { width: 0, height: this.content };
  }
  /** @param {number} index */
  scroll_to_item(index) {
    this.wanted = index;
  }
  scroll_to_bottom() {
    this.wanted = "bottom";
  }
  /** @param {Recorded} list  The element that has this handle. */
  laidOut({ kind, calls }) {
    const [, count, each, list] = /^v_virtual_list\((?:(\d+) x (\d+)|\[(.*)\])\)$/.exec(kind) ?? [];
    const own = calls.flatMap((call) => /^h\((\d+)\)$/.exec(call)?.[1] ?? []).at(-1);
    this.height = own === undefined ? this.height : Number(own);
    // The mod builds an empty list too, but does not put it on screen.
    if ((count === undefined && list === undefined) || list === "" || this.height === 0) {
      return;
    }
    const heights = list === undefined ? Array.from({ length: Number(count) }, () => Number(each)) : list.split(" ").map(Number);
    /** @param {number} row */
    const above = (row) => heights.slice(0, row).reduce((sum, height) => sum + height, 0);
    this.content = above(heights.length);
    const end = Math.max(0, this.content - this.height);
    this.y = Math.min(end, this.y);
    if (this.wanted === "bottom") {
      this.y = end;
    } else if (this.wanted !== null) {
      this.y = Math.min(above(this.wanted), Math.max(this.y, above(this.wanted + 1) - this.height));
    }
    this.wanted = null;
  }
}

await mock.module("gpui-kit", () => ({
  View: Object,
  div: () => element("div"),
  /** @param {string} path */
  svg: (path) => element(`svg(${path})`),
}));

await mock.module("gpui-base", () => ({
  h_flex: () => element("h_flex"),
  v_flex: () => element("v_flex"),
  /** @type {{ new: (state: unknown) => object }} */
  Input: { new: (state) => element(`Input(${show(state)})`) },
  /** @type {{ new: (id: string) => object }} */
  Checkbox: { new: (id) => element(`Checkbox(${id})`) },
  /** @type {{ new: (options: object) => object }} */
  InputState: {
    new: (options) => new InputStand(options),
  },
  ScrollHandle: { new: () => new Scroll() },
  VirtualListScrollHandle: { new: () => new Scroll() },
  /**
   * Every row is built, whatever is in view.
   *
   * @param {string} id
   * @param {number} count
   * @param {number | number[]} height
   * @param {(index: number) => string} key
   * @param {(range: { start: number, end: number }) => unknown[]} rows
   */
  v_virtual_list: (id, count, height, key, rows) => {
    const keys = new Set(Array.from({ length: count }, (_, index) => key(index)));
    if (keys.size !== count) {
      throw new Error("Two rows of a v_virtual_list have one key.");
    }
    const list = /** @type {{ id: (id: string) => { children: (rows: unknown[]) => object } }} */ (
      element(`v_virtual_list(${typeof height === "number" ? `${String(count)} x ${String(height)}` : `[${height.join(" ")}]`})`)
    );
    return list.id(id).children(rows({ start: 0, end: count }));
  },
  /** @type {{ vertical: (id: string) => object }} */
  Scrollbar: { vertical: (id) => element(`Scrollbar(${id})`) },
  /** @type {{ markdown: (id: string, markdown: string) => object }} */
  TextView: { markdown: (id, markdown) => element(`TextView.markdown(${id}, ${show(markdown)})`) },
}));
