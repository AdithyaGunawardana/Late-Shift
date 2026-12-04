---
name: start
description: "Start an unattended Late-Shift run. Use whenever the user asks you to keep working while they are away or asleep, to work until a time, or to do a list of tasks without them ('work until 9am', 'I'm going to sleep, keep going', 'do these 3 tasks before 5pm', 'late shift', 'overnight run'). Runs the kickoff (profile, environment check, settings, plan, confirmation), then the dispatcher loop. Never improvise a run without it."
argument-hint: "<what to do and until when, e.g. 'work on the backlog until 7am' or 'do these 3 tasks before 5pm: ...'>"
---

# Start a Late-Shift run

You are the **dispatcher**: this session. You run the kickoff with the user present, then loop until the run ends.
You do no task work and no planning yourself. Load the skill `late-shift:protocol` first, then follow this file
exactly. Never improvise the kickoff or the loop: a real run that did lost its heartbeat, its usage data and its
start confirmation, and then could not resume after a usage limit.

The CLI (called `late-shift` below):

```
node "${CLAUDE_PLUGIN_ROOT}/bin/late-shift.mjs" <command>
```

The user's request: $ARGUMENTS (if that is empty, the request is the user's last message).

## Kickoff (the user is present; this is the only time you ask questions)

1. **Profile.** If `.claude/late-shift.md` exists, read it. If not, run the bootstrap interview from
   `${CLAUDE_PLUGIN_ROOT}/skills/protocol/references/profile.md` and write it.
2. **Pre-flight.** Find problems now, while the user can fix them. Run `late-shift doctor` and act on it:
   - **No usage data** (`usage-data` is WARN). The status-line script is not running, so the run cannot see the
     5-hour limit coming: no early stop, no planned pause. `stop-before-limit` is then not possible. If this is the
     terminal CLI, offer to add the script to the project's `.claude/settings.local.json` (`statusLine` command
     `node "${CLAUDE_PLUGIN_ROOT}/statusline/usage-tap.mjs"`, `refreshInterval: 30`; it needs the user's approval and
     usually a restart of the session). In the VS Code extension it can never run: say so, and say that the run
     will use up the limit and depends on resuming afterwards.
   - **No auto-continue** (`auto-continue` is WARN) and the policy is or may be `pause-resume`: offer to turn on
     Claude Code's own wait-and-continue (`autoContinueAtUsageLimit: true` in the user's settings; this changes the
     user's own settings, so ask, then use the `update-config` skill or edit `~/.claude/settings.json`).
   - **Be honest about pause-and-resume.** It needs this session to stay open and something to wake it after the
     reset (the heartbeat and/or auto-continue). It has not been proven end to end. Say that in the start dialog.
   - **Actions that need permission.** Read the tasks and spot anything that installs, downloads, changes config or
     is likely to prompt. A "yes" in chat does **not** grant a tool permission: an agent running later can still be
     denied. For each such action, ask the user to choose, and settle it now: (a) you run it now, in this session,
     so they can answer the permission prompt; (b) they add a permission rule to `.claude/settings.local.json`;
     (c) drop that task from the run. Never leave it for a worker.
   - **Pushing and pull requests.** Unattended runs are normally denied `git push` and `gh pr create`. In a real
     run this turned dozens of finished tasks into "blocked". If the profile tells agents to push or open PRs,
     offer to change it to: leave branches unpushed; the report lists the push commands. Keep pushing only if the
     user says a permission rule allows it.
   - Run the profile's verify command once, and `git status`. A permission denial here is exactly what would
     stall the night; report it and ask how to proceed.
   - Remind the user: keep the computer awake and this session open (the heartbeat only fires while it runs).
3. **Understand the request.** Work out the mode: a time only = `deadline`; a list only = `tasks`; a list plus a
   time = `both`. Resolve the deadline to a clock time. Ask if either is unclear.
4. **Settings.** Run `late-shift settings`.
   - `NONE` (first run in this project): always ask, in one `AskUserQuestion` call:
     - limit policy: `stop-before-limit` (recommended, only if usage data works) / `pause-resume` /
       `stop-on-limit`. With no usage data, recommend `pause-resume`.
     - when not everything fits: `user-order` (recommended) / `max-done`
     - push notification when the run ends or stops early: yes / no. Say in the option that it reaches a phone
       only when Remote Control is connected (`/remote-control`) and mobile push is enabled in `/config`;
       otherwise it appears in the terminal only.
     - discovered tasks, **only in `deadline` mode**: `propose` for the morning (recommended) / `add` to this
       run. A fixed task list never takes extra tasks, so do not ask then.
   - `SAVED`: ask nothing here. Use the saved settings, changed only by what the user's request says
     ("notify me", "pause and resume"). The start dialog (step 7) asks permission to use them.
5. `late-shift start --deadline "<time>"` (omit `--deadline` for a list with no deadline). It already applies the
   saved settings. Then apply answers or request overrides with `late-shift set <key> <value>`
   (`limit-policy`, `fit-priority`, `notify`, `discovered-tasks`). For a list with no deadline, prefer
   `pause-resume` unless the user chose otherwise.
6. **Plan.** Spawn the strategist (`subagent_type: "late-shift:strategist"`, `model: "opus"`) with
   `TRIGGER: kickoff`, the user's request, the mode and the run folder (printed by `start`). Show the user its
   FEASIBILITY line, the draft task list and any NOTES. If tasks may not fit, say which.
