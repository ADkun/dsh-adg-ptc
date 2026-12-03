---
title: tool-parallel 模块设计
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-03
---

# design.md — tool-parallel（`adg-tool-parallel` 并行执行提示插件）

设计与不变量。路由见 [AGENTS.md](AGENTS.md)，验证见 [testing-guide.md](testing-guide.md)。

## 1. 这个插件到底做什么（先说清边界，别夸大）

**做什么**：给**每个** agent（调度者与子代理都算），在它自己的 scope 上注册一段系统提示词 section，正文是「并行执行（一次输出里多做）」，末尾附带一份**当次现算**的工具清单；如果这个 agent 是 **PTC 呈现**，正文里再多**一句**特例（"这里说的'一次输出里多发'，就是在同一次 `run_code` 程序里并发 `await tools.x()`"）。

**不做什么**（四条边界，写下来是为了不让下一个读者误读）：

- **不改任何工具的行为**。本插件不注册工具、不改写工具入参、不改写工具结果。它只往系统提示词里加一段话。
- **不保证模型一定照做**。它是提示词，不是机制闸门 —— 与"把框架正文放进系统提示词"是同一类手段（机制保证的是"模型看得到"，不是"模型一定听"）。
- **不替模型决定并行什么**。正文只讲清"怎么判断能不能并行"（无依赖的并行、有依赖的串行），判据仍然是模型自己的任务依赖分析。
- **不按呈现模式设门槛**。标准呈现（native 执行器）与 PTC 呈现（PTC 执行器）都挂这一段 —— 平台层面两者走的是同一条并发通道，差别只在"多个调用从哪里发出来"（见第 5 节）。

**为什么不再只挂 PTC**（2026-12-03 的口径变更）：早先本插件只对 PTC 呈现的 agent 注入，理由是"只有 PTC 模式才谈得上一次输出里同时发多个工具调用"。这个理由**是错的**：标准呈现同样支持一次输出里发多个工具调用，调度器按每个工具自己的并发安全声明决定并行还是独占。PTC 与标准的差别只是**发送口** —— PTC 要经 `run_code` 程序里的 `await tools.x()`，标准直接就是一次输出里的多个调用。所以正文拆成"通用主体 + PTC 一句特例"，注入门槛取消。

## 2. 挂载点

`inject: ['systemPrompt']` + 全局层 `ctx.on('agent/created', handler)`，注册挂到 `agent.ctx` 上，**不判定、不 return**。

- **为什么是 `agent/created`**：这是"这个 agent 刚存在、它的 scope 已经定下来"的那一刻 —— section 还来得及注册。
- **为什么逐 agent 注册**：提示词是**每个 agent 各自组装**的（调度者与子代理各有自己的 scope），所以"这段指引给谁"只能逐 agent 回答。现在答案是"每个都给"。
- **为什么挂在 agent 自己的 scope 上**：注册在 `agent.ctx` 上，agent 注销时随 scope 自动拆除；插件自己的清理只负责拆 `agent/created` 监听器，不追着 agent 收尸。
- **为什么落全局层（无 scope）**：插件行挂在全局层，section 注册是逐 agent 做的（在 agent 自己的 scope 上）。反过来，preset composition 里的 scoped section 会经 composeFrom 一并落到子代理（agent-preset-registry 的 join 把子代理 scope 直接绑到 generation scope）—— 在 preset 里再注册一次等于**重复注册**，而且对子代理挂在哪一层说不清。全局层一行已经足够覆盖全部 agent。

## 3. 核心数据模型

### 3.1 呈现判定（`isPtcAgent(ctx, agent)`，在 [lib/guide.mjs](lib/guide.mjs)）—— 只用来选正文变体

```
tools.selectExecutor(agent).describe(tools.definitions(agent))
  → knownNames / schemas 里含 'run_code'
```

**为什么这条判据等价于「这个 scope 是 PTC 呈现」**（rc.5 平台契约，升级 dsh 后重核第 5 节）：

