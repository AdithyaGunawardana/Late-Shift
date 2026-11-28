---
name: stop
description: Stop the current Late-Shift run gracefully. The running task is saved, then the morning report is written.
disable-model-invocation: true
---

1. Run `node "${CLAUDE_PLUGIN_ROOT}/bin/late-shift.mjs" stop` and show its output.
2. If this session is running a Late-Shift loop (see the `late-shift:start` skill), let the current manager cycle
   finish, then spawn the manager with the prompt `WRAPUP: stop requested`, and finish the run as that skill says.
3. Tell the user where the report will be: `LATE_SHIFT_REPORT.md`.
