// Regression tests for the second dry run: remembered settings, local times, wasted re-plans.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyMark, applyReplanDone, newState, syncState } from "../lib/engine.mjs";

const BIN = join(dirname(fileURLToPath(import.meta.url)), "..", "bin", "late-shift.mjs");
const T0 = new Date(2026, 10, 25, 22, 0);
const at = (m) => new Date(T0.getTime() + m * 60000);

test("settings are remembered only after confirmation, and a deadline never carries over", () => {
  const root = mkdtempSync(join(tmpdir(), "ls-settings-"));
  const cli = (...a) => spawnSync(process.execPath, [BIN, ...a, "--root", root], { encoding: "utf8" }).stdout.trim();
  const control = () => readFileSync(join(root, ".late-shift", "control.md"), "utf8");

  assert.match(cli("settings"), /^NONE/);
  cli("start", "--deadline", "+2h");
  cli("set", "limit-policy", "pause-resume");
  assert.match(cli("settings"), /^NONE/, "a run that was never confirmed (cancelled) leaves nothing behind");
  cli("start");
  assert.match(control(), /limit-policy: stop-before-limit/);

  cli("set", "limit-policy", "pause-resume");
  cli("set", "notify", "no");
  cli("confirm");
  assert.match(cli("settings"), /^SAVED .*limit-policy=pause-resume \| discovered-tasks=propose .*notify=no/);

  cli("start", "--deadline", "+2h");
  assert.match(control(), /limit-policy: pause-resume/);
  assert.match(control(), /notify: no/);
  cli("start"); // no deadline this time: the earlier one must not be reused
  assert.match(control(), /deadline: none/);
});

test("next --json gives local clock times; status gives the start time and mode", () => {
  const root = mkdtempSync(join(tmpdir(), "ls-local-"));
  const run = (now, ...a) => spawnSync(process.execPath, [BIN, ...a, "--root", root, "--now", now.toISOString()], { encoding: "utf8" }).stdout.trim();
  const dir = /dir: (.*?) \|/.exec(run(T0, "start", "--deadline", "+1h"))[1];
  writeFileSync(
    join(dir, "agenda.json"),
    JSON.stringify({ mode: "both", deadline: at(60).toISOString(), manager: { model: "haiku" }, tasks: [{ id: "A", title: "a", est_min: 15, model: "haiku" }] }),
  );
  run(T0, "replan-done");
  const next = JSON.parse(run(at(1), "next", "--json"));
  assert.equal(next.now_local, "2026-11-25 22:01");
  assert.equal(next.hard_stop_local, "2026-11-25 22:16");
  assert.equal(next.deadline_local, "2026-11-25 23:00");
  const status = JSON.parse(run(at(2), "status", "--json"));
  assert.equal(status.started, "2026-11-25 22:00");
  assert.equal(status.mode, "both");
});

function run(mode, minutesEach, { skip = [] } = {}) {
  const agenda = { mode, manager: { model: "haiku" }, tasks: ["A", "B", "C"].map((id) => ({ id, title: id, est_min: 10, model: "haiku" })) };
  const state = newState("r", T0);
  syncState(state, agenda);
  applyReplanDone(state, agenda, T0);
  for (const id of skip) applyMark(state, agenda, id, "skipped", at(0));
  for (const id of ["A", "B"]) {
    applyMark(state, agenda, id, "in-progress", at(0));
    applyMark(state, agenda, id, "done", at(minutesEach));
  }
  return state;
}

test("no drift re-plan when it could not change anything", () => {
  assert.equal(run("tasks", 1).replan.needed, false, "fixed list, running fast");
  assert.equal(run("both", 1).replan.needed, false, "fixed list with deadline, running fast");
  assert.equal(run("deadline", 1, { skip: ["C"] }).replan.needed, false, "nothing left to re-plan");
  assert.equal(run("deadline", 1).replan.needed, true, "open scope with work left: more could be pulled in");
  assert.equal(run("tasks", 30).replan.needed, true, "running slow still matters");
});