- **旧契约已失效**：曾经的口径是「`view()` 按 scope 呈现模式补上 `run_code`」，于是 `tools.get('run_code', agent)` 不为 `undefined` 就算 PTC。rc.5 起不再如此 —— `run_code` 是保留名（注册即拒），**从不进任何 layer**，所以 `view().visible` 里**永远没有**它，旧的 `get('run_code')` 判据恒为 `undefined`。
- **呈现由每个 scope 的「执行器」决定**：平台在挂载 scope 上 `setExecutor` 唯一执行器 —— PTC 执行器（`@deepseek-ai/dsh-tool-executor-ptc`）或 native 执行器（`@deepseek-ai/dsh-tool-executor-native`）。`tools.selectExecutor(scope)` 沿 scope 链解析出这个执行器（最近优先，preset 的声明覆盖其下所有 agent）。
- **平台组装系统提示词时对执行器的唯一调用就是 `describe`**（dsh-tools 构造器的 `ctx.systemPrompt.tools(({scope,toolSet}) => executor.describe(this.definitions(scope,toolSet)))`）。PTC 执行器的 `describe` 返回 `{ schemas:[run_code 的 schema], knownNames:['run_code'] }`；native 执行器的 `describe` 只把可见工具投影成 schemas、**不返回 `knownNames`**。
- ⇒ 「`describe(...)` 的结果里声明了 `run_code`」⟺ 这个 scope 的执行器是 PTC 执行器 ⟺ **这个 scope 是 PTC 呈现**。

**判定的用途从"门槛"降级成"变体选择"**：`apply()` 不再 `if (!isPtcAgent(...)) return;`，而是把判定搬进 `text` provider，每次组装提示词时现判一次 —— 既躲开"`agent/created` 那一刻执行器可能还没解析出来"的时序风险，也不把一次读数锁死。判定为真 ⇒ 正文追加 `PTC_NOTE`；为假 ⇒ 只有通用主体。

**scope 传什么**：传 **agent 对象本身** —— `selectExecutor(scope)` / `definitions(scope)` 的 scope 形参类型是 `ScopeKey`，agent 的 scope key 就是这个实例。

**字段口径**：先查 `knownNames`（PTC 执行器显式声明 `['run_code']`），再兜底查 `schemas` 里有没有 `name === 'run_code'` —— 兼容只给 schemas 的版本。

**异常口径**（fail-safe）：`selectExecutor` 在没有执行器时抛 `ToolExecutorUnavailableError`；PTC 执行器的 `describe` 要现造传输层（取 PTC runtime 等），缺服务会抛错。异常一律当"不是 PTC" ⇒ **用通用正文**（不是不注入）：拿不到判据时宁可不加那句特例，也不要让整段并发指引缺席。

### 3.2 注册（`index.mjs`）

| 字段 | 取值 | 说明 |
|---|---|---|
| `name` | `'adg:tool-parallel'` | section 名，每个 agent 的 scope 内唯一 |
| `order` | `810` | 落在平台自己的工具相关段（800）之后、文件引用段（900）之前 |
| `text` | `(context) => { const scope = context?.scope ?? context?.agent; return guideTextFor({ ctx, scope, ptc: isPtcAgent(ctx, scope) }); }` | **provider**：每次组装提示词时现判变体、现算清单 |
| 挂载层 | **每个** agent 自己的 `agent.ctx` | 由 `apply()` 在 `agent/created` 里逐 agent 注册，无门槛 |
| 注册失败 | 监听到的单个 agent 注册异常被 try/catch 吞掉 | 最坏后果是那个 agent 少一段指引，不让整个 profile 的插件层报错 |

**order 的选取**：紧跟平台讲"工具怎么调"的那一段（800）之后、讲"怎么引用文件"的那一段（900）之前 —— 模型先读到工具面，紧接着读到"那怎么一次多发几个"，读起来是一条线。

**为什么 `text` 是 provider 而不是常量字符串**：系统提示词**每次组装都会重新求值** `text`，而"这个 agent 当前看得见哪些工具"与"它是不是 PTC 呈现"都会变（不同 agent 工具面不同、dsh 升级后新增工具、执行器在创建之后才解析出来）。写死字符串等于把**一次读数**当锚。

