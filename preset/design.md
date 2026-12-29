---
title: preset — Adg preset 的定义
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-30
---

# preset 设计

## 职责与边界

本模块**负责**：Adg PTC 模式的全部定义 —— 调度 persona（`preset/agent.cordis.yml` 顶部的 `- id: persona` 行；当前是空 `prefix` 块，正文已迁到 `skills/agsi-elegance/SKILL.md`）与 `delegation` 组里那条唯一的委派行（委派行数以 `node tools/check-preset.mjs` 当场报出的为准），以及这三份源文件 `preset/preset.yml` / `preset/agent.cordis.yml` / `preset/bundle.package.json`（它们是 bundle 的唯一真相源，`bundle/` 下的产物由 `tools/gen-preset-bundle.mjs` 生成，不许手改）。

**不负责**：

- 不负责生成与安装：那是 `tools/gen-preset-bundle.mjs` 与 `install.ps1` / `install.sh` 的事。
- 不负责静态校验的判错口径：那是 `tools/check-preset.mjs` 的事（本模块只引用它的判据）。
- 不负责浏览器驱动实现与登录态资产：那是 `browser/` 的事；本模块只写调度者该把哪些命令行契约写进委派。
- 不负责 `notify_user` 的实现与装载：那是 `subplugins/notify/` 的事；本模块只规定它在哪次委派里、什么时机由谁发。
- 不负责 `delegate` 插件的实现（工具参数、deny 名单、`tools_note` 的形状）：那是 `subplugins/delegate/` 的事；本模块只规定调度者怎么使用它。
- 不负责 dsh 平台的 composition/realm 机制本身（`@deepseek-ai/*` 的插件语义），只按其契约使用。
- 不负责成本审计脚本：本模块只规定"改动前后各量一次"的口径。
- 不负责给人看的安装与使用说明：那是根 `README.md`。
- 不负责文档写作规范：本仓库的写得按名字引用 `adg-doc-criterion` 技能；**改 dsh composition 的那套规范是 dsh 自带的**，在 `dsh-doc` 技能的 `references/compositions.md`（改 preset、选 Host 还是 preset 放）与 `composition-reference.md`（loader 的 patch 方言）里 —— 这个技能由本 preset 的 `skill-filesystem` 挂上（见「对外接口」的技能面）。
- 不定义任何固定岗位：子代理每次能干什么，由那条委派行的 `toolFilter.allow`（本 preset 不写它）与 `delegate` 当次给的 `tools` 共同界定，本模块不改平台默认值。

## 依赖关系

**依赖（组合层）**：dsh 的 agent preset 机制 —— Loader 声明 `@deepseek-ai/dsh-agent-preset`、persona 段 `@deepseek-ai/dsh-persona`、子代理与工具面 `@deepseek-ai/dsh-subagent` / `@deepseek-ai/dsh-tool-subagent`、system prompt 按名合并 `@deepseek-ai/dsh-system-prompt` 与作用域 `@deepseek-ai/dsh-scope`。**引用的版本字面量只在根 `AGENTS.md` 的「外部依赖与 ref 解析」一节出现**，本文件不写版本号。

**挂载方式**：本 preset 是一个 **bundle** —— `preset/bundle.package.json` 声明包清单与 `dsh.bundle.patch`，生成物的 patch 里只有一行 `- insert:`，内含一条 Loader 声明（`id: preset-adg-ptc`、`name: '@deepseek-ai/dsh-agent-preset'`、`config: {id: adg-ptc, name, description, order: 20, plugins: [...源文件原样...]}`）。**同一个 profile 里 `preset-adg-ptc` 只能有一个"家"**（bundle 或 profile 补丁二者之一）：两份同 id 的 `insert:` 行是危险形状，不要制造。

**依赖（同仓库）**：`tools/check-preset.mjs`（静态判据）、`tools/gen-preset-bundle.mjs` 与 `tools/flavors.mjs`（味道键与稳定目录名的唯一来源；工具名不经过它）、`tools/check-bundle-flavor.mjs`（产物侧断言）、`subplugins/delegate/`（全局工具 `delegate` 的注册方，**唯一委派入口**）、`browser/`（命令行契约）、`subplugins/notify/`（`notify_user` 的注册方）。

**被依赖**：`install.*`（按探测结果选味道并注册）、根 `README.md`（人向说明）。

**跨模块改动路由**：

| 你要改什么 | 先读 | 再读 |
|---|---|---|
| 委派能力 / 工具面映射 | 本文件「DelegationRow 与动态工具面」 | `preset/AGENTS.md` 的「红线」→ `subplugins/delegate/AGENTS.md` |
| `delegate` 插件本身（工具名 / 参数 / deny 名单 / 装载） | `subplugins/delegate/AGENTS.md` | `subplugins/delegate/design.md` 的「对外接口」 |
| 调度 persona 的段与条目 | 本文件「SchedulerPersona」 | `preset/testing-guide.md` 的「用例总表」 |
| composition 的 tool 行或体积旋钮 | 本文件「非功能红线」 | `tools/design.md` 的「非功能红线」 |
| 浏览器委派口径（模式 / 登录态 / 权限闸门） | `skills/adg-browser-use/SKILL.md` | `browser/design.md` 的「对外接口」→ 根 `README.md` 的「浏览器工具链与登录态资产」 |
| 通知的时机与口径 | `subplugins/notify/design.md` 的「对外接口」 | 本文件「非功能红线」 |

