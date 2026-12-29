# findings / dsh-upgrade

2 条 · 2026-12-30 · 由 `sediment.mjs index` 生成，别手改。

| 状态 | 结论 | 文件 |
|---|---|---|
| confirmed | `adg-settings` 的 `client.js` 在 `apply(ctx)` 里把同一 locale ns 注册了两次（旧的两语行与新增的 zh/en/ja 三语行相邻）——`dsh-client-locale` 的 `register` 对同 ns+locale 二次注册抛 `locale namespace "settings.adgSettings" already has locale "zh"`，设置页整个插件在挂载时炸掉。删掉旧行，只留一次 `ctx.locale.register(NS,{zh,en,ja})`。 | `adg-settings-locale-duplicate-register.md` |
| confirmed | `adg-skill-inject` 只监听 `agent/created`。0.4.1 的 `agentPresets.select` 切 preset 只重绑 scope 并 append `agent-preset/selected`（`dsh-agent-preset-registry/src/index.ts:458-473`），不重发 `agent/created` —— 在默认 preset 下新建的空白会话切进 `adg-ptc` 后，`shouldInjectFor` 在创建时已判 false（当时 composedPreset 是 ptc），那一段技能注入就永远挂不上（切走也拆不掉）。修：加 `ctx.on('agent-preset/selected', (sessionId) => ctx.get('agents')?.get?.(sessionId)) → 同一个 reconcile`，`WeakMap` 幂等，切出白名单调 disposer；单测 U21 钉两条事件。 | `adg-skill-inject-agent-preset-selected.md` |
