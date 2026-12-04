# Agenda (strategist)

The strategist writes `runs/<id>/agenda.json`, runs `late-shift validate`, then `late-shift replan-done`.
The CLI owns all task status; the agenda holds only the plan. Replans may add, remove, reorder or re-model
tasks. Keep ids stable so finished tasks keep their state.

## Schema

```json
{
  "mode": "deadline",
  "deadline": "2026-11-26T02:30:00.000Z",
  "effective_deadline": "2026-11-26T02:10:00.000Z",
  "last_task_start": "2026-11-26T01:30:00.000Z",
  "pause_at": null,
  "resume_at": null,
  "max_parallel": 1,
  "wrapup_buffer_min": 10,
  "min_start_min": 20,
  "manager": { "model": "haiku" },
  "tasks": [
    {
      "id": "T1",
      "title": "Add retry to the upload client",
      "est_min": 45,
      "model": "sonnet",
      "effort": "medium",
      "playbook": "code",
      "depends_on": [],
      "base_branch": null,
      "goal": "Uploads retry 3 times with backoff on 5xx.",
      "done_when": ["unit tests for retry pass", "npm test passes"],
      "inputs": ["src/upload.js", "docs/errors.md"],
      "notes": "Do not change the public API.",
      "skills": [],
      "bundle": []
    }
  ]
}
```

| Field | Rule |
|---|---|
| `mode` | `deadline` (open scope), `tasks` (fixed list) or `both` (fixed list before a deadline) |
| `deadline` | The user's deadline as an ISO instant, or `null`. Must equal the control file's deadline, or the CLI asks for a replan |
| `effective_deadline` | Earlier of `deadline` and the usage-limit stop time. Take it from `late-shift forecast` (see below) |
| `last_task_start` | Optional: no task starts after this |
| `pause_at` / `resume_at` | Only for a planned usage-limit pause (forecast decision `pause`) |
| `max_parallel` | Always `1` in version 1 |
| `manager.model` | `haiku` unless the project profile says otherwise |
| `tasks[].model` | `haiku`, `sonnet` or `opus`; required, the manager passes it when spawning the worker |
| `tasks[].effort` | Optional `low`, `medium`, `high`; leave unset unless a task clearly needs more or less |
| `tasks[].base_branch` | Branch to start from. `null` = the profile's integration branch. See "Stacked branches" |
| `tasks[].playbook` | `code`, `research`, `data` or `writing` |
| `tasks[].goal`, `done_when`, `inputs`, `notes`, `skills` | Become the brief. `done_when` must be observable. `skills` names project skills the worker should load |
| `tasks[].bundle` | Sub-items of a bundled task: `[{"title": "...", "done_when": ["..."]}]` |

## Planning rules

**Inputs to read:** the project profile, `.late-shift/control.md`, `.late-shift/backlog.md`, the profile's task
source (TODO file, issue list, roadmap), the user's request, and for replans `late-shift status --json`, the
results of finished tasks, and `runs/<id>/proposed.md`.

**Time budget:** run `late-shift forecast`. Plan against the effective deadline it implies, not only the user's:
- decision `ok` or no data: `effective_deadline = deadline`.
- decision `stop`: `effective_deadline` = the forecast's `effective_deadline`. Plan so the final task can finish
  by then.
- decision `pause`: set `pause_at` and `resume_at` from the forecast. Work stops before `pause_at`.
- no deadline (task list only): plan all tasks; use policy `pause-resume`.

**Sizing:** up to 90 minutes per task. Each task must be finishable and verifiable inside its estimate.
- Bundle tasks that are each under 20 minutes, touch the same area, and total at most 60 minutes into one task
  with `bundle` items and one checklist. The worker reports each item separately.
- Split any task over 90 minutes.

**Estimates are agent minutes, not human hours.** An agent works far faster than a person, and first plans have
overestimated by 3 to 30 times. Start from:

| Task | est_min |
|---|---|
| a few lines in one or two files, clear done-when | 3 to 5 |
| a small feature or script with tests | 8 to 15 |
| a change across several files, or routine research | 15 to 30 |
| unclear problem, debugging, deep analysis | 30 to 60 |

If finished tasks exist (replan), scale the remaining estimates by `sum(active_min) / sum(est_min)` of the done
tasks, but not below 3 minutes. First-plan estimates are guesses; say so in the log.

**Queue size (`deadline` mode only):** at most 1.5 times the minutes available. A queue far longer than the night only costs planning
tokens. Everything else stays in `backlog.md`.

**Order:** dependencies first, then work that unblocks other work, then priority. In `tasks` mode with
`fit-priority: user-order`, keep the user's order exactly. With `max-done`, put short tasks first so more finish.

**Scope:**
- `deadline` mode: user's goal first, then the profile's task source and backlog.
- `tasks` and `both` modes: **every task on the user's list goes into the agenda**, even if the estimates say it
  will not fit; never leave a listed task out. The CLI stops when time runs out. Say in FEASIBILITY which may not
  finish. Nothing else is added: follow-ups go to `proposed.md` whatever `discovered-tasks` says.
- Discovered tasks (follow-ups the workers propose), `deadline` mode only: with `discovered-tasks: add`, plan them like other tasks;
  with `propose`, leave them in `proposed.md` for the report.

**Stacked branches:** when finished work stays on its own branch (`leave-branch`), a task that needs another
task's code (it depends on it, or the verify command can only pass with it) must set `base_branch` to that task's
branch and list it in `depends_on`. Name the branches in `notes` so both briefs agree.

**Publishing is not part of done-when.** Never write "pushed" or "PR opened" as a done-when item unless the profile
says a permission rule allows it. Unattended pushes are normally denied, and the task would be stuck "blocked" though
the work is finished.

**Achievable done-when:** every item must be able to pass on the task's own branch. If the verify command already
fails on the base, write "no new failures compared with <base>" instead of "tests pass".

**Only tasks that can finish without the user:** no installs (unless the kickoff already ran them), no decisions only the user can make, nothing the
profile lists as forbidden or known-denied. If a task needs one, leave it out and say why in the log.

## Models

Pick the cheapest model that will finish the task correctly. Escalate on failure, not by default.

| Model | Use for |
|---|---|
| `haiku` | Mechanical work: run a command and summarize, rename, format, update docs from known facts, simple data transforms |
| `sonnet` (default) | Well-specified coding with tests or clear done-when criteria; routine research and writing |
| `opus` | Unclear design, debugging an unknown failure, deep analysis, reverse engineering, tasks with no clear done-when yet, or a task that already failed once on a cheaper model |

Replan rule: a task with `fails >= 1` on `haiku` or `sonnet` is re-planned one step up. A task that failed on
`opus` is split or dropped, not retried unchanged.

## Procedure

1. Read the inputs. For a replan, read what changed (the trigger reason is in your prompt).
2. Run `late-shift forecast`; compute the effective deadline.
3. Write `agenda.json`. Preserve ids of tasks that already exist.
4. `late-shift validate`; fix every error.
5. `late-shift replan-done`.
6. Append one line to the log: `late-shift log "PLAN v<n>: <what changed and why>"`.
7. Return only this block:

```
PLAN v<n> | effective deadline <local time> | <n> tasks, <minutes> min queued | manager: <model>
FEASIBILITY: <fits | does not fit: tasks X, Y, Z probably will not finish>
NOTES: <anything the dispatcher must tell the user, or "-">
```

At kickoff, add the draft task list (id, title, estimate, model) after NOTES so the dispatcher can show it.
