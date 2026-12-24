# Cache Keepalive

A Claude Code plugin that refreshes Claude's five-minute prompt cache while a session sits idle. By default it refreshes once per break, which keeps the cache for about 9.5 minutes instead of 5.

## How it works

1. When Claude finishes a reply, a background hook waits until 30 seconds before the cache expires.
2. If nothing has happened since, it wakes the session with a one-line prompt that Claude answers with `ok`. That request reads the cache, which restarts its five minutes.
3. After the allowed number of refreshes, it lets the cache expire.

It skips the refresh when you have sent a message, switched models, compacted or cleared the conversation, when the computer slept past the expiry, when the session uses a one-hour cache, or when a scheduled wake-up is pending.

## Cost

Each refresh is a real request: it reads the whole cached context at the cache-read price and adds a short prompt and an `ok` to the conversation.

## Use

- `/cache-keepalive:keepwarm on|off|status`
- In `/config`: **Refreshes per break** (default 1) and **Smallest context to refresh** (default 30,000 tokens)

Requires Node.js 20 or later on `PATH`. Has no effect in one-shot `claude -p` runs, which exit before a refresh is due.

## Layout

- `src/refresh-policy.mjs`: agent-neutral timing rules
- `src/claude-transcript.mjs`, `src/claude-code-hook.mjs`: the Claude Code adapter

`npm test` runs the unit tests.
