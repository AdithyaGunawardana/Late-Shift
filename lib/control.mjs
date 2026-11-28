// .late-shift/control.md: the live settings the user (or the session) can edit during a run.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { fmtLocal, isAbsoluteLocal, parseTime } from "./time.mjs";
import { writeFileAtomic } from "./fsutil.mjs";

export const CONTROL_DEFAULTS = {
  deadline: null,
  "limit-policy": "stop-before-limit",
  "discovered-tasks": "propose",
  "fit-priority": "user-order",
  notify: "yes",
  stop: "no",
  "limit-margin": 5,
};

const ENUMS = {
  "limit-policy": ["stop-before-limit", "pause-resume", "stop-on-limit"],
  "discovered-tasks": ["propose", "add"],
  "fit-priority": ["user-order", "max-done"],
  notify: ["yes", "no"],
  stop: ["no", "now"],
};

/** Parse control.md text. Unknown keys and bad values are reported in `errors`, defaults are kept. */
export function parseControl(text) {
  const values = { ...CONTROL_DEFAULTS };
  const errors = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/(^|\s)#.*$/, "").trim();
    if (!line) continue;
    const m = /^([a-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) {
      errors.push(`Cannot read line: "${raw.trim()}"`);
      continue;
    }
    const [, key, val] = m;
    if (!(key in CONTROL_DEFAULTS)) {
      errors.push(`Unknown key: ${key}`);
    } else if (key === "deadline") {
      if (/^(none|null|-)?$/i.test(val)) values.deadline = null;
      else {
        try {
          parseTime(val);
          values.deadline = val;
        } catch (e) {
          errors.push(`deadline: ${e.message}`);
        }
      }
    } else if (key === "limit-margin") {
      const n = Number(val);
      if (Number.isFinite(n) && n >= 0 && n < 50) values[key] = n;
      else errors.push(`limit-margin must be a number from 0 to 49, got "${val}"`);
    } else if (!ENUMS[key].includes(val)) {
      errors.push(`${key} must be one of ${ENUMS[key].join(" | ")}, got "${val}"`);
    } else {
      values[key] = val;
    }
  }
  return { values, errors };
}

export function serializeControl(v) {
  const row = (k, val, note) => `${`${k}: ${val}`.padEnd(38)}# ${note}`;
  return [
    "# Late-Shift live settings. Edit and save; the next heartbeat picks changes up.",
    row("deadline", v.deadline ?? "none", 'absolute local time, or "none"'),
    row("limit-policy", v["limit-policy"], ENUMS["limit-policy"].join(" | ")),
    row("discovered-tasks", v["discovered-tasks"], "propose (report only) | add (run them)"),
    row("fit-priority", v["fit-priority"], "user-order | max-done"),
    row("notify", v.notify, "push notification on early stop / wrap-up"),
    row("stop", v.stop, '"now" starts a graceful wrap-up'),
    row("limit-margin", v["limit-margin"], "% of the 5h window kept as a safety margin"),
    "",
  ].join("\n");
}

/**
 * Read control.md (defaults if missing). A relative deadline typed by hand ("08:00", "+3h") is rewritten as an
 * absolute time once, so it cannot drift to the next day after it passes.
 */
export function loadControl(path, now = new Date()) {
  if (!existsSync(path)) return { values: { ...CONTROL_DEFAULTS }, errors: [] };
  const { values, errors } = parseControl(readFileSync(path, "utf8"));
  if (values.deadline && !isAbsoluteLocal(values.deadline)) {
    values.deadline = fmtLocal(parseTime(values.deadline, now));
    saveControl(path, values);
  }
  return { values, errors };
}

export function saveControl(path, values) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileAtomic(path, serializeControl(values));
}

export function updateControl(path, patch, now = new Date()) {
  const { values } = loadControl(path, now);
  const next = { ...values, ...patch };
  saveControl(path, next);
  return next;
}
