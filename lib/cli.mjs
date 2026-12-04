// Command-line interface. Each command prints a short, machine-friendly result; --json gives full detail.
import { existsSync, renameSync } from "node:fs";
import { join, resolve } from "node:path";
import { loadControl, parseControl, updateControl, saveControl, CONTROL_DEFAULTS } from "./control.mjs";
import { readJson, writeJson } from "./fsutil.mjs";
import { verifyBranch } from "./verify.mjs";
import { applyMark, applyReplanDone, computeNext, effectiveDeadline, recoverInterrupted, STATUSES, validateAgenda } from "./engine.mjs";
import { doctor, formatDoctor } from "./doctor.mjs";
import { refreshDraftReport } from "./report.mjs";
import { forecast as runForecast } from "./forecast.mjs";
import { appendLog, archiveReport, reportPath, createRun, loadRun, loadUsageSamples, projectPaths, saveState } from "./runs.mjs";
import { fmtLocal, minutesBetween, parseTime } from "./time.mjs";

const SETTING_KEYS = ["limit-policy", "discovered-tasks", "fit-priority", "notify", "limit-margin"];

const HELP = `late-shift: clock, queue and usage-limit helper for unattended runs

  settings [--json]                         show the settings the user confirmed last time (NONE on a first run)
  confirm                                   the user confirmed the start: remember this run's settings
  start [--deadline T] [--limit-policy P]   create a run folder; settings come from the last confirmed run
  doctor [--json]                           check the environment: usage data, usage-limit resume, profile, git
  next [--json]                             what to do now: NEXT | WAIT | PAUSE | REPLAN | STALLED | WRAPUP
  recover [--failure]                       put tasks cut off mid-work (no manager running) back in the queue
  mark <id> <status> [--note TEXT]          set a task status (${STATUSES.join(", ")})
  replan-done                               the strategist wrote a new agenda: accept it
  status [--json]                           run summary
  validate                                  check agenda.json
  verify <branch> --cmd C [--base B] [--link D1,D2]
                                            run the verify command on a branch in a temporary worktree
                                            (node_modules is linked in; --link adds more folders)
  report [--force]                          refresh the draft report from the run data (the manager writes the final one)
  forecast [--json]                         usage-limit forecast from the status-line samples
  deadline <T>                              change the deadline ("17:30", "5pm", "+2h", "2026-11-26 08:00", "none")
  set <key> <value>                         change a control setting (limit-policy, discovered-tasks, fit-priority, notify, limit-margin)
  stop                                      ask the run to wrap up gracefully
  log <message>                             append a line to the run log
  end                                       mark the run finished

Global flags: --root DIR (project, default: cwd)   --now ISO (testing)
`;

function parseArgs(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else flags[key] = true;
    } else pos.push(a);
  }
  return { pos, flags };
}

const fail = (msg) => {
  throw Object.assign(new Error(msg), { usage: true });
};