## 核心数据模型

### PresetRevision（生命周期型）

一次"改 preset"的完整生命周期。**它不是什么**：不是一次文件编辑，也不是一次自检通过 —— 文件改了、自检绿了，都还停在前两个状态。

```mermaid
stateDiagram-v2
    [*] --> drafted: 改源文件
    drafted --> validated: node tools/check-preset.mjs 退出 0
    validated --> deployed: install.* 生成 + 落到该 profile 的稳定落点 + link + 写进 dsh.profile.bundles
    deployed --> mounted: 声明行被 registry 注册且挂载成功
    mounted --> live: 在新对话里选中 Adg PTC 模式
    live --> [*]
```

- `drafted` —— 源文本改完、还没自检。**它不是什么**：不是"已生效"。dsh 读的是 profile 里注册的声明行（来自上一次生成的 bundle），源文件改动不会替换已挂载的 preset。
- `validated` —— `node tools/check-preset.mjs` 退出 0。**它不是什么**：不是 YAML 可解析性的证明（它是逐行文本扫描器）、不是"已重新生成"、更不是 `mounted`。
- `deployed` —— `install.*` 跑完：生成该 profile 该拿的那份味道、落到对应稳定落点（`${DSH_HOME:-~/.dsh}/bundles/` 下该味道的稳定目录，目录名由 `tools/flavors.mjs` 的 `dirNameFor(key)` 推导）、`link:` 进 `node_modules`、包名写进该 profile 的 `dsh.profile.bundles`，并按 2b / 4c 段把 `adg-delegate` 装进同一个 profile。**它不是什么**：不是"已挂载"；只看"包在不在"证明不了落点是哪个味道。
- `mounted` —— 声明行被 registry 注册且真的挂载。**唯一判据**：`agentPresets.resolve('adg-ptc')` 的 `.broken` 为空。**它不是什么**：不是"已有会话也跟着换"。
- `live` —— 在**新对话**里选中 Adg PTC 模式。**它不是什么**：不是"已经开着的会话会跟着换" —— 预设选择在会话起步时就锁定了。

**迁移唯一入口**：`install.ps1` / `install.sh`，其后由 registry 接续。**禁止绕过**：手工往 `${DSH_HOME:-~/.dsh}/bundles/` 贴文件、手改 `bundle/` 生成物、直接改 profile 的补丁都算绕过，都会让状态与"真相源"脱钩。
**`deployed → mounted` 的触发条件**：profile 补丁或 profile 清单变动会让整份补丁栈重读（`dsh-hmr` 的 `refresh()` 走 `readProfilePatches`）；但"已挂载的会话不会中途换组合"不变 ⇒ 验收口径仍是**重启 + 新对话**。`delegate` 在**全局层**注册（不在本 preset 的 composition 里），所以"bundle 装上了但 `adg-delegate` 没装"的 profile 里调度者手上没有任何委派工具 —— 这条不变量只有 `install.*` 在守。

- 不变量：
  - **I1**：禁止把 `validated` 当 `mounted`（见上：两者的判据不同）。
  - **I2**：禁止没重启 dsh 就宣称已生效。
  - **I3**：禁止手改 `bundle/` 下的任一种味道的生成物，也禁止把 `$DSH_HOME/bundles/dsh-adg-ptc*` 当真相源 —— 真相源只有 `preset/` 下那三份源文件。
  - **I4**：改成本结论必须附前后对比数字（改动前后各按 `preset/testing-guide.md` 的「怎么重新测量」跑一次会话审计），且比较看**比例与量级**，不看绝对值。
  - **I5**：`validated` 的判据只能是 `node tools/check-preset.mjs` 退出 0；不能用"我看了一遍"代替。
  - **I6**：禁止在没有前后对比数字时改动体积旋钮（同 I4；旋钮自身见「非功能红线」）。
  - **I7**：composition 里每个 `@deepseek-ai/*` 包名都必须对着**当前安装**核对 —— 包名会随 dsh 升级改名，沿用旧名不让挂载失败，而是让 registry 判**整份 preset `broken`**（`… never started`），模式在新会话直接不可用。**这条是本仓库关于"包名核对"的唯一规定本体**：`preset/testing-guide.md`、`preset/AGENTS.md` 与根 `AGENTS.md` 提到它时只写一行摘要 + 指针（怎么复核见 `preset/testing-guide.md` 的包名核对用例，怎么生效见 `preset/AGENTS.md` 的「生效方式」表）。已发生的实例（`@deepseek-ai/dsh@0.2.2-rc.1`）：`dsh-tool-subagent-control` 的 `list_agents` 已并入包 main entry（`lib/index.js` 的 `apply()` 内 `registerListAgents(ctx)`），`package.json` 的 `exports` 不再有 `./list-agents` —— 于是 `- id: tool-subagent-list-agents` / `name: '…/list-agents'` 这一行让整份 preset `broken`；正确形态是**只留 `- id: tool-subagent-control` 一行**（`send_message` / `interrupt_agent` / `list_agents` 三个工具都由它注册），不要再按旧版补子路径行。

### DelegationRow 与动态工具面（不可变值对象）

