// Scheduling engine: pure functions over (agenda, state, control, now). No file access here.
import { minutesBetween, parseTime } from "./time.mjs";

export const STATUSES = ["queued", "in-progress", "done", "partial", "blocked", "paused-limit", "skipped"];
export const MAX_FAILS = 2;
const RETRYABLE = new Set(["queued", "paused-limit", "partial"]);

const AGENDA_DEFAULTS = { max_parallel: 1, wrapup_buffer_min: 10, min_start_min: 20, drift_pct: 30, drift_min_tasks: 2, stale_min: 30 };
const opt = (agenda, key) => agenda[key] ?? AGENDA_DEFAULTS[key];

/** Problems with an agenda, as readable strings. Empty array = valid. */
export function validateAgenda(agenda) {
  const errs = [];
  if (!agenda || typeof agenda !== "object") return ["agenda is not an object"];
  if (!["deadline", "tasks", "both"].includes(agenda.mode)) errs.push('mode must be "deadline", "tasks" or "both"');
  if (!agenda.manager?.model) errs.push("manager.model is required");
  for (const key of ["deadline", "effective_deadline", "last_task_start"]) {
    if (agenda[key]) {
      try {
        parseTime(agenda[key]);
      } catch (e) {
        errs.push(`${key}: ${e.message}`);
      }
    }
  }
  if (!Array.isArray(agenda.tasks) || agenda.tasks.length === 0) return [...errs, "tasks must be a non-empty array"];
  const ids = new Set();
  for (const t of agenda.tasks) {
    if (!t.id || typeof t.id !== "string") errs.push("a task has no id");
    else if (ids.has(t.id)) errs.push(`duplicate task id ${t.id}`);
    else ids.add(t.id);
  }
  for (const t of agenda.tasks) {
    if (!t.title) errs.push(`${t.id}: title is required`);
    if (!(t.est_min > 0)) errs.push(`${t.id}: est_min must be a positive number`);
    if (!t.model) errs.push(`${t.id}: model is required (the manager must pass it when spawning the worker)`);
    for (const d of t.depends_on ?? []) if (!ids.has(d)) errs.push(`${t.id}: depends_on unknown task ${d}`);
  }
  return errs;
}

export function newState(runId, now) {
  return {
    version: 1,
    run_id: runId,
    started: now.toISOString(),
    plan_count: 0,
    plan_at: null,
    replan: { needed: true, reason: "kickoff" },
    drift_baseline: [],
    tasks: {},
    ended: null,
  };
}

/** Make sure every agenda task has a state row (new tasks from a replan start as "queued"). */
export function syncState(state, agenda) {
  for (const t of agenda?.tasks ?? []) {
    state.tasks[t.id] ??= { status: "queued", attempts: 0, fails: 0, first_started: null, run_started: null, finished: null, active_min: 0, note: "" };
  }
  return state;
}

/** The earlier of the agenda's effective deadline and the control file's deadline. */
export function effectiveDeadline(agenda, control, now) {
  const c = control.deadline ? parseTime(control.deadline, now) : null;
  const e = agenda?.effective_deadline ? parseTime(agenda.effective_deadline, now) : null;
  if (c && e) return c < e ? c : e;
  return e ?? c ?? null;
}

const sameInstant = (a, b) => (a?.getTime() ?? null) === (b?.getTime() ?? null);

/**
 * Decide the next action. Returns one of:
 *   NEXT {task, timebox_min, ...} | WAIT | PAUSE | REPLAN {reason} | WRAPUP {reason}
 * `forecast` is optional (result of forecast()).
 */