export function main(argv, io = { out: (s) => process.stdout.write(`${s}\n`) }) {
  const { pos, flags } = parseArgs(argv);
  const [cmd, ...args] = pos;
  if (!cmd || cmd === "help" || flags.help) return io.out(HELP);
  const root = resolve(typeof flags.root === "string" ? flags.root : process.cwd());
  const now = typeof flags.now === "string" ? new Date(flags.now) : new Date();
  if (Number.isNaN(now.getTime())) fail(`Invalid --now: ${flags.now}`);
  const p = projectPaths(root);
  const json = Boolean(flags.json);
  const emit = (text, data) => io.out(json ? JSON.stringify(data, null, 2) : text);

  switch (cmd) {
    case "settings": {
      const saved = readJson(p.settings, null);
      if (!saved) return emit("NONE: no confirmed settings yet (first run in this project)", { saved: null });
      const line = SETTING_KEYS.map((k) => `${k}=${saved.values[k]}`).join(" | ");
      return emit(`SAVED (confirmed ${fmtLocal(new Date(saved.confirmed_at))}): ${line}`, { saved: saved.values, confirmed_at: saved.confirmed_at });
    }

    case "confirm": {
      const { run } = loadRun(root); // there must be a run to confirm
      const { values } = loadControl(p.control, now);
      const kept = Object.fromEntries(SETTING_KEYS.map((k) => [k, values[k]]));
      writeJson(p.settings, { confirmed_at: now.toISOString(), values: kept });
      logIfRun(root, now, `CONFIRMED ${SETTING_KEYS.map((k) => `${k}=${kept[k]}`).join(" ")}`);
      // Only now, when the run really starts: a cancelled kickoff leaves the last report where the user expects it.
      const archived = archiveReport(root, run.id);
      if (archived) logIfRun(root, now, `ARCHIVED previous report to ${archived}`);
      refreshReport(root, now);
      const note = archived ? ` | previous report moved to ${archived}` : "";
      return emit(`settings remembered for the next run${note}`, { saved: kept, archived });
    }

    case "start": {
      const patch = {};
      if (flags.deadline) patch.deadline = fmtLocal(parseTime(String(flags.deadline), now));
      if (flags["limit-policy"]) patch["limit-policy"] = String(flags["limit-policy"]);
      // Settings come from the last confirmed run. A deadline never carries over from an earlier run.
      const saved = readJson(p.settings, null)?.values ?? {};
      const merged = { ...CONTROL_DEFAULTS, ...saved, deadline: null, ...patch, stop: "no" };
      saveControl(p.control, merged);
      const { errors } = loadControl(p.control, now);
      if (errors.length) fail(errors.join("; "));
      const run = createRun(root, now);
      const usage = loadUsageSamples(root).at(-1);
      if (usage) {
        const state = readJson(run.state);
        state.usage_start = { pct: usage.pct, resets_at: usage.resets_at };
        writeJson(run.state, state);
      }
      return emit(`RUN ${run.id} | dir: ${run.dir} | deadline: ${merged.deadline ?? "none"} | policy: ${merged["limit-policy"]}`, { run_id: run.id, dir: run.dir, control: merged });
    }

    case "next": {
      const { run, agenda, state } = loadRun(root);
      const { values: control, errors } = loadControl(p.control, now);
      if (errors.length) fail(`control.md: ${errors.join("; ")}`);
      const fc = usageForecast(root, control, agenda, now);
      const r = computeNext({ agenda, state, control, now, forecast: fc });
      saveState(run, state); // syncState may have added rows
      appendLog(run, now, `NEXT-CHECK ${r.action}${r.task ? ` ${r.task.id}` : ""}${r.reason ? ` (${r.reason})` : ""}`);
      // Local clock times for briefs, so no agent has to convert from UTC.
      const local = { now_local: fmtLocal(now), deadline_local: r.deadline ? fmtLocal(new Date(r.deadline)) : null };
      if (r.action === "NEXT") {
        const stop = new Date(now.getTime() + r.timebox_min * 60000);
        const dl = r.deadline ? new Date(r.deadline) : null;
        local.hard_stop_local = fmtLocal(dl && dl < stop ? dl : stop);
      }
      if (json) return io.out(JSON.stringify({ ...r, ...local, forecast: fc }, null, 2));
      return io.out(formatNext(r, run));
    }

    case "mark": {
      const [id, status] = args;
      if (!id || !status) fail("usage: mark <id> <status> [--note TEXT]");
      const { run, agenda, state } = loadRun(root);
      if (!agenda) fail("no agenda.json in the run folder");
      const line = applyMark(state, agenda, id, status, now, typeof flags.note === "string" ? flags.note : "");
      saveState(run, state);
      appendLog(run, now, `MARK ${line}`);
      refreshReport(root, now);
      const tail = state.replan.needed ? ` | REPLAN NEEDED: ${state.replan.reason}` : "";
      return emit(`${line}${tail}`, { task: id, status, replan: state.replan });
    }

    case "replan-done": {
      const { run, agenda, state } = loadRun(root);
      if (!agenda) fail("no agenda.json in the run folder");
      const errs = validateAgenda(agenda);
      if (errs.length) fail(`agenda.json is invalid:\n- ${errs.join("\n- ")}`);
      const line = applyReplanDone(state, agenda, now);
      saveState(run, state);
      appendLog(run, now, `REPLAN-DONE ${line}`);
      return emit(line, { plan_count: state.plan_count });
    }

    case "validate": {
      const { agenda } = loadRun(root);
      if (!agenda) fail("no agenda.json in the run folder");
      const errs = validateAgenda(agenda);
      if (errs.length) fail(`agenda.json is invalid:\n- ${errs.join("\n- ")}`);
      return emit(`OK: ${agenda.tasks.length} tasks`, { ok: true, tasks: agenda.tasks.length });
    }

    case "status": {
      const { run, agenda, state } = loadRun(root);
      const { values: control } = loadControl(p.control, now);
      const counts = {};
      for (const t of Object.values(state.tasks)) counts[t.status] = (counts[t.status] ?? 0) + 1;
      const dl = agenda ? effectiveDeadline(agenda, control, now) : control.deadline ? parseTime(control.deadline, now) : null;
      const data = {
        run_id: run.id,
        now: fmtLocal(now),
        started: fmtLocal(new Date(state.started)),
        mode: agenda?.mode ?? null,
        deadline: dl ? fmtLocal(dl) : null,
        minutes_left: dl ? Math.round(minutesBetween(now, dl)) : null,
        plan: state.plan_count,
        replan: state.replan,
        counts,
        stop: control.stop,
        notify: control.notify,
        report_path: reportPath(root),
        heartbeat_minutes: heartbeatMinutes(dl ? minutesBetween(now, dl) : null),
        usage_start: state.usage_start ?? null,
        usage_now: loadUsageSamples(root).at(-1) ?? null,
        tasks: agenda ? agenda.tasks.map((t) => ({ id: t.id, title: t.title, model: t.model, est_min: t.est_min, ...pick(state.tasks[t.id]) })) : [],
      };
      if (json) return io.out(JSON.stringify(data, null, 2));
      const lines = [
        `RUN ${data.run_id} | now ${data.now} | deadline ${data.deadline ?? "none"}${data.minutes_left !== null ? ` (${data.minutes_left} min left)` : ""} | plan v${data.plan}${data.replan.needed ? ` | REPLAN: ${data.replan.reason}` : ""}`,
        `counts: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(", ") || "no tasks"}`,
        ...data.tasks.map((t) => `  ${t.id.padEnd(8)} ${t.status.padEnd(12)} ${String(t.est_min).padStart(3)}m ${t.model.padEnd(7)} ${t.title}`),
      ];
      return io.out(lines.join("\n"));
    }

    case "forecast": {
      const { values: control } = loadControl(p.control, now);
      let agenda = null;
      try {
        agenda = loadRun(root).agenda;
      } catch {
        /* a forecast works without a run */
      }
      const fc = usageForecast(root, control, agenda, now, true);
      return emit(formatForecast(fc), fc);
    }

    case "verify": {
      const [branch] = args;
      if (!branch || typeof flags.cmd !== "string") fail('usage: verify <branch> --cmd "npm test" [--base development]');
      const links = typeof flags.link === "string" ? flags.link.split(",").map((s) => s.trim()).filter(Boolean) : [];
      const r = verifyBranch({ root, branch, cmd: flags.cmd, base: typeof flags.base === "string" ? flags.base : null, links });
      logIfRun(root, now, `VERIFY ${branch} -> ${r.result}`);
      const tail = r.result === "pass" ? "" : `
--- last output ---
${r.output}`;
      return emit(`VERIFY: ${r.result} | ${branch} | ${r.reason}${tail}`, r);
    }

    case "doctor": {
      const d = doctor({ root, now });
      return emit(formatDoctor(d), d);
    }

    case "recover": {
      const { run, agenda, state } = loadRun(root);
      if (!agenda) fail("no agenda.json in the run folder");
      const ids = recoverInterrupted(state, agenda, now, { asFailure: Boolean(flags.failure) });
      saveState(run, state);
      if (ids.length > 0) appendLog(run, now, `RECOVER ${ids.join(", ")} -> ${flags.failure ? "partial" : "paused-limit"} (no manager was running)`);
      refreshReport(root, now);
      return emit(ids.length ? `recovered ${ids.join(", ")}: back in the queue (they resume first)` : "nothing to recover", { recovered: ids });
    }

    case "report": {
      const { run, agenda, state } = loadRun(root);
      if (!agenda) fail("no agenda.json in the run folder");
      if (flags.force) {
        const file = reportPath(root);
        if (existsSync(file)) renameSync(file, `${file}.bak`);
      }
      const result = refreshReport(root, now);
      return emit(`report: ${result} | ${reportPath(root)}`, { result, path: reportPath(root), run: run.id, tasks: Object.keys(state.tasks).length });
    }

    case "deadline": {
      const [t] = args;
      if (!t) fail('usage: deadline <time | none>');
      const value = /^(none|null)$/i.test(t) ? null : fmtLocal(parseTime(t, now));
      updateControl(p.control, { deadline: value }, now);
      logIfRun(root, now, `DEADLINE ${value ?? "none"}`);
      return emit(`deadline: ${value ?? "none"} (the next "next" call returns REPLAN)`, { deadline: value });
    }

    case "set": {
      const [key, ...rest] = args;
      const value = rest.join(" ");
      if (!key || !value) fail("usage: set <key> <value>   (keys: " + Object.keys(CONTROL_DEFAULTS).filter((k) => k !== "deadline" && k !== "stop").join(", ") + ")");
      if (key === "deadline" || key === "stop") fail(`use "late-shift ${key === "stop" ? "stop" : "deadline <time>"}" instead`);
      const check = parseControl(`${key}: ${value}`);
      if (check.errors.length) fail(check.errors.join("; "));
      updateControl(p.control, { [key]: check.values[key] }, now);
      logIfRun(root, now, `SET ${key}=${value}`);
      return emit(`${key}: ${value}`, { [key]: check.values[key] });
    }

    case "stop": {
      updateControl(p.control, { stop: "now" }, now);
      logIfRun(root, now, "STOP requested");
      return emit("stop: now (the next \"next\" call returns WRAPUP)", { stop: "now" });
    }

    case "log": {
      const { run } = loadRun(root);
      if (args.length === 0) fail("usage: log <message>");
      appendLog(run, now, args.join(" "));
      return emit("logged", { ok: true });
    }

    case "end": {
      const { run, state } = loadRun(root);
      state.ended = now.toISOString();
      saveState(run, state);
      appendLog(run, now, "RUN END");
      return emit(`ended ${fmtLocal(now)}`, { ended: state.ended });
    }

    default:
      fail(`Unknown command "${cmd}". Run "late-shift help".`);
  }
}

