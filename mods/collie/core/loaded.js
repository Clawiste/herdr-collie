/**
 * Something the panel asks collie for. While it is read again, and when that fails, `last` is what it was before.
 *
 * @template T
 * @typedef {{ kind: "idle" }
 *   | { kind: "loading", last: T | null }
 *   | { kind: "failed", last: T | null, error: string }
 *   | { kind: "ready", value: T }} Loaded
 */

/**
 * @template T
 * @param {Loaded<T>} loaded
 * @returns {T | null}  The newest value there is.
 */
export function valueOf(loaded) {
  return loaded.kind === "ready" ? loaded.value : loaded.kind === "idle" ? null : loaded.last;
}
