# Briefs and results

A worker starts cold. Everything it needs must be in the brief or in files the brief names.

## Brief (manager writes `runs/<id>/briefs/<ID>.md`)

Build it from the agenda task, the profile, and the results of tasks it depends on.

```
ID: T3
Title: Add retry to the upload client
Playbook: code            (code | research | data | writing)
Model: sonnet             (informational; the manager already spawned you on it)
Branch: feat/upload-retry (from the profile's naming rules; "none" for non-code work)
Base branch: development   (the task's base_branch, else the profile's integration branch)
Timebox: 45 min           (stop, record progress and return even if unfinished)
Time now / hard stop: 23:10 / 02:10

Goal:
  <one or two sentences: the question this answers or the change this makes>

Done when:
  - [ ] <observable criterion 1>
  - [ ] <observable criterion 2>

Inputs:
  - <files, earlier results, commands>

Notes:
  <pitfalls, hints, what not to touch>

Project skills to load: <names, or "none">
Continue from: <runs/<id>/results/<ID>.md, only when resuming a paused or partial task>
Bundle items: <only for a bundled task: one line per item with its own done-when>
```

## Result (worker writes `runs/<id>/results/<ID>.md`)

```
ID: T3
Status: done | partial | blocked | paused-limit
Summary: <what was done, 2-5 lines>

Done-when check:
  - [x] <criterion>: <evidence: path, command and output, commit>
  - [ ] <criterion>: <why not met>

Evidence: <paths, commands run with key output, commit hashes>
Files changed: <list>
Branch / commits: <branch @ short hash; merged: yes/no>
Next steps (partial, paused-limit): <exact steps to continue>
Blockers: <references to blocker entries in the report, or "none">
Follow-ups (proposed, not self-assigned):
  - <title> | ~<minutes> min | <why>
Bundle items: <status of each item, when the task was a bundle>
```

Statuses mean:
- `done`: every done-when item is ticked with evidence and the verify command passed.
- `partial`: useful progress; some items unmet. Say exactly what remains.
- `blocked`: stopped by something only the user can resolve; the blocker entry exists.
- `paused-limit`: the usage limit stopped you; progress is committed; next steps are exact.

## Return blocks

Worker, to the manager (only this):

```
DONE: <ID> | status: <status> | <one line>
COMMITS: <branch @ short hash, merged y/n, or "none">
FOLLOW-UPS: <comma list, or "-">
```

Manager, to the dispatcher (only this):

```
CYCLE: <ID> | <status after verification> | <one line>
ACTION: CONTINUE
```
or `ACTION: REPLAN | <reason>`, `ACTION: WRAPUP | <reason>`, `ACTION: PAUSE | until <time>`,
`ACTION: WAIT | <reason>`.
