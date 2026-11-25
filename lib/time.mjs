// Time helpers. All user-facing times are local; stored times are ISO strings (UTC).

const pad = (n) => String(n).padStart(2, "0");

/** "YYYY-MM-DD HH:MM" in local time. */
export function fmtLocal(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function minutesBetween(a, b) {
  return (b.getTime() - a.getTime()) / 60000;
}

/** True when the text is an absolute local time ("YYYY-MM-DD HH:MM") that never changes meaning. */
export function isAbsoluteLocal(text) {
  return /^\d{4}-\d{2}-\d{2}[ T]\d{1,2}:\d{2}$/.test(String(text).trim());
}

/**
 * Parse a time the user might type.
 *   "+90m", "+3h", "+1.5h"          relative to now
 *   "17:30", "5pm", "5:30 pm"       next occurrence of that clock time
 *   "2026-11-26 08:00"              absolute local time
 *   "2026-11-26T08:00:00Z"          ISO with zone
 */
export function parseTime(input, now = new Date()) {
  const s = String(input).trim();
  let m = /^\+(\d+(?:\.\d+)?)\s*(m|min|h|hr)$/i.exec(s);
  if (m) {
    const n = parseFloat(m[1]);
    return new Date(now.getTime() + n * (/^h/i.test(m[2]) ? 3600000 : 60000));
  }
  m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(s);
  if (m && (m[2] !== undefined || m[3])) {
    let h = Number(m[1]);
    const min = m[2] !== undefined ? Number(m[2]) : 0;
    const ap = m[3]?.toLowerCase();
    const hourOk = ap ? h >= 1 && h <= 12 : h <= 23;
    if (!hourOk || min > 59) throw new Error(`Invalid time: "${input}"`);
    if (ap === "pm" && h < 12) h += 12;
    if (ap === "am" && h === 12) h = 0;
    const d = new Date(now);
    d.setHours(h, min, 0, 0);
    if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1);
    return d;
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(s)) {
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) return d;
  }
  m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})$/.exec(s);
  if (m) {
    const [y, mo, da, h, mi] = m.slice(1).map(Number);
    const d = new Date(y, mo - 1, da, h, mi, 0, 0);
    if (d.getFullYear() === y && d.getMonth() === mo - 1 && d.getDate() === da && d.getHours() === h) return d;
  }
  throw new Error(`Invalid time: "${input}" (try "17:30", "5pm", "+3h" or "2026-11-26 08:00")`);
}
