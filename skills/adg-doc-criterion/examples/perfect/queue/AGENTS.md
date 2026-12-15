# queue — 模块入口

内存任务队列模块。治理域入口见 [根 AGENTS.md](../AGENTS.md)；本模块的版本区文档在 `queue/docs/` 下。

## 命令

```sh
npm test -- queue     # 只跑 queue 模块的单测
```

## 红线

1. 任务只能经 `queue.enqueue()` 入队、状态只能经 `_transition()` 迁移，禁止直接改 `tasks` 或 `state` —— 来源：评审决定（防越权改状态）；载体：queue 单测 T1、T4。
2. 并发数默认 1、禁止无限并发 —— 来源：评审决定（防内存打爆）；载体：queue 单测 T3。

## 生效方式

纯内存模块、无构建步骤：改源码或 `docs/` 下的文档立即生效。复核：`npm test -- queue` exit 0；文档机检按根 `AGENTS.md` 的 Quality Gates 跑 `node check-docs.mjs .`，期望 exit 0。
