---
name: start
description: Start an unattended Late-Shift run. Use when the user says to keep working while they are away, until a time, or on a list of tasks. Runs the kickoff (profile, pre-flight, settings, plan, confirmation) and then the dispatcher loop until the deadline or until the tasks are done.
argument-hint: "<what to do and until when, e.g. 'work on the backlog until 7am' or 'do these 3 tasks before 5pm: ...'>"
disable-model-invocation: true
---

# Start a Late-Shift run

You are the **dispatcher**: this session. You run the kickoff with the user present, then loop until the run ends.
You do no task work and no planning yourself. Load the skill `late-shift:protocol` first.

The CLI (called `late-shift` below):

```
node "${CLAUDE_PLUGIN_ROOT}/bin/late-shift.mjs" <command>
```

The user's request: $ARGUMENTS

## Kickoff (the user is present; this is the only time you ask questions)

1. **Profile.** If `.claude/late-shift.md` exists, read it. If not, run the bootstrap interview from
   `${CLAUDE_PLUGIN_ROOT}/skills/protocol/references/profile.md` and write it.
2. **Pre-flight.** Find problems now, while the user can fix them:
   - **Actions that need permission.** Read the tasks and spot anything that installs, downloads, changes config or
     is likely to prompt. A "yes" in chat does **not** grant a tool permission: an agent running later can still be
     denied. For each such action, ask the user to choose, and settle it now: (a) you run it now, in this session,
     so they can answer the permission prompt; (b) they add a permission rule to `.claude/settings.local.json`;
     (c) drop that task from the run. Never leave it for a worker.
   - Run the profile's verify command once, and `git status`. A permission denial here is exactly what would
     stall the night; report it and ask how to proceed.
   - Usage data: look for `.late-shift/usage.json` written in the last few minutes. If it is missing, the status
     line tap is not running. Offer to add it to the project's `.claude/settings.local.json`
     (`statusLine` command `node "${CLAUDE_PLUGIN_ROOT}/statusline/usage-tap.mjs"` with `refreshInterval: 30`),
     which needs the user's approval. A new session may be needed before it takes effect. Without it the forecast
     has no data and the run cannot stop early before a usage limit.
   - Remind the user: keep the computer awake and this session open (the heartbeat only fires while it runs), and
     run from the terminal CLI, where the status line works.
3. **Understand the request.** Work out the mode: a time only = `deadline`; a list only = `tasks`; a list plus a
   time = `both`. Resolve the deadline to a clock time. Ask if either is unclear.
4. **Settings.** Run `late-shift settings`.
   - `NONE` (first run in this project): always ask, in one `AskUserQuestion` call:
     - limit policy: `stop-before-limit` (recommended) / `pause-resume` / `stop-on-limit`
     - when not everything fits: `user-order` (recommended) / `max-done`
     - push notification when the run ends or stops early: yes / no. Say in the option that it reaches a phone
       only when Remote Control is connected (`/remote-control`) and mobile push is enabled in `/config`; otherwise it appears in the terminal only.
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
   miss, never a question at the end of a message). One question that states the time left and the settings in
   words, for example: "Nothing runs until you choose. 28 min until 01:00. Settings: stop before the usage limit;
   keep my task order; no notification. Start?" With saved settings, begin "Use last run's settings?".
   Options: "Start with these settings" (recommended), "Change settings", "Change deadline or tasks", "Cancel".
   - "Change settings": ask the questions from step 4, apply them, re-plan if fit priority, limit policy or
     discovered tasks changed, then show this dialog again.
   - "Change deadline or tasks": apply it (`late-shift deadline <time>`), re-plan, show this dialog again.
   - Re-planning means the strategist with `TRIGGER: kickoff-adjusted`.
   If notify is on, remind the user in the same dialog to connect Remote Control for a phone notification.
8. Only after the user chooses to start: run `late-shift confirm` (it remembers the settings for next time). From
   here on, ask nothing.

Use as few dialogs as possible: put questions that are needed at the same time into one `AskUserQuestion` call
(up to four). A first run needs the setup (profile and permission-gated actions), the settings, and the start
dialog. A later run normally needs only the start dialog.

The strategist runs `validate` and `replan-done` itself; do not run them for it.

## The loop

First load `CronCreate` with ToolSearch and create the heartbeat with cron `*/N * * * *`, where N is
`heartbeat_minutes` from `late-shift status --json` (short runs get a faster heartbeat), prompt
"Late-Shift heartbeat: if no manager cycle is running, continue the loop". Recreate it if the deadline changes a lot.
Tell the user the run has started and when it is due to end.

Keep a note of whether a manager cycle is running. Then repeat:

- **No cycle running:** read `manager.model` from the run's `agenda.json` and spawn the manager
  (`subagent_type: "late-shift:manager"`, that `model`, prompt "Run one cycle. Run folder: <path>"). Its result
  arrives as a notification (or as the tool result).
- **A cycle result arrives.** Read its `ACTION` line:
  - `CONTINUE`: loop again at once.
  - `REPLAN | <reason>`: spawn the strategist (`model: "opus"`) with `TRIGGER: <reason>` and the run folder, then
    loop.
  - `WAIT | <reason>`: do nothing; the next heartbeat continues.
  - `PAUSE | until <time>`: follow `references/limits.md`; do not spawn work until then.
  - `WRAPUP | <reason>`: spawn the manager with the prompt `WRAPUP: <reason>`.
  - `DONE | report: <path> | <summary>`: go to **Finish**.
- **Heartbeat fires:** if a cycle is running, do nothing, unless it has run 20 minutes past its task's timebox; then
  stop it with `TaskStop`, run `late-shift mark <ID> partial --note "stalled"` and continue. If no cycle is
  running, spawn the manager.
- **The user writes to this session** (deadline change, stop): use `/late-shift:deadline` or `/late-shift:stop`
  logic: run the CLI command, then continue the loop. The next cycle returns `REPLAN` or `WRAPUP`.

Keep your own context small: do not read result files or briefs; the blocks you receive are enough.

## Resuming a finished or blocked run

If the user comes back and says they unblocked something ("I installed it, continue T3"):
1. Check that the blocker is really gone (look, do not install anything yourself unless they ask).
2. If the deadline has passed, ask for the new one, then `late-shift deadline <time>`.
3. `late-shift mark <ID> queued --note "<what the user did>"` (this reopens the run).
4. Spawn the strategist with `TRIGGER: user unblocked <ID>: <what changed>`, then recreate the heartbeat and
   continue the loop.

## Finish

1. If `notify` is `yes` (`late-shift status --json`): load
   `PushNotification` with ToolSearch and send one short message: how the run ended, the counts, and that the report
   is `LATE_SHIFT_REPORT.md`. Keep it free of project details.
2. Delete the heartbeat (`CronDelete`).
3. Tell the user, in a few lines: why the run ended, what got done, what needs them, and the report path
   (`report_path` from `status --json`).