`preset/agent.cordis.yml` 的 `delegation` 组里那条**唯一的**委派行，属性 `id` / `config.toolName` / `config.provider` / `config.backgroundMode`（当前是 `- id: agent` / `toolName: agent` / `provider: spawn` / `backgroundMode: continuable`，不写 `persona`、不写 `toolFilter`）。它**不是**可以随手改默认值的配置对象：它没有固定岗位，也没有可逐行数出来的专家名册。
子代理**每一次**的目标、边界、验收标准、工具面与可选 persona，由调度者经全局工具 `delegate` 现给（参数 `description` / `prompt` / `tools` / `persona` / `background`）：`tools` 是子代理那次能用的全部工具名，省略＝它继承到的全部；`persona` 只在需要专门视角时才给（平台语义是**遮蔽**该子代理的部署 persona，不是追加）；`background` 缺省 `true`＝后台可续跑。工具名是硬边界：写进 `tools` 的才存在。

- 不变量：
  - **I8**：active 委派行的 `config.toolName` 全文件唯一，且**恰好有一条**的 `toolName` 是 `agent` —— 它就是本 preset 唯一的委派入口（`provider: spawn`、`backgroundMode: continuable` 对它是硬要求）；其余同组行只能以 `disabled: true` 存在。
  - **I9**：工具面只能写已注册的工具名 —— 委派行的 `toolFilter.allow` 里写未知名会让 `restrict()` 抛 `names unknown global tool …`、那次委派当场失败；经 `delegate` 的 `tools` 点名的未知名由插件**剔除后逐条写进 `tools_note`**（不抛错，但不许静默丢掉），`run_code` 一律当场抛错。`bash` / `read_image` / `subagent_codex` / `subagent_claude_code` 是**条件性注册**的名字（目标环境未必有，自检只给 WARN）；别的 bundle 注册的上下文工具名禁止手写（它们由 `delegate` 在派发时按本进程实际注册的名字自动补入，见 `subplugins/delegate/design.md` 的 I19）。
  - **I10**：子代理的工具面不得含任何"能再开子代理"的名字（`agent` / `delegate`；闸门是 `adg-delegate` 的内置 deny + 平台深度默认 1）。`workflow` / `ralph` 原来也在这条里：`workflow` / `ralph` 不在本 composition 的注册面里（名字不存在）⇒ 写进任何 `allow` 属于**未知名**，`restrict()` 当场抛 `names unknown global tool …`（不再是"策略越界 WARN"）。
  - **I11**：委派行的 `config.backgroundMode` 必须 `continuable`（本 preset 委派一律后台接续；`delegate` 默认也是后台）。
  - **I12**：委派行不得写 `maxDepth`，`delegate` 也不得给子代理传 `maxDepth`（写 `0` 会让每次委派以 `subagent depth 1 exceeds maxDepth 0` 失败）。
  - **I13**：委派行不得写 `maxTokens` / `agentOptions` / `reasoningEffort`（`reasoningEffort` 在手工声明的路由上报 `UNSUPPORTED_REASONING_EFFORT`）。
  - **I14**：给了 `pwsh` 就必须同时给 `job_list` / `job_output` / `job_kill` —— 这条落在每次现给的 `tools` 上（缺了它们，子代理起的后台作业没有人能收）。
  - **I15**：子代理的工具面不写 `skill`（技能面只归调度智能体）：技能按**渐进式披露**放在 `skills/` 里，需要技能的委派由调度者给出技能文件的**绝对路径** +「先 read 该文件再动手」，不内联、不复述技能正文。写 `skill` 会被自检记为 WARN（它是已注册名，不会让委派失败，但口径上不需要）。
  - **I16**：子代理的工具面不得含任何再开子代理的入口 —— 通用 `subagent` / `subagent_fork`、静态入口 `agent`、动态入口 `delegate`（`adg-delegate` 的 `BUILTIN_DENY` 是这条的载体：子代理能再委派就破坏一跳可达的链路，孙代理对调度者不可见、不可 steer）。
  - **I17**：子代理的工具面不得含平台的 `ask_user_question`（子代理调用它拿 `DELEGATED_CALLER`；该错误文本自己规定要把未决问题写进最终结果），但**必须有** `ask_user` 这条提问通道（`adg-delegate` 的第二个工具）：它以**派它的那个调度者**为 owner 交给提问服务，卡片因此落在调度者与用户对话的那个会话里，用户答完答复直接回到子代理手上。`notify_user` 相反：**刻意可给**（单向补充，不是替代）。
  - **I18**：工具面是真实能力边界 —— 子代理那次可见的工具目录恰好等于它那次的 `tools`（委派行若写了 `toolFilter.allow`，它只减不增、是交集）。**禁止**在 persona 里要求子代理做那次工具面之外的事，也禁止承诺"子代理之间默认能互相转交"。
  - **I19**：禁止给承载体积旋钮的三行（`compaction-basic` / `tool-result-pruner` / `tool-web`）写回覆盖值 —— 本 preset 一律用插件出厂默认值。
  - **I20**：调度 persona 的 `prefix` 块允许为空（正文可整体迁到技能）；**非空**时必须让调度者知道委派入口 —— 点名某个委派行的 `toolName`，或提到唯一入口 `delegate`（`tools/check-preset.mjs` 的报错原文：`调度 persona 既没点名 X，也没提到唯一委派入口 delegate`）。旧的名册↔委派行**双向一致**已无对象（名册段已退场，见「SchedulerPersona」）。
  - **I21**：persona 的任何一段都禁止写子代理预算（那是把子代理的注意力从"做对"挪到"少写"）。

### SchedulerPersona（现行形态）