export function computeNext({ agenda, state, control, now, forecast = null }) {
  if (control.stop === "now") return { action: "WRAPUP", reason: "stop requested in control.md" };
  if (!agenda) return { action: "REPLAN", reason: "no agenda yet" };
  syncState(state, agenda);
  if (state.replan?.needed) return { action: "REPLAN", reason: state.replan.reason };

  // The user changed the deadline after the agenda was written.
  const ctlDeadline = control.deadline ? parseTime(control.deadline, now) : null;
  const agDeadline = agenda.deadline ? parseTime(agenda.deadline, now) : null;
  if (!sameInstant(ctlDeadline, agDeadline)) return { action: "REPLAN", reason: "deadline changed in control.md" };

  // The usage forecast says the plan's end time is too late (with a cooldown so it cannot loop).
  if (forecast && (forecast.decision === "stop" || forecast.decision === "pause")) {
    const cooled = !state.plan_at || minutesBetween(new Date(state.plan_at), now) >= 15;
    const planEnd = agenda.effective_deadline ? parseTime(agenda.effective_deadline, now) : null;
    const tooLate =
      forecast.decision === "stop"
        ? planEnd === null || minutesBetween(new Date(forecast.effective_deadline), planEnd) > 5
        : !agenda.pause_at;
    if (cooled && tooLate) return { action: "REPLAN", reason: `usage forecast: ${forecast.reason}` };
  }

  if (agenda.pause_at && agenda.resume_at) {
    const from = parseTime(agenda.pause_at, now);
    const to = parseTime(agenda.resume_at, now);
    if (now >= from && now < to) return { action: "PAUSE", resume_at: to.toISOString(), reason: "usage-limit pause" };
  }

  const deadline = effectiveDeadline(agenda, control, now);
  const minutesLeft = deadline ? minutesBetween(now, deadline) : Infinity;
  if (deadline && minutesLeft <= 0) return { action: "WRAPUP", reason: "deadline reached" };

  const tasks = agenda.tasks;
  const st = (t) => state.tasks[t.id];
  const running = tasks.filter((t) => st(t).status === "in-progress");
  const open = tasks.filter((t) => RETRYABLE.has(st(t).status) && st(t).fails < MAX_FAILS);
  const depsDone = (t) => (t.depends_on ?? []).every((d) => state.tasks[d]?.status === "done");
  // Paused work resumes first; retries of partial work go last, so fresh tasks are not held up by a stubborn one.
  const rank = (t) => ({ "paused-limit": 0, queued: 1, partial: 2 })[st(t).status];
  const ready = open.filter(depsDone).sort((a, b) => rank(a) - rank(b));
  const queuedMin = open.reduce((s, t) => s + t.est_min, 0);

  const info = { minutes_left: Number.isFinite(minutesLeft) ? Math.round(minutesLeft) : null, deadline: deadline?.toISOString() ?? null, queued_min: queuedMin };

  // A task that has been "in progress" far longer than planned, with no manager cycle to show for it, was cut off
  // (usage limit, crash, closed session). Without this the run would wait on it forever.
  const stale = running.filter((t) => {
    const since = st(t).run_started ? minutesBetween(new Date(st(t).run_started), now) : Infinity;
    return since > Math.max(opt(agenda, "stale_min"), 3 * t.est_min);
  });
  if (stale.length > 0) {
    return { action: "STALLED", tasks: stale.map((t) => t.id), reason: `${stale.map((t) => t.id).join(", ")} in progress far longer than planned with no result; run "late-shift recover"`, ...info };
  }

  if (running.length >= opt(agenda, "max_parallel")) return { action: "WAIT", reason: `in progress: ${running.map((t) => t.id).join(", ")}`, ...info };

  const buffer = opt(agenda, "wrapup_buffer_min");
  const minStart = opt(agenda, "min_start_min");
  const lastStart = agenda.last_task_start ? parseTime(agenda.last_task_start, now) : null;
  if (!(lastStart && now > lastStart)) {
    for (const t of ready) {
      const timebox = Math.floor(Math.min(t.est_min, minutesLeft - buffer));
      if (timebox >= Math.min(minStart, t.est_min)) return { action: "NEXT", task: t, timebox_min: timebox, resuming: st(t).status === "paused-limit", ...info };
    }
  }

  if (running.length > 0) return { action: "WAIT", reason: `in progress: ${running.map((t) => t.id).join(", ")}`, ...info };
  if (open.length > 0 && ready.length === 0) return { action: "REPLAN", reason: "remaining tasks wait on dependencies that cannot finish", ...info };
  if (open.length > 0) return { action: "WRAPUP", reason: `no remaining task fits in ${info.minutes_left} min`, ...info };
  if (agenda.mode === "deadline" && minutesLeft > minStart + buffer) return { action: "REPLAN", reason: "agenda exhausted with time left", ...info };
  return { action: "WRAPUP", reason: "all tasks finished", ...info };
}

/**
 * Apply a status change to one task. Mutates `state`; returns a short log line.
 * Sets state.replan when a task fails twice or the estimates drift too far from reality.
 */
