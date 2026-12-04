# Usage-limit handling

Policy is `limit-policy` in `.late-shift/control.md`.

| Policy | Behavior |
|---|---|
| `stop-before-limit` (default) | The strategist plans an earlier effective deadline from `late-shift forecast`. The run ends cleanly before the limit |
| `pause-resume` | If the reset comes before the deadline, the strategist plans a pause (`pause_at`, `resume_at`); work resumes after the reset. If the reset is after the deadline, it behaves like `stop-before-limit` |
| `stop-on-limit` | No early stop is planned. On the first limit signal, stop, save and wrap up |

The CLI reads real samples from the status line (`.late-shift/usage-history.jsonl`). Each `late-shift next` call
re-checks the forecast and returns `REPLAN` when the plan ends too late.

## Signals

A limit signal is a tool or agent result, or an API error, that mentions a usage limit, a rate limit, "limit
reached", "resets at", an HTTP 429, or "Workflow paused; waiting agents re-run". Treat repeated overload errors the
same way.

The exact text a nested agent sees has not been observed yet. If you see anything that plausibly means the limit,
act on it as below and log the exact text with `late-shift log` so it can be learned from.

## What really happens at the limit (seen in real runs)

The limit blocks **every** call, the dispatcher's own included. The manager's agent fails with "You've hit your
5-hour limit · resets 8:40am", then the main session's next turn fails with the same message. Nobody gets to run
any pause logic at that moment. Everything depends on what wakes the session afterwards:
- Claude Code's own wait-and-continue (`autoContinueAtUsageLimit`), and/or
- the heartbeat (a session schedule), which fires once the session is idle and the limit has reset.

If neither exists, the run just stops. A task that was running is left "in progress"; on wake-up the dispatcher runs
`late-shift recover` first, which puts it back to resume first. Task status, the log and a draft report are
always on disk, so nothing is lost; the run is only late.

## Worker, on a signal

1. Stop starting new steps.
2. Commit progress on the task branch (or save files, for non-code work).
3. Write the result with status `paused-limit` and exact next steps.
4. Return `DONE: <ID> | status: paused-limit | ...` immediately.

## Manager, on a worker's `paused-limit` or a signal of its own

1. `late-shift mark <ID> paused-limit`.
2. Policy `stop-on-limit`: return `ACTION: WRAPUP | usage limit`.
3. Otherwise: return `ACTION: PAUSE | until <reset time if known, else "unknown">`.
4. Do not dispatch more work.

## Dispatcher, on `PAUSE`

- If Claude Code's own wait-and-continue is enabled for usage limits (`/rate-limit-options`, setting
  `autoContinueAtUsageLimit`), the session continues by itself after the reset. Interrupted agents are parked with
  their progress; resume one with a message instead of starting it again.
- Otherwise, rely on the heartbeat: it fires after the reset and the next `late-shift next` resumes the
  `paused-limit` task first (the CLI orders it first and tells the manager to continue from its result file).
- Paused time counts toward the deadline. If the deadline passes during the pause, the first successful wake-up
  does the wrap-up only.
