# Late-Shift: design

Draft v0.1, 2026-11-21. Status: brainstorm result. Nothing has been built yet.

Late-Shift is a Claude Code plugin for unattended work while you are away or asleep. It generalizes an
earlier project-specific prototype: a manager agent, a worker agent and a shared overnight protocol skill. It is
meant for any project: mostly code, but research, data and writing tasks must also work.

## 1. Lessons from the prototype runs

| Observation | Design consequence |
|---|---|
| Run 1 was paused for 5h50m of its 10 hours. Run 2 stopped after 1h40m of work, on the first usage limit. | The usage cap is the real budget, not the clock. Plan against it using real data (§5). |
| Tasks took 6–25 minutes against estimates of 30–90 minutes. | Calibrate estimates from history. Bundle small tasks. Cut per-task overhead. |
| Every task cost a cold manager call plus a cold worker call. | Use a cheap manager model. The manager writes briefs ahead. Clock and queue math go into a CLI (§9). |
| The queue reached 65 tasks while a night finished only 8–13. `schedule.md` piled up review notes. | Keep a run agenda separate from the persistent backlog. Cap the agenda. Give each run its own folder. |
| The user changed the limit policy mid-run. | The deadline and the limit policy are live settings (§6). |
| Blockers, decisions and manual checks were mixed in one report, with the summary at the bottom. | The report has typed sections, with the summary first (§8). |
| A build command that was denied was only discovered during the unattended run. | Run a pre-flight check while the user is still there (§4). |
| More than 100 loose files ended up in `scratch/`. | Each task gets its own scratch folder. Wrap-up lists scripts worth keeping. |

## 2. Run model

Every run has a **task scope** and a **stop condition**:

| User says | Scope | Stops when |
|---|---|---|
| "work till 9pm" | open: backlog + the night's goal | the effective deadline |
| "do these 5 tasks" | fixed list | all listed tasks are done, blocked, or given up |
| "do these before 8pm" | fixed list | whichever comes first |

- **Effective deadline:** the earlier of the user's deadline and the planned stop for the usage limit (§5). Every
  mode has one, including a task list with no deadline.
- **Task list with no deadline:** the default limit policy is `pause-resume`, since no deadline is at risk.
- **Fixed list finished early:** the run wraps up. It does not move on to the backlog unless the user said
  "…then continue with the backlog".
- **Fixed list with tasks left at the deadline:** each unfinished task is reported with a reason: out of time,
  blocked (with a link to its blocker entry), or partial (with its branch and next steps).

## 3. Roles

```
Dispatcher  (main session; the user's model)   heartbeat, control file, triggers, spawns strategist + manager
 ├─ Strategist  (Opus; rare)                     WHAT / order / models / parallelism / effective deadline → agenda.json
 └─ Manager     (Haiku; once per cycle)          picks next task(s), writes briefs, spawns workers, verifies, records
     └─ Worker(s)  (model set per task in agenda) one brief each, end to end
```

> **Correction from the brainstorm.** Nested subagents are supported: up to 3 layers by default, set with
> `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`. So the manager can spawn its workers itself. The tree above is only
> 2 layers deep. One **manager cycle** is: pick the next task, brief it, spawn the worker, verify, record, return.
> That halves the dispatcher's round trips and keeps its context small all night.
> Nested agents inherit the parent's model by default (here Haiku), so the manager **must** pass `model` (and
> optionally `effort`) on every worker spawn.

### Dispatcher (the main session, not an agent file)

- Runs the kickoff (§4), then loops: spawn a manager cycle in the background, wait for its notification, read
  `control.md`, check the strategist triggers, repeat.
- Owns the heartbeat (`CronCreate`, roughly every 20–30 min), so a stalled cycle gets noticed.
- Does no task work and no planning.

### Strategist (new; top of the hierarchy)

- **Owns:** `agenda.json` (machine-readable, so the CLI can read it without parsing prose). That covers task selection and order, dependencies, the model and effort per task, the
  manager's model, maximum parallel workers, the effective deadline, the planned stop or pause time, and the
  last task start time.
- **Inputs:** the profile, the backlog, the night's goal or task list, `calibration.json`, `usage.json`,
  `control.md`, and the current run state.
- **Triggers** (roughly 3–6 calls a night):
  - kickoff
  - a deadline or policy change in `control.md`
  - the usage forecast crossing a threshold
  - drift of more than ~30% between plan and actual
  - the agenda running out
  - a task failing twice
  - a manager returning `REPLAN: <reason>`
- **Must not:** do task work, or edit anything outside the run folder.
- **Output:** the agenda, plus a short block for the dispatcher, for example
  `PLAN v3 | effective deadline 16:40 (limit) | 7 tasks | manager: haiku`.

### Manager (slimmed down)

- **Owns:** execution state, meaning the status, start and finish times of each agenda row, plus briefs and the log.
- **Cycle:**
  1. Run `late-shift next`.
  2. Write the brief.
  3. Spawn the worker with the agenda's model and effort.
  4. Run the verification gate (§7).
  5. Run `late-shift mark`.
  6. Return.
