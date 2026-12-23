/** Every colour of the app's theme, each written as its own name. */
export const THEME = /** @type {Record<string, string>} */ (new Proxy({}, { get: (_target, name) => `#${String(name)}` }));
