---
kind: knowledge
status: confirmed
topic: dsh-upgrade
sources:
  - "docs/upgrade-guide/v0.4.1-alpha.1/（17 条）逐一对照本仓：唯一命中 agent-preset-select，其余 16 条 CLEAN（含 session-modes 只有 profile 默认模式属运行期状态）"
  - "node tools/check-dsh-compat.mjs / check-dsh-dom.mjs / check-dsh-upgrade-guide.mjs --from 0.4.0-alpha.1：exit 0；全量 16 个单测套件绿（2026-12-30）"
  - "子代理只读审计 2026-12-30（agent-5 的 17 条分类表）；本仓 .agents/findings/dsh-upgrade/ 两则"
updated: 2026-12-30
---

**结论**：DSH 0.4.1-alpha.1 升级在本仓查出两处静默失效并已修：① `adg-settings` 的 `client.js` 把同一 ns 的 locale 词表注册了两次（`dsh-client-locale` 对同 ns+locale 二次注册抛错，设置页整页挂不上）；② `adg-skill-inject` 只监听 `agent/created`，而 0.4.1 的 `agentPresets.select` 切 preset 只发 `agent-preset/selected`（默认 preset 下新建的空白会话切进 adg-ptc 后技能注入静默缺失）。其余 16 条升级指南逐条不命中。

要点与边界：

- **17 条 v0.4.1-alpha.1 指南逐条**：`agent-preset-select` 命中（见 findings）；`session-modes` 只有 profile 的默认模式属运行期状态，仓库代码合规（生成的 preset 行 schema 合法、无 `preset-cordis` 覆盖）；其余 15 条 CLEAR（无 `recompose` 调用者、无 `ctx.bail/serial` 布尔返回、无 `CordisError/INACTIVE_EFFECT/fiber.uid`、无 `writeText/writeBytes`、无 `deepseekAccount` 等）。
- **没有新的包名/engines 问题**：20 份 `engines.dsh` 逐字同且已接受 0.4.1-alpha.1；35 个被引用 `@deepseek-ai/*` 包都在安装树；10 个 dsh 客户端 DOM 契约仍全。
- **不是升级问题的两条存量红单测**（一并修）：`maximize/test/locale-lifecycle.test.mjs` 在 `--test-isolation=none` 下被同进程 `dblclick.test.mjs` 先 import 裸 `../client.js` 占掉模块缓存 → spec undefined，改 `import('../client.js?locale-lifecycle')` 另起模块实例；`skill-inject/test/section.test.mjs` 读 `skills/adg-doc-criterion/SKILL.md`，该技能已在 42f14cd 移到 `legacy/`，改用仍在 `skills/` 的 `unslop` 夹时正文。改后 16 套件全绿。
- **已核不改**：`data-conversation-composer-overlay` 的缺失是 0.4.0-alpha.2 起已知、主选择器 `[data-composer-seat]` 仍在（此前 precheck 已判不改）。