调度智能体的 persona 段，写在 `preset/agent.cordis.yml` 顶部的 `- id: persona` 行里，`config` 下只有 `prefix` 一个字段（与 standard preset 及各 surface 的 persona 行同形：0.2.1-rc.2 起 `personaSuffix` 部署默认为空串，工作目录改由 `working-directory:current` 运行时上下文提供）。**2026-12-03 起 `prefix` 是空块**：正文已整体迁到 `skills/agsi-elegance/SKILL.md`，由 `adg-skill-inject` 注入调度者；不要再往 `prefix` 回填正文，也不要按旧描述去找那七个 `##` 段。旧结构（七段 + 浏览器权限闸门 / digest / 挂号 / 派几次）已整体退场，`grep -c "【" preset/agent.cordis.yml` 为 0。**读与改之前先读原文**。

- 迁移后的正文（`skills/agsi-elegance/SKILL.md`）里保留脱敏那条；`prefix` 块本身不再承载任何段。
- 与 `tools/check-preset.mjs` 的契约只剩两条：`prefix: |-` 块必须在位（脚本从这里切出 persona 块判 `suffix:` 是否在场）；**空块合法**，**非空**时必须让调度者知道委派入口 —— 点名某个委派行的 `toolName`，或提到唯一入口 `delegate`。名册式的双向一致检查已无对象。
- 不变量：
  - **I22**：`prefix` 块保持为空；正文归 `skills/agsi-elegance/SKILL.md`，不许把旧七段回填进 `prefix`，也不许把技能正文复制回源文件 —— 判据是**对抗评审**（`tools/check-preset.mjs` 是逐行文本扫描器，不读块内容），按 `preset/testing-guide.md` 的 SV2 / SV3 对照原文。
  - **I23**：任何一段都不许改写成 token / 读取预算、字数或次数上限，也不许改写成固定字段表 —— 约束力来自条目语义，不来自字数。

**退场结论（旧形态的编排口径去哪了）**：原 `## 约束` 那 12 个 `【…】` 段承载的编排规则（材料重叠才合并委派 / 同一实体接给已读过它的子代理 / 大材料走 digest / 必要性闸门与挂号 / 浏览器权限闸门与模式 / 进度汇报 / 不确定就问）**在 persona 精简后没有落点**：`grep -rn "digest\|挂号\|接续\|必要性" skills/` 为 0，persona 里也没有。现在仍在位的是 `skills/adg-browser-use/SKILL.md`（无头 / 有头判定与换法、登录墙）。要用回编排那一套，先给它一个载体（技能或 persona），**别指望它现在被动执行**。

- `suffix` 字段**不在位**（刻意删去）：0.2.1-rc.2 起 `{{cwd}}` 不再是注册的 prompt 变量（`dsh-agent-loop` 只注册 `provider` / `model`），而 persona suffix section 没设 `interpolate:false`，走插值路径会抛 `unknown prompt variable "{{cwd}}"`。上游 `dsh-web-app/cordis.patch.yml` 同期也删掉了 `personaSuffix`（部署默认回落到 schema 的空串），工作目录改由 `dsh-working-directory` 注册的 `working-directory:current` 运行时上下文提供（`interpolate:false`，渲染成 `Current working directory: ...`）。删掉 `suffix:` 字段行后，`@deepseek-ai/dsh-persona` 的 schema 默认值（空串）生效，同名 section 在渲染期被 `filter((text) => text.length > 0)` 丢弃。字段不存在由 `tools/check-preset.mjs` 钉住。

## 对外接口

- **实现制品**：`preset/agent.cordis.yml`（组合文本，唯一真相源）。
- **模式显示元数据**：`preset/preset.yml` 的顶层标量 `name` / `description` / `order`（`order: 20`）；生成器缺了它们会 exit 1。
- **bundle 生成入口与形状**：`node tools/gen-preset-bundle.mjs [旗标] [<outDir>]` 读那三份源文件，写 `<outDir>/{cordis.patch.yml,package.json}`；patch 内容是一行 `insert:` 内含 Loader 声明行（见「依赖关系」的挂载方式）。味道键与稳定目录名的唯一来源是 `tools/flavors.mjs`；**工具名一个都不经过它**（那批由 `delegate` 派发时按本进程实际注册的名字补入，目录表在 `subplugins/delegate/lib/context-tools.mjs`）。
- **委派入口与工具面**：全局工具 `delegate`（由第一方子插件 `adg-delegate` 注册，**只有调度智能体拿得到**）+ `delegation` 组那条唯一委派行 `agent`（`@deepseek-ai/dsh-tool-subagent`）。调度者能派谁**不是一个固定名单**：它每次现给 `tools` 与可选 `persona`，不另建契约副本；`delegate` 的参数与 deny 名单以 `subplugins/delegate/design.md` 为准。
- **自动化任务（scheduled tasks）**：`preset/agent.cordis.yml` 挂 `- id: tool-schedule`（`@deepseek-ai/dsh-tool-schedule`），它在 preset scope 注册四个模型面工具 `schedule_create` / `schedule_list` / `schedule_view` / `schedule_edit`；`schedule` 服务由 host 组合（`dsh-web-app/cordis.patch.yml`）在 root scope 提供（与 standard / cordis / ptc 内置 preset 的挂法同形）。**这四个工具是调度者专用**：`runForCaller` 对 `delegationDepthOf(agent) > 0` 的子代理返回 `subagent_session`（"A delegated subagent cannot use scheduled tasks."）—— 所以永远不要把它们写进任何一次委派的 `tools`。host 未提供 `schedule` 服务时该行经 `ctx.inject(['schedule'], …)` 保持惰性（不注册、不报错）。

