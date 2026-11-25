---
name: deadline
description: Change the deadline of the current Late-Shift run (extend, shorten or remove it). The strategist re-plans at the next cycle.
argument-hint: "<new deadline, e.g. 6pm, 23:30, +2h, 2026-11-27 08:00, or none>"
disable-model-invocation: true
---

New deadline: $ARGUMENTS

1. Run `node "${CLAUDE_PLUGIN_ROOT}/bin/late-shift.mjs" deadline "$ARGUMENTS"` and show its output.
2. If this session is running a Late-Shift loop (see the `late-shift:start` skill), continue it: if no manager
   cycle is running, spawn one now. It will return `REPLAN`, and the strategist will re-plan around the new
   deadline and the usage forecast.
3. Say in one line what changed.
