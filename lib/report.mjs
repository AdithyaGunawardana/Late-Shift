// A report that is always current. Every status change refreshes a draft from the run data, with no model involved,
// so a run that is cut off (usage limit, closed session, crash) still leaves something useful. The manager replaces
// the draft with the final report at wrap-up.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { writeFileAtomic } from "./fsutil.mjs";
import { fmtLocal } from "./time.mjs";
import { reportPath } from "./runs.mjs";

export const DRAFT_MARKER = "<!-- late-shift:draft -->";
const RAW_HEADING = "## Blockers (raw entries)";

function git(root, args) {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  return r.status === 0 ? (r.stdout ?? "").trim() : null;
}

/** The profile's integration branch, else the first of development, main, master that exists. */
export function integrationBranch(root) {
  const profile = join(root, ".claude", "late-shift.md");
  if (existsSync(profile)) {
    const m = /^[-*]\s*Integration branch:\s*`?([^\s`(]+)/im.exec(readFileSync(profile, "utf8"));
    if (m) return m[1];
  }
  return ["development", "main", "master"].find((b) => git(root, ["rev-parse", "--verify", "-q", `refs/heads/${b}`]) !== null) ?? null;
}

/**
 * Local branches with commits that are not in the integration branch, were touched since `since`, and are not on the
 * remote (or are ahead of it). These are the ones the user still has to publish.
 */
export function unpublishedBranches(root, since) {
  const integration = integrationBranch(root);
  if (!integration || git(root, ["rev-parse", "--is-inside-work-tree"]) !== "true") return [];
  const unmerged = new Set((git(root, ["branch", "--no-merged", integration, "--format=%(refname:short)"]) ?? "").split("\n").filter(Boolean));
  const rows = (git(root, ["for-each-ref", "--format=%(refname:short)|%(upstream:short)|%(upstream:track)|%(committerdate:unix)", "refs/heads"]) ?? "").split("\n").filter(Boolean);
  const sinceSec = Math.floor(since.getTime() / 1000) - 60;
  const out = [];
  for (const row of rows) {
    const [name, upstream, track, tip] = row.split("|");
    if (!unmerged.has(name) || [integration, "main", "master"].includes(name)) continue;
    if (Number(tip) < sinceSec) continue;
    if (upstream && !/ahead|gone/.test(track)) continue; // already on the remote
    out.push({ name, tip: Number(tip) });
  }
  return out.sort((a, b) => a.tip - b.tip);
}

const cell = (s, n = 160) => String(s ?? "").replace(/\s+/g, " ").replace(/\|/g, "/").slice(0, n);

export function buildDraft({ run, state, agenda, control, now, usageNow, branches, rawEntries }) {
  const tasks = agenda?.tasks ?? [];
  const row = (t) => ({ ...t, ...(state.tasks[t.id] ?? {}) });
  const all = tasks.map(row);
  const counts = {};
  for (const t of all) counts[t.status] = (counts[t.status] ?? 0) + 1;
  const done = all.filter((t) => t.status === "done");
  const blocked = all.filter((t) => t.status === "blocked");
  const interrupted = all.filter((t) => t.status === "paused-limit" || t.status === "in-progress");
  const open = all.filter((t) => ["queued", "partial"].includes(t.status));
  const usage = state.usage_start && usageNow ? `${state.usage_start.pct}% to ${usageNow.pct}% of the 5h window` : usageNow ? `${usageNow.pct}% of the 5h window now` : "not recorded";
  const lines = [
    `# Late-Shift report: ${run.id}`,
    DRAFT_MARKER,
    "",
    `> **Draft.** Written automatically from the run data at ${fmtLocal(now)}. ${state.ended ? "The run was ended." : "The run has not been wrapped up, so this is not the final report; if you are reading this the next morning, the run was most likely cut off (usage limit, closed session or a crash)."}`,
    "",
    "## Summary",
    `- Started ${fmtLocal(new Date(state.started))}; mode ${agenda?.mode ?? "?"}; deadline ${control.deadline ?? "none"}; plan v${state.plan_count}`,
    `- Tasks: ${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(", ") || "none"}`,
    `- Usage: ${usage}`,
    "",
    "## Needs you",
  ];
  const needs = [];
  for (const t of blocked) needs.push(`- **${t.id} blocked:** ${cell(t.title, 80)} (${cell(t.note, 240)})`);
  for (const t of interrupted) needs.push(`- **${t.id} interrupted:** ${cell(t.title, 80)}. It resumes first when the run continues (${cell(t.note, 160)})`);
  lines.push(...(needs.length ? needs : ["- Nothing recorded."]));
  if (branches.length > 0) {
    lines.push("", "## Branches not pushed", "These hold finished work that exists only on this computer. To publish them:", "", "```", ...branches.map((b) => `git push -u origin ${b.name}`), "```");
  }
  lines.push("", `## Tasks (${done.length} done of ${tasks.length}; ${open.length} still waiting)`, "| Task | Status | Title | Note |", "|---|---|---|---|");
  for (const t of all) lines.push(`| ${t.id} | ${t.status} | ${cell(t.title, 70)} | ${cell(t.note, 140)} |`);
  if (rawEntries) lines.push("", RAW_HEADING, rawEntries.trim());
  lines.push("", `Follow-up tasks proposed by the agents: \`${join(".late-shift", "runs", run.id, "proposed.md")}\``, "");
  return lines.join("\n");
}

/**
 * Refresh the draft report. Returns what happened:
 * "written" | "kept-final" (a finished report for this run exists) | "kept-other" (another run's report).
 */
export function refreshDraftReport({ root, run, state, agenda, control, now, usageNow }) {
  const file = reportPath(root);
  let rawEntries = "";
  if (existsSync(file)) {
    const text = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
    const header = /^# Late-Shift report: ([\w-]+)/m.exec(text)?.[1];
    if (header && header !== run.id) return "kept-other";
    if (header && !text.includes(DRAFT_MARKER)) return "kept-final";
    rawEntries = /## Blockers \(raw entries\)\n([\s\S]*?)(?=\n## |\s*$)/.exec(text)?.[1] ?? (header ? "" : text);
  }
  const branches = unpublishedBranches(root, new Date(state.started));
  writeFileAtomic(file, buildDraft({ run, state, agenda, control, now, usageNow, branches, rawEntries }));
  return "written";
}
