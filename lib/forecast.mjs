// Usage-limit forecast. Pure: takes samples and "now", returns a decision.
import { fmtLocal } from "./time.mjs";

/**
 * @param {object} o
 * @param {{at:number,pct:number,resets_at:number}[]} o.samples  epoch seconds; any order
 * @param {Date} o.now
 * @param {Date|null} o.deadline   the user's deadline (null = none)
 * @param {string} o.policy        stop-before-limit | pause-resume | stop-on-limit
 * @param {number} [o.marginPct]   safety margin, % of the window
 * @param {number} [o.wrapupMin]   minutes needed to wrap up before the limit
 * @param {number} [o.staleMin]    a newest sample older than this is flagged stale
 * @param {number} [o.lookbackMin] window used to measure the burn rate
 */
export function forecast({ samples, now, deadline, policy, marginPct = 5, wrapupMin = 10, staleMin = 15, lookbackMin = 30 }) {
  const nowMs = now.getTime();
  const sorted = [...samples].filter((s) => Number.isFinite(s?.pct) && Number.isFinite(s?.at)).sort((a, b) => a.at - b.at);
  if (sorted.length === 0) return { status: "no-data", decision: "ok", reason: "no usage samples" };

  const cur = sorted.at(-1);
  const out = {
    status: "ok",
    decision: "ok",
    pct: cur.pct,
    resets_at: cur.resets_at ? new Date(cur.resets_at * 1000).toISOString() : null,
    sample_age_min: Math.round((nowMs - cur.at * 1000) / 60000),
    stale: nowMs - cur.at * 1000 > staleMin * 60000,
  };
  if (cur.resets_at && cur.resets_at * 1000 <= nowMs) {
    return { ...out, status: "window-reset", reason: "the 5h window reset since the last sample; wait for a fresh one" };
  }

  // Burn rate: same window only, preferring the recent lookback.
  const inWindow = sorted.filter((s) => s.resets_at === cur.resets_at);
  const recent = inWindow.filter((s) => s.at >= cur.at - lookbackMin * 60);
  const base = recent.length >= 2 && recent.at(-1).pct > recent[0].pct ? recent : inWindow;
  const first = base[0];
  const spanMin = (cur.at - first.at) / 60;
  let burn = null; // % per minute
  if (spanMin >= 2) {
    const raw = (cur.pct - first.pct) / spanMin;
    // Whole-percent samples: a flat reading means "less than 1% over the span", so bound it rather than assume 0.
    burn = raw > 0 ? raw : spanMin >= 10 ? 1 / spanMin : null;
  }
  out.burn_pct_per_min = burn === null ? null : Number(burn.toFixed(4));
  if (burn === null) return { ...out, status: "insufficient-data", reason: "not enough samples to measure the burn rate" };

  const remaining = 100 - marginPct - cur.pct;
  const limitHit = new Date(nowMs + Math.max(0, remaining / burn) * 60000);
  out.limit_hit = limitHit.toISOString();
  out.limit_hit_local = fmtLocal(limitHit);

  if (policy === "stop-on-limit") return { ...out, reason: "policy stop-on-limit: never stop early; the run ends on the first limit signal" };
  if (deadline && limitHit.getTime() >= deadline.getTime()) return { ...out, reason: "the limit is not expected before the deadline" };

  const stopBy = new Date(Math.max(nowMs, limitHit.getTime() - wrapupMin * 60000));
  const resetsMs = cur.resets_at ? cur.resets_at * 1000 : null;
  const resumeOk = policy === "pause-resume" && resetsMs !== null && (!deadline || resetsMs < deadline.getTime());
  if (resumeOk) {
    return {
      ...out,
      decision: "pause",
      pause_at: stopBy.toISOString(),
      resume_at: new Date(resetsMs).toISOString(),
      effective_deadline: deadline ? deadline.toISOString() : null,
      reason: "the limit hits before the deadline but resets before it too: pause, then resume",
    };
  }
  return {
    ...out,
    decision: "stop",
    effective_deadline: stopBy.toISOString(),
    effective_deadline_local: fmtLocal(stopBy),
    reason: deadline
      ? "the limit hits before the deadline and the reset is after it: finish before the limit"
      : "no deadline and the limit is approaching: finish before the limit",
  };
}