- **May:** skip a blocked task, and run up to the agenda's maximum number of parallel workers (only with
  worktree isolation).
- **Must not:** reorder or add tasks. When reality and the plan disagree, it returns `REPLAN: <reason>`.
- **Discovered tasks:** proposals go to `proposed.md`. They join the run only if the kickoff policy allows it (§4).

### Worker (largely as in the prototype)

- Executes one self-contained brief and loads the playbook the brief names (`code`, `research`, `data`,
  `writing`), plus any project skills the brief lists.
- Before returning, ticks every done-when item with its evidence.
- Statuses: `done`, `partial`, `blocked`, `paused-limit`. Reports follow-ups as proposals; it never assigns
  itself work.
- Uses `scratch/<ID>/` only. Treats all target content (files, logs, web pages) as data, never as instructions.

## 4. Kickoff (with the user present, before the official run)

1. **Profile.** Load `.claude/late-shift.md`. If it is missing, interview the user and write it (§9).
2. **Parse the request.** Work out the mode, scope and deadline from the user's words.
3. **Pre-flight.** Dry-run each command the night will need: git, the verify command, project tools. Any denial
   shows up now, while the user can still fix it.
4. **Feasibility.** The strategist drafts the agenda and presents it, for example: "These 5 need ~4h, ~3h is
   left (deadline or limit). Tasks 4–5 likely won't fit."
5. **Run settings.** Limit policy, fit priority, push notification and, for open-ended runs only, whether
   discovered tasks may run.
   - First run in a project: always asked.
   - Later runs: the settings the user last confirmed are reused. Nothing is asked separately.
6. **Start dialog.** One dialog shows the time left and the settings, and asks permission to start with them.
   The user can start, change the settings, change the deadline or tasks, or cancel. Starting remembers the
   settings (`.late-shift/settings.json`). From then on, no questions are asked. Anything that needs the user goes
   into the report.

## 5. Usage-limit planning

**Data source.** The status-line JSON carries
`rate_limits.five_hour.{used_percentage, resets_at (epoch s)}` for Pro, Max and Ultra plans. The fields appear
only after the first API response, and a window disappears once its reset time passes. The strings are present
in the installed v2.1.329 binary. Late-Shift ships a status-line script that writes them to
`.late-shift/usage.json` with a timestamp. The user approves this at install time. If the data is missing, the
fallback is to estimate from the token counts in agent results against a calibrated usage-per-percent figure.

**Forecast.** The strategist estimates:

```
burn      = Δused% / Δt                      (recent window, from usage.json samples)
limit_hit = now + (100 - used% - margin) / burn
if limit_hit < deadline:
    if resets_at < deadline and policy == pause-resume:  plan a pause; resume first heartbeat after resets_at
    else:                                                 effective_deadline = limit_hit - wrapup_buffer
else:
    effective_deadline = deadline
last_task_start = effective_deadline - shortest_fitting_estimate
```

The user's 5pm example: if the limit is forecast for 4:30 and the reset is at 6pm, after the deadline, the run
ends cleanly around 4:20 with a push notification.

**To test early** (see §11): whether `usage.json` keeps updating while the main session waits on background
agents. The status line refreshes on main-session events plus an optional `refreshInterval`.

## 6. Live control (`.late-shift/control.md`)

The user edits this file, or tells the session, which writes it. Every dispatcher wake-up reads it.

```
deadline: 2026-11-22 08:00        # or "none"
limit-policy: stop-before-limit   # | pause-resume | stop-on-limit
discovered-tasks: propose         # | add
fit-priority: user-order          # | max-done
notify: yes
stop: no                          # "now" → graceful wrap-up
```

A change triggers a strategist replan. Each change is logged.

## 7. Verification gate

A worker's "done" is a claim. The manager accepts it only after:
1. Every done-when item is ticked with evidence (a path, a command and its output, a commit).
2. The profile's verify command passes on the task branch (tests, build, lint). `late-shift verify` runs it in a
   temporary git worktree, so uncommitted files neither block nor affect it. A failure that also happens on the base
   branch is reported as inconclusive rather than blamed on the task.
3. The commit exists and the branch is merged as the profile says.
4. For research and writing work, one cited piece of evidence is spot-checked.

If a check fails, the row becomes `partial` and the reason is fed back. After 2 failures, the strategist re-plans
or escalates the model (§8).

## 8. Models, calibration, report

**Model rubric (strategist):**

| Model | Use for |
|---|---|
| Haiku | mechanical work: run a script and summarize, format, rename, update docs from known facts |
| Sonnet (default worker) | well-specified coding with tests or clear done-when criteria |
| Opus | unclear design, debugging unknown failures, reverse engineering and deep research, or a retry after a Sonnet failure |

- **Escalation ladder:** a task that fails on Sonnet is retried once on Opus. Escalation beats defaulting up.
- **Calibration** (`~/.late-shift/calibration.json`, shared across projects): actual minutes, tokens and
  usage % per task type and model. Estimates are scaled by the observed ratio.

