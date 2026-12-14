---
title: dsh-adg-ptc 治理域 roadmap
owner: adg-ptc 维护者
status: current
last_reviewed: 2026-12-14
---

# roadmap（未来意图的唯一受控出口）

当前为真的事实见各模块 `design.md`；这里是「打算成真什么、怎么算成真」。实现后把结论并入 design / testing-guide，并从本文件删掉该行。

## 在办

（暂无。上一项子插件 `adg-effort-scrub` 已于 2026-12-14 真机验收通过 —— 按本文件的口径，结论已并入 `subplugins/effort-scrub/design.md` 与 `testing-guide.md`，目标行删除。）

## 已定待做

| 目标 | 验收判据 | 状态 | 关联 |
|---|---|---|---|
| 子插件健康自检：每个子插件能自己回答「我依赖的外部契约还在不在」，并由一条总入口一次跑完 —— 本仓已有十三个子插件，DSH 每次升级都可能让某一个静默失效（插件不激活只打一行 warning） | ① 每个 `subplugins/<dir>` 提供零依赖 `health.mjs`，只检查自己依赖的外部契约（client 锚点选择器 / 槽位名 / 服务名 / section 名 / 包名能否解析），不复跑业务逻辑；② `node tools/check-plugins-health.mjs` 输出一张表（模块 / 检查项 / 通过·失效 / 证据），全通过 exit 0、任一失效 exit 1；③ 人为改坏一个契约（例如替换 `data-slot="conversation.input.model"`）时，只点名受影响模块且退出码非 0，其余模块不得误报；④ 覆盖「装了没加载」：profile 的 `node_modules/<包名>` 存在而 `dsh.profile.bundles` 里缺该包时判失效 | approved | `AGENTS.md` 的 Quality Gates |

## 待决策

| 目标 | 验收判据 | 状态 | 关联 |
|---|---|---|---|
| 健康自检的暴露面：CLI 一张表 / 「Adg 设置」页一屏 / DSH 启动时横幅 —— 三选一（或组合） | 先定「谁在什么时候看这张表」（升级后主动查 vs 出问题才查），再给该形态的验收判据 | needs-decision | `subplugins/settings/design.md` |

## 明确不做

| 目标 | 理由 |
|---|---|
| 升级后自动改写子插件内部以适配新版 DSH | 自动修复会掩盖真实失效、且改法无法验证；本仓只做「发现并点名」，修复由人决定 |
| 把子插件注册行写进 `preset/agent.cordis.yml` 全局层 | 全局层同名注册会随 `composeFrom` 落到每个子代理 scope，等于每个 agent 重复挂一遍（红线 3 同源） |
