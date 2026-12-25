# Dispatch Warm

[English](README.md) | 简体中文

一个用于 Claude Code 的插件：把活派出去等汇报时，让主对话的 5 分钟提示缓存别凉。Dispatch Warm 这个名字说的就是这件事。

## 解决的问题

Anthropic 的 5 分钟提示缓存在无请求 5 分钟后过期。最常见受影响的场景是：主对话派出多个子任务，然后等待它们汇报。等待期间主对话处于空闲状态，缓存过期。等汇报回来时，Claude 必须重写整份上下文，而不是命中缓存读取。

默认情况下，插件每次空闲休息续期 1 次，把缓存保活时间从 5 分钟延长到约 9.5 分钟。你也可以对单个会话执行 `pin`，在更长的等待期间持续续期。

## 谁需要它

缓存能留多久由 Claude Code 决定（见[官方文档](https://code.claude.com/docs/en/prompt-caching)）：

- **多半不需要**：用 Claude 订阅、且没超出套餐额度。这时主对话默认就是 1 小时缓存，插件会自动跳过。
- **用得上**：主对话用的是 5 分钟缓存。比如用 API key 或云平台、超出套餐后按量付费，或者你自己设成了 5 分钟（`promptCacheTtl` 设为 `5m`，或 `FORCE_PROMPT_CACHING_5M=1`）。

也可以不装插件，直接把 `promptCacheTtl` 设成 `1h`。区别是 1 小时缓存的写入价是基础输入价的 2 倍，5 分钟的是 1.25 倍；而且这个设置对范围内所有主对话都生效。Kettu、Orca 这类软件派出去的每个任务都是独立会话，也会一起变成 1 小时。用这个插件，可以只 `pin` 负责等汇报的那一个会话。

## 工作方式

1. Claude 回复结束后，后台 `Stop` hook（`asyncRewake`）会等到缓存过期前 30 秒。
2. 如果这段时间内没有新活动，hook 会用一条很短的提示唤醒会话。这次请求读取缓存，重新开始 5 分钟计时。
3. 在最后一次允许的续期时，Claude 会回复缓存的过期时间。把回复当作通知展示的宿主（例如 Orca）可以直接把它当提醒。
4. 达到允许的续期次数后，插件不再续期，让缓存自然过期。

被 `pin` 的会话不受默认次数限制，直到你执行 `unpin` 或满 12 小时。

## 安装

需要 `PATH` 中有 Node.js 20 或更高版本。

在 Claude Code 中运行：

```text
/plugin marketplace add tianlrz/dispatch-warm
/plugin install dispatch-warm@dispatch-warm
```

在 Claude Code 2.1.275 及以上版本中，也可以一步安装：

```text
/plugin install dispatch-warm --marketplace tianlrz/dispatch-warm
```

## 用法

在 Claude Code 中的命令：

- `/dispatch-warm:keepwarm on` / `off` / `status`：全局开启、关闭，或查看命中统计和当前会话的 pin 状态。
- `/dispatch-warm:keepwarm pin [count]`：让当前会话持续续期（不限次数，或每次休息最多 `count` 次），有效期 12 小时。再次 `pin` 会重新计时。其他会话仍按默认设置处理。
- `/dispatch-warm:keepwarm unpin`：取消当前会话的 pin。

在 `/config` 中的配置项：

- **Refreshes per break**（默认 `1`）：每次休息续期几次。`1` 次可保活约 9.5 分钟，每多 1 次增加约 4.5 分钟。
- **Smallest context to refresh**（默认 `30000`）：缓存 token 少于该值的会话不续期。

也可以从脚本或命令行直接调用：

```sh
node src/keepwarm-command.mjs <插件数据目录> "pin" <session id>
node src/keepwarm-command.mjs <插件数据目录> "pin 10" <session id>
node src/keepwarm-command.mjs <插件数据目录> "unpin" <session id>
```

如果该会话已经停止等待，新的 pin 会在它下一次回复完成后生效。

## 什么时候会跳过

出现以下情况时，插件不会发送续期请求：

- 插件已通过 `/dispatch-warm:keepwarm off` 关闭。
- 等待期间你发了新消息、切换了模型、执行了本地命令，或压缩/清空了对话。
- 会话已结束，或新的 `Stop` hook 取代了当前等待。
- 电脑睡眠导致已接近或超过过期时间（距离过期不足 8 秒）。
- 会话使用的是 1 小时缓存。
- 缓存上下文小于 **Smallest context to refresh**。
- 已达到允许的续期次数（未 pin 时）。
- 上一次请求没有缓存 token，或上一次续期失败且没有返回 usage 数据。
- 有定时唤醒（提醒或 `/loop`）确定会在缓存过期前触发。更晚触发的唤醒不会阻止续期；无法解析的 cron 表达式会被忽略，避免误跳过。
- 当前进程是一次性 `claude -p` 或 Agent SDK 调用。Claude Code 会等挂起的唤醒 hook 结束才退出，在那里等待会卡住脚本。

## 花多少钱

每次续期都是一次真实请求：按缓存读取价读取整份缓存上下文，并在对话记录里增加一条短提示和一行回复。

5 分钟缓存的写入价是基础输入价的 1.25 倍。按 [Anthropic 官方提示缓存定价](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)，多少次续期的费用约等于一次完整重写，取决于模型的缓存读取倍率：

| 模型 | 缓存读取价 | 约等于 1 次重写的续期次数 | 额外保活时长 |
| --- | --- | --- | --- |
| Claude Fable 5.1 / 5.2、Mythos 5.1 / 5.2 | 0.025x 输入价 | 约 50 次 | 约 3 小时 45 分钟 |
| Claude Opus 5.5 / 5.6、Sonnet 5.5 / 5.6 | 0.05x 输入价 | 约 25 次 | 约 1 小时 52 分钟 |
| 其他模型（含 Fable 5、Mythos 5、Opus 5 / 4.x、Sonnet 5 / 4.x、Haiku 5.5 / 4.5） | 0.1x 输入价 | 约 12 次 | 约 54 分钟 |

不限次数的 `pin` 适合派出任务、途中会陆续收到汇报的会话，不适合无限期闲置的会话。如果是按请求次数计费的订阅套餐，每次续期仍会计为一次对话轮次。

## 已知限制与测试范围

- 已在 macOS 的 Orca 和 Kettu 对话中实测确认续期请求命中缓存。
- 终端会话、IDE 扩展、Windows 和 Linux 尚未做过完整的 Claude Code 端到端测试。
- 在 Windows 上无法通过 `ps` 检查父进程命令行，因此在另一个交互会话里启动的 `claude -p` 可能无法被识别为一次性运行。
- 续期提示和一行回复会写入对话历史。
- 已过期的 pin 文件会留在插件数据目录中，直到被覆盖或执行 `unpin`（读取时会按过期处理）。
- `node --test` 只运行单元与 hook 集成测试，不调用真实 API。

## 卸载

在 Claude Code 中运行：

```text
/plugin uninstall dispatch-warm@dispatch-warm
```

也可以打开 `/plugin`，在 Installed 标签页卸载。默认情况下，卸载该插件的最后一份安装时，Claude Code 会删除它的数据目录（如需保留日志，请参考 Claude Code 文档中的 `--keep-data`）。

## 目录结构

- `src/refresh-policy.mjs`：与具体 agent 无关的计时和跳过规则
- `src/cron-schedule.mjs`：解析定时唤醒的五字段 cron 表达式
- `src/claude-transcript.mjs`：读取 transcript 尾部，识别缓存和续期记录
- `src/claude-code-hook.mjs`：`Stop` 和 `SessionEnd` hook 入口
- `src/keepalive-state.mjs`：开关、按会话 pin、等待锁和续期日志
- `src/keepwarm-command.mjs`：`/dispatch-warm:keepwarm` 背后的 CLI
- `src/interactive-host.mjs`：`claude -p` 和 Agent SDK 识别

运行测试：`npm test` 或 `node --test`。

## 许可证

MIT
