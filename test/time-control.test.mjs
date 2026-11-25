import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fmtLocal, isAbsoluteLocal, parseTime } from "../lib/time.mjs";
import { loadControl, parseControl, serializeControl, CONTROL_DEFAULTS } from "../lib/control.mjs";

const now = new Date(2026, 10, 25, 22, 30); // 2026-11-25 22:30 local

test("parseTime: relative", () => {
  assert.equal(fmtLocal(parseTime("+90m", now)), "2026-11-26 00:00");
  assert.equal(fmtLocal(parseTime("+3h", now)), "2026-11-26 01:30");
  assert.equal(fmtLocal(parseTime("+1.5h", now)), "2026-11-26 00:00");
});

test("parseTime: clock time picks the next occurrence", () => {
  assert.equal(fmtLocal(parseTime("23:00", now)), "2026-11-25 23:00");
  assert.equal(fmtLocal(parseTime("08:00", now)), "2026-11-26 08:00");
  assert.equal(fmtLocal(parseTime("5pm", now)), "2026-11-26 17:00");
  assert.equal(fmtLocal(parseTime("12am", now)), "2026-11-26 00:00");
  assert.equal(fmtLocal(parseTime("12:15 pm", now)), "2026-11-26 12:15");
});

test("parseTime: absolute and ISO", () => {
  assert.equal(fmtLocal(parseTime("2026-11-30 09:05", now)), "2026-11-30 09:05");
  assert.equal(parseTime("2026-11-30T09:05:00Z", now).toISOString(), "2026-11-30T09:05:00.000Z");
});

test("parseTime: rejects nonsense", () => {
  for (const bad of ["", "soon", "25:00", "13pm", "2026-02-30 10:00", "8", "12:75"]) {
    assert.throws(() => parseTime(bad, now), /Invalid time/, bad);
  }
});

test("isAbsoluteLocal", () => {
  assert.ok(isAbsoluteLocal("2026-11-26 08:00"));
  assert.ok(!isAbsoluteLocal("08:00"));
});

test("parseControl: defaults, values, comments", () => {
  const { values, errors } = parseControl("deadline: 2026-11-26 08:00   # x\nlimit-policy: pause-resume\n# note\nstop: no\n");
  assert.deepEqual(errors, []);
  assert.equal(values.deadline, "2026-11-26 08:00");
  assert.equal(values["limit-policy"], "pause-resume");
  assert.equal(values["fit-priority"], "user-order");
});

test("parseControl: deadline none and errors", () => {
  assert.equal(parseControl("deadline: none").values.deadline, null);
  const { errors } = parseControl("limit-policy: yolo\nbogus: 1\nlimit-margin: abc\ndeadline: whenever\nnot a line");
  assert.equal(errors.length, 5);
});

test("serializeControl round-trips", () => {
  const v = { ...CONTROL_DEFAULTS, deadline: "2026-11-26 08:00", "limit-policy": "pause-resume", "limit-margin": 8 };
  const back = parseControl(serializeControl(v));
  assert.deepEqual(back.errors, []);
  assert.deepEqual(back.values, v);
});

test("loadControl rewrites a relative deadline as absolute once", () => {
  const dir = mkdtempSync(join(tmpdir(), "ls-ctl-"));
  const file = join(dir, "control.md");
  writeFileSync(file, "deadline: 08:00\n");
  const first = loadControl(file, now);
  assert.equal(first.values.deadline, "2026-11-26 08:00");
  assert.match(readFileSync(file, "utf8"), /deadline: 2026-11-26 08:00/);
  // A day later the same file must still mean the same instant.
  const later = loadControl(file, new Date(2026, 10, 26, 9, 0));
  assert.equal(later.values.deadline, "2026-11-26 08:00");
});
