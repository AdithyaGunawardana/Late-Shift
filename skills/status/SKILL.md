---
name: status
description: "Show the state of the current Late-Shift run: time left, plan version, task statuses and the usage forecast."
disable-model-invocation: true
---

Run these and show the output as is, then add one line saying whether anything needs the user.

```
node "${CLAUDE_PLUGIN_ROOT}/bin/late-shift.mjs" status
node "${CLAUDE_PLUGIN_ROOT}/bin/late-shift.mjs" forecast
```
