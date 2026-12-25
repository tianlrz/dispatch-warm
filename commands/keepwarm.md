---
description: Turn prompt cache refreshes on or off, pin this session to keep refreshing, or show status
argument-hint: on | off | status | pin [count] | unpin
disable-model-invocation: true
allowed-tools: Bash(node:*)
---

!`node "${CLAUDE_PLUGIN_ROOT}/src/keepwarm-command.mjs" "${CLAUDE_PLUGIN_DATA}" "$ARGUMENTS" "${CLAUDE_SESSION_ID}"`

Repeat the line above to the user. Do nothing else.