/** A third of the time left, between 3 and 30 minutes, so a short run is still checked before it ends. */
const heartbeatMinutes = (left) => (left === null ? 20 : Math.min(30, Math.max(3, Math.floor(left / 3))));

const pick = (s) => ({ status: s.status, attempts: s.attempts, fails: s.fails, active_min: s.active_min, note: s.note });

/** Keep the draft report current. Never throws: a report problem must not break a status change. */
function refreshReport(root, now) {
  try {
    const { run, agenda, state } = loadRun(root);
    if (!agenda) return "no-agenda";
    const { values: control } = loadControl(projectPaths(root).control, now);
    return refreshDraftReport({ root, run, state, agenda, control, now, usageNow: loadUsageSamples(root).at(-1) });
  } catch {
    return "error";
  }
}

function logIfRun(root, now, msg) {
  try {
    appendLog(loadRun(root).run, now, msg);
  } catch {
    /* no run yet */
  }
}

function usageForecast(root, control, agenda, now, always = false) {
  const samples = loadUsageSamples(root);
  if (samples.length === 0 && !always) return null;
  const deadline = control.deadline ? parseTime(control.deadline, now) : null;
  return runForecast({
    samples,
    now,
    deadline,
    policy: control["limit-policy"],
    marginPct: control["limit-margin"],
    wrapupMin: agenda?.wrapup_buffer_min ?? 10,
  });
}

