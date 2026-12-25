# Dispatch Warm

English | [简体中文](README.zh-CN.md)

A Claude Code plugin that keeps the main conversation's five-minute prompt cache warm while dispatched work runs and reports back. Dispatch Warm is named for that job: send work out, wait for replies, keep the main context from going cold.

## Problem

Anthropic's five-minute prompt cache expires after five minutes without a request. A common place this hurts is a coordinator session that dispatches several subagents and waits for them to report back. While the subagents run, the main session is idle. Its cache expires. When the reports arrive, Claude has to rewrite the entire conversation context instead of reading it from cache.

By default, this plugin refreshes the cache once per idle break, keeping it warm for about 9.5 minutes instead of 5. You can also pin a specific session so it keeps refreshing through longer waits.

## Who needs it

Claude Code picks the cache lifetime for you ([docs](https://code.claude.com/docs/en/prompt-caching)):

- **You probably don't need it** on a Claude subscription within your plan's included usage: the main conversation already gets the one-hour cache, and this plugin skips it.
- **It can help** when the main conversation uses the five-minute cache: with an API key or a cloud provider, on usage credits past your plan's limit, or when you chose five minutes yourself (`promptCacheTtl` set to `5m`, or `FORCE_PROMPT_CACHING_5M=1`).

You can also set `promptCacheTtl` to `1h` instead of using this plugin. One-hour cache writes cost 2x the base input price instead of 1.25x, and the setting applies to every main conversation it covers. In apps that start each task as a session of its own, such as Kettu or Orca, that includes the dispatched tasks. This plugin lets you pin only the session that waits for them.

## How it works

1. When Claude finishes a reply, a background `Stop` hook (`asyncRewake`) waits until 30 seconds before the cache expires.
2. If nothing has happened since, it wakes the session with a short prompt. That request reads the cache, which restarts the five-minute clock.
3. On the last allowed refresh, Claude replies with the time the cache will expire. Hosts that show replies as notifications (such as Orca) can use that line as a reminder.
4. Once the allowed number of refreshes is reached, the plugin lets the cache expire.

A pinned session bypasses the default limit until you unpin it or 12 hours pass.

## Install

Requires Node.js 20 or later on `PATH`.

Inside Claude Code:

```text
/plugin marketplace add tianlrz/dispatch-warm
/plugin install dispatch-warm@dispatch-warm
```

On Claude Code 2.1.275 or later, you can also install in one step:

```text
/plugin install dispatch-warm --marketplace tianlrz/dispatch-warm
```

## Usage

Commands inside Claude Code:

- `/dispatch-warm:keepwarm on` / `off` / `status`: toggle the plugin globally or print hit stats and the current session's pin state.
- `/dispatch-warm:keepwarm pin [count]`: keep refreshing this session with no limit, or up to `count` times per break, for 12 hours. Pin again to restart the 12-hour clock. Other sessions keep the default.
- `/dispatch-warm:keepwarm unpin`: remove the pin from this session.

Settings in `/config`:

- **Refreshes per break** (default `1`): how many refreshes to run while idle. `1` extends the cache to about 9.5 minutes; each extra refresh adds about 4.5 minutes.
- **Smallest context to refresh** (default `30000`): skip conversations with fewer cached tokens than this.

Programmatic use:

```sh
node src/keepwarm-command.mjs <plugin data directory> "pin" <session id>
node src/keepwarm-command.mjs <plugin data directory> "pin 10" <session id>
node src/keepwarm-command.mjs <plugin data directory> "unpin" <session id>
```

If the session has already stopped waiting, pinning takes effect after its next reply.

## When it skips

The plugin does not send a refresh when:

- The plugin is turned off with `/dispatch-warm:keepwarm off`.
- You sent a message, switched models, ran a local command, or compacted/cleared the conversation during the wait.
- The session ended or a newer `Stop` hook replaced this wait.
- The computer slept past the expiry window (less than 8 seconds left before expiry).
- The session uses a one-hour cache.
- The cached context is smaller than **Smallest context to refresh**.
- The allowed refresh count has been reached (unless pinned).
- The last request had no cached tokens, or the previous refresh failed without returning usage data.
- A scheduled wake-up (a reminder or `/loop`) is certain to fire before the cache expires. Wake-ups due later do not cancel the refresh. Unparseable cron expressions are ignored so the plugin does not skip by mistake.
- The process is a one-shot `claude -p` or Agent SDK run. Claude Code stays open until a pending wake-up hook finishes, so waiting there would stall scripts.

## Cost

Each refresh is a real turn. It reads the full cached context at the cache-read price and adds a short prompt and a one-line reply to the conversation history.

A five-minute cache write costs 1.25x the base input price. Based on [Anthropic's prompt caching pricing](https://platform.claude.com/docs/en/build-with-claude/prompt-caching), the break-even number of refreshes against one full rewrite depends on the model's cache-read multiplier:

| Model group | Cache read price | Refreshes equal to 1 rewrite | Extra warm time |
| --- | --- | --- | --- |
| Claude Fable 5.1 / 5.2, Mythos 5.1 / 5.2 | 0.025x input | ~50 | ~3 h 45 m |
| Claude Opus 5.5 / 5.6, Sonnet 5.5 / 5.6 | 0.05x input | ~25 | ~1 h 52 m |
| All other models (incl. Fable 5, Mythos 5, Opus 5 / 4.x, Sonnet 5 / 4.x, Haiku 5.5 / 4.5) | 0.1x input | ~12 | ~54 m |

Pinning without a limit fits sessions that dispatch work and will receive reports back along the way, not sessions left idle indefinitely. On request-counted subscription plans, each refresh still counts as a turn.

## Known limitations and testing status

- Live refreshes were confirmed as cache hits in Orca and Kettu chats on macOS.
- Terminal sessions, IDE extensions, Windows, and Linux have not been tested end-to-end with Claude Code.
- On Windows, the plugin cannot inspect the parent process with `ps`, so a `claude -p` run launched inside another interactive session may not be detected as one-shot.
- Refresh prompts and one-line replies appear in the conversation transcript.
- Expired pin files remain on disk in the plugin data directory until overwritten or unpinned (they are ignored after expiry).
- `node --test` runs unit and hook integration tests without calling the API.

## Uninstall

Inside Claude Code:

```text
/plugin uninstall dispatch-warm@dispatch-warm
```

You can also open `/plugin` and remove it from the Installed tab. By default, Claude Code deletes the plugin's data directory when its only remaining installation is removed (see `--keep-data` in the Claude Code docs if you want to keep logs).

## Layout

- `src/refresh-policy.mjs`: agent-neutral timing and skip rules
- `src/cron-schedule.mjs`: five-field cron parser for scheduled wake-ups
- `src/claude-transcript.mjs`: transcript tail reader and cache/refresh detection
- `src/claude-code-hook.mjs`: `Stop` and `SessionEnd` hook entry point
- `src/keepalive-state.mjs`: on/off switch, per-session pins, waiting lock, and refresh log
- `src/keepwarm-command.mjs`: CLI backing `/dispatch-warm:keepwarm`
- `src/interactive-host.mjs`: `claude -p` and Agent SDK guard

Run tests with `npm test` or `node --test`.

## License

MIT