### 3.3 正文（`GUIDE_TEXT` + `PTC_NOTE` + `CLASSIFICATION_NOTE` + 动态清单，在 [lib/guide.mjs](lib/guide.mjs)）

正文分四块，职责不同：

1. **通用主体（`GUIDE_TEXT`，常量）** —— 讲三件事：
   1. 动手前先拆依赖：无依赖的**一次全发**（同一次输出里一起发出去）、有依赖的**串行接**（拿到前一个的结果再发下一个）、一次能干完的**别拆多轮**。
   2. 平台按每个工具**自己的并发安全声明**调度：声明了并发的真的并行跑；没声明的一律独占（它不返回，排在它后面的调用都等着 ＝ 一道屏障）。所以模型**不用背**哪几个工具能并发 —— 最坏情况是独占的退化成串行，不报错也不丢结果；唯一要留神的是"别让一个慢调用挡在快调用前面"。
   3. 并发的调用数有平台上限，超出的那批会排队（**不写死具体数字**）。

   这一块是**不随会话变化的事实**（平台并发语义，两种呈现都成立），所以是常量；**禁止在正文主体里写任何工具名**（`run_code` 只属于下一块的特例句），**禁止写 token 预算 / 次数上限**（根 `AGENTS.md` 红线 4 的同源口径）。

2. **PTC 特例（`PTC_NOTE`，常量，只有一句）** —— 「这场对话里的工具是经 `run_code` 调的：所谓『一次输出里多发』，就是在同一次 `run_code` 程序里并发 `await tools.x()` 把结果一起拿回来。」只在 `isPtcAgent` 为真时接在主体之后；标准呈现的会话看不到这句（那里没有 `run_code`，读到只会困惑）。

3. **过渡句（`CLASSIFICATION_NOTE`，常量）** —— 告诉模型"下面这份清单是现算的，别把它当常量"，并说明具体某一次调用平台仍按实参再判一次（参数不合法也算不安全）。

4. **工具清单（动态）** —— 每次组装时从**这个 agent 当前可见的工具集合**现算，渲染成两行（可并发 / 独占），空列不渲染。

**为什么清单必须现算、不能写死**（这是本模块最容易犯的错，单独强调）：

- 工具集合会变：dsh 升级新增工具、某个 agent 的工具面被 preset 裁剪、profile 装了额外插件 —— 每一项都会让写死的清单**过期**。
- 过期比没有更糟：模型读了"这个能并发"，会据此把调用拆错。作者写清单那一刻是对的，模型读到那一刻可能已经错了。
- ⇒ 清单**不写进正文常量**，而是每次组装提示词时从 `tools.view(scope).visible` 现算。代码零维护，新工具自动出现。

**分类口径（与平台调度器同源，不自己发明）**：

- 工具定义上**有** `isConcurrencySafe` 函数属性 ⇒ 归"可并发"；**没有** ⇒ 归"独占"。
- 这与 dsh-tools 的 `executionMode` 同源：没有 `isConcurrencySafe` 就直接判独占；有则拿实参问它，答 true 才并行，抛错也兜底成独占。
- **`run_code` 自己不进任何一列** —— 它是"一次调用里发多个子调用"的那个入口，列进清单只会诱导模型去并发调用它自己。
- 两列都按名称排序，输出稳定（不随 Map 迭代顺序抖）。
- **不用"无参调用 `isConcurrencySafe({})` 去探测真假"** —— 平台那份实现会先校验参数，必填参数的工具会被误判成不安全。只看"有没有这个函数属性"，具体某一次调用的结论交给平台（这一点也写进了 `CLASSIFICATION_NOTE`）。

**取工具的路径**：`ctx.get('tools')` 拿 dsh-tools 的 ToolRuntime（cordis 的按名取服务，**不需要 inject**），再 `tools.view(scope)` 取**这个 scope** 当前看得见的工具集合。view 按 scope 链解析（越近的 scope 覆盖越远的，global 层最后），而 ToolRuntime 是全局单例、它那几层 scoped layer 是共享的 —— 所以**传子代理的 scope 进去，看到的就是那个 agent 自己的工具面**，不同 agent 各看各的视图。