- **文档**：`- id: tool-document`（`@deepseek-ai/dsh-tool-document`）提供 `document_render` / `document_convert` / `document_recalculate`，三者在 `office` 技能被加载前**不注册**（`activationSkills` 出厂 `['office']`、`maxImages` 20，都不覆盖），所以不占常驻工具 schema；代价是调用方得先加载那个技能，否则只会拿到 `UNKNOWN_TOOL`。依赖 host 的 office-kit 与 `office` 技能（都在 `dsh-web-app/cordis.patch.yml` 里挂着）—— 缺 `office` 技能，工具不注册（等于没有）；缺 office-kit，工具照样注册、每次调用报 `The document converter is unavailable.`。
- **原生 Computer use**：`- id: tool-cua`（`@deepseek-ai/dsh-tool-cua`）把原生电脑操作挂进 preset scope。`config.exposedTool: cua` 是 PTC 的选法 —— `run_code` 里 `tools.cua`；不写它回出厂默认 `cua_run_code`（独立程序形态，standard 的选法）。插件只认 `exposedTool` 这一个 config 键，多写或写错时 `apply` 抛 `Schema.ValidationError`（`Unknown tool-cua config field`）—— 整行挂载失败。它经 `ctx.inject(['cuaTools'], …)` 等 host 的 `cuaTools` 服务：host 没开原生 Computer use 时这一行保持惰性（不注册、不报错），所以是**条件性注册**（`tools/check-preset.mjs` 的 `CONDITIONAL_TOOLS`）。工具、操作指引与随包的 `computer-use` 技能同属一个 scope，一起挂也一起撤；省略本行或 `disabled: true` 三样一起没有（0.4.1-alpha.1 起自定义 preset 不显式挂这一行 = 没有 Computer use，见升级指南 `v0.4.1-alpha.1/cua-preset-tools`）。
- **技能面**：`skill-filesystem` 的 `config.customSkillDirs` 追加 `@deepseek-ai/dsh-agent-preset` 包里的 `skills/` 目录（dsh 自带技能的落点，不在任何默认根下；追加式，不动默认根），锚点见 R28；`tool-skill` 的 `config.excludedSkills` 只排一个名字 `dsh-upgrade-plugin` —— 它的急救链第一步要靠本 preset 没挂的 `plugin_manager`，留着只会让模型点进去发现工具不全。**合成口径**：`customSkillDirs` 这一条带来的 dsh 自带技能是 `dsh-doc`；`computer-use` 由 `tool-cua` 在 `cuaTools` 在场时另注册（见上一条）。

## 非功能红线

每条一行结论 + 来源 + 理由 + 载体（`[机检]`＝脚本可判 / `[评]`＝需人读文本判断 / `[人]`＝需真实运行或人操作）。编号在本表内连续、没有空号。「禁止给三行体积旋钮写回覆盖值」与「禁止把交付侧证据落点判据简化成让子代理自报」这两项判据同属一行结论，在本表里叫 R3、在 `preset/AGENTS.md` 的「红线」表里叫红线 3 —— 两处指同一条，载体不同，见该行右列（那边是同一批结论的模块内清单，别按编号把两处的条数对上）。

