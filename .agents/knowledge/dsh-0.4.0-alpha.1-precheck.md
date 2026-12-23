---
kind: knowledge
status: confirmed
topic: dsh-upgrade
sources:
  - "@deepseek-ai/dsh@0.4.0-alpha.1 安装树（npm i 解出）docs/upgrade-guide/：v0.3.0-rc.4 13 条 + v0.4.0-alpha.1 11 条，逐条对照仓库代码"
  - "@deepseek-ai/dsh@0.4.0-alpha.1 的 dsh-app-boot 里 evaluatePluginDshRequirements 用 semver.satisfies(version, engines.dsh, { includePrerelease: true }) 判兼容"
  - "本机 2026-12-24 实测：隔离 DSH_HOME 里 install.ps1 -Profiles web 装入 alpha.1 web 剖面，18 子插件 + preset 全部读回断言通过、干净启动"
updated: 2026-12-24
---

**结论**：把本仓库升到 DSH 0.4.0-alpha.1 要动三处 —— ①preset 的 PTC 呈现行由已移除的 `@deepseek-ai/dsh-agent-tool-presentation`(mode:ptc) 换成 `@deepseek-ai/dsh-tool-registry-ptc`（无 config）；②`tools/check-preset.mjs` 的 `compaction-basic` allowedKeys 按 alpha 键集改（删 compactionRetries，增 retainTail/quoteRatio/quoteTokens/minSummaryTokens/headroomTokens 等），呈现行的 `mode` 守卫换成「出现已移除 selector 包名或 native 注册表包名即 ERROR」；③18 子插件 + preset bundle 共 19 份清单加同一条 `engines.dsh: "^0.3.0-rc.4 || ^0.4.0-alpha.1"`。并新增 `tools/check-dsh-compat.mjs`(+`.test.mjs`) 机检这三点。

要点与边界：
- **alpha 包比 tag 领先一轮**：0.4.0-alpha.1 的 `docs/upgrade-guide/` 目录同时含 `v0.3.0-rc.4/`(13 条) 与 `v0.4.0-alpha.1/`(11 条)，且代码里 agentCarrier 已无、selector 包已删、auxiliary-model 包已存在 —— 从 rc.4 升上来两套目录都适用。
- **removed 包**（rc.4→alpha）：dsh-agent-tool-presentation、dsh-client-ui-workflow-run、dsh-experimental-ralph-bundle、dsh-tool-exec-host、dsh-tool-ralph、dsh-tool-workflow、dsh-workflow、dsh-workflow-ptc。**新增**：dsh、dsh-auxiliary-model、dsh-client-ui-code-viewer、dsh-client-ui-worktree、dsh-exec-host-policy、dsh-progress-updates、dsh-session-environment。移除了事件 `agent/request-error`（仓库未监听）。
- **引擎范围写法**：`engines.dsh` 在场时 `peerDependencies` 的 dsh 范围不再参与，它单独决定。`^0.3.0-rc.4 || ^0.4.0-alpha.1` 同时接住 rc.4（本机现装）与 alpha/后续 0.4.x，不接 0.5.0。换线时保留旧线，本机还在旧线时插件靠它继续加载。
- **已核对为兼容、不用改**：agent.ctx / agent/created payload{agent,source,signal} / agent-preset/selected / system-prompt/assemble / systemPrompt.section+assemble / agentPresets.list|composedPreset / agents.get / tools.register|restrict|getAll|visible（selectExecutor/definitions 已不存在 → tool-parallel 与 delegate 早有 0.3.0 兜底分支走 getAll）/ startActivation(buildRequest 只产 {prompt,parent})；client DOM 契约 data-conversation-scroll|session|content|chat-anchor-key 与 slot 名（settings.section / sidebar.panellist / sidebar.footer.action / shell.overlay / conversation.chat.turnTail / conversation.session.header.* / plugins.row.config / plugins.bundle.config）都存在；`WorkspaceView.path` 在线上仍存在（agent 的 Workspace.path 才被移除，客户端读的是 WorkspaceView）。`uiSession.sessionStatus` 的点键在 alpha.1 由 cordis 兼容层静默 `.`→`:` 归一仍可用（属后续破坏版才需迁移项，非 alpha.1 阻塞）。
- **未观测**：alpha.1 上真建会话跑一次 Adg PTC（调度者工具面里只有 run_code、delegate 真能派子代理并回传）—— 静态机检证明不了挂载与会话行为；量法：重启 alpha 实例 → 新会话选 Adg PTC → 让调度者 delegate 一次、核 tools_note 与子代理自报工具面。