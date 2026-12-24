---
description: Turn prompt cache refreshes on or off, or show how they are doing
argument-hint: on | off | status
disable-model-invocation: true
allowed-tools: Bash(node:*)
---

!`node "${CLAUDE_PLUGIN_ROOT}/src/keepwarm-command.mjs" "${CLAUDE_PLUGIN_DATA}" "$ARGUMENTS"`

Repeat the line above to the user. Do nothing else.
