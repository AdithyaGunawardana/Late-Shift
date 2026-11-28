// Where things live on disk. See docs/design.md section 9.
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { fmtLocal } from "./time.mjs";
import { readJson, writeJson } from "./fsutil.mjs";
import { newState, syncState } from "./engine.mjs";

const pad = (n) => String(n).padStart(2, "0");

export function projectPaths(root) {
  const base = join(root, ".late-shift");
  return {
    base,
    control: join(base, "control.md"),
    settings: join(base, "settings.json"),
    usage: join(base, "usage.json"),
    history: join(base, "usage-history.jsonl"),
    runs: join(base, "runs"),
  };
}

/** The one report the user reads. */
export const reportPath = (root) => join(root, "LATE_SHIFT_REPORT.md");

/**
 * Move a report left over from an earlier run into that run's folder, so this run writes to the usual place.
 * Returns the new location, or null when there was nothing to move.
 */
export function archiveReport(root, currentRunId) {
  const file = reportPath(root);
  if (!existsSync(file)) return null;
  const owner = /^# Late-Shift report: ([\w-]+)/m.exec(readFileSync(file, "utf8"))?.[1];
  if (owner === currentRunId) return null;
  const { base, runs } = projectPaths(root);
  const dir = owner && existsSync(join(runs, owner)) ? join(runs, owner) : base;
  let target = join(dir, "report.md");
  for (let n = 2; existsSync(target); n++) target = join(dir, `report-${n}.md`);
  renameSync(file, target);
  return target;
}

export function runPaths(dir) {
  return {
    dir,
    agenda: join(dir, "agenda.json"),
    state: join(dir, "state.json"),
    log: join(dir, "log.md"),
    proposed: join(dir, "proposed.md"),
    briefs: join(dir, "briefs"),
    results: join(dir, "results"),
    scratch: join(dir, "scratch"),
  };
}

export function createRun(root, now) {
  const p = projectPaths(root);
  const id = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const rp = runPaths(join(p.runs, id));
  for (const d of [rp.briefs, rp.results, rp.scratch]) mkdirSync(d, { recursive: true });
  writeJson(rp.state, newState(id, now));
  appendLog(rp, now, "RUN START");
  return { id, ...rp };
}

/** The newest run folder, or null. */
export function latestRun(root) {
  const { runs } = projectPaths(root);
  if (!existsSync(runs)) return null;
  const ids = readdirSync(runs, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  const id = ids.at(-1);
  return id ? { id, ...runPaths(join(runs, id)) } : null;
}

export function loadRun(root) {
  const run = latestRun(root);
  if (!run) throw new Error('No run found. Start one with "late-shift start".');
  const agenda = readJson(run.agenda, null);
  const state = readJson(run.state);
  if (agenda) syncState(state, agenda);
  return { run, agenda, state };
}

export const saveState = (run, state) => writeJson(run.state, state);

export function appendLog(run, now, message) {
  appendFileSync(run.log, `${fmtLocal(now)} ${message}\n`);
}

/** Usage samples written by statusline/usage-tap.mjs. */
export function loadUsageSamples(root) {
  const p = projectPaths(root);
  const samples = [];
  if (existsSync(p.history)) {
    for (const line of readFileSync(p.history, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        samples.push(JSON.parse(line));
      } catch {
        /* skip a torn line */
      }
    }
  }
  if (samples.length === 0) {
    const u = readJson(p.usage, null);
    if (u?.five_hour?.used_percentage != null) samples.push({ at: u.at, pct: u.five_hour.used_percentage, resets_at: u.five_hour.resets_at });
  }
  return samples;
}