function formatNext(r, run) {
  const left = r.minutes_left == null ? "no deadline" : `${r.minutes_left} min`;
  switch (r.action) {
    case "NEXT":
      return [
        `NEXT: ${r.task.id} | model: ${r.task.model}${r.task.effort ? ` | effort: ${r.task.effort}` : ""} | timebox ${r.timebox_min} min${r.resuming ? " | RESUME paused task" : ""} | brief: ${join(run.briefs, `${r.task.id}.md`)}`,
        `TIME LEFT: ${left} | QUEUED: ${r.queued_min} min`,
      ].join("\n");
    case "PAUSE":
      return `PAUSE | resume at ${fmtLocal(new Date(r.resume_at))} | ${r.reason}`;
    default:
      return `${r.action}: ${r.reason}${r.minutes_left != null ? ` | ${left} left` : ""}`;
  }
}

function formatForecast(f) {
  if (f.status === "no-data" || f.status === "insufficient-data" || f.status === "window-reset") return `FORECAST: ${f.status} | ${f.reason}`;
  const bits = [`used ${f.pct}%`, `burn ${f.burn_pct_per_min}%/min`, f.limit_hit_local ? `limit ~${f.limit_hit_local}` : null, f.stale ? `STALE (${f.sample_age_min} min old)` : null].filter(Boolean);
  const eff = f.effective_deadline_local ? ` | effective deadline ${f.effective_deadline_local}` : f.resume_at ? ` | pause ${fmtLocal(new Date(f.pause_at))} resume ${fmtLocal(new Date(f.resume_at))}` : "";
  return `FORECAST: ${f.decision} | ${bits.join(" | ")}${eff} | ${f.reason}`;
}
