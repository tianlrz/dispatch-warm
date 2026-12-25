# Cache Keepalive

A Claude Code plugin that refreshes Claude's five-minute prompt cache while a session sits idle. By default it refreshes once per break, which keeps the cache for about 9.5 minutes instead of 5.

## How it works

A pinned session (see Use) is not held to the allowed number of refreshes below.

1. When Claude finishes a reply, a background hook waits until 30 seconds before the cache expires.
2. If nothing has happened since, it wakes the session with a short prompt. That request reads the cache, which restarts its five minutes. On the last refresh Claude replies with the time the cache expires, so a host that shows replies as notifications, such as Orca, also reminds you to come back.
3. After the allowed number of refreshes, it lets the cache expire.

It skips the refresh when you have sent a message, switched models, compacted or cleared the conversation, when the computer slept past the expiry, when the session uses a one-hour cache, or when a scheduled wake-up (a reminder or `/loop`) is certain to fire before the cache expires. A wake-up due later does not stop the refresh.

## Cost

Each refresh is a real request: it reads the whole cached context at the cache-read price and adds a short prompt and a one-line reply to the conversation.

Writing the five-minute cache again costs 1.25 times the input price, so how many refreshes add up to one rewrite depends on the model's cache-read price: about 25 (some 1 hour 50 minutes) on Opus 5.5 and 5.6 and Sonnet 5.5 and 5.6, which read at 0.05 times, and about 12 on models at the standard 0.1 times. Fable and Mythos 5.1 and 5.2 read at 0.025 times, about 50. Pinning without a limit therefore suits a conversation that dispatches work and is sure to get reports back along the way. See [Anthropic's pricing](https://platform.claude.com/docs/en/build-with-claude/prompt-caching).

## Use

- `/cache-keepalive:keepwarm on|off|status`
- `/cache-keepalive:keepwarm pin [count]|unpin`: `pin` keeps refreshing this session with no limit, or at most `count` times per break, until `unpin` or for 12 hours (pin again to restart the clock). Other sessions keep the default. A program can do the same with `node src/keepwarm-command.mjs <plugin data directory> "pin" <session id>`; on a session that has already stopped refreshing, it applies after that session's next reply.
- In `/config`: **Refreshes per break** (default 1) and **Smallest context to refresh** (default 30,000 tokens)

Requires Node.js 20 or later on `PATH`.

It stays out of `claude -p` and Agent SDK runs. Claude Code does not exit until a waiting wake-up hook finishes, so a refresh there would hold a script open for minutes.

## Tested

Refreshes were confirmed as cache hits in Orca chats on macOS. Terminal sessions, IDE extensions, Windows and Linux are untested.

## Layout

- `src/refresh-policy.mjs`: agent-neutral timing rules
- `src/cron-schedule.mjs`: reads the cron expressions of scheduled wake-ups
- `src/claude-transcript.mjs`, `src/claude-code-hook.mjs`: the Claude Code adapter

`npm test` runs the unit tests.