| # | 结论 | 来源 | 载体 |
|---|---|---|---|
| R1 | 禁止加回通用 `subagent` / `subagent_fork` 委派行。理由：子代理继承父代理的整套 composition，一旦存在通用行，子代理就能绕过委派机制再开一个不受限的子代理；`delegation` 组只留一条静态入口是第二道保险。 | 组合文本 + `tools/check-preset.mjs` | `[机检]` |
| R2 | 工具面（委派行的 `toolFilter.allow` 与 `delegate` 的 `tools`）是真实能力边界，不是提示（见 I18）—— 禁止在 persona 里要求子代理做那次工具面之外的事，禁止承诺子代理互相转交。 | `tools/check-preset.mjs` 的名字校验 + 一次真实委派 | `[机检]`+`[人]` |
| R3 | 禁止给三行体积旋钮写回覆盖值（见 I19），并禁止把交付侧的证据落点判据（验收判据由调度者在委派里现给）简化成"让子代理自报"。理由：截断工具结果会把工具**已经取到**的事实切掉，子代理只能重取、换查询或拿残缺证据下结论，三者都比不裁更贵；而拿不出前后对比数字就无法判断改动是否真的省了成本。这一行覆盖两项判据，两半的载体不同，见右列。 | 本 preset 的组合文本 | 旋钮那一半：`tools/check-preset.mjs` 的旋钮行检查 `[机检]`；交付侧证据落点判据那一半：对抗评审 `[评]`（persona 已无验收判据段，见「SchedulerPersona」） |
| R4 | 禁止在 persona 里写 token / 读取预算或字数次数上限；persona 现为空 `prefix` 块，正文在 `skills/agsi-elegance/SKILL.md`，禁止回填。理由：那是把子代理的注意力从"做对"挪到"少写"。 | persona 的 `prefix` 块（「SchedulerPersona」） | `[评]` |
| R5 | 禁止把 `agent` / `delegate` / `workflow` / `ralph` / `ask_user_question` 从 `adg-delegate` 的 `BUILTIN_DENY` 里删掉、放宽或绕过，或经 `delegate` 的 `tools` 把它们发给子代理（见 I10 / I16 / I17）。理由：前四个都能再开子代理，一放就破坏一跳可达的链路，并让承载编排约束的那几段整段失效。子代理要问人**一律走 `ask_user`**（`adg-delegate` 的第二个工具，owner 是派它的调度者），禁止给平台的 `ask_user_question`；`ask_user` 恰恰**必须**留在可给名单里，禁掉它就等于把子代理打回"单向喊一声 + 等重派"（见 R12）。 | `subplugins/delegate/AGENTS.md` 的 R1 + 组合文本 | `[机检]` |
| R6 | 禁止给委派行写 `maxDepth`，也禁止 `delegate` 给子代理传 `maxDepth`（见 I12：`subagent depth 1 exceeds maxDepth 0` 会让每次委派失败）。 | 组合文本 + `subplugins/delegate/AGENTS.md` 的 R6 | `[机检]` |
| R7 | 禁止给任何请求设 `maxTokens` / `agentOptions` / `reasoningEffort`（见 I13）。理由：输出只占账单很小一份，压它损伤质量。 | 组合文本 | `[机检]` |
| R8 | 工具面只能写已注册的工具名（见 I9）。理由：`dsh-tools` 的 `restrict()` 遇到未知名直接抛 `names unknown global tool …`。 | `tools/check-preset.mjs` 的 `KNOWN_TOOLS`（合法名单的唯一来源）+ `subplugins/delegate/AGENTS.md` 的 R2 / R3 | `[机检]` |
| R9 | 别的 bundle 注册的上下文工具名禁止手写进源文件、也禁止写进生成物 —— 四个来源：billion-context 的 `compress` / `decompress` / `search_context` / `acp_status`（同属该插件的 `acp_cache` 故意不给子代理）、save-token 的 `save_token_expand`、compaction-weave 的 `context_compact` / `history_list` / `history_search` / `history_read`、dsh-adg-compact 的 `fold` / `unfold` / `recall` / `budget` / `delay`。理由：两头都是缺陷 —— **不给**时这些插件的指令与通知只看自己的 config、不看这个请求有没有那些工具，子代理会收到"去调某个工具"却没有工具可调；**给了但目标 profile 没装那个插件**时名字不存在，经 `delegate` 的 `tools` 点名会被剔进 `tools_note`，写进静态 `allow` 则撞 R8 当场抛错。所以口径是"源文件中立、生成物不写、派发时由 `delegate` 按本进程实际注册的名字补入"。 | 目录表唯一来源 `subplugins/delegate/lib/context-tools.mjs` 的 `CONTEXT_TOOL_GROUPS`；`tools/flavors.mjs` 只取包名与审计名单 | `[机检]` |
| R10 | 禁止删掉或绕过浏览器任务的权限闸门。理由：浏览器驱动在受限文件策略下会失败（表现为非零退出码与 `拒绝访问` 一类错误），而子代理的权限在**委派那一刻**被捕获、子代理不能自升权。**事后补救**只有一条路：停掉重派（新权限只对"切换之后新开的"子代理生效）；禁止把闸门写成"切完权限旧子代理就自动能用"。 | `skills/adg-browser-use/SKILL.md` + 一次真实委派 | `[评]`+`[人]` |
| R11 | 禁止把权限闸门写成"权限强制"或安全边界。理由：它是**提示级**的；写成强制会让调度者放弃如实交代环境，反而更容易在受限环境里白跑一轮。同样禁止把补救路径写成"父代理一定能给子代理升到完全权限"：子会话的权限在委派那一刻就定了，父代理升上去也改不了它，只能重派。 | `skills/adg-browser-use/SKILL.md`（受限沙箱起不来、登录墙 → 停手如实报出） | `[评]` |
| R12 | 禁止给子代理平台的 `ask_user_question`（它只认 live runtime root，子代理调用拿 `DELEGATED_CALLER`），也禁止把"子代理停手 → 把未决问题写进最终结果 → 等调度者转达"当成默认做法（见 I17）：子代理要问人就给它 `ask_user` —— 那一问以**派它的调度者**为 owner，卡片落在调度者与用户对话的那个会话里，答复直接回到子代理手上，它当场接着干；`ask_user` 因此必须留在可给名单里。人工介入这件事没有次数上限。 | `subplugins/delegate/design.md` + `adg-delegate` 的 `BUILTIN_DENY` 与 `MUST_BE_AVAILABLE_TO_CHILDREN` | `[机检]`+`[评]` |
| R13 | 禁止把"请用户手动登录"写成失败路径，也禁止在派发前预先禁止登录。理由：那是浏览器任务的**正常入口** —— 用户在自己的机器上登录是唯一合法途径，子代理只负责提醒与等待。 | `skills/adg-browser-use/SKILL.md`（登录墙 / 验证码的正常处理路径） | `[评]` |
| R14 | 禁止删掉编排层规则：材料重叠（后一件事要读前一件已经读进来的那份材料）的任务合并成一次委派（浏览器那半：同一份信息默认只在一个站点取）、同一实体的后续任务接给已经读过它的那个子代理（`send_message`）、跨子代理传递大材料走 digest、派发前过必要性闸门并给未纳入的旁路挂号。理由：这些是实践踩过的坑 —— 合并省的是同一份材料被从头读 N 遍；材料不重叠时拆开并行不比合并贵（长委派里做第二件事还要背第一件事的全部过程），接续省的是重新建立上下文，挂号省的是"看起来做了其实没做"。 | **无载体**（见本节末「退场结论」） | `[评]` |
| R15 | 禁止把未纳入的旁路静默丢掉：最终答复里必须有挂号句"未纳入本次：X（可能影响 Y，未调研）"。理由：静默丢弃会让读交付的人以为范围已覆盖。 | **无载体**（同 R14） | `[评]` |
| R16 | digest 工件只落平台临时根、任务结束即删；read-only 环境不造工件。理由：工件写进工作区或仓库会污染交付物，没删就说已清理是假报告。 | **无载体**（同 R14） | `[评]`+`[人]` |
| R17 | 禁止把输出纪律改写成字数上限，也禁止省掉"未验证 / 未纳入"块。理由：交付要能被人逐条复核，删掉这两块等于把不确定性藏起来。 | **无载体**（同 R14）；结论本身仍是判据 | `[评]` |
| R18 | 委派一律走后台（`delegate` 默认 `background: true`），没有"阻塞等待"的例外，也不许用 `pwsh` 睡眠 / 轮询等它跑完（派完就结束本轮，子代理结束时的结算通知会把你唤起）。理由：前台一次性委派不进 `list_agents`、后续 `send_message` 报 `NOT_RESUMABLE`，等于把一次可接续的委派变成一次性调用。 | 组合文本 + `subplugins/delegate/design.md` 的 `kind` + `list_agents` 的行为 | `[评]`+`[人]` |
| R19 | 浏览器运行模式由**调度者**在派发前判定，不为此问用户：完全确定不需要登录 / 验证码 → 无头；确定需要 → 有头；拿不准 → 先无头，真正撞上登录墙 / 验证码时再换成有头。判定的结果写进委派文本。理由：模式决定用户能不能看见窗口，但每个任务都问一遍是把人的判断变成打扰，而"拿不准先无头、撞墙再升级"本来就是登录协议的路径 —— 工具层的默认（`headless`）不得被改，换模式仍必须显式且只有一条换法。 | `skills/adg-browser-use/SKILL.md` 的「模式：默认无头，换法只有一条」 | `[评]` |
| R20 | 中途需要人工介入时，子代理默认用 **`ask_user` 直接问用户**（把有头窗口开好、问清"用户要做什么"、等答复，拿到后自己复核一次登录态再接着干）；`notify_user` 是**单向补充**而不是替代 —— 它只解决"人不在电脑前看不到"，`ask_user` 走不通时才退回"`notify_user` 喊一声 + 把未决问题写进最终结果报回调度者"。 | `subplugins/notify/design.md` 的「对外接口」＋ `delegate` 的可给名单（`ask_user` / `notify_user`） | `[评]` |
| R21 | 截图能力（`read_image`）属**条件性注册**：目标环境未注册时它只是个 WARN，不保证可用。理由：把它当稳定能力写进流程会让子代理在未注册的环境里反复失败。 | `tools/check-preset.mjs` 的 `CONDITIONAL_TOOLS` | `[机检]` |
| R22 | 禁止把 `validated` 当 `mounted`（见 I1 / I5）：`node tools/check-preset.mjs` 退出 0 只证明"文本上没被发现违规"，不证明 YAML 可解析、不证明已重新生成、更不证明挂载成功。理由：静态检查与运行期注册是两件事，混起来会对着坏 preset 安排工作。 | 本文件「PresetRevision」（I1 / I5） | `[评]` + 真实挂载（`agentPresets.resolve('adg-ptc')` 的 `.broken` 为空） |
| R23 | 禁止没重启 dsh 就宣称已生效（见 I2）：dsh 读的是 profile 里注册的声明行（来自上一次生成的 bundle），文件改动不会替换已挂载的 preset。理由：预设选择在会话起步时就锁定了，旧会话里的"已经生效"不作数。 | 本文件「PresetRevision」（I2） | `[评]` + 重启后在**新对话**里真实委派一次 |
| R24 | 给了 `pwsh` 就必须同时给 `job_list` / `job_output` / `job_kill`（见 I14，落在每次现给的 `tools` 上）。理由：缺了它们，子代理起的后台作业没有人能收。 | 本文件「DelegationRow 与动态工具面」（I14）；`subplugins/delegate/AGENTS.md` | `[机检]` `tools/check-preset.mjs` 的 `EV7` |
| R25 | 子代理的工具面不写 `skill`（见 I15）：技能按**渐进式披露**放在 `skills/` 里，需要技能的委派由调度者给出技能文件的**绝对路径** +「先 read 该文件再动手」，不内联、不复述技能正文（技能面只归调度智能体）。理由：写 `skill` 是已注册名、不会让委派失败，但会让子代理拿一份它读不到的技能面。 | 本文件「DelegationRow 与动态工具面」（I15） | `[机检]` `tools/check-preset.mjs` 的 WARN |
| R26 | `preset/agent.cordis.yml` 是 **UTF-8 无 BOM**：用按 ANSI 猜测编码的文本工具（Windows PowerShell 的 `Get-Content` / `Set-Content`）读写会乱码并改变行数。理由：乱码会让逐行静态扫描的判据失真，而那个判据本身看不出来。 | 本 preset 的组合文本（它要能被逐行扫描） | `[评]` + 改完跑 `node tools/check-preset.mjs` 并复核行数与内容 |
| R27 | `plan-mode` 不由本 preset 挂载（`preset/agent.cordis.yml` 里没有 `planning` 组、没有 `@deepseek-ai/dsh-plan-mode` 行，摘掉处留一段中文注释写明理由与加回方法），plan mode 归 host 组合。理由：① 插件自带的 section 末段要求 "Make exit_plan_mode the only and final tool call in that assistant response"，而本 preset 是 PTC 呈现（模型只看得见 `run_code`，只能在程序里 `await tools.exit_plan_mode(...)`）—— 那条约束在本 preset 下不可满足，留着就是一条注定被违反的指令；② 成本形态与"减少固定上下文"不符：section 只在 plan mode 激活时注入（`active ? this.section : ""`），但 `exit_plan_mode` 工具与 `/plan` 斜杠命令**常驻注册**，非激活时仍占一条工具 schema 与一段工具说明。**摘掉不等于会话里没有 plan mode**：host 组合（`@deepseek-ai/dsh-base` 的 `cordis.patch.yml`）自己就挂着一行 `- id: plan-mode` / `name: '@deepseek-ai/dsh-plan-mode'`，`/plan` 与 `exit_plan_mode` 由那一份提供，section 换成 deployment 版本文本。 | `@deepseek-ai/dsh-plan-mode` 的 `lib/index.js`（`EXIT_PLAN_MODE`、section 末段、`active ? this.section : ""`）+ host 组合的 `cordis.patch.yml` | `[评]`（`tools/check-preset.mjs` 不管这条） |
| R28 | 技能根的锚点只能是 `profileContext.installAnchor`（禁止用 `baseUrl`），解析失败必须**软降级**成绝不存在的目录、不许抛错。理由：preset 的 `baseUrl` 是 profile 根（`~/.dsh/profiles/<名字>/`），从那里解析 `@deepseek-ai/*` 必得 MODULE_NOT_FOUND，而 `!!js` 抛错在机制上会让 registry 判整份 preset `broken`（`baseUrl` 那半个必得 `MODULE_NOT_FOUND` 是 2026-12-18 实测；「抛错即整份 broken」未造坏样本复现）；反过来硬失败也换不来任何东西 —— 少一条 dsh 自带技能，远好过整个模式不可用。 | `preset/agent.cordis.yml` 的 `skill-filesystem` 行（`customSkillDirs`） | `[机检]` `tools/check-preset.mjs`（锚点形状与关键词）+ `tools/check-skill-root.mjs`（真求值：目录里有 `dsh-doc`、假 ctx 下不抛且指不到真实目录） |

