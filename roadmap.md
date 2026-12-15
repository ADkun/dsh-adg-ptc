---
title: dsh-adg-ptc 治理域 roadmap
owner: adg-ptc 维护者
status: current
last_reviewed: 2026-12-15
---

# roadmap（未来意图的唯一受控出口）

当前为真的事实见各模块 `design.md`；这里是「打算成真什么、怎么算成真」。实现后把结论并入 design / testing-guide，并从本文件删掉该行。

## 在办

（暂无。）

## 已定待做

（暂无。）

## 待决策

（暂无。）

## 明确不做

| 目标 | 理由 |
|---|---|
| 升级后自动改写子插件内部以适配新版 DSH | 自动修复会掩盖真实失效、且改法无法验证；本仓不做升级后自动适配，失效由人按需排查与修复 |
| 把子插件注册行写进 `preset/agent.cordis.yml` 全局层 | 全局层同名注册会随 `composeFrom` 落到每个子代理 scope，等于每个 agent 重复挂一遍（红线 3 同源） |