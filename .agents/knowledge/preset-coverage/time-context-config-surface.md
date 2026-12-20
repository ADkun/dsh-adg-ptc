---
kind: knowledge
status: confirmed
topic: preset-coverage
sources:
  - "`@deepseek-ai/dsh-time-context@0.3.0-rc.4`（dsh 0.3.0-rc.4 同装树）`src/index.ts` 的 `Config` 接口只有 `timeZone?: string` 与 `refreshIntervalMs?: number` 两键；docs/config-catalog.zh.md 的 dsh-time-context 节同"
  - "同包 `src/index.ts` 的 `agent/pre-step` 监听器：`ctx.on('agent/pre-step', …, { prepend: true })`；decision 不是 reject、signal 未中止时只在 `now - lastInjectionTime < refreshIntervalMs` 时跳过，否则该 step 追加一条 time-context user 消息（`0` = 每个合格 step 都注入）"
  - "上游 deepseek-ai/deepseek-harness@master 的 packages/context/time-context/README.md「Configuration」：仍只有同两个字段"
  - "用户 2026-12-20 确认（grill-me 第 1 轮全采纳）"
updated: 2026-12-20
---

**结论**：`@deepseek-ai/dsh-time-context@0.3.0-rc.4` 的配置面只有 `timeZone` 与 `refreshIntervalMs` 两个键，注入只是 `agent/pre-step` 上的按墙钟节流，没有 turn / step / 空闲 / 用户消息 条件 —— 做不出「只在空闲会话用户发消息时注入」；2026-12-20 用户据此决定从 adg-ptc 预设摘除该行（观察：任务进行中每 10 分钟一次注入后模型倾向更早收敛回复，未做对照），原位留注释说明怎么加回，不设机检负门。

## 为什么

- `Config` 接口两个字段（`src/index.ts` 的 `Config`）；`refreshIntervalMs` 的语义是「同一会话中两次持久注入之间的最小毫秒数」，出厂 600000，`0` 是每个合格 step 都注入。
- 同文件 `agent/pre-step` 的监听器只判三件事：`decision.kind !== 'reject'`、`signal` 未中止、`now - lastInjectionTime >= refreshIntervalMs`。`step === 1` 只用来选 elapsed 的基准文案，不是注入门槛。
- 「空闲会话」不在插件的输入里 —— 没有 idle 字段，也不看上一轮是不是用户发的。
- 唯一不靠上游的替代是在自己的 `agent/pre-step` 监听里筛 `source.kind === 'time-context'` 的消息（例如只留 `step === 1`）：那是新写子插件，不是配置。

## 决定（2026-12-20）

用户决定从 adg-ptc 预设摘除 `time-context`：配置面做不出所需门槛（见上）；直接诱因是用户 2026-12-20 的观察 —— 任务进行中收到它每 10 分钟一次的注入后，模型倾向更早收敛回复（观察，未做对照）。原位只留「已摘除」注释，写明为什么摘、怎么加回；不设机检负门。`preset/design.md`、`preset/testing-guide.md`、`README.md`、`tools/check-preset.mjs` 的相关字样已清。
