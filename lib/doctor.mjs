// Facts about the environment that decide whether an unattended run can do what the user asked. Pure reads.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { loadUsageSamples } from "./runs.mjs";

const FRESH_MIN = 10;

function readSetting(file, key) {
  try {
    const value = JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, ""))[key];
    return value === undefined ? undefined : value;
  } catch {
    return undefined;
  }
}

/** Each check: { id, status: "ok" | "warn" | "info", message }. */
export function doctor({ root, now, env = process.env, home = env.LATE_SHIFT_HOME ?? homedir() }) {
  const checks = [];
  const add = (id, status, message) => checks.push({ id, status, message });

  const last = loadUsageSamples(root).at(-1);
  const ageMin = last ? Math.round((now.getTime() - last.at * 1000) / 60000) : null;
  if (ageMin !== null && ageMin <= FRESH_MIN) {
    add("usage-data", "ok", `usage samples are coming in (newest ${ageMin} min old: ${last.pct}% of the 5h window used)`);
  } else {
    add(
      "usage-data",
      "warn",
      `no recent usage data${ageMin !== null ? ` (newest sample ${ageMin} min old)` : ""}. The status-line script is not running, so the run cannot see the 5-hour limit coming, cannot plan an early stop or a pause, and will simply run into it. The VS Code extension never runs status-line scripts; the terminal CLI does.`,
    );
  }

  const entry = env.CLAUDE_CODE_ENTRYPOINT ?? "";
  add("entrypoint", /vscode/i.test(entry) ? "warn" : "info", entry ? `running from "${entry}"${/vscode/i.test(entry) ? ": status-line scripts do not run here" : ""}` : "how Claude Code was started is unknown");

  const files = [join(home, ".claude", "settings.json"), join(root, ".claude", "settings.json"), join(root, ".claude", "settings.local.json")];
  let auto;
  for (const f of files) {
    const v = existsSync(f) ? readSetting(f, "autoContinueAtUsageLimit") : undefined;
    if (v !== undefined) auto = v;
  }
  if (auto === true) add("auto-continue", "ok", "Claude Code will wait for the usage limit to reset and continue by itself (autoContinueAtUsageLimit is on)");
  else add("auto-continue", "warn", `Claude Code will NOT continue by itself after a usage limit (autoContinueAtUsageLimit is ${auto === false ? "off" : "not set"}). Without it, "pause and resume" depends on the heartbeat alone.`);

  add("profile", existsSync(join(root, ".claude", "late-shift.md")) ? "ok" : "info", existsSync(join(root, ".claude", "late-shift.md")) ? "project profile found" : "no project profile yet (the kickoff will create one)");
  add("git", existsSync(join(root, ".git")) ? "ok" : "info", existsSync(join(root, ".git")) ? "git repository" : "not a git repository");

  const usageOk = checks.find((c) => c.id === "usage-data").status === "ok";
  return {
    checks,
    usage_data: usageOk,
    auto_continue: auto === true,
    // "stop-before-limit" needs data; "pause-resume" needs something to wake the session after the reset.
    notes: [
      usageOk ? null : "Stopping before the limit is not possible without usage data; the realistic choices are pause-and-resume or stop-on-limit.",
      auto === true ? null : 'Pause-and-resume is best effort: it relies on the session staying open and the heartbeat firing after the reset. It has not been proven; say so to the user.',
    ].filter(Boolean),
  };
}

export const formatDoctor = (d) => [...d.checks.map((c) => `${c.status.toUpperCase().padEnd(4)} ${c.id}: ${c.message}`), ...d.notes.map((n) => `NOTE ${n}`)].join("\n");