**未观测**：调度者是否真的每次都执行浏览器任务的权限闸门（**当前无载体**：调度者侧只有本文与 `README.md` 的写法，persona 已无这一段；子代理侧由 `skills/adg-browser-use/SKILL.md` 的「权限前提」承担）；量法：抽若干浏览器任务，转写里看 `ask_user_question` 是否出现在任何浏览器委派之前，并核对当时的文件策略行。

**未观测**：用户在浏览器任务中途切换权限后，调度者是否真的重派（把新权限交给新建的子代理），而不是让旧委派干等；量法：抽一次"先受限、后切换"的浏览器任务，看转写里是否出现新建委派（旧的已停或不再向旧子代理续派）。

**未观测**：编排层规则（合并 / 接续 / 挂号）是否真的被遵守（**当前无载体**：persona 精简后这几条没有落点，见下面的「退场结论」）；量法：观测量＝同一份材料的读入遍数 ÷ 独立材料数、同一实体上的并行路数（比分位数，不比均值）、审计脚本按 preset 分组的请求数、挂号抽查。

**未观测**：调度者是否真的"不确定就问用户"，以及子代理撞上必须问人的岔路时是否真的用 `ask_user` 直问（而不是单向 `notify_user` 喊一声就停手）；量法：抽任务看转写里出现的是提问还是自行假设，并核对带 `ask_user` 的委派里它这一轮调的是 `ask_user` 还是 `notify_user`、拿到答复后有没有自己复核一次状态再继续（登录口径现由 `skills/adg-browser-use/SKILL.md` 的登录协议承担；调度 persona 里已不再单列这一段）。

