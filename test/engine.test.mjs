import { test } from "node:test";
import assert from "node:assert/strict";
import { applyMark, applyReplanDone, computeNext, newState, syncState, validateAgenda } from "../lib/engine.mjs";
import { CONTROL_DEFAULTS } from "../lib/control.mjs";

const T0 = new Date(2026, 10, 25, 22, 0);
const at = (min) => new Date(T0.getTime() + min * 60000);
const iso = (min) => at(min).toISOString();

function setup(over = {}) {
  const agenda = {
    mode: "deadline",
    deadline: iso(300),
    effective_deadline: iso(300),
    manager: { model: "haiku" },
    tasks: [
      { id: "A", title: "first", est_min: 60, model: "sonnet" },
      { id: "B", title: "second", est_min: 60, model: "opus", depends_on: ["A"] },
      { id: "C", title: "third", est_min: 30, model: "haiku" },
    ],
    ...over,
  };
  const control = { ...CONTROL_DEFAULTS, deadline: new Date(agenda.deadline).getTime() ? fmt(agenda.deadline) : null };
  const state = newState("r1", T0);
  syncState(state, agenda);
  applyReplanDone(state, agenda, T0);
  return { agenda, control, state };
}
const fmt = (isoStr) => {
  const d = new Date(isoStr);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
const next = (ctx, min = 0, forecast = null) => computeNext({ ...ctx, now: at(min), forecast });

test("validateAgenda accepts a good agenda and explains bad ones", () => {
  assert.deepEqual(validateAgenda(setup().agenda), []);
  const bad = setup().agenda;
  bad.tasks[1].depends_on = ["Z"];
  bad.tasks[2].model = "";
  bad.tasks.push({ id: "A", title: "dup", est_min: 0, model: "x" });
  const errs = validateAgenda(bad);
  assert.ok(errs.some((e) => /unknown task Z/.test(e)));
  assert.ok(errs.some((e) => /duplicate task id A/.test(e)));
  assert.ok(errs.some((e) => /C: model is required/.test(e)));
});

test("a fresh run needs a plan first", () => {
  const ctx = setup();
  ctx.state.replan = { needed: true, reason: "kickoff" };
  assert.deepEqual(next(ctx), { action: "REPLAN", reason: "kickoff" });
});

test("picks the first ready task in agenda order with its model and timebox", () => {
  const r = next(setup());
  assert.equal(r.action, "NEXT");
  assert.equal(r.task.id, "A");
  assert.equal(r.timebox_min, 60);
  assert.equal(r.queued_min, 150);
});

test("dependencies are respected", () => {
  const ctx = setup();
  applyMark(ctx.state, ctx.agenda, "A", "in-progress", at(0));
  assert.equal(next(ctx, 5).action, "WAIT");
  applyMark(ctx.state, ctx.agenda, "A", "done", at(40));
  assert.equal(next(ctx, 41).task.id, "B");
});

test("timebox shrinks near the deadline; too little time means wrap-up", () => {
  const ctx = setup();
  const r = next(ctx, 300 - 40); // 40 min left, buffer 10 -> timebox 30
  assert.equal(r.action, "NEXT");
  assert.equal(r.task.id, "A");
  assert.equal(r.timebox_min, 30);
  const late = next(ctx, 300 - 15); // 15 min left -> 5 min timebox, below the 20 min minimum
  assert.equal(late.action, "WRAPUP");
  assert.match(late.reason, /no remaining task fits/);
});

test("deadline reached", () => {
  assert.deepEqual(next(setup(), 301).action, "WRAPUP");
});

test("stop requested", () => {
  const ctx = setup();
  ctx.control.stop = "now";
  assert.equal(next(ctx).action, "WRAPUP");
});

test("changing the deadline in control.md forces a replan", () => {
  const ctx = setup();
  ctx.control.deadline = fmt(iso(400));
  const r = next(ctx);
  assert.equal(r.action, "REPLAN");
  assert.match(r.reason, /deadline changed/);
});

test("a task that fails twice triggers a replan and is not retried", () => {
  const ctx = setup();
  applyMark(ctx.state, ctx.agenda, "A", "in-progress", at(0));
  applyMark(ctx.state, ctx.agenda, "A", "partial", at(30));
  assert.equal(ctx.state.replan.needed, false);
  assert.equal(next(ctx, 31).task.id, "C"); // fresh work first; A may be retried once afterwards
  applyMark(ctx.state, ctx.agenda, "A", "in-progress", at(31));
  applyMark(ctx.state, ctx.agenda, "A", "partial", at(60));
  assert.equal(ctx.state.replan.needed, true);
  assert.match(ctx.state.replan.reason, /A failed 2 times/);
  applyReplanDone(ctx.state, ctx.agenda, at(61));
  assert.equal(next(ctx, 62).task.id, "C"); // A exhausted, B waits on A, C is next
});

test("blocked tasks are never retried; dependents then need a replan", () => {
  const ctx = setup({ tasks: [{ id: "A", title: "a", est_min: 30, model: "sonnet" }, { id: "B", title: "b", est_min: 30, model: "sonnet", depends_on: ["A"] }] });
  applyMark(ctx.state, ctx.agenda, "A", "in-progress", at(0));
  applyMark(ctx.state, ctx.agenda, "A", "blocked", at(5), "needs the user");
  const r = next(ctx, 6);
  assert.equal(r.action, "REPLAN"); // B waits on a dependency that can never finish
  assert.match(r.reason, /dependencies/);
});

test("estimate drift triggers a replan after enough finished tasks", () => {
  const ctx = setup();
  applyMark(ctx.state, ctx.agenda, "A", "in-progress", at(0));
  applyMark(ctx.state, ctx.agenda, "A", "done", at(20)); // est 60, actual 20
  assert.equal(ctx.state.replan.needed, false); // only one task so far
  applyMark(ctx.state, ctx.agenda, "B", "in-progress", at(21));
  applyMark(ctx.state, ctx.agenda, "B", "done", at(41)); // est 60, actual 20
  assert.equal(ctx.state.replan.needed, true);
  assert.match(ctx.state.replan.reason, /estimates drifted: 40 min actual vs 120 min/);
  applyReplanDone(ctx.state, ctx.agenda, at(42));
  assert.equal(ctx.state.replan.needed, false);
  assert.deepEqual(ctx.state.drift_baseline.sort(), ["A", "B"]);
});

test("paused-limit tasks resume first", () => {
  const ctx = setup();
  applyMark(ctx.state, ctx.agenda, "C", "in-progress", at(0));
  applyMark(ctx.state, ctx.agenda, "C", "paused-limit", at(10));
  const r = next(ctx, 11);
  assert.equal(r.task.id, "C");
  assert.equal(r.resuming, true);
  assert.equal(ctx.state.tasks.C.fails, 0);
});

test("active minutes accumulate across a pause", () => {
  const ctx = setup();
  applyMark(ctx.state, ctx.agenda, "C", "in-progress", at(0));
  applyMark(ctx.state, ctx.agenda, "C", "paused-limit", at(10));
  applyMark(ctx.state, ctx.agenda, "C", "in-progress", at(100));
  applyMark(ctx.state, ctx.agenda, "C", "done", at(115));
  assert.equal(ctx.state.tasks.C.active_min, 25);
  assert.equal(ctx.state.tasks.C.attempts, 2);
});

test("agenda exhausted: deadline mode replans, task mode wraps up", () => {
  const d = setup({ tasks: [{ id: "A", title: "a", est_min: 10, model: "haiku" }] });
  applyMark(d.state, d.agenda, "A", "in-progress", at(0));
  applyMark(d.state, d.agenda, "A", "done", at(10));
  assert.equal(next(d, 11).action, "REPLAN");
  const t = setup({ mode: "tasks", tasks: [{ id: "A", title: "a", est_min: 10, model: "haiku" }] });
  applyMark(t.state, t.agenda, "A", "in-progress", at(0));
  applyMark(t.state, t.agenda, "A", "done", at(10));
  const r = next(t, 11);
  assert.equal(r.action, "WRAPUP");
  assert.equal(r.reason, "all tasks finished");
});

test("task mode with no deadline works", () => {
  const ctx = setup({ mode: "tasks", deadline: null, effective_deadline: null });
  ctx.control.deadline = null;
  const r = next(ctx);
  assert.equal(r.action, "NEXT");
  assert.equal(r.minutes_left, null);
  assert.equal(r.timebox_min, 60);
});

test("usage forecast: replan when the plan ends later than the forecast, with a cooldown", () => {
  const ctx = setup();
  const fc = { decision: "stop", effective_deadline: iso(120), reason: "limit before the deadline" };
  assert.equal(next(ctx, 5, fc).action, "NEXT"); // plan was accepted 5 min ago: cooldown
  const r = next(ctx, 30, fc);
  assert.equal(r.action, "REPLAN");
  assert.match(r.reason, /usage forecast/);
  ctx.agenda.effective_deadline = iso(120);
  assert.equal(next(ctx, 31, fc).action, "NEXT"); // agenda already matches the forecast
});

test("pause window from the agenda", () => {
  const ctx = setup({ pause_at: iso(60), resume_at: iso(120) });
  assert.equal(next(ctx, 30).action, "NEXT");
  const r = next(ctx, 70);
  assert.equal(r.action, "PAUSE");
  assert.equal(next(ctx, 121).action, "NEXT");
});
