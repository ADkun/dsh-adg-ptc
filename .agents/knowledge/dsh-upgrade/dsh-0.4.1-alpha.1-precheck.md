---
kind: knowledge
status: confirmed
topic: dsh-upgrade
sources:
  - "docs/upgrade-guide/v0.4.1-alpha.1/（17 条）：`agent-preset-select` 与 `cua-preset-tools` 命中；`session-modes` 只有 profile 默认模式属运行期状态；其余 14 条 CLEAR"
  - "docs/upgrade-guide/v0.4.1-alpha.1/cua-preset-tools/guide.md:12-25；@deepseek-ai/dsh-tool-cua 的 Config 只认 exposedTool（默认 cua_run_code）、ctx.inject(['cuaTools'], …) 条件注册、未知 config 键抛 Schema.ValidationError（2026-12-30 读源码）"
  - "preset/agent.cordis.yml:142-161（tool-cua 行）；tools/check-preset.mjs 7d；preset/design.md「对外接口」；node tools/check-preset.mjs exit 0（2026-12-30）"
  - "node tools/check-dsh-compat.mjs / check-dsh-dom.mjs / check-dsh-upgrade-guide.mjs --from 0.4.0-alpha.1：exit 0；全量 16 个单测套件绿（2026-12-30）"
  - "子代理只读审计 2026-12-30（agent-5 的 17 条分类表）；本仓 .agents/findings/dsh-upgrade/ 两则"
updated: 2026-12-30
---

**结论**：DSH 0.4.1-alpha.1 升级在本仓查出三处要动并已修：① `adg-settings` 的 `client.js` 把同一 ns 的 locale 词表注册了两次（`dsh-client-locale` 对同 ns+locale 二次注册抛错，设置页整页挂不上）；② `adg-skill-inject` 只监听 `agent/created`，而 0.4.1 的 `agentPresets.select` 切 preset 只发 `agent-preset/selected`（默认 preset 下新建的空白会话切进 adg-ptc 后技能注入静默缺失）；③ 原生 Computer use 从 0.4.1 起改为按 preset 挂载，`adg-ptc` 须显式挂 `- id: tool-cua`（`@deepseek-ai/dsh-tool-cua`，`config.exposedTool: cua`）。其余 14 条升级指南 CLEAR（`session-modes` 只有 profile 默认模式属运行期状态）。

要点与边界：

- **17 条 v0.4.1-alpha.1 指南逐条**：`agent-preset-select` 与 `cua-preset-tools` 命中（见 findings 与下条）；`session-modes` 只有 profile 的默认模式属运行期状态，仓库代码合规（生成的 preset 行 schema 合法、无 `preset-cordis` 覆盖）；其余 14 条 CLEAR（无 `recompose` 调用者、无 `ctx.bail/serial` 布尔返回、无 `CordisError/INACTIVE_EFFECT/fiber.uid`、无 `writeText/writeBytes`、无 `deepseekAccount` 等）。
- **cua-preset-tools（2026-12-30 补核；前次审计把它算进了 CLEAR）**：原生 Computer use 从 0.4.1 起不再由 provider 给每个 Agent，只有 preset 挂 `@deepseek-ai/dsh-tool-cua` 才拿到工具、指引与可选 `computer-use` 技能（内置 `ptc` / `standard` / `cua-mcp` 挂，chat/minimal 不挂）。PTC 的 `run_code` 里用 `tools.cua` ⇒ `config.exposedTool: cua`（不写是出厂 `cua_run_code`，standard 的选法）。该插件只认 `exposedTool` 一个 config 键，多写或写错 apply 抛 `Schema.ValidationError`（Unknown tool-cua config field）⇒ 整行挂载失败。经 `ctx.inject(['cuaTools'], …)` 条件注册：host 没开原生 Computer use 时整行惰性（不注册、不报错，`cua` 属 `CONDITIONAL_TOOLS`）；省略本行或 `disabled: true` ⇒ 工具、指引、技能三样一起没有。已落：`preset/agent.cordis.yml:142-161`、`tools/check-preset.mjs` 7d 守卫、`preset/design.md` 对外接口、`preset/testing-guide.md` PV12。
- **没有新的包名/engines 问题**：20 份 `engines.dsh` 逐字同且已接受 0.4.1-alpha.1；35 个被引用 `@deepseek-ai/*` 包都在安装树；10 个 dsh 客户端 DOM 契约仍全。
- **不是升级问题的两条存量红单测**（一并修）：`maximize/test/locale-lifecycle.test.mjs` 在 `--test-isolation=none` 下被同进程 `dblclick.test.mjs` 先 import 裸 `../client.js` 占掉模块缓存 → spec undefined，改 `import('../client.js?locale-lifecycle')` 另起模块实例；`skill-inject/test/section.test.mjs` 读 `skills/adg-doc-criterion/SKILL.md`，该技能已在 42f14cd 移到 `legacy/`，改用仍在 `skills/` 的 `unslop` 夹时正文。改后 16 套件全绿。
- **已核不改**：`data-conversation-composer-overlay` 的缺失是 0.4.0-alpha.2 起已知、主选择器 `[data-composer-seat]` 仍在（此前 precheck 已判不改）。