**未观测**：调度者给的 `tools` 是否真的等于子代理那次的可见工具目录，以及被剔除的未知名是否逐条落在 `tools_note` 里；量法：派一次子代理，在 `tools` 里混入一个未注册名与 `agent` / `delegate`，读返回的 `tools` / `tools_note`，再让子代理报一次它自己的工具目录。

## For Agents

动手前先读 `preset/AGENTS.md` → 本文件 → 视改动读 `subplugins/delegate/AGENTS.md` 或 `browser/AGENTS.md`。

- **绝不能做**：上面「非功能红线」表里的任何一条（逐行读完再动手，不要只数条数）；把 `validated` 当 `mounted`（I1）；没重启就宣称生效（I2）；手改 `bundle/` 生成物（I3）。
- **停止并升级人类**：要推翻既有语义（例如改"工具面是真实边界"这个前提）；红线之间冲突；需求超出本模块边界（生成/安装/浏览器实现/通知实现/`delegate` 实现）；要改体积旋钮却拿不出前后对比数字。

## 测试与验证

验证方式、用例全表、迁移矩阵、消费方契约测试、人工 review 项与"怎么重新测量"都在 [`testing-guide.md`](testing-guide.md)。**未观测**事项就地写在本文件与 `testing-guide.md` 的相关小节里，不集中成台账。
