# Late-Shift

Plan and run unattended Claude Code work while you are away or asleep, against a deadline, a task list, and your
5-hour usage limit.

Tell it "work on the backlog until 7am" or "do these five tasks before 5pm". A **strategist** works out what fits
in the time you have left, picks a model for each task, and writes the plan. A **manager** hands tasks to
**workers** one at a time and checks every result before trusting it (including running your tests on the task
branch in a temporary worktree). In the morning you get a short report of
what was done, what is blocked, and what needs a decision.

> **Status: early version (0.1).** The CLI has automated tests, and the whole loop has run on small trial projects.
> It has not yet done a long overnight run. Expect rough edges and read the report before trusting the work.

## How it works

```text
You ──► /late-shift:start ──► kickoff (you are present)
                              profile, pre-flight, a few questions, plan, "go"
                                 │
Dispatcher (this session) ◄──────┘  runs the loop, owns the heartbeat
 ├─ Strategist (Opus, rarely)       what, in what order, on which model, by when
 └─ Manager (Haiku, per task)       picks the next task, briefs a worker, verifies the result
     └─ Worker (Sonnet or Opus)     does exactly one task
```

- **The clock and queue are code, not prompts.** A small CLI (`bin/late-shift.mjs`) does the time, queue and
  usage-limit arithmetic, so the agents spend tokens on judgment only.
- **The plan adapts.** Change the deadline, hit a task that fails twice, or let the estimates drift, and the
  strategist re-plans. Everything else stays cheap.
- **It plans around the usage limit.** A status-line script records your 5-hour window usage. If the limit would
  arrive before your deadline, the run ends cleanly before it (or pauses and resumes, if you chose that).
- **Nothing runs without your yes.** All questions are asked once, at kickoff. After you confirm, the agents never
  ask; anything that needs you goes into the report.

## Requirements

- Claude Code (a recent version with plugin support). Prefer the **terminal CLI**: the VS Code extension does not
  run status-line scripts, so there the run has no usage data and cannot see the 5-hour limit coming (`late-shift
  doctor` tells you).
- Node.js 18 or newer.
- A Claude Pro, Max or Ultra plan for the usage data (without it, the run still works but cannot stop early for
  the limit).
- The computer awake and the session open for the whole run. The heartbeat only fires while Claude Code is
  running.
- A permission setup that lets the agents work unattended. A permission prompt nobody answers stalls the run, so
  the kickoff checks your verify command first.

## Install

Inside Claude Code:

```text
/plugin marketplace add AdithyaGunawardana/Late-Shift
/plugin install late-shift@late-shift
```

The marketplace is read from `main`, which holds the latest release. To try the development version, use a local
checkout instead:

```text
claude --plugin-dir /path/to/Late-Shift
```

## Quick start

You can also just ask in plain words ("I'm going to sleep, keep working until 7am"); Claude starts the same kickoff.

```text
/late-shift:start work on the open issues until 07:00
/late-shift:start do these 3 tasks before 5pm: add retry to the upload client; fix the date parsing bug; update the docs
```

The first time in a project, Late-Shift asks a few questions and writes `.claude/late-shift.md` (how to verify
work, what agents must never do, your git rules), then asks for your run settings: how to handle the usage limit,
what to do if not everything fits, notifications, and (for open-ended runs) whether newly discovered tasks may run.
It shows the plan and waits for you to start it. Later runs ask only once: whether to start with last time's
settings, or change them.

### Run modes

| You say | Scope | The run ends when |
|---|---|---|
| "work till 9pm" | the backlog and your goal | the deadline (or earlier, to stay under the usage limit) |
| "do these 5 tasks" | exactly those tasks | they are all done, blocked, or given up on |
| "do these before 8pm" | exactly those tasks | all are done or the deadline arrives, whichever is first |

Tasks that were not finished are listed in the report with the reason.

### While it runs

| Command | What it does |
|---|---|
| `/late-shift:status` | time left, task statuses, usage forecast |
| `/late-shift:deadline 6pm` | extend or shorten the run; the strategist re-plans |
| `/late-shift:stop` | wrap up gracefully |

You can also edit `.late-shift/control.md` by hand (deadline, limit policy, stop).

### In the morning

Read `LATE_SHIFT_REPORT.md` (earlier reports are moved into their run folder): a summary first, then blockers, decisions for you, manual checks, proposed tasks, what
is done, and what is not. Finished work is on task branches, or merged locally if your profile says so. Nothing is
ever pushed.

## Models

The strategist picks the cheapest model likely to finish each task: Haiku for mechanical work, Sonnet for
well-specified coding and routine research or writing, Opus for unclear design, hard debugging and deep analysis. A
task that fails on a cheaper model is retried one step up.

## Files

| Path | Purpose |
|---|---|
| `.claude/late-shift.md` | your project profile (commit it if you like) |
| `.late-shift/` | run state, logs, briefs, results, usage samples (git-ignored) |
| `LATE_SHIFT_REPORT.md` | the morning report (git-ignored) |

See [docs/design.md](docs/design.md) for the full design and [docs/platform-tests.md](docs/platform-tests.md) for
what was verified about Claude Code itself.

## Limits to know about

- A push notification reaches your phone only when Remote Control is connected and mobile push is enabled in
  `/config`. Otherwise you see it in the terminal.
- Approving something in chat does not grant a tool permission. Anything that would prompt (an install, a
  download) is run or allowed during kickoff, or the task is dropped.
- Usage numbers are whole percents and the forecast is a straight-line estimate. It keeps a safety margin
  (`limit-margin`, default 5%), but a sudden burst can still reach the limit early.
- **When you hit the 5-hour limit, everything stops** (the main session too), and only something already scheduled
  can wake it afterwards: Claude Code's own wait-and-continue (`autoContinueAtUsageLimit`) and/or the heartbeat.
  "Pause and resume" is best effort: it needs the session to stay open, and it has not been proven over a full
  night. A task that was cut off resumes first (`late-shift recover`). A real night used up the window in about
  2.5 hours, so plan for the work to stop and restart rather than run straight through.
- Unattended runs are normally denied `git push` and `gh pr create`. Finished work stays on local branches, and
  the report lists them with the push commands.
- The report is always current: a draft is refreshed after every status change, so a run that is cut off still
  leaves one.
- One worker runs at a time. Parallel workers in separate worktrees are planned for a later version.
- Projects without git get a private shadow repository for the same branch and rollback rules (planned; the
  profile already has the setting).

## Development

```text
npm test                 # CLI, scheduling, forecast, verify, plugin file checks
claude plugin validate . # check the manifest, skills and agents
```

The git workflow is in [docs/git-workflow.md](docs/git-workflow.md).

## License

MIT. See [LICENSE](LICENSE).