**取不到就退回**：整个组装函数体 try/catch —— 服务不存在、view 抛错、返回形状不对、清单为空，都只返回正文主体（PTC 呈现时含那句特例；少一段清单不影响指引成立），**绝不让提示词组装炸掉**。

## 4. 不变量

| # | 不变量 | 载体 |
|---|---|---|
| I1 | 判定只用公开 API `tools.selectExecutor(agent).describe(tools.definitions(agent))`，且 scope 传 agent 自己；结果含 `run_code` 才算 PTC 呈现 | `test/tool-parallel.test.mjs` 的 G4 / G6 |
| I2 | 判据抛错 ⇒ 当"不是 PTC"（用通用正文，不追加特例），异常不外抛 | G2 / G7 / W6 |
| I3 | 正文只有一份（`lib/guide.mjs` 的 `GUIDE_TEXT` / `PTC_NOTE` / `CLASSIFICATION_NOTE`），插件里无副本 | S1 / S4 / S5 / S6 + [评] 读 `index.mjs` |
| I4 | 本插件不注册任何工具，只有一个 `agent/created` 监听器 | [评] 读 `index.mjs` 的 `inject` / `apply` |
| I5 | 监听器体整个被 try/catch 包住，单个 agent 的失败不拖垮其它 agent | W5 / W6 |
| I6 | **每个** agent（含非 PTC 呈现）都注册一个 section —— 判定不再是注入门槛 | W4 / W9 |
| I7 | section 注册在 agent 自己的 scope 上（不碰别的 agent） | W3 / L11 |
| I8 | 零第三方依赖；Node `>= 22`；只用语言内建能力 | `package.json` 无 `dependencies`；[评] 读 import 行 |
| I9 | 运行中的旧 agent 不补挂 —— section 只在 agent 创建那一刻注册一次 | `AGENTS.md` 的「生效方式」 |
| I10 | **正文主体与过渡句里不得出现任何工具名硬编码**；`run_code` 只许出现在 `PTC_NOTE` 那一句里 | S1 / S3 / S5 |
| I11 | 分类口径 = "有 `isConcurrencySafe` 函数属性 ⇒ 可并发，否则独占"，且**从不调用**该函数 | L1 / L3 / L4 |
| I12 | `run_code` 不进任何一列；两列按名称排序 | L1 / L2 |
| I13 | 取工具失败 ⇒ 只退回正文主体，不抛异常 | L8 / L9 / L10 |
| I14 | section 的 `text` 是吃 context 的 provider（变体与清单都随组装现算） | W8 / W10 / C4 |
| I15 | 非 PTC 变体**不含** `run_code`（特例句不追加） | S6 / W9 |

## 5. 平台契约速查（升级 dsh 后重核这几条）

全部来自 `@deepseek-ai/dsh-tools` 与它的执行器（本机解析见根 `AGENTS.md` 的「外部依赖与 ref 解析」）：

