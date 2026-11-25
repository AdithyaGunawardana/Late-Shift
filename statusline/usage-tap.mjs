#!/usr/bin/env node
// Late-Shift status-line tap (prototype).
// Claude Code pipes session JSON on stdin each time the status line refreshes.
// This writes the rate-limit windows to <project>/.late-shift/usage.json and, while
// <project>/.late-shift/tap-log exists, appends every sample to usage-log.jsonl.
// It then prints a one-line status. Zero dependencies.
import { mkdirSync, writeFileSync, appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// usage-history.jsonl feeds `late-shift forecast`. A line is added when the percentage or the reset time changes,
// or at least every 5 minutes; the file is trimmed to its newest 500 lines when it passes 1000.
function recordHistory(dir, sample) {
  const fh = sample.five_hour;
  if (fh?.used_percentage == null) return;
  const file = join(dir, "usage-history.jsonl");
  const entry = { at: sample.at, pct: fh.used_percentage, resets_at: fh.resets_at ?? null };
  let lines = [];
  try {
    lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
  } catch { /* first sample */ }
  let last = null;
  try {
    last = JSON.parse(lines.at(-1));
  } catch { /* none or torn */ }
  if (last && last.pct === entry.pct && last.resets_at === entry.resets_at && entry.at - last.at < 300) return;
  if (lines.length > 1000) writeFileSync(file, `${lines.slice(-500).join("\n")}\n`);
  appendFileSync(file, `${JSON.stringify(entry)}\n`);
}

let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => (raw += c));
process.stdin.on("end", () => {
  let d = {};
  try { d = JSON.parse(raw); } catch { /* keep going with an empty object */ }
  const projectDir = d.workspace?.project_dir || d.cwd || process.cwd();
  const rl = d.rate_limits || {};
  const sample = {
    at: Math.floor(Date.now() / 1000),
    session_id: d.session_id ?? null,
    five_hour: rl.five_hour ?? null,
    seven_day: rl.seven_day ?? null,
    cost_usd: d.cost?.total_cost_usd ?? null,
  };
  try {
    const dir = join(projectDir, ".late-shift");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "usage.json"), JSON.stringify(sample, null, 2));
    recordHistory(dir, sample);
    if (existsSync(join(dir, "tap-log"))) {
      appendFileSync(join(dir, "usage-log.jsonl"), JSON.stringify({ ...sample, keys: Object.keys(d) }) + "\n");
    }
  } catch { /* never break the status line */ }

  const fh = rl.five_hour;
  const pct = fh?.used_percentage != null ? `${Math.round(fh.used_percentage)}%` : "n/a";
  const reset = fh?.resets_at ? new Date(fh.resets_at * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "-";
  process.stdout.write(`${d.model?.display_name ?? ""} | 5h: ${pct} (resets ${reset})`);
});
