# adg-context-tools

## 职责

一枚**只往系统提示词里加一段话**的 dsh 插件包（`adg-context-tools`）：每次组装系统提示词时，实时探测当前 profile 装了哪些「相关插件」（映射见 `lib/catalog.mjs`），把它们注册在全局层的工具名并入同一句：

> **本会话的上下文工具**：用 delegate 派子代理时，必须把这几个名字一并写进该次委派的 `tools`：…

一个都没装时返回空串（空 section 渲染时被丢弃，整句不出现）。

## 不变量

- **R1 映射表只有一份**：插件/工具名只在 `lib/catalog.mjs` 的 `CONTEXT_TOOL_GROUPS` 维护；新增插件只加一条。
- **R2 注入目标是 Adg PTC preset**：`composedPreset(agent.ctx)` 优先、会话头 `agentPreset` 后备；身份拿不到不注入（fail-closed）。
- **R3 不注册任何工具**：不进 `tools` 注册表、不进任何 allow / delegate 的 tools 名单。
- **R4 运行期探测，不读设置文件**：判断依据与安装期 `probeBundle` 同源（`dsh.profile.bundles` + 包内声明的 patch 文件存在），只读 profile/package.json 与包/package.json，不扫目录。
- **R5 每次组装求值**：section 的 `text` 是 provider；探测缓存按 profile/package.json 的 mtime 失效，另有很短的时间窗，装/卸插件后不需要重启或新建会话。
- **R6 profile 目录取官方 `ctx.get('profileContext').dir`**：宿主进程 process.env **没有** `DSH_PROFILE_DIR`（它只注入子 shell），拿 env 当主来源会退化成 `~/.dsh`、静默不出句。env 仅在无 profileContext 时兜底（`DSH_PROFILE_DIR` 精确可用；`DSH_HOME` 仅当 `profiles/` 下恰好一个 profile 才用，绝不把 `~/.dsh` 当 profiles 根）；解析在每次组装时惰性求值。
- **R7 文案即时、工具生效需重启**：装/卸后下一时间窗文案即反映，但同名工具在运行进程里真正可用仍需重启 dsh；这是已知边界，不得据此宣称「装完立即可用」。

## 文档

- 设计与取舍：[design.md](design.md)
- 测试与验收入口：[testing-guide.md](testing-guide.md)
