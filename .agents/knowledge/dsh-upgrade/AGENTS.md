# knowledge / dsh-upgrade

3 条 · 2026-12-30 · 由 `sediment.mjs index` 生成，别手改。

| 状态 | 结论 | 文件 |
|---|---|---|
| confirmed | 把本仓库升到 DSH 0.4.0-alpha.1 要动三处 —— ①preset 的 PTC 呈现行由已移除的 `@deepseek-ai/dsh-agent-tool-presentation`(mode:ptc) 换成 `@deepseek-ai/dsh-tool-registry-ptc`（无 config）；②`tools/check-preset.mjs` 的 `compaction-basic` allowedKeys 按 alpha 键集改（删 compactionRetries，增 retainTail/quoteRatio/quoteTokens/minSummaryTokens/headroomTokens 等），呈现行的 `mode` 守卫换成「出现已移除 selector 包名或 native 注册表包名即 ERROR」；③18 子插件 + preset bundle 共 19 份清单加同一条 `engines.dsh: "^0.3.0-rc.4 \|\| ^0.4.0-alpha.1"`。并新增 `tools/check-dsh-compat.mjs`(+`.test.mjs`) 机检这三点。 | `dsh-0.4.0-alpha.1-precheck.md` |
| confirmed | DSH 从 0.4.0-alpha.1 升到 0.4.0-alpha.2 **不需要改本仓任何代码**。现有 `engines.dsh: "^0.3.0-rc.4 \|\| ^0.4.0-alpha.1"` 这条范围本身已接受 `0.4.0-alpha.2`（`^0.4.0-alpha.1` = `>=0.4.0-alpha.1 <0.5.0`），35 个被引用的 `@deepseek-ai/*` 包在 alpha.2 全在；主 delta 目录是 `v0.4.0-alpha.1/`（12 条），另核 prerelease 领先目录 `v0.4.0-alpha.2/`（14 条），两目录逐条对照本仓代码，均无一命中实际用法。 | `dsh-0.4.0-alpha.2-precheck.md` |
| confirmed | DSH 0.4.1-alpha.1 升级在本仓查出三处要动并已修：① `adg-settings` 的 `client.js` 把同一 ns 的 locale 词表注册了两次（`dsh-client-locale` 对同 ns+locale 二次注册抛错，设置页整页挂不上）；② `adg-skill-inject` 只监听 `agent/created`，而 0.4.1 的 `agentPresets.select` 切 preset 只发 `agent-preset/selected`（默认 preset 下新建的空白会话切进 adg-ptc 后技能注入静默缺失）；③ 原生 Computer use 从 0.4.1 起改为按 preset 挂载，`adg-ptc` 须显式挂 `- id: tool-cua`（`@deepseek-ai/dsh-tool-cua`，`config.exposedTool: cua`）。其余 14 条升级指南 CLEAR（`session-modes` 只有 profile 默认模式属运行期状态）。 | `dsh-0.4.1-alpha.1-precheck.md` |
