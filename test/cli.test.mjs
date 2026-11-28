// End-to-end: drives the real CLI binary against a temp project.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const BIN = join(dirname(fileURLToPath(import.meta.url)), "..", "bin", "late-shift.mjs");
const iso = (d) => d.toISOString();

function cli(root, args, now) {
  const r = spawnSync(process.execPath, [BIN, ...args, "--root", root, ...(now ? ["--now", iso(now)] : [])], { encoding: "utf8" });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}

test("full loop: start, plan, next, mark, deadline change, stop, usage forecast", () => {
  const root = mkdtempSync(join(tmpdir(), "ls-e2e-"));
  const T0 = new Date(2026, 10, 25, 22, 0);
  const at = (m) => new Date(T0.getTime() + m * 60000);

  let r = cli(root, ["start", "--deadline", "+5h"], T0);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^RUN \d{8}-\d{6} \| dir: .* \| deadline: 2026-11-26 03:00 \| policy: stop-before-limit$/);
  const runDir = /dir: (.*?) \|/.exec(r.out)[1];

  // Before a plan exists the CLI asks for one.
  r = cli(root, ["next"], T0);
  assert.match(r.out, /^REPLAN: no agenda yet/);

  // The strategist writes the agenda, then accepts it.
  writeFileSync(
    join(runDir, "agenda.json"),
    JSON.stringify({
      mode: "deadline",
      deadline: iso(at(300)),
      effective_deadline: iso(at(300)),
      manager: { model: "haiku" },
      tasks: [
        { id: "T1", title: "write parser", est_min: 60, model: "sonnet", effort: "medium" },
        { id: "T2", title: "docs", est_min: 30, model: "haiku" },
      ],
    }),
  );
  r = cli(root, ["validate"], T0);
  assert.equal(r.out, "OK: 2 tasks");
  r = cli(root, ["replan-done"], T0);
  assert.equal(r.out, "plan v1 accepted");

  r = cli(root, ["next"], at(1));
  assert.match(r.out, /^NEXT: T1 \| model: sonnet \| effort: medium \| timebox 60 min \| brief: .*T1\.md\nTIME LEFT: 299 min \| QUEUED: 90 min$/);

  assert.match(cli(root, ["mark", "T1", "in-progress"], at(1)).out, /T1 -> in-progress/);
  assert.match(cli(root, ["next"], at(2)).out, /^WAIT: in progress: T1/);
  assert.match(cli(root, ["mark", "T1", "done", "--note", "tests pass"], at(50)).out, /T1 -> done \(tests pass\)/);

  // The user moves the deadline; the next call asks for a replan.
  r = cli(root, ["deadline", "+2h"], at(51));
  assert.match(r.out, /^deadline: 2026-11-26 00:51/);
  assert.match(cli(root, ["next"], at(52)).out, /^REPLAN: deadline changed in control\.md/);

  // The strategist re-plans around the new deadline.
  const ag = JSON.parse(readFileSync(join(runDir, "agenda.json"), "utf8"));
  ag.deadline = ag.effective_deadline = iso(at(51 + 120));
  writeFileSync(join(runDir, "agenda.json"), JSON.stringify(ag));
  cli(root, ["replan-done"], at(53));
  assert.match(cli(root, ["next"], at(54)).out, /^NEXT: T2 \| model: haiku \| timebox 30 min/);

  // Usage samples show the limit arriving well before the deadline.
  const usageDir = join(root, ".late-shift");
  const resets = Math.floor(at(600).getTime() / 1000);
  for (const [min, pct] of [[40, 40], [54, 56]]) {
    appendFileSync(join(usageDir, "usage-history.jsonl"), `${JSON.stringify({ at: Math.floor(at(min).getTime() / 1000), pct, resets_at: resets })}\n`);
  }
  r = cli(root, ["forecast"], at(54));
  assert.match(r.out, /^FORECAST: stop \| used 56% \|/);
  assert.match(cli(root, ["next"], at(80)).out, /^REPLAN: usage forecast/);

  // Graceful stop.
  cli(root, ["stop"], at(90));
  assert.match(cli(root, ["next"], at(91)).out, /^WRAPUP: stop requested/);
  assert.match(cli(root, ["status"], at(91)).out, /^RUN \d{8}-\d{6} \| now 2026-11-25 23:31 \| deadline 2026-11-26 00:51 \(80 min left\)/);
  assert.match(readFileSync(join(runDir, "log.md"), "utf8"), /MARK T1 -> done/);
});

test("set changes a control setting and rejects bad values", () => {
  const root = mkdtempSync(join(tmpdir(), "ls-set-"));
  cli(root, ["start", "--deadline", "+2h"], new Date(2026, 10, 25, 22, 0));
  assert.equal(cli(root, ["set", "limit-policy", "pause-resume"]).out, "limit-policy: pause-resume");
  assert.equal(cli(root, ["set", "notify", "no"]).code, 0);
  const text = readFileSync(join(root, ".late-shift", "control.md"), "utf8");
  assert.match(text, /limit-policy: pause-resume/);
  assert.match(text, /notify: no/);
  assert.match(text, /deadline: 2026-11-26 00:00/); // untouched
  let r = cli(root, ["set", "limit-policy", "yolo"]);
  assert.equal(r.code, 2);
  assert.match(r.err, /must be one of/);
  r = cli(root, ["set", "deadline", "5pm"]);
  assert.equal(r.code, 2);
  assert.match(r.err, /late-shift deadline/);
});

test("errors are readable and use exit codes", () => {
  const root = mkdtempSync(join(tmpdir(), "ls-err-"));
  mkdirSync(join(root, ".late-shift"), { recursive: true });
  let r = cli(root, ["next"]);
  assert.equal(r.code, 1);
  assert.match(r.err, /No run found/);
  r = cli(root, ["bogus"]);
  assert.equal(r.code, 2);
  assert.match(r.err, /Unknown command/);
  r = cli(root, ["start", "--deadline", "whenever"]);
  assert.equal(r.code, 1);
  assert.match(r.err, /Invalid time/);
});
