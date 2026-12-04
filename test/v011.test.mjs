// Regression tests for what two real overnight runs showed (v0.1.1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyMark, applyReplanDone, computeNext, newState, recoverInterrupted, syncState } from "../lib/engine.mjs";
import { CONTROL_DEFAULTS } from "../lib/control.mjs";
import { verifyBranch } from "../lib/verify.mjs";

const BIN = join(dirname(fileURLToPath(import.meta.url)), "..", "bin", "late-shift.mjs");
const T0 = new Date(2026, 10, 25, 22, 0);
const at = (m) => new Date(T0.getTime() + m * 60000);
const iso = (m) => at(m).toISOString();

function setup(agendaPatch = {}, tasks) {
  const agenda = {
    mode: "deadline",
    deadline: iso(600),
    effective_deadline: iso(600),
    manager: { model: "haiku" },
    tasks: tasks ?? ["A", "B", "C", "D"].map((id) => ({ id, title: id, est_min: 10, model: "haiku" })),
    ...agendaPatch,
  };
  const state = newState("r", T0);
  syncState(state, agenda);
  applyReplanDone(state, agenda, T0);
  const d = new Date(agenda.deadline);
  const p = (n) => String(n).padStart(2, "0");
  const control = { ...CONTROL_DEFAULTS, deadline: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}` };
  return { agenda, state, control };
}

// ---- a task cut off mid-work must not block the run forever ----

test("a task in progress far longer than planned is reported as STALLED, and recovery puts it back first", () => {
  const c = setup();
  applyMark(c.state, c.agenda, "A", "in-progress", at(0));
  assert.equal(computeNext({ ...c, now: at(20) }).action, "WAIT", "still within its allowance");
  const stalled = computeNext({ ...c, now: at(31) });
  assert.equal(stalled.action, "STALLED");
  assert.deepEqual(stalled.tasks, ["A"]);

  assert.deepEqual(recoverInterrupted(c.state, c.agenda, at(32)), ["A"]);
  assert.equal(c.state.tasks.A.status, "paused-limit");
  assert.equal(c.state.tasks.A.fails, 0, "an interruption is not the task's fault");
  const next = computeNext({ ...c, now: at(33) });
  assert.equal(next.action, "NEXT");
  assert.equal(next.task.id, "A");
  assert.equal(next.resuming, true);
});

test("recovery can count the interruption as a failed attempt", () => {
  const c = setup();
  applyMark(c.state, c.agenda, "B", "in-progress", at(0));
  recoverInterrupted(c.state, c.agenda, at(5), { asFailure: true });
  assert.equal(c.state.tasks.B.status, "partial");
  assert.equal(c.state.tasks.B.fails, 1);
  assert.deepEqual(recoverInterrupted(c.state, c.agenda, at(6)), [], "nothing left to recover");
});

// ---- estimate drift only re-plans when it can change something ----

function finishFast(c) {
  for (const id of ["A", "B"]) {
    applyMark(c.state, c.agenda, id, "in-progress", at(0));
    applyMark(c.state, c.agenda, id, "done", at(1));
  }
}

test("running fast re-plans only when the queue could run dry before the deadline", () => {
  const dry = setup(); // C and D (10 min each) at a tenth of the planned pace: 2 min of work against ~10 hours
  finishFast(dry);
  assert.equal(dry.state.replan.needed, true);

  const plenty = setup({}, ["A", "B", "C", "D"].map((id, i) => ({ id, title: id, est_min: i < 2 ? 10 : 6000, model: "haiku" })));
  finishFast(plenty); // C and D: 12000 min at a tenth of the pace is still 1200 min, far more than the 598 left
  assert.equal(plenty.state.replan.needed, false);
});

test("running slow always re-plans", () => {
  const c = setup();
  for (const id of ["A", "B"]) {
    applyMark(c.state, c.agenda, id, "in-progress", at(0));
    applyMark(c.state, c.agenda, id, "done", at(40));
  }
  assert.equal(c.state.replan.needed, true);
});

// ---- verification gets real results in a project whose dependencies are not in git ----

function monorepo() {
  const root = mkdtempSync(join(tmpdir(), "ls-mono-"));
  const git = (...a) => {
    const r = spawnSync("git", a, { cwd: root, encoding: "utf8" });
    assert.equal(r.status, 0, `git ${a.join(" ")}: ${r.stderr}`);
  };
  git("init", "-q", "-b", "development");
  git("config", "user.name", "t");
  git("config", "user.email", "t@example.invalid");
  writeFileSync(join(root, ".gitignore"), "node_modules/\n.late-shift/\n");
  mkdirSync(join(root, "web"));
  // The check needs a dependency that exists only in the untracked node_modules, like a real package.
  writeFileSync(join(root, "web", "check.mjs"), 'import { readFileSync } from "node:fs";\nprocess.exit(readFileSync("node_modules/dep/value.txt", "utf8").trim() === "installed" ? 0 : 1);\n');
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  git("checkout", "-q", "-b", "feat/x");
  writeFileSync(join(root, "web", "extra.txt"), "x\n");
  git("add", "-A");
  git("commit", "-q", "-m", "work");
  git("checkout", "-q", "development");
  mkdirSync(join(root, "web", "node_modules", "dep"), { recursive: true });
  writeFileSync(join(root, "web", "node_modules", "dep", "value.txt"), "installed\n");
  return root;
}

test("verify links node_modules in, so a monorepo package can be tested, and never harms the real folder", () => {
  const root = monorepo();
  const real = join(root, "web", "node_modules", "dep", "value.txt");
  const r = verifyBranch({ root, branch: "feat/x", cmd: "cd web && node check.mjs", base: "development" });
  assert.equal(r.result, "pass", r.output);
  assert.equal(r.linked, 1);
  assert.equal(readFileSync(real, "utf8"), "installed\n", "the real dependency folder is untouched");
  assert.deepEqual(readdirSync(join(root, ".late-shift")), [], "temporary checkout and links are gone");
  const worktrees = spawnSync("git", ["worktree", "list"], { cwd: root, encoding: "utf8" }).stdout.trim().split("\n");
  assert.equal(worktrees.length, 1);

  // Without any dependency folder the same check really fails, so a pass above was earned by the link.
  const bare = monorepo();
  spawnSync(process.execPath, ["-e", 'require("fs").rmSync(process.argv[1], { recursive: true })', join(bare, "web", "node_modules")]);
  assert.equal(verifyBranch({ root: bare, branch: "feat/x", cmd: "cd web && node check.mjs" }).result, "fail");
});

// ---- the report is always current ----

function gitProject() {
  const root = mkdtempSync(join(tmpdir(), "ls-draft-"));
  const git = (...a) => {
    const r = spawnSync("git", a, { cwd: root, encoding: "utf8" });
    assert.equal(r.status, 0, `git ${a.join(" ")}: ${r.stderr}`);
  };
  git("init", "-q", "-b", "development");
  git("config", "user.name", "t");
  git("config", "user.email", "t@example.invalid");
  writeFileSync(join(root, "a.txt"), "a\n");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  const cli = (...a) => spawnSync(process.execPath, [BIN, ...a, "--root", root], { encoding: "utf8" });
  const started = cli("start", "--deadline", "+3h").stdout;
  const [, id, dir] = /^RUN ([\w-]+) \| dir: (.*?) \|/.exec(started);
  writeFileSync(
    join(dir, "agenda.json"),
    JSON.stringify({ mode: "deadline", deadline: new Date(Date.now() + 3 * 3600e3).toISOString(), manager: { model: "haiku" }, tasks: [{ id: "A", title: "first", est_min: 10, model: "haiku" }, { id: "B", title: "second", est_min: 10, model: "haiku" }] }),
  );
  cli("replan-done");
  return { root, git, cli, id, report: join(root, "LATE_SHIFT_REPORT.md") };
}

test("every status change refreshes a draft report with the unpublished branches and keeps blocker entries", () => {
  const { root, git, cli, id, report } = gitProject();
  git("checkout", "-q", "-b", "feat/a");
  writeFileSync(join(root, "a.txt"), "changed\n");
  git("commit", "-q", "-am", "work on a");
  git("checkout", "-q", "development");

  cli("mark", "A", "in-progress");
  cli("mark", "A", "done", "--note", "all good");
  let text = readFileSync(report, "utf8");
  assert.match(text, new RegExp(`^# Late-Shift report: ${id}`));
  assert.match(text, /late-shift:draft/);
  assert.match(text, /\| A \| done \| first \| all good \|/);
  assert.match(text, /git push -u origin feat\/a/);

  // A worker appends a blocker entry; the next refresh keeps it.
  appendFileSync(report, "\n## Blockers (raw entries)\n\n### 10:00 | A: needs you\n- What I tried: x\n");
  cli("mark", "B", "in-progress");
  cli("mark", "B", "blocked", "--note", "needs a key");
  text = readFileSync(report, "utf8");
  assert.match(text, /### 10:00 \| A: needs you/);
  assert.match(text, /\*\*B blocked:\*\*/);
  assert.equal((text.match(/## Blockers \(raw entries\)/g) ?? []).length, 1, "the raw section is not duplicated");
});

test("a finished report, or another run's report, is never overwritten by a draft", () => {
  const { cli, id, report } = gitProject();
  const finalText = `# Late-Shift report: ${id}\n\n## Summary\nwritten by the manager\n`;
  writeFileSync(report, finalText);
  cli("mark", "A", "in-progress");
  assert.equal(readFileSync(report, "utf8"), finalText);

  const other = "# Late-Shift report: 19990101-000000\n\nsomeone else's\n";
  writeFileSync(report, other);
  cli("mark", "A", "done");
  assert.equal(readFileSync(report, "utf8"), other);

  const forced = JSON.parse(cli("report", "--force", "--json").stdout);
  assert.equal(forced.result, "written");
  assert.match(readFileSync(report, "utf8"), /late-shift:draft/);
});

// ---- doctor tells the truth about what the environment can do ----

test("doctor reports missing usage data and the auto-continue setting", () => {
  const root = mkdtempSync(join(tmpdir(), "ls-doctor-"));
  const home = mkdtempSync(join(tmpdir(), "ls-home-"));
  const run = (env = {}) => JSON.parse(spawnSync(process.execPath, [BIN, "doctor", "--json", "--root", root], { encoding: "utf8", env: { ...process.env, LATE_SHIFT_HOME: home, ...env } }).stdout);
  const byId = (d, id) => d.checks.find((c) => c.id === id);

  let d = run({ CLAUDE_CODE_ENTRYPOINT: "claude-vscode" });
  assert.equal(byId(d, "usage-data").status, "warn");
  assert.match(byId(d, "usage-data").message, /terminal CLI/);
  assert.equal(byId(d, "entrypoint").status, "warn");
  assert.equal(byId(d, "auto-continue").status, "warn");
  assert.equal(d.auto_continue, false);
  assert.ok(d.notes.length >= 1);

  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", "settings.json"), JSON.stringify({ autoContinueAtUsageLimit: true }));
  mkdirSync(join(root, ".late-shift"));
  writeFileSync(join(root, ".late-shift", "usage.json"), JSON.stringify({ at: Math.floor(Date.now() / 1000), five_hour: { used_percentage: 12, resets_at: 1 } }));
  d = run({ CLAUDE_CODE_ENTRYPOINT: "cli" });
  assert.equal(byId(d, "usage-data").status, "ok");
  assert.equal(byId(d, "auto-continue").status, "ok");
  assert.equal(d.auto_continue, true);
});

test("the CLI recover command works end to end", () => {
  const { cli } = gitProject();
  cli("mark", "A", "in-progress");
  assert.match(cli("recover").stdout, /recovered A/);
  assert.match(cli("recover").stdout, /nothing to recover/);
  assert.equal(JSON.parse(cli("status", "--json").stdout).tasks.find((t) => t.id === "A").status, "paused-limit");
  assert.ok(existsSync(join(dirname(BIN), "..", "lib", "doctor.mjs")));
});
