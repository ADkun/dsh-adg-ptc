---
kind: finding
status: confirmed
topic: dsh-upgrade
sources:
  - "subplugins/skill-inject/index.mjs 的 apply（修前只有 ctx.on('agent/created', ...) 一个监听）"
  - "dsh-agent-preset-registry/src/index.ts:458-473 select() 调 mount 并 append agent-preset/selected，不重发 agent/created；src/types.ts:100 的签名 (sessionId, agentPreset)"
  - "subplugins/skill-tool/index.mjs:89-95 与 subplugins/harness-identity/index.mjs:188-206 已是两事件写法"
updated: 2026-12-30
---

**结论**：`adg-skill-inject` 只监听 `agent/created`。0.4.1 的 `agentPresets.select` 切 preset 只重绑 scope 并 append `agent-preset/selected`（`dsh-agent-preset-registry/src/index.ts:458-473`），不重发 `agent/created` —— 在默认 preset 下新建的空白会话切进 `adg-ptc` 后，`shouldInjectFor` 在创建时已判 false（当时 composedPreset 是 ptc），那一段技能注入就永远挂不上（切走也拆不掉）。修：加 `ctx.on('agent-preset/selected', (sessionId) => ctx.get('agents')?.get?.(sessionId)) → 同一个 reconcile`，`WeakMap` 幂等，切出白名单调 disposer；单测 U21 钉两条事件。
