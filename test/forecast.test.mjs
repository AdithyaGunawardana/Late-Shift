import { test } from "node:test";
import assert from "node:assert/strict";
import { forecast } from "../lib/forecast.mjs";

const now = new Date(2026, 10, 25, 14, 0);
const sec = (d) => Math.floor(d.getTime() / 1000);
const at = (minAgo) => sec(now) - minAgo * 60;
const resets = sec(new Date(2026, 10, 25, 18, 0));
const s = (minAgo, pct, r = resets) => ({ at: at(minAgo), pct, resets_at: r });
const base = { now, policy: "stop-before-limit" };

test("no data", () => {
  assert.equal(forecast({ ...base, samples: [], deadline: null }).status, "no-data");
});

test("one sample is not enough", () => {
  assert.equal(forecast({ ...base, samples: [s(0, 40)], deadline: null }).status, "insufficient-data");
});

test("window already reset", () => {
  const f = forecast({ ...base, samples: [{ at: at(1), pct: 90, resets_at: sec(now) - 60 }], deadline: null });
  assert.equal(f.status, "window-reset");
});

test("limit far beyond the deadline: ok", () => {
  const deadline = new Date(2026, 10, 25, 16, 0);
  const f = forecast({ ...base, samples: [s(30, 10), s(0, 13)], deadline }); // 0.1 %/min -> 800 min left
  assert.equal(f.decision, "ok");
  assert.equal(f.burn_pct_per_min, 0.1);
});

test("limit before the deadline, reset after it: stop early with a wrap-up buffer", () => {
  const deadline = new Date(2026, 10, 25, 17, 0); // reset is 18:00, after the deadline
  const f = forecast({ ...base, samples: [s(30, 40), s(0, 55)], deadline, wrapupMin: 10 }); // 0.5 %/min, 40% left -> 80 min
  assert.equal(f.decision, "stop");
  // 100 - 5 margin - 55 = 40 -> 80 min -> 15:20; minus 10 min wrap-up -> 15:10
  assert.equal(new Date(f.effective_deadline).getTime(), new Date(2026, 10, 25, 15, 10).getTime());
});

test("pause-resume: pause when the reset comes before the deadline", () => {
  const deadline = new Date(2026, 10, 25, 22, 0);
  const f = forecast({ ...base, policy: "pause-resume", samples: [s(30, 40), s(0, 55)], deadline });
  assert.equal(f.decision, "pause");
  assert.equal(new Date(f.resume_at).getTime(), resets * 1000);
});

test("pause-resume but the reset is after the deadline: stop instead", () => {
  const deadline = new Date(2026, 10, 25, 17, 0);
  const f = forecast({ ...base, policy: "pause-resume", samples: [s(30, 40), s(0, 55)], deadline });
  assert.equal(f.decision, "stop");
});

test("stop-on-limit never stops early", () => {
  const f = forecast({ ...base, policy: "stop-on-limit", samples: [s(30, 40), s(0, 55)], deadline: new Date(2026, 10, 25, 17, 0) });
  assert.equal(f.decision, "ok");
});

test("no deadline and the limit is near: stop", () => {
  const f = forecast({ ...base, samples: [s(30, 40), s(0, 55)], deadline: null });
  assert.equal(f.decision, "stop");
});

test("flat reading over a long span is bounded, not treated as zero", () => {
  const f = forecast({ ...base, samples: [s(60, 50), s(0, 50)], deadline: new Date(2026, 10, 25, 23, 0) });
  assert.equal(f.burn_pct_per_min > 0, true);
  assert.ok(f.limit_hit);
});

test("samples from an older window are ignored for the burn rate", () => {
  const old = sec(new Date(2026, 10, 25, 9, 0));
  const f = forecast({ ...base, samples: [s(50, 95, old), s(20, 5), s(0, 8)], deadline: null });
  assert.equal(f.pct, 8);
  assert.ok(f.burn_pct_per_min < 1);
});

test("stale flag", () => {
  const f = forecast({ ...base, samples: [s(60, 10), s(40, 12)], deadline: null });
  assert.equal(f.stale, true);
});
