# Changelog

## 0.2.0 - 2026-12-24

### Changed
- Renamed the plugin, marketplace, and package from `cache-keepalive` to `dispatch-warm` (display name: Dispatch Warm). The slash command is now `/dispatch-warm:keepwarm`. Refresh detection still recognizes the previous `[cache-keepalive]` marker in existing sessions.

### Added
- Per-session pinning with `/dispatch-warm:keepwarm pin [count]` and `unpin`. A pinned session keeps refreshing with no limit or up to `count` times per break for 12 hours.
- Cron schedule awareness (`src/cron-schedule.mjs`) to skip refreshes when a reminder or `/loop` wake-up is certain to fire before the cache expires.
- Expiry-time reply on refresh turns so hosts that turn replies into notifications also remind you when the cache will expire.
- Guard to stay out of one-shot `claude -p` and Agent SDK runs.
- MIT license, English and Chinese READMEs, and GitHub Actions tests across Linux, macOS, and Windows on Node 20 and latest LTS.

### Fixed
- Skip malformed or incomplete lines in `refreshes.jsonl` instead of crashing `/dispatch-warm:keepwarm`.
- Write pin files atomically and ignore invalid pin contents (such as non-integer or `null` renewal limits).
- Do not reuse a stale turn's cache or log a fake refresh hit after a failed refresh without usage data, which previously caused immediate retries on pinned sessions.
- Exit immediately after the 2-second settle wait when `SessionEnd` or a newer `Stop` hook has already replaced the waiting process.

## 0.1.0 - 2026-12-24

### Added
- Initial release: refreshes Claude's five-minute prompt cache once per idle break via a background `Stop` hook (`asyncRewake`), with `/cache-keepalive:keepwarm on|off|status` and `/config` options for renewal count and minimum context size.
