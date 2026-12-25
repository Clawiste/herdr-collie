const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * How long ago something was, rounded down: "40s", "12m", "3h5m", "9d20h". Under a minute it moves in steps of ten seconds (D5).
 *
 * @param {number} ms
 */
export function ago(ms) {
  const past = Math.max(0, ms);
  if (past < MINUTE) {
    return `${String(Math.floor(past / 10_000) * 10)}s`;
  }
  if (past < HOUR) {
    return `${String(Math.floor(past / MINUTE))}m`;
  }
  return past < DAY
    ? `${String(Math.floor(past / HOUR))}h${String(Math.floor((past % HOUR) / MINUTE))}m`
    : `${String(Math.floor(past / DAY))}d${String(Math.floor((past % DAY) / HOUR))}h`;
}

/**
 * @param {number} ms  Unix milliseconds.
 * @returns {string}  The local time, as "14:02:11".
 */
export function clock(ms) {
  const at = new Date(ms);
  return [at.getHours(), at.getMinutes(), at.getSeconds()].map((part) => String(part).padStart(2, "0")).join(":");
}

/**
 * How long something took, to the second: "12s", "1m12s", "2h5m".
 *
 * @param {number} ms
 */
export function lasted(ms) {
  const past = Math.max(0, ms);
  return past >= MINUTE && past < HOUR
    ? `${String(Math.floor(past / MINUTE))}m${String(Math.floor((past % MINUTE) / 1000))}s`
    : past < MINUTE
      ? `${String(Math.floor(past / 1000))}s`
      : ago(past);
}

/**
 * How long a test took: "12ms", "1.5s".
 *
 * @param {number} ms
 */
export function took(ms) {
  return ms < 1000 ? `${String(Math.round(ms))}ms` : `${(ms / 1000).toFixed(1)}s`;
}
