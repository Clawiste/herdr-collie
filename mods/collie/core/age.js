/**
 * @param {number} ms  Unix milliseconds.
 * @returns {string}  The local time, as "14:02:11".
 */
export function clock(ms) {
  const at = new Date(ms);
  return [at.getHours(), at.getMinutes(), at.getSeconds()].map((part) => String(part).padStart(2, "0")).join(":");
}
