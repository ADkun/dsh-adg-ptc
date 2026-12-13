---
title: adg-context-tools 设计
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-13
---

# adg-context-tools 设计

## 1. 为什么需要它

子代理的能力面由 `delegate` 在每一次委派时按调度者给的 `tools` 现定（preset 里刻意没有静态 `toolFilter.allow`）。如果某些工具只在某个 profile 里存在，调度者必须被告知「这次委派要把这些名字带上」——否则子代理收到插件的 nudge / 通知却调不到那个工具。

旧做法是在**安装时**探测 profile 装了什么，再把工具名写进生成的调度 persona。问题是安装后用户再装/卸相关插件时，那段文字已经过时。本插件把同一段说明移到**运行期系统提示词构建链路**上：section 的 `text` 每次组装都重新求值，探测结果由当前 profile 的 manifest 现算。

## 2. 映射表（lib/catalog.mjs）

`CONTEXT_TOOL_GROUPS` 是唯一事实来源：

| 组键 | package | tools |
|---|---|---|
| billion-context | `billion-context` | compress / decompress / search_context / acp_status |
| save-token | `dsh-plugin-save-token` | save_token_expand |
| compaction-weave | `dsh-compaction-weave` | context_compact / history_list / history_search / history_read |
| dsh-adg-compact | `dsh-adg-compact` | fold / unfold / recall / budget / delay |

新增插件只加一条，探测、拼接、测试都会自动覆盖到。

## 3. 探测（lib/probe.mjs）

**profile 目录来源（官方惯例）**：优先 `ctx.get('profileContext').dir` —— dsh profile-boot 用 `hostCtx.provide('profileContext', {dir})` 暴露，dsh 核心（app-boot / config-editor / cua / hmr / plugin-market / shell-env…）都读它。**宿主进程 process.env 没有 `DSH_PROFILE_DIR`**（它只由 dsh-shell-env 注入「子 shell 工具执行」环境），拿 env 当主来源会退化成 `~/.dsh`（缺 `/profiles/<name>`）、整句静默消失。故 env 只在无 profileContext 时兜底（单测/无 ctx）：`DSH_PROFILE_DIR` 是精确目录可直接用；`DSH_HOME` 是 home 根（常 `~/.dsh`），仅当 `<DSH_HOME>/profiles` 下恰好一个 profile 时才用，绝不把 `~/.dsh` 当 profiles 根。解析在每次组装时惰性求值（`resolveProfileDir({ ctx })`）。

`probeBundle(profileDir, packageName)` 沿用安装期的两条判据：

1. 包名在 profile `package.json` 的 `dsh.profile.bundles` 里；
2. `node_modules/<package>/package.json` 声明的 `dsh.bundle.patch` 文件存在（文件名从包自己的 manifest 读，不写死）。

缓存：`probeInstalledGroupsCached` 以 profile/package.json 的 `mtimeMs` 作失效标记，并把结果在内存里最多保留 `ttlMs`（默认 1500ms）。安装/卸载会改这份 manifest，所以最迟一个时间窗后刷新；测试可用 `now` / `io` 注入。

**已知边界（缓存瞬态）**：装/卸后**文案**最迟一个时间窗即反映；但同名工具在「正在运行的 dsh 进程」里真正可用仍需**重启**（工具在 boot 时注册）。刚装尚未重启时文案可能点名一个当前进程还没注册的工具——delegate 会记入 `tools_note`（不致命）。这是磁盘清单与运行进程的固有缝隙，探测层无法可靠区分，显式记录为本插件边界。

## 4. 注入（index.mjs）

- `inject: ['systemPrompt']`；
- 监听 `agent/created`，仅在 agent 的 preset 身份是 `adg-ptc` 时注册 section（与 harness-identity / skill-inject 同形：`composedPreset` 优先、header 后备）；
- section 名 `adg:context-tools`、order 110；
- `text: () => contextToolsTextNow({ ctx: [agentCtx, ctx] })`：每次组装现取 `ctx.get('profileContext').dir`（agentCtx 优先、插件 ctx 后备、都取不到退回 env 兜底），空串表示一个相关插件都没装（section 被渲染层丢弃）；
- 即使当前没装也注册 section：之后装上插件时，下一次组装就能出现，不需要新会话；
- 注册在 `agent.ctx` 上，agent 注销时随 scope 自动拆除；单个 agent 注册失败不影响其它 agent。

## 5. 与安装期的关系

安装期只保留一个与工具列表无关的差异：挂了 billion-context 的 profile 给 preset realm 的 `compaction-basic` 注入 `config.auto: false`（两套压缩不要抢同一段历史）。工具名列表不再由安装期生成；生成物里出现旧说明会被 `tools/check-bundle-flavor.mjs` 判错。