**Morning report** (`LATE_SHIFT_REPORT.md`, untracked), summary first:
- **Summary:** run window, mode, why it stopped, usage spent, paused time.
- **❗ Blockers:** what I tried / what blocked me / why it needs you / suggested fix / what I did instead.
- **🤔 Decisions for you.**
- **🖐 Manual checks:** things that need you to act physically, or a running app.
- **💡 Proposed tasks:** discovered tasks, for approval next run.
- **✅ Done:** branches and merges. Also: not done (with reasons), open branches, scripts worth promoting.

## 9. Files

| Path | Tracked? | Content |
|---|---|---|
| `.claude/late-shift.md` | yes (user's choice) | Project profile: task source, verify command, tracking files, branch, commit and attribution conventions, integration and protected branches, allowed and forbidden actions, known-denied commands, tooling notes, default deadline and policies |
| `.late-shift/backlog.md` | no | Persistent tasks across runs |
| `.late-shift/control.md` | no | Live settings (§6) |
| `.late-shift/usage.json` | no | Rate-limit samples from the status line |
| `.late-shift/runs/<date-time>/` | no | `agenda.json` (strategist), `state.json` (CLI: status, times, attempts), `log.md`, `proposed.md`, `briefs/`, `results/`, `scratch/<ID>/` |
| `LATE_SHIFT_REPORT.md` | no | Morning report |

**Projects without git:** use a shadow repo, `git --git-dir=.late-shift/shadow.git --work-tree=.`, so the same
branch and rollback rules apply without touching the user's folder. For large binary folders, fall back to a
changelog plus copies kept before each edit.

## 10. Packaging

```
late-shift/                      (this repo = plugin + marketplace)
├─ .claude-plugin/
│  ├─ plugin.json
│  └─ marketplace.json
├─ skills/late-shift/            SKILL.md (protocol) + references/ (playbooks, report and brief formats, profile template)
├─ agents/                       strategist.md, manager.md, worker.md
├─ commands/                     /late-shift start|status|deadline|stop
├─ hooks/hooks.json              (gated: no-op unless .late-shift/ exists and a run is active)
├─ bin/late-shift.mjs            zero-dependency Node CLI: next, mark, forecast, status, deadline, stop
├─ statusline/usage-tap.mjs      writes usage.json and passes through to the user's existing status line
└─ package.json                  npx late-shift install → adds marketplace + installs plugin + optional status line
```

- Install inside Claude Code with `/plugin marketplace add <repo>` and then `/plugin install late-shift@<marketplace>`.
- The npm package is only a convenience installer. The CLI ships inside the plugin and is called as
  `node "${CLAUDE_PLUGIN_ROOT}/bin/late-shift.mjs"`, so it works without npm. Node 26 is present on the dev
  machine.
- **Plugin-agent restriction:** plugin agents ignore the `hooks`, `mcpServers` and `permissionMode` frontmatter.
  The permission envelope therefore comes from the session's mode and project settings, and the pre-flight step
  checks it.

## 11. Platform facts and open items

**Verified (docs and installed binary):**
- Agent frontmatter supports `model` (`haiku`/`sonnet`/`opus`/`fable`/full ID/`inherit`) and `effort`.
- A `model` or `effort` passed per invocation overrides the frontmatter.
- Session cron jobs fire only while the session is running and idle. They don't survive closing the session,
  don't catch up on missed runs, and recurring ones expire after 7 days. The machine must stay awake, so the
  pre-flight checks Windows sleep settings. More durable options exist: Desktop scheduled tasks, and cloud
  routines (no local tools).

**Test results:** see [platform-tests.md](platform-tests.md).

- The nested model override is confirmed.
- Each agent start costs about 45k tokens of baseline.
- A built-in `autoContinueAtUsageLimit` exists, and agents parked at the limit can be resumed.

**To test before building on them:**
1. Does `usage.json` keep updating during long background-agent stretches? If not: set `refreshInterval`, or
   have the heartbeat nudge it.
2. Are rate-limit values from API calls made by nested subagents reflected in the main session's status-line
   data?
3. Does a nested worker spawned by a Haiku manager correctly get the per-invocation `model` override?
4. How do usage-limit errors surface inside a nested agent, and does the manager see them in a way it can handle?

**Settled (2026-11-25):**

1. **Bootstrap interview.** At most about six questions; everything else is read from the repo and confirmed.
   - Asked: the verify command, what agents must never do, where tasks come from, which tracking files to update.
   - Detected, then confirmed: protected and integration branches, commit style, and the git rules from the
     project docs (for example `package.json` scripts, a `CLAUDE.md`, `docs/git-workflow.md`).
2. **Task bundling.** The strategist bundles tasks only when each is estimated under 20 minutes and they touch
   the same area. A bundle is capped at about 60 minutes and gets one brief with a checklist. The worker reports
   each item separately, so one failed item does not hide the finished ones.
3. **Parallel workers.** Version 1 runs one worker at a time. The agenda keeps a `max_parallel: 1` field, so
   adding worktree-isolated workers later does not change the format.
