// Regression tests for problems found in the first dry run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyMark, applyReplanDone, computeNext, newState, syncState } from "../lib/engine.mjs";
import { CONTROL_DEFAULTS } from "../lib/control.mjs";
import { readJson } from "../lib/fsutil.mjs";
import { verifyBranch } from "../lib/verify.mjs";

const BIN = join(dirname(fileURLToPath(import.meta.url)), "..", "bin", "late-shift.mjs");
const T0 = new Date(2026, 10, 25, 22, 0);
const at = (m) => new Date(T0.getTime() + m * 60000);

function ctx() {
  const agenda = {
    mode: "tasks",
    deadline: null,
    manager: { model: "haiku" },
    tasks: ["A", "B", "C"].map((id) => ({ id, title: id, est_min: 10, model: "haiku" })),
  };
  const state = newState("r", T0);
  syncState(state, agenda);
  applyReplanDone(state, agenda, T0);
  return { agenda, state, control: { ...CONTROL_DEFAULTS } };
}

test("JSON written with a byte-order mark (Windows PowerShell) is readable", () => {
  const file = join(mkdtempSync(join(tmpdir(), "ls-bom-")), "agenda.json");
  writeFileSync(file, '﻿{ "mode": "tasks" }');
  assert.deepEqual(readJson(file), { mode: "tasks" });
});

test("fresh tasks run before a partial task is retried", () => {
  const c = ctx();
  applyMark(c.state, c.agenda, "A", "in-progress", at(0));
  applyMark(c.state, c.agenda, "A", "partial", at(5));
  assert.equal(computeNext({ ...c, now: at(6) }).task.id, "B");
  for (const id of ["B", "C"]) {
    applyMark(c.state, c.agenda, id, "in-progress", at(7));
    applyMark(c.state, c.agenda, id, "done", at(8));
  }
  c.state.replan = { needed: false, reason: null };
  assert.equal(computeNext({ ...c, now: at(9) }).task.id, "A");
});

test("re-queueing a blocked task clears its failures and reopens a finished run", () => {
  const c = ctx();
  applyMark(c.state, c.agenda, "A", "in-progress", at(0));
  applyMark(c.state, c.agenda, "A", "blocked", at(5));
  c.state.ended = at(6).toISOString();
  applyMark(c.state, c.agenda, "A", "queued", at(60), "user installed it");
  assert.equal(c.state.tasks.A.fails, 0);
  assert.equal(c.state.ended, null);
  assert.equal(computeNext({ ...c, now: at(61) }).task.id, "A");
});

test("start records the usage level and status reports it", () => {
  const root = mkdtempSync(join(tmpdir(), "ls-usage-"));
  mkdirSync(join(root, ".late-shift"), { recursive: true });
  appendFileSync(join(root, ".late-shift", "usage-history.jsonl"), `${JSON.stringify({ at: 1, pct: 7, resets_at: 99 })}\n`);
  const cli = (...a) => spawnSync(process.execPath, [BIN, ...a, "--root", root], { encoding: "utf8" });
  cli("start");
  const status = JSON.parse(cli("status", "--json").stdout);
  assert.deepEqual(status.usage_start, { pct: 7, resets_at: 99 });
  assert.equal(status.usage_now.pct, 7);
  assert.equal(status.notify, "yes");
});

// ---- verify: a real git repository ----

const CHECK = "node check.mjs";

function repo() {
  const root = mkdtempSync(join(tmpdir(), "ls-verify-"));
  const git = (...a) => {
    const r = spawnSync("git", a, { cwd: root, encoding: "utf8" });
    assert.equal(r.status, 0, `git ${a.join(" ")}: ${r.stderr}`);
  };
  const commit = (value, message) => {
    writeFileSync(join(root, "check.mjs"), `import { readFileSync } from "node:fs";\nprocess.exit(readFileSync("value.txt", "utf8").trim() === "ok" ? 0 : 1);\n`);
    writeFileSync(join(root, "value.txt"), `${value}\n`);
    git("add", "-A");
    git("commit", "-q", "-m", message);
  };
  git("init", "-q", "-b", "development");
  git("config", "user.name", "t");
  git("config", "user.email", "t@example.invalid");
  writeFileSync(join(root, ".gitignore"), ".late-shift/\n");
  commit("ok", "base passes");
  git("checkout", "-q", "-b", "good");
  commit("ok\n", "still passes");
  git("checkout", "-q", "-b", "bad", "development");
  commit("broken", "breaks it");
  git("checkout", "-q", "development");
  git("checkout", "-q", "-b", "broken-base");
  commit("broken", "base broken");
  git("checkout", "-q", "-b", "on-broken");
  writeFileSync(join(root, "extra.txt"), "x\n");
  git("add", "-A");
  git("commit", "-q", "-m", "unrelated work");
  git("checkout", "-q", "development");
  return root;
}

test("verify checks the branch, not the (dirty) working tree, and cleans up", () => {
  const root = repo();
  writeFileSync(join(root, "value.txt"), "dirty uncommitted edit\n"); // must not affect the result
  assert.equal(verifyBranch({ root, branch: "good", cmd: CHECK, base: "development" }).result, "pass");
  assert.equal(verifyBranch({ root, branch: "bad", cmd: CHECK, base: "development" }).result, "fail");
  assert.equal(verifyBranch({ root, branch: "on-broken", cmd: CHECK, base: "broken-base" }).result, "inconclusive");
  assert.equal(readFileSync(join(root, "value.txt"), "utf8"), "dirty uncommitted edit\n");
  assert.deepEqual(readdirSync(join(root, ".late-shift")), []);
  const list = spawnSync("git", ["worktree", "list"], { cwd: root, encoding: "utf8" }).stdout.trim().split("\n");
  assert.equal(list.length, 1);
});

test("verify command line output, and a readable error for a missing branch", () => {
  const root = repo();
  const cli = (...a) => spawnSync(process.execPath, [BIN, ...a, "--root", root], { encoding: "utf8" });
  assert.match(cli("verify", "good", "--cmd", CHECK).stdout, /^VERIFY: pass \| good \|/);
  assert.match(cli("verify", "bad", "--cmd", CHECK).stdout, /^VERIFY: fail \| bad \|/);
  const missing = cli("verify", "nope", "--cmd", CHECK);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /cannot check out "nope"/);
});