- **呈现由执行器决定，不再由 `view` 补 run_code**（rc.5 起）。`tools.setExecutor(executor)` 在挂载 scope 注册唯一执行器；`tools.selectExecutor(scope)` 沿 scope 链解析（最近优先，preset 声明覆盖其下 agent），**无执行器时抛 `ToolExecutorUnavailableError`**。
- `run_code` 是**保留名**（`register()` 直接抛 `tool name "run_code" is reserved …`），它**从不进任何 layer**，所以 `tools.view(scope).visible` / `tools.get('run_code', scope)` **永远拿不到它**。
- 平台组装系统提示词时对执行器的唯一调用：`ctx.systemPrompt.tools(({scope,toolSet}) => executor.describe(this.definitions(scope,toolSet)))`（dsh-tools 构造器）。
- PTC 执行器 `describe(_tools)` ⇒ `{ schemas:[projectToolSchema(run_code,false)], knownNames:['run_code'] }`；native 执行器 `describe(tools)` ⇒ `{ schemas: tools.map(projectToolSchema) }`（无 `knownNames`）。
- `tools.definitions(scope, toolSet?)` —— 取该 scope 可见的工具定义数组（不传 toolSet 时取已注册的可见定义）。
- `run_code` 的定义由 PTC 执行器 `requirePtcTransport()` 现造（取 PTC runtime 等服务）—— **缺服务时会抛错**，所以判据必须 try/catch。
- `tools.view(scope)` —— 返回该 scope 的可见集合（`{visible: Map<name, definition>}`），**只含注册的能力、不含 run_code**。类型声明里标 `private`，运行时可用，本模块只在 try/catch 里防御性用它现算清单。
- **标准呈现同样并发（这是本次降级口径的依据）**：
  - 并发调度在 `@deepseek-ai/dsh-tools/lib/pipeline.js` 的 `executionMode(exec)` 一处（`executeToolBatch` 的调度分支）：**没有 `isConcurrencySafe` ⇒ 独占；有则按实参问它，答 true ⇒ 并行，抛错 ⇒ 独占**。
  - 两个执行器共用同一条 `executeToolBatch` 通道：native 执行器（`@deepseek-ai/dsh-tool-executor-native/lib/index.js` 的默认导出声明与它的 `executeToolBatch` 转发入口）与 PTC 执行器都把一批调用交给同一处调度 —— 所以"一次输出里发多个调用、按并发安全声明并行"对**两种呈现都成立**，PTC 只是把发送口收进 `run_code` 程序。
  - 原生执行器的并发上限**默认 10**（数值口径在 native 执行器的默认 config 里；本插件正文只写"有上限、超出的排队"，**不写死数字** —— 见 R3b）。
- 用户自定义的并发安全声明会被平台包一层：**先校验参数**，不合法直接返回 false —— 所以**不能**拿无参调用去探测。
- `ctx.systemPrompt.section({name, order, text})` —— 注册一段系统提示词；`text` 是 `string | ((context) => string)`，每次组装时求值，`context` 里带当前组装的 `scope`。
- `ctx.get(name, strict)` —— cordis 的按名取服务，**不需要 inject**（本仓库 `subplugins/delegate/` 模块也这么取 tools 服务）。

## 6. 未观测项

- **未观测**：**标准呈现（native）会话**的系统提示词里是否真的出现「## 并行执行（一次输出里多做）」段、且正文不含 `run_code`；量法：装好重启 → 新建一个 standard 模式的会话 → 让调度者读一次自己的系统提示词（对照本模块 `GUIDE_TEXT` 首行）。
- **未观测**：PTC 会话里同一段是否**多出** `PTC_NOTE` 那一句；量法：同一次重启后新建 Adg 会话读系统提示词，搜 "同一次 `run_code` 程序里并发"。
- **未观测**：子代理的 scope 是否同样注册（子代理由 `delegate` 现给工具面，scope 沿链继承）；量法：装好后派一个子代理，看它的系统提示词里有没有这一段。
- **未观测**：`agent/created` 触发时 `tools.selectExecutor(agent)` 能否解析出执行器（契约上 setup 完成先于 `agent/created`，同形但未在本仓库实测；判定已挪进 text provider，所以最坏是少一句特例 —— 这一点与早先"拿不到就整段不注入"的后果不同，但仍要验）；量法：PTC 会话里读系统提示词，确认特例句在。
- **未观测**：现算清单里的"可并发 / 独占"两列与平台**当前**版本的并发安全声明是否逐项一致；量法：在会话里让模型读一次自己的系统提示词，对照 dsh-tools 里各工具的 `isConcurrencySafe` 声明逐项核。
- **未观测**：`tools.view(scope)` 在 dsh 升级后是否还留在同一个位置（类型声明里它是 `private`，只是运行时可用）；量法：升级 dsh 后跑本模块的单测（L 系列覆盖了这条链路），并在真会话里确认清单非空。
- **未观测**：模型读完这段话之后**实际**并行发调用的比例变化（标准模式下是"一次输出里多个调用"，PTC 下是"一次 `run_code` 里的多个 `await`"）；量法：同一类任务在装/不装本插件的两种会话里各跑若干次，数一轮输出里的无依赖调用个数。