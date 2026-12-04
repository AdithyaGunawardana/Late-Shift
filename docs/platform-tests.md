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

## First end-to-end dry run (2026-11-25)

A five-task toy project, run from the terminal CLI with `--plugin-dir`.

**Confirmed:**
- `${CLAUDE_PLUGIN_ROOT}` is substituted inside agent bodies (the agents ran the CLI).
- Plugin agents resolve as `late-shift:strategist`, `late-shift:manager` and `late-shift:worker`.
- The per-call model was honored at every level (opus, haiku, sonnet).
- A denied action was logged as a blocker and not retried or worked around.
- Status-line usage samples were recorded throughout (3% to 12% of the 5h window).

**Problems found, and fixed:**

| Problem | Fix |
|---|---|
| The start confirmation was plain text at the end of a long message and was missed for 18 minutes | Ask with `AskUserQuestion` |
| An install approved in chat was still denied to the worker | Run permission-gated actions during kickoff, add a rule, or drop the task |
| The manager skipped verification on every task, because the kickoff's own files made the tree dirty | `late-shift verify` runs the command in a temporary worktree |
| PowerShell wrote `agenda.json` with a byte-order mark and the CLI could not parse it | The CLI strips it; agents write files with the Write tool |
| A partial task was retried although its cause was in the base branch | `blocked` for causes a retry cannot fix; retries run after fresh tasks; stacked `base_branch` |
| The report said the starting usage was not recorded | `start` records it |

**Overhead:** about 4.2 million input tokens (mostly cached) across 14 agent runs for three small tasks. The seven
manager runs were more than half of that. The manager is now self-contained (no skill or reference files per
cycle) and writes the report in its last cycle. This needs measuring again.

**Still not observed:** what a nested agent sees at a usage limit.

## Second dry run (2026-11-27)

Same toy project. All five items were done 21 minutes before the deadline.

- The verification gate ran and passed on all four tasks.
- The permission-gated install was handled at kickoff.
- Usage went from 11% to 17% of the 5h window (first run: 3% to 12%). About 3 million input tokens (mostly cached)
  across 12 agent runs; the manager's share fell from over half to about 38%.

| Problem | Fix |
|---|---|
| Three dialogs before the start | Settings are asked on the first run, then reused with one start dialog |
| First estimates far too high, so listed tasks were left out of the plan | Agent-minute estimate guide; a fixed list is always planned in full |
| A drift re-plan with nothing left to change | Skipped when no work remains, or when a fixed list runs fast |
| "Add discovered tasks" offered for a fixed list, which never takes them | Asked only for open-ended runs |
| Report lacked the start time and gave the wrong mode | `status --json` provides both |
| A brief gave the hard stop in UTC and the worker thought it had passed | `next --json` provides local times |

## Third check (2026-11-28): the new kickoff

Two tiny runs in a row. The first showed two dialogs (settings, start), the second one dialog offering the saved
settings. Both tasks were done and verified. Usage went from 6% to 9% for the two.

| Problem | Fix |
|---|---|
| The second report was written into the run folder, leaving the old one in the project root | `confirm` archives the old report; the manager writes to `report_path` |
| The notification did not reach the phone (no Remote Control) | Kickoff and README say so |
| The profile hard-coded a model name for commit attribution | Each agent uses its own session's line |
| In a short run the first heartbeat was due after the deadline | `heartbeat_minutes`: a third of the time left, 3 to 30 |

## Fourth check (2026-11-28): release candidate

Two tiny runs on a fresh project. Three dialogs on the first run, one on the second. The old report was archived and
the root report belonged to the new run. Each commit credited the model that made it, the profile named no model, and
the heartbeat was every 3 minutes. A Haiku worker miscounted failing tests (11 instead of 5); the dispatcher caught
it, and the worker is now told to copy the runner's summary line. Push notifications also need mobile push enabled in
`/config`.

## First real overnight runs (2026-12-03 and 2026-12-04)

Two runs on a real two-package project (a web app and a mobile app), started from the VS Code extension. Together
they finished 82 tasks, most of them committed on their own local branches, and both stopped at the 5-hour usage limit.

| What happened | Why | Fix in 0.1.1 |
|---|---|---|
| Each run ran about 2.5 hours into its 5-hour window, hit the limit, and never resumed | The run was started in plain words, so the kickoff and loop skill (user-only) was never loaded: no heartbeat, no usage data, no start dialog; nothing woke the session after the reset | The start skill can be loaded from plain requests; the heartbeat is required and checked |
| The main session failed with the same limit error as the manager | The limit blocks every call, so no pause logic can run at that moment | Documented; the wake-up procedure and `late-shift recover` do the recovery afterwards |
| A task stayed "in progress" and would have blocked the run forever | A cut-off agent never reports | `next` returns STALLED; `recover` puts it back to resume first |
| No usage data at all | The status-line script does not run in the VS Code extension | `late-shift doctor` says so at kickoff; the policy choice reflects it |
| Every verification (42 of 42) was "inconclusive" | The temporary checkout had no `node_modules` | Dependency folders are linked in; cleanup removes the links first and a test proves the real folder is untouched |
| About 20 finished tasks were marked "blocked" | The push and pull-request step was denied by the permission system | Publishing is not part of "done"; the report lists branches and push commands |
| 42 estimate-drift re-plans, mostly pointless | Running faster than planned re-planned every two tasks | Only when the queue could run dry before the deadline |
| No report for the night | The run died before wrap-up | A draft report is refreshed after every status change |

Cost: about 92 million input tokens (mostly cached) across both runs; the workers' share was larger than the
managers'. The first run's limit arrived after about 2.75 hours.
