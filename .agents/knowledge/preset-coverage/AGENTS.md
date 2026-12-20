# knowledge / preset-coverage

4 条 · 2026-12-20 · 由 `sediment.mjs index` 生成，别手改。

| 状态 | 结论 | 文件 |
|---|---|---|
| confirmed | 补进来的两项能力（文档三工具、随包 `dsh-doc` 技能）在 2026-12-18 重装并重启 dsh 后**全部真机生效**，且没有任何一项把 preset 弄成 broken。原同批补上的 `time-context` 已于 2026-12-20 摘除（见 `time-context-config-surface.md`）。 | `live-verification.md` |
| confirmed | preset 里要指向 dsh 随包技能目录，锚点只能用 `profileContext.installAnchor`，而且必须 try/catch 软降级；照抄 standard 的 `baseUrl` 写法必抛 `MODULE_NOT_FOUND`，而 `!!js` 抛错在机制上会让**整份 preset 变 broken**（registry 的处置，未造坏样本复现）。 | `skill-root-anchor.md` |
| confirmed | 技能面只挂 `dsh-doc`；`dsh-upgrade-plugin` 与它依赖的 `plugin_manager` 一起不挂，用 `excludedSkills` 按名字把前者从技能目录里隐去。 | `skill-surface-scope.md` |
| confirmed | `@deepseek-ai/dsh-time-context@0.3.0-rc.4` 的配置面只有 `timeZone` 与 `refreshIntervalMs` 两个键，注入只是 `agent/pre-step` 上的按墙钟节流，没有 turn / step / 空闲 / 用户消息 条件 —— 做不出「只在空闲会话用户发消息时注入」；2026-12-20 用户据此决定从 adg-ptc 预设摘除该行（观察：任务进行中每 10 分钟一次注入后模型倾向更早收敛回复，未做对照），原位留注释说明怎么加回，不设机检负门。 | `time-context-config-surface.md` |
