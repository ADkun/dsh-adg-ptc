---
kind: knowledge
status: confirmed
updated: 2026-12-17
sources:
  - "@deepseek-ai/dsh@0.3.0-rc.2 · dsh-tool-subagent/src/model-selection-settings.ts：SubagentModelSelectionConfig（enabled / allowedModels / defaultModel）"
  - "同包 src/index.ts：Config.modelSelection / modelDiscovery 决定参数与 list_subagent_models；execute 按 allowedRoutes 校验"
  - "同包 src/model-selection.ts：requestedAgentOptions / assertAllowedModelSelection（关闭时只放行父路由）、src/list-models.ts"
  - "dsh-client-ui-settings-subagent：设置页命名空间 subagent-model-selection-settings，字段 enabled/allowedModels/defaultModel"
  - "dsh-web-app/presets/*.patch.yml：默认 subagent 行 modelSelection: true、modelDiscovery: true"
  - "本仓 preset/agent.cordis.yml：agent 行只写 provider/toolName/backgroundMode，无 modelSelection/modelDiscovery"
topic: subagent-model-selection
---

**结论**：「允许 Agent 为子智能体选择模型」是主机层（Host setting）的「路由授权」开关，不是给某个工具动态加参数的开关；工具 schema 里有没有 provider/model/reasoning_effort，由该工具实例在 composition 里的静态配置 `modelSelection` 决定。

两层结构：

- 工具层（静态，挂载期写死，改要重装 bundle + 重启）：`modelSelection: true` 才暴露 provider/model/reasoning_effort 三个参数；`modelDiscovery: true` 才注册 `list_subagent_models`。默认 DSH 的 subagent 行本来就开着，所以那三个参数一直在、跟下面这个开关的开关状态无关。
- 主机层（设置页这个开关，实时读取；改了对所有会话的下一次委派即生效）：决定 Agent 能从哪些路由里挑。`enabled` 打开时 `allowedRoutes()` 返回 `allowedModels` 白名单；关闭时 `assertAllowedModelSelection` 只放行父 Agent 当前那条路由（等于不许偏离，别的路由报 MODEL_ROUTE_NOT_ALLOWED）。开 enabled 但白名单为空会抛 INVALID_MODEL_SELECTION_SETTINGS（UI 阻止空清单保存）。
- `defaultModel`（子智能体默认模型）与 `enabled` 无关地单独读（`defaultRoute()`），给没指定模型的委派当默认路由；但它同样只经 `modelSelection=true` 的工具（`settingsDefaultRoute`）落地。

边界（不碰什么）：

- 不动递归深度、并行数量上限（同页另外两项，别的设置）。
- 不管「人手动给可续子智能体换模型」——那走模型选择器 + provider 目录（`selectModel` / `selectModelByUser`），不受这条白名单约束。`ctx.subagentModelSelection` 的消费方只有 `dsh-tool-subagent`（全树 grep 确认，另有设置页与 host-runner 目录登记）。
- 不动别的工具、工具名与非委派工具。

本仓影响：`agent`（dsh-tool-subagent，本仓 preset 那条唯一委派行）与 `delegate`（adg-delegate 自研，根本没接模型选择）都没开这层，所以在当前 Adg PTC 预设里直接打开这个设置开关，观察不到任何变化 —— 它目前是空转的。要用需在预设给委派行加 `modelSelection: true`（重装 + 重启），或给 `delegate` 接上。
