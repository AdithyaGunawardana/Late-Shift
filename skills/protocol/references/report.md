# Morning report and blocker entries

## Blocker entry

Workers and the manager append these to `LATE_SHIFT_REPORT.md` under a `## Blockers (raw entries)` heading,
immediately when something blocks them. The manager arranges them at wrap-up.

```
### <time> | <task ID>: <title>
- What I tried:
- What blocked me (exact error or denial):
- Why it needs you: (permission | decision | install | physical action | running app)
- Suggested fix or command for you to run:
- What I did instead:
```

A usage-limit pause is never a blocker entry.

## The draft (the CLI writes it, no model involved)

Every `late-shift mark`, `recover` and `confirm` refreshes `LATE_SHIFT_REPORT.md` from the run data: summary, what
needs the user, the branches that exist only on this computer (with the `git push` commands), and a table of every
task. It carries the line `<!-- late-shift:draft -->`. So a run that is cut off still leaves a current report. The
CLI never touches a report without that marker once it belongs to the same run, and never touches another run's.

## Wrap-up (manager writes `LATE_SHIFT_REPORT.md`)

Rewrite the file so the summary comes first. Keep it skimmable: one line per item, links to files and branches.

```
# Late-Shift report: <run id>

## Summary
- Window: <started> to <end> (deadline <deadline>; effective deadline <effective>); `started` is in `status --json`
- Mode: <`mode` from `status --json`, copied exactly>. Ended because: <deadline | all tasks done | usage limit | stop requested>
- Tasks: <n done> done, <n partial> partial, <n blocked> blocked, <n not started> not started
- Usage: <usage_start.pct>% to <usage_now.pct>% of the 5h window (from `status --json`; "not recorded" only if
  absent). Paused: <minutes> min

## Blockers (need you)
<one entry per blocker, in the format above>

## Decisions for you
<questions the agents could not answer, each with the options and a recommendation>

## Manual checks
<things only a person or a running app can confirm>

## Proposed tasks
<from proposed.md: title, estimate, why. Approve them for the next run>

## Branches not pushed
<keep this section from the draft: the branches and their `git push -u origin <branch>` commands>

## Done
| Task | Result | Branch / commit |
|---|---|---|

## Not done
| Task | Why (out of time | blocked | partial | not reached) | Next step |
|---|---|---|

## Open branches
<unmerged work: branch, what it contains, how to continue>

## Worth keeping
<scripts or files in scratch/ that look reusable, with a suggested home>
```

For a `tasks` or `both` run the **Not done** table must list every task from the user's list that is not `done`.
