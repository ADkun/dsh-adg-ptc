---
title: dsh-adg-ptc 治理域 roadmap
owner: adg-ptc 维护者
status: current
last_reviewed: 2026-12-15
---

# roadmap（未来意图的唯一受控出口）

当前为真的事实见各模块 `design.md`；这里是「打算成真什么、怎么算成真」。实现后把结论并入 design / testing-guide，并从本文件删掉该行。

## 在办

（暂无。上一项「子插件健康自检」已于 2026-12-15 落地 —— 按本文件的口径，结论已并入 `subplugins/health/design.md` 与 `testing-guide.md`，目标行、待决策行一并删除。）

## 已定待做

（暂无。）

## 待决策

（暂无。原先挂着的那条「健康自检的暴露面」已随实现定案：终端一张表 + 会话里一句 + 一个证据日志文件，见 `subplugins/health/design.md` 的「三张脸」。）

## 明确不做

| 目标 | 理由 |
|---|---|
| 升级后自动改写子插件内部以适配新版 DSH | 自动修复会掩盖真实失效、且改法无法验证；本仓只做「发现并点名」，修复由人决定 |
| 把子插件注册行写进 `preset/agent.cordis.yml` 全局层 | 全局层同名注册会随 `composeFrom` 落到每个子代理 scope，等于每个 agent 重复挂一遍（红线 3 同源） |