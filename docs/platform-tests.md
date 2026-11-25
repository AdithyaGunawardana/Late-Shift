# Platform tests

These tests check the Claude Code behaviour that `design.md` §11 depends on. They were run on Claude Code 2.1.329
(VS Code extension, Windows) on 2026-11-21.

| # | Question | Result |
|---|---|---|
| 1 | Does `usage.json` keep updating while the main session waits on background agents? | **Pass (terminal CLI only).** See below. |
| 2 | Are background agents' API calls reflected in the main session's `rate_limits`? | **Likely pass.** See below. |
| 3 | Does a Haiku manager start nested workers on the model it passes? | **Pass.** |
| 4 | How does a usage limit surface, and can work resume? | **Partly answered** from the binary. A live test needs a real limit. |

## Test 3: nested model override

A Haiku agent started two nested `general-purpose` agents and asked each to report its model ID:

```
SELF: claude-haiku-5-5
A (model=sonnet): claude-sonnet-5-5      subagent_tokens: 42,847
B (no model):     claude-haiku-5-5       subagent_tokens: 49,255
```

- The per-call `model` override works, and nesting works.
- **Without `model`, a nested agent inherits its parent's model.** The manager must always pass the model.
- **Each start costs about 43–49k tokens of baseline**, even for a one-line answer. That is the system prompt
  plus tool definitions, most of it cached. Consequences for the design:
  - Give agents narrow `tools:` lists, so their prompts are smaller.
  - Prefer fewer, larger tasks: bundle small ones, size tasks at 45–90 minutes.
  - Make the manager cycle the only per-task overhead.

## Test 4: usage-limit behaviour (from the installed binary)

Claude Code has built-in handling for the usage limit:

- **The `autoContinueAtUsageLimit` setting** is described as: "When a claude.ai usage limit stops your
  session, wait for the limit to reset and continue the task automatically."
  - `/rate-limit-options` turns this waiting on or off.
  - It is cancelled if Claude Code exits during the wait.
  - It does not resume if the reset is more than 24 hours away.
- **The workflow message:** "Usage limit reached · resets at … Workflow paused; waiting agents re-run shortly
  after".
- **Interrupted agents are parked:** "Progress is preserved; resume an agent by sending it a message."

Consequences:
- **`pause-resume`:** rely on the built-in auto-continue and resume parked workers with `SendMessage`, instead
  of restarting them from their result file. Enabling the setting is a settings change, so it goes into the
  kickoff approval.
- **`stop-before-limit`:** still needs Late-Shift's own forecast (`design.md` §5), because the built-in feature
  only reacts after the limit is hit.

Still to observe in a real run: the exact text a nested worker or manager sees when the limit hits.

## Tests 1–2: status-line tap

The setup:
- `statusline/usage-tap.mjs` is configured in `.claude/settings.local.json` (git-ignored), with
  `refreshInterval: 30`.
- It logs to `.late-shift/usage-log.jsonl` while the `.late-shift/tap-log` file exists.

The script works when fed sample input. **But it never fired in the VS Code extension session**, across several
turns. Either the extension doesn't run `statusLine` scripts, or the new setting needs a reload.

**Terminal CLI run (03:34):** the tap fired at once and then every 30 s while the session was idle. That shows
`refreshInterval` keeps sampling without new messages.

- The first sample had `rate_limits: null`, because there had been no API response yet.
- After that, every sample carried `five_hour` and `seven_day`:
  `{"five_hour":{"used_percentage":7,"resets_at":1795226400},"seven_day":{"used_percentage":17,...}}`.
  The `used_percentage` values are whole numbers, and `resets_at` is in epoch seconds (07:30 local time).
- Keys available to the script: `session_id, transcript_path, cwd, scratchpad_dir, effort, model, workspace,
  version, output_style, cost, context_window, exceeds_200k_tokens, fast_mode, thinking, rate_limits`.

**Decision: run Late-Shift's dispatcher from the terminal CLI**, since the VS Code extension didn't run the
status line.

**Test 2 (03:39–03:41, new terminal session, one background agent):**

| Time | `five_hour` used | Session cost (USD) |
|---|---|---|
| 03:39:23 | no data yet | 0 |
| 03:39:40 | 8% | 0 |
| 03:39:53 | 8% | 0.26 |
| 03:40:23 | 9% | 0.54 |
| 03:40:24 | 10% | 0.56 |

- The cost and the percentage both rose between two 30 s refresh ticks while the main session was idle (it had
  ended its turn after launching the agent). That means the status line reflects the background agent's usage.
- Rough calibration: about $0.56 of session cost moved the window by 2 points, so about $0.2–0.3 per 1%.
  This is one data point, on one plan, so it needs more samples before the forecast relies on it.
- **Not yet separated:** I don't have the exact moment the agent finished, so "during" and "after" are not
  split cleanly. The jump at 03:40:23 happened without a new main-session message, which is the evidence.
- The 1% resolution is coarse. The forecast should use a window of several samples, not two.

**Open caveat:** a sample is re-emitted every 30 s, but the value may only change when that session receives an
API response. In the design, every dispatcher wake-up (cycle notification or heartbeat) makes an API call. So
the reading is at most one heartbeat old (~20–30 min), which is fine for forecasting. Test 2 checks whether it
also moves while nested agents are working.
