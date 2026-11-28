// The user reads one report file; an older one must be moved aside, and short runs need a fast heartbeat.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BIN = join(dirname(fileURLToPath(import.meta.url)), "..", "bin", "late-shift.mjs");
const T0 = new Date(2026, 10, 25, 22, 0);
const at = (m) => new Date(T0.getTime() + m * 60000);

function project() {
  const root = mkdtempSync(join(tmpdir(), "ls-report-"));
  const cli = (now, ...a) => spawnSync(process.execPath, [BIN, ...a, "--root", root, "--now", now.toISOString()], { encoding: "utf8" }).stdout.trim();
  const start = (now, ...a) => /^RUN ([\w-]+) \| dir: (.*?) \|/.exec(cli(now, "start", ...a)).slice(1);
  const report = join(root, "LATE_SHIFT_REPORT.md");
  return { root, cli, start, report };
}

test("confirm moves an earlier run's report into that run's folder", () => {
  const { cli, start, report } = project();
  const [first, firstDir] = start(T0);
  cli(T0, "confirm");
  writeFileSync(report, `# Late-Shift report: ${first}\n\nold news\n`);

  start(at(60));
  assert.ok(existsSync(report), "starting (a kickoff that may be cancelled) leaves the report alone");
  assert.match(cli(at(61), "confirm"), /previous report moved to .*report\.md$/);
  assert.ok(!existsSync(report));
  assert.match(readFileSync(join(firstDir, "report.md"), "utf8"), /old news/);
});

test("confirm leaves this run's own report, and never overwrites an archived one", () => {
  const { root, cli, start, report } = project();
  const [id] = start(T0);
  writeFileSync(report, `# Late-Shift report: ${id}\n`);
  cli(T0, "confirm");
  assert.ok(existsSync(report), "own report stays");

  // Raw blocker entries from a run that never wrapped up have no header: keep them, twice over.
  for (const [n, text] of [[1, "first"], [2, "second"]]) {
    writeFileSync(report, `## Blockers (raw entries)\n${text}\n`);
    start(at(n));
    cli(at(n), "confirm");
  }
  assert.match(readFileSync(join(root, ".late-shift", "report.md"), "utf8"), /first/);
  assert.match(readFileSync(join(root, ".late-shift", "report-2.md"), "utf8"), /second/);
});

test("status gives the report path and a heartbeat that fits the time left", () => {
  const heartbeat = (...startArgs) => {
    const { root, cli, start } = project();
    start(T0, ...startArgs);
    const status = JSON.parse(cli(T0, "status", "--json"));
    assert.equal(status.report_path, join(root, "LATE_SHIFT_REPORT.md"));
    return status.heartbeat_minutes;
  };
  assert.equal(heartbeat("--deadline", "+13m"), 4);
  assert.equal(heartbeat("--deadline", "+5m"), 3);
  assert.equal(heartbeat("--deadline", "+8h"), 30);
  assert.equal(heartbeat(), 20);
});