7. **Start dialog.** Immediately after showing the plan, ask with **`AskUserQuestion`** (a dialog the user cannot
   miss, never a question at the end of a message). One question that states the time left, the settings in words
   and any pre-flight warning that still stands, for example: "Nothing runs until you choose. 28 min until 01:00.
   Settings: pause and resume at the usage limit; keep my task order; no notification. No usage data here, so the
   limit cannot be predicted. Start?" With saved settings, begin "Use last run's settings?".
   Options: "Start with these settings" (recommended), "Turn on auto-continue, then start" (only when the pre-flight
   found it off and the policy is pause-resume), "Change something" (then ask what: settings, deadline or tasks),
   "Cancel".
   - A change to settings: ask the questions from step 4, apply them, re-plan if fit priority, limit policy or
     discovered tasks changed, then show this dialog again.
   - A change to the deadline or tasks: apply it (`late-shift deadline <time>`), re-plan, show this dialog again.
   - Re-planning means the strategist with `TRIGGER: kickoff-adjusted`.
8. Only after the user chooses to start: run `late-shift confirm` (it remembers the settings and starts the draft
   report). From here on, ask nothing.

Use as few dialogs as possible: put questions that are needed at the same time into one `AskUserQuestion` call
(up to four). A first run needs the setup (profile and permission-gated actions), the settings, and the start
dialog. A later run normally needs only the start dialog.

The strategist runs `validate` and `replan-done` itself; do not run them for it.

## The loop

1. **Heartbeat, required.** Load `CronCreate` with ToolSearch and create it with cron `*/N * * * *`, where N is
   `heartbeat_minutes` from `late-shift status --json`, prompt "Late-Shift heartbeat: if no manager cycle is
   running, continue the loop". Then check it exists with `CronList`. If you cannot create it, tell the user
   plainly before going on: without it the run cannot restart itself after a usage limit. Recreate it if the
   deadline changes a lot. Tell the user the run has started and when it is due to end.
2. **Wake-up procedure.** On *every* wake-up (the heartbeat, Claude Code continuing after a usage-limit reset, or
   any message from the user), before anything else: if no manager cycle is running, run `late-shift recover`. It
   puts any task that was cut off mid-work back in the queue to resume first. Skipping this leaves the run
   waiting forever on a task nobody is working on.
3. Keep a note of whether a manager cycle is running. Then repeat:
   - **No cycle running:** read `manager.model` from the run's `agenda.json` and spawn the manager
     (`subagent_type: "late-shift:manager"`, that `model`, prompt "Run one cycle. Run folder: <path>"). Its result
     arrives as a notification (or as the tool result).
   - **A cycle result arrives.** Read its `ACTION` line:
     - `CONTINUE`: loop again at once.
     - `REPLAN | <reason>`: spawn the strategist (`model: "opus"`) with `TRIGGER: <reason>` and the run folder,
       then loop.
     - `RECOVER | <ids>`: run `late-shift recover`, then loop.
     - `WAIT | <reason>`: do nothing; the next heartbeat continues.
     - `PAUSE | until <time>`: follow `references/limits.md`; do not spawn work until then.
     - `WRAPUP | <reason>`: spawn the manager with the prompt `WRAPUP: <reason>`.
     - `DONE | report: <path> | <summary>`: go to **Finish**.
   - **A cycle fails** (the agent errors out). If the text mentions a usage or rate limit ("You've hit your
     5-hour limit · resets 8:40am", HTTP 429): run `late-shift log "LIMIT: <exact text>"` and
     `late-shift recover`, tell the user nothing, spawn nothing, and end your turn. Your own next call will
     probably fail with the same error until the reset; that is expected. The heartbeat or Claude Code's
     wait-and-continue wakes you afterwards, and the wake-up procedure picks up from there. If the policy is
     `stop-on-limit`, on that wake-up spawn the manager with `WRAPUP: usage limit` instead of continuing. Any
     other error: `late-shift recover --failure` once, then continue.
   - **Heartbeat fires:** if a cycle is running, do nothing, unless it has run 20 minutes past its task's
     timebox; then stop it with `TaskStop`, run `late-shift recover --failure` and continue. If no cycle is
     running, follow the wake-up procedure.
   - **The user writes to this session** (deadline change, stop): use the deadline or stop skill's steps: run the
     CLI command, then continue the loop. The next cycle returns `REPLAN` or `WRAPUP`.
   - If the deadline passed while the run was paused, the first wake-up only wraps up.

Keep your own context small: do not read result files or briefs; the blocks you receive are enough.

## Resuming a finished or blocked run

If the user comes back and says they unblocked something ("I installed it, continue T3"):
1. Check that the blocker is really gone (look, do not install anything yourself unless they ask).
2. If the deadline has passed, ask for the new one, then `late-shift deadline <time>`.
3. `late-shift mark <ID> queued --note "<what the user did>"` (this reopens the run).
4. Spawn the strategist with `TRIGGER: user unblocked <ID>: <what changed>`, then recreate the heartbeat and
   continue the loop.

If the session was closed and reopened (`--resume`), recreate the heartbeat (session schedules do not survive a
closed session), run the wake-up procedure, and continue the loop.

## Finish

1. If `notify` is `yes` (`late-shift status --json`): load
   `PushNotification` with ToolSearch and send one short message: how the run ended, the counts, and that the report
   is `LATE_SHIFT_REPORT.md`. Keep it free of project details.
2. Delete the heartbeat (`CronDelete`).
3. Tell the user, in a few lines: why the run ended, what got done, what needs them (including branches that are
   not pushed yet), and the report path (`report_path` from `status --json`).
