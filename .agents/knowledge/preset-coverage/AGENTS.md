# knowledge / preset-coverage

3 条 · 2026-12-18 · 由 `sediment.mjs index` 生成，别手改。

| 状态 | 结论 | 文件 |
|---|---|---|
| confirmed | 补进来的三项能力（时间上下文、文档三工具、随包 `dsh-doc` 技能）在 2026-12-18 重装并重启 dsh 后**全部真机生效**，且没有任何一项把 preset 弄成 broken。 | `live-verification.md` |
| confirmed | preset 里要指向 dsh 随包技能目录，锚点只能用 `profileContext.installAnchor`，而且必须 try/catch 软降级；照抄 standard 的 `baseUrl` 写法必抛 `MODULE_NOT_FOUND`，而 `!!js` 抛错在机制上会让**整份 preset 变 broken**（registry 的处置，未造坏样本复现）。 | `skill-root-anchor.md` |
| confirmed | 技能面只挂 `dsh-doc`；`dsh-upgrade-plugin` 与它依赖的 `plugin_manager` 一起不挂，用 `excludedSkills` 按名字把前者从技能目录里隐去。 | `skill-surface-scope.md` |