export function applyMark(state, agenda, id, status, now, note = "") {
  if (!STATUSES.includes(status)) throw new Error(`Unknown status "${status}". Use: ${STATUSES.join(", ")}`);
  if (!agenda.tasks.some((t) => t.id === id)) throw new Error(`Unknown task "${id}"`);
  syncState(state, agenda);
  const t = state.tasks[id];
  const wasRunning = t.status === "in-progress";

  if (wasRunning && t.run_started) t.active_min = round1(t.active_min + minutesBetween(new Date(t.run_started), now));
  if (status === "in-progress") {
    t.attempts += 1;
    t.first_started ??= now.toISOString();
    t.run_started = now.toISOString();
    t.finished = null;
  } else {
    t.run_started = null;
    t.finished = status === "queued" ? null : now.toISOString();
  }
  if (status === "partial" || status === "blocked") t.fails += 1;
  // Re-queueing is a deliberate act (the user unblocked something, or a replan), so the task starts fresh
  // and a finished run is open again.
  if (status === "queued") {
    t.fails = 0;
    state.ended = null;
  }
  t.status = status;
  if (note) t.note = note;

  if (t.fails >= MAX_FAILS && (status === "partial" || status === "blocked")) {
    state.replan = { needed: true, reason: `${id} failed ${t.fails} times` };
  } else if (status === "done") {
    const drift = driftReason(state, agenda, now);
    if (drift) state.replan = { needed: true, reason: drift };
  }
  return `${id} -> ${status}${note ? ` (${note})` : ""}`;
}

/**
 * Put every task still marked in-progress back in the queue. Call it when no manager cycle is running, so any such
 * task was cut off (usage limit, crash, closed session). By default it resumes first and is not counted as a
 * failure; pass { asFailure: true } to count it as a partial attempt instead. Returns the ids it recovered.
 */
export function recoverInterrupted(state, agenda, now, { asFailure = false } = {}) {
  syncState(state, agenda);
  const ids = agenda.tasks.filter((t) => state.tasks[t.id].status === "in-progress").map((t) => t.id);
  for (const id of ids) {
    applyMark(state, agenda, id, asFailure ? "partial" : "paused-limit", now, "interrupted: the agent stopped before reporting; continue from any result file");
  }
  return ids;
}

const round1 = (n) => Math.round(n * 10) / 10;

/** Compare actual and estimated minutes for tasks finished since the last plan. */
function driftReason(state, agenda, now) {
  const since = agenda.tasks.filter((t) => state.tasks[t.id].status === "done" && !state.drift_baseline.includes(t.id) && state.tasks[t.id].active_min > 0);
  if (since.length < opt(agenda, "drift_min_tasks")) return null;
  // A re-plan costs a strategist call: skip it when there is nothing left it could change.
  const open = agenda.tasks.filter((t) => RETRYABLE.has(state.tasks[t.id].status) && state.tasks[t.id].fails < MAX_FAILS);
  if (open.length === 0) return null;
  const est = since.reduce((s, t) => s + t.est_min, 0);
  const actual = since.reduce((s, t) => s + state.tasks[t.id].active_min, 0);
  const off = Math.abs(actual - est) / est;
  if (off * 100 <= opt(agenda, "drift_pct")) return null;
  // Running faster than planned only matters in open scope, where more work could be pulled in. A fixed list
  // already has every task in the agenda.
  if (actual < est) {
    if (agenda.mode !== "deadline") return null;
    // Even in open scope, being fast only matters if the queue could now run dry before the deadline. Otherwise a
    // re-plan changes nothing (a real run spent 42 strategist and dispatcher turns on this).
    const end = agenda.effective_deadline ?? agenda.deadline;
    if (end) {
      const left = minutesBetween(now, parseTime(end, now));
      const queuedAtActualPace = open.reduce((s, t) => s + t.est_min, 0) * (actual / est);
      if (queuedAtActualPace >= left) return null;
    }
  }
  return `estimates drifted: ${round1(actual)} min actual vs ${est} min estimated over ${since.length} tasks`;
}

/** Called after the strategist wrote a new agenda. */
export function applyReplanDone(state, agenda, now) {
  syncState(state, agenda);
  state.replan = { needed: false, reason: null };
  state.plan_count += 1;
  state.plan_at = now.toISOString();
  state.drift_baseline = agenda.tasks.filter((t) => state.tasks[t.id].status === "done").map((t) => t.id);
  return `plan v${state.plan_count} accepted`;
}
