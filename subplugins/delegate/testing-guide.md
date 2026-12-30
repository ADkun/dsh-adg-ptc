---
title: delegate 测试与验证
owner: Adg preset 维护者
status: current
last_reviewed: 2026-10-19
---

# testing-guide.md — delegate

两层验证，别把它们混成一层：

- **机制层**（自动化、可离线）：工具计划、请求装配、唯一派发路径的分支、能力面在建立窗口的下发（含兜底与失败回收）、错误口径、入口与 bundle 的形状 —— 在 `test/delegate.test.mjs`（D 系列）；上下文工具的自动补入在 `test/context-tools.test.mjs`（C 系列）。两份都用假服务与假调用方跑。
- **装载层**（只能重启后观测）：`cordis.patch.yml` 能不能被 loader 装载、`delegate` 真出现在调度者的工具面里、子代理真的按这次的 `toolFilter` 与 `persona` 建立（含建立窗口与首轮装配的先后）—— 单元测试与静态自检都看不到这些。

## 命令

```sh
cd subplugins/delegate && node --test test                        # 机制层：单元测试（零副作用：不起进程、不碰真会话、不写磁盘）
cd subplugins/delegate && node --test --test-isolation=none test  # DSH 沙箱（workspace-write）里跑这一条
```

`node --test` 默认按测试文件起子进程跑用例，受限沙箱会拦跨进程的管道 stdio（EPERM）；`--test-isolation=none` 让用例在同一进程里跑。前提是 `@deepseek-ai/dsh-tools` 能被解析到（本机实测解析桥在 `dsh-adg-ptc/node_modules/@deepseek-ai` 的 junction，见 [AGENTS.md](AGENTS.md) 的「命令」）。

## 用例总表

| 用例 | 对象 | 断言内容 | 对应不变量 | 载体 |
|---|---|---|---|---|
| D1 | `createDelegateTool()` 用**真的** `defineTool` | 参数是隐式属性映射（必填收成顶层 `required: ['description','prompt']`）、`tools` 是 string 数组；output 是对象根 + `additionalProperties:false` + 六个字段；两个反向对照（对象根写进 `parameters` ⇒ `parameters.type must be a value schema object`；缺 `output` ⇒ 读 `output.render` 的 TypeError）；`isConcurrencySafe(合法实参) === true`、`({}) === false` | I11 | `subplugins/delegate/test/delegate.test.mjs` D1 |
| D2 | `planToolFilter` / `delegate` + 假子代理 | `tools` 省略 ⇒ 假子代理的 `restrict` 收到只有 `deny` 的滤镜（没有 `allow` 键）；瘦 profile（`['Read','delegate']`）⇒ deny 只有 `delegate`；`tools` 回显 `[]`；note 以「未过滤」开头 | I1 / I2 | D2 |
| D3 | 同上 | 给清单 ⇒ `allow` 与 `deny` 同时下发，`allow` 只留清单里的可用名（+ 平台续接通道 `send_message`，I17） | I1 / I17 | D3 |
| D4 | 同上 | 未知名剔除、同名去重、`ignored` 保持点名顺序、逐条进 `tools_note`；空字符串这种坏值抛错 | I3 | D4 |
| D5 | 同上 | 五个内置名被点名也不进 `allow`（且仍在 `deny` 里）；`notify_user` **不在**名单里、可以进 `allow`；`tools: []`（瘦 profile，无 `send_message`）⇒ `allow: []` + 「空清单」 | I1 / I17 | D5 |
| D6 | 同上 | `run_code` ⇒ 抛错（消息含 `run_code` 与「PTC 传输保留名」），且发生在调用任何服务之前（`startActivation` 零调用、`restrict` 零调用） | I5 | D6 |
| D7 | `assertCallerAgent` / `delegate` | 没有 `exec.agent` ⇒ 抛错；缺 `subagents` 服务 ⇒ 报清楚是哪个服务 | — | D7 |
| D8 | `buildRequest` | 产出的 `{prompt,parent}` 恰为这两个键（`delegate()` 用 `...request` 摊进 spec 顶层）；`label` / `signal` 不在其中（归 spec）；persona / toolFilter / maxDepth 都**不进** | I7 / I8 / I16 | D8 |
| D9 | `delegate` + 假 `subagents` / 假子代理 | 缺省与显式 `background: true` 都走 `startActivation`，spec 键恰为 `provider,label,childId,prompt,parent,signal,delivery`（`prompt`/`parent` 是**顶层**字段，**无嵌套 `request`**——DSH 0.2.2 起引擎直接读 `spec.parent.id`）、`provider === 'spawn'`、`delivery === 'parent'`、`signal` 同源、`spec.parent` 就是调用方、`spec.childId` 就是回报的那个 id；能力面贴到假子代理的 `restrict`（deny 恰为内置名单）；**没给 persona 也注册一个空 persona 段**（空段＝遮蔽继承来的调度者 persona）；`childId` 取不到 ⇒ 抛错；`view` 的实参就是那个 Agent 对象 | I4 / I7 / I8 / I10 / I16 / I7b | D9 |
| D10 | `delegate` + 假 `subagents` | `background: false` ⇒ 抛错（消息说明"当前 dsh 版本不可用"），且 `startActivation` 零调用、`restrict` 零调用 | I4 | D10 |
| D11 | `readRestrictableNames` | `view` 不是函数 / 返回 `{}` / 返回空 `Set` ⇒ 三种都抛错且零服务调用；形状对了返回 `Set` | I6 | D11 |
| D12 | 三个源文件 + `package.json` | 入口三件套在位；`name` = patch 的 `id` = 包名；`type` / `main` / `dsh.bundle.patch` 正确；**没有** `dependencies`；纯逻辑层零 `import`；两个源文件里没有盘符绝对路径与用户根 | I11 | D12 |
| D13 | 真 `defineTool` 编出的定义 | 在假服务上跑通一次完整调用，假子代理的 `restrict` 收到 `allow + deny`；`output.render` 出一行含 id 与人话的文本 | — | D13 |
| D14 | `createAskUserTool()` 用**真的** `defineTool` | `questions` 收成顶层 `required`、每项在属性上必填 `id` / `question`；`asked_as` 是 `self` / `scheduler` 两值枚举；**定义里没有 `timeoutMs`** | I12 / I15 | D14 |
| D15 | `askUser` + 假 `agents` / `userQuestions` | 子代理调用 ⇒ 交给 `userQuestions.ask` 的 `agent` 是**配对表里那个调度者**、`asked_as: 'scheduler'`；返回值是脱拷贝的新数组/新对象（改它不影响服务那边的引用） | I13 / I14 | D15 |
| D16 | 同上 | 调度者自己调用（配对表里没有它）⇒ `agent` 就是它自己、`asked_as: 'self'`；`multi_select` 映射成 `multiSelect`，没给时请求里**没有**这个键 | I13 / I14 | D16 |
| D17 | 同上 | `agents.get(ownerId)` 回 `undefined`、或根本没有 `agents` 服务 ⇒ **抛错**，且 `userQuestions.ask` **零调用**（绝不降级成以子代理自己的名义问） | I13 | D17 |
| D18 | `questionRequest` / `answerResult` | 空数组、空 `id`、重复 `id`、缺 `question` 正文、服务没回 `answers` 数组 ⇒ 五种都抛错且消息说明"拿到了什么" | I14 | D18 |
| D19 | `createOwnerIndex` / `BUILTIN_DENY` | 配对表只记「非空 childId + 有 id 的 parent」；`ask_user` 的名字**不在** `BUILTIN_DENY` 里（子代理必须有提问通道） | I12 | D19 |
| D20 | `delegate` + 假 `subagents` | 可续路径把 `(childId → 调用方)` 交给配对表，且用的是取回来的那个 id | I13 | D20 |
| D21 | 真 `defineTool` 编出的 `ask_user` | 在假服务上跑通一次完整调用，`output.render` 出一行人话（含问了几个问题、以谁的名义） | — | D21 |
| D22 | `applyChildFace` | persona **一律**注册成 `{name:'deployment:persona-prefix', order:getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'), text}` 段（给了就是那段文本，没给就是空串＝遮蔽）、toolFilter 走 `tools.restrict`；取不到活实例 / `restrict` 不是函数 / `section` 不可用 ⇒ 三种都抛错（fail-closed） | I7 / I16 | D22 |
| D23 | `delegate` 的失败回收 | 兜底路径（没赶上建立窗口）里 `agents` 服务缺失 / `get` 回 `undefined` ⇒ `startActivation` 返回值的 `dispose` 被调**一次** + 抛错（绝不留未受限子代理当成功）；正常路径零回收 | I9 / I16 | D23 |
| D24 | `planToolFilter` | 显式传 `tools`（不含 `send_message`）⇒ `plan.tools` / `filter.allow` 末尾仍含 `CONTINUATION_TOOL`；点名过不再重复追加；`tools_note` 点明保留原因 | I17 | D24 |
| D25 | `planToolFilter` | `knownNames` 不含 `send_message` ⇒ 不注入（`allow` 只留点名的可用名）且不抛错；`tools: []` 在无通道时仍是空清单 + 「空清单」 | I17 / I6 | D25 |
| D26 | `delegate` + 假子代理 | `tools: []`（有 `send_message`）⇒ 假子代理 `restrict` 收到的 `allow` 恰为 `['send_message']`（平台提示照样会被追加） | I17 | D26 |
| D27 | `toolsNote` | 保留 `send_message` 时文案含「send_message 是平台续接通道，不是任务能力，本次一并保留以便回传结果」 | I17 | D27 |
| D42 | `planToolFilter` / `toolsNote` | **只**点名 `send_message` ⇒ `plan.tools` 仍是它（留在点名位置，`ask_user` 追加在后），但 `namedCount === 0`、`namedTools === []`，落进「空清单」分支（不说成「只保留你点名的 1 个」），紧接续接通道那句 | I17 / I19 | D42 |
| D43 | `planToolFilter` / `toolsNote` | 给了 `tools` 不点名 `ask_user` ⇒ 它仍进 allow（排在上下文工具之后、`send_message` 之前），`autoAdded` 不含它；`tools: []` 也留；点名它不重复追加、不计进 `namedCount`；瘦 profile 没有或读不出对照表时按注册事实处理、不抛错 | I12 | D43 |
| D28 | `delegate` + 假 runtime 的**建立窗口回调** | 能力面在 `startActivation` **返回之前**就贴上（回调里 `restrict` 与 persona 段各一次）；返回后**不再**重复贴（同名段重复注册会抛）；头一轮装配看到的就是这次的 persona | I7b / I16 | D28 |
| D29 | `delegate` + 关闭建立窗口的假 runtime | 漏过建立窗口（`take` 回 `pending`）⇒ 退回创建后窗口贴**一次**（persona 段照样落到子代理身上，兜底不静默） | I7b / I16 | D29 |
| D30 | 建立窗口里贴失败 | 子代理 `ctx` 缺 `systemPrompt` ⇒ 监听器**不吞**该结论：`delegate` 取回 `failed` 后先 `dispose()` 再抛原始错误（`systemPrompt\.section 不可用`） | I9 / I7b | D30 |
| D31 | 预留 id 与平台回显不一致 | 假 runtime 回一个别的 id ⇒ 抛错（消息含「与预留的」），且待贴表**零残留**（不许把贴到未知 id 的东西当成功） | I7b | D31 |
| D32 | `buildFace` / `newChildId` | persona **恒为字符串**：没给 = `''`、非字符串（如 `42`）= `''`、给了就是那段文本；`newChildId()` 是 36 位 uuid 且两次不同 | I7 | D32 |
| D33 | `delegate` 的 persona 回显 | 给了非空字符串 ⇒ `out.persona === 'set'`；给空串或没给 ⇒ `'unset'`；**三种情况下 persona 段都注册了一次**（unset 时 `text === ''`，靠它遮蔽继承来的调度者 persona） | I7 | D33 |
| D34 | `createChildFaces().applyFor` | 贴的时候抛错 ⇒ `applyFor` **不抛**、只把 `status` 记成 `failed` 并留存原始错误（`agent/created` 的派发方不该被本插件的失败拖垮）；没登记 / 已收口 / 传 `undefined` ⇒ 一律 `false` | I7b | D34 |
| D35 | `delegate` 的建立窗口（影子注册） | 窗口内对子代理调了 `ctx.tools.register`，注册的定义 `name === 'send_message'`；同一次 `applyChildFace` 返回 `['toolFilter','persona','shadowSendMessage']`（三项在同一个窗口里做完） | I17b / I16 | D35 |
| D36 | 影子克隆 vs 平台标记 | 原定义上 `Symbol.for('dsh.subagent.adjacentAgentSendMessageTool')` 为 `true` 且**不可枚举**；`{ ...原定义 }` 展开后读不到它；注册进子代理的那份也读不到，而原定义身上仍是 `true` | I17b | D36 |
| D37 | 影子的行为一致性 | 克隆与原定义的 `description` / `parameters` / `output.schema` 相同，`execute` 是**同一个函数对象**（跑一次照样回传 `{messageId}`，闭包仍指向全局层） | I17b | D37 |
| D38 | 读不到 `send_message` | `get` 回 `undefined` ⇒ `shadowSendMessage` 返回 `'absent'`、**零注册**、不抛错；`applyChildFace` 只返回 `['persona']`，建立窗口仍记 `applied`（没有工具就没有那段提示，凭空造一个是开了一条它本来没有的通道） | I17b | D38 |
| D39 | `ctx.tools` 形状不符 | `child.ctx.tools.get` / `register` 缺一或不是函数 ⇒ `shadowSendMessage` 抛错（消息含「tools.get / register 不是函数」）；`createChildFaces().applyFor` **不抛**、`status` 记 `failed` 并留原始错误（与 D34 同一纪律，不许把「没遮蔽」当「已遮蔽」回报） | I17b / I9 | D39 |
| D40 | 同 scope 重复注册（影子幂等） | 假 `register` 照真实现的样子在第二次同名注册时抛 `tool "send_message" is already registered in this scope` ⇒ `shadowSendMessage` 仍返回 `'shadowed'`，注册条目只有一条；同一次 `applyChildFace` 连贴两次都返回 `['toolFilter','persona','shadowSendMessage']`（第二次不降级成失败）；两次都真调了 `register`（幂等是吞重复注册，不是跳过调用） | I17b | D40 |
| D41 | 注册抛别的错误 | 假 `register` 抛与重复注册无关的错误 ⇒ `shadowSendMessage` **照抛**（不拿幂等当挡箭牌）；`createChildFaces().applyFor` 仍不抛、`status` 记 `failed` 并留原始错误（与 D34 / D39 同一纪律） | I17b / I9 | D41 |
| C1 | `CONTEXT_TOOL_GROUPS` / `contextToolNames` | 目录表四组、冻结、组键与 `tools/flavors.mjs` 的构建期组一致；`contextToolNames` 只回对照表里有的名字、按目录顺序（不受 `Set` 插入顺序影响）、一个都没装时回空数组 | I19 | `test/context-tools.test.mjs` C1 |
| C2 | `planToolFilter` | 点名在前、自动补的在后（`['Read','Bash']` ⇒ `Read、Bash、七个上下文工具、ask_user、send_message`）；`autoAdded` 与 `tools` 里补进来的那几个一致；`filter.allow` 与 `tools` 是同一份；点名过的 `fold` 留在点名处、不重复追加 | I19 / I17 | C2 |
| C3 | `planToolFilter` 的特殊分支 | 省略 `tools` ⇒ `autoAdded` 为空、滤镜只有 `deny`；`tools: []` ⇒ 只剩上下文工具 + `ask_user` + `send_message`、`namedCount === 0`；瘦 profile（`['Read','delegate']`）⇒ 补不出东西也不报错；点名的未知名只进 `ignored`，自动补来的名字不混进去 | I19 / I3 | C3 |
| C4 | `toolsNote` | 真补入时出现「另自动补入上下文工具 7 个：…」，且排在「只保留…」之后、「忽略了…」之前；「只保留你点名的 N 个：…」只列点名的那几个（不重复列自动补入与 `ask_user` / `send_message`） | I19 | C4 |
| C5 | `toolsNote` 的 N=0 | 没补入（相关插件都没装 / 调用方已点名全部上下文工具 / 省略了 `tools`）⇒ 一个字都不加；空清单先写「空清单：本次不下发任何任务能力」，再报补入的那几个 | I19 | C5 |
| C6 | `delegate` 端到端（假 subagents + 假 services） | `restrict` 收到的 `allow`、回报的 `tools`、`tools_note` 里那句说的是**同一份**清单；空清单只留机制件与通道（上下文工具、`ask_user`、`send_message`）；省略 `tools` 时不下发 `allow`；瘦 profile 与改造前逐字一致 | I19 / I16 | C6 |
| MS1–MS8 | 纯函数：路由读取与校验 | 空串当没传；关了却传 ⇒ `MODEL_SELECTION_DISABLED`；成对规则 ⇒ `INVALID_MODEL_REQUEST`；命中白名单叠加、未命中 `MODEL_ROUTE_NOT_ALLOWED`；无白名单只放行父路由 | I20 | MS1–MS8 |
| MS9 | `parentOptionsForDelegation` | 合并 `parent.options` 与 `parent.model.current()`、去掉创建期路由键；缺模型对象不炸 | I20 | MS9 |
| MS10–MS15 | `resolveChildAgentOptions` | 关且没传 ⇒ undefined；关却传 ⇒ DISABLED；开+命中 ⇒ agentOptions；开+默认路由 ⇒ 用默认；开+平台未配白名单 ⇒ 选父放行/选别拒绝；白名单空/非法 ⇒ 冒泡 `INVALID_MODEL_SELECTION_SETTINGS` | I20 | MS10–MS15 |
| MS16–MS20 | `delegateModelCatalog` / `listDelegateModels` | 关闭报未开启；平台未开启/空白名单/抛错各给可操作提示；有路由+默认如实列出；读开关+服务 | I20 | MS16–MS20 |
| MS21–MS24 | `delegate()` 集成 | 开+显式选模型 ⇒ `spec.agentOptions` 带 provider/model、无选择时不含该键；关+传 ⇒ `MODEL_SELECTION_DISABLED` 且零 `startActivation`；白名单拒绝 ⇒ `MODEL_ROUTE_NOT_ALLOWED` 且零 `startActivation` | I20 / I10 | MS21–MS24 |

**模型选择用例在 `test/model-selection.test.mjs`（MS 系列）**：证明本插件这一侧写对（纯函数语义 + `agentOptions` 摊进 spec），**不证明**真机 provider 真的按所选路由起子代理 —— 后者见「验证 ≠ 装载」与「人工 review 项」。

**测试纪律**：造工具定义一律用**真的** `defineTool`（作者侧 schema 方言与 `output` 硬要求只有真实现判得了）；假件只替换服务、调用方与子代理运行时，**不**替换 schema 编译器。假 `subagents` 只实现 `startActivation`（平台唯一入口）并记录 `dispose`，它的 `onCreate` 回调模拟平台"装配子代理 → `agent/created` → 投递首条 prompt → 返回"的**建立窗口**；假子代理用 ledger 记下 `restrict` / `section` / `registered` 的每次调用 —— persona / toolFilter / 影子注册都在建立窗口贴，测试就在这个窗口的**接收端**断言；假子代理的 `ctx.tools` 要成对给出 `get` / `register`（缺省让 `get` 一律回 `undefined`，老用例自然走影子注册的 `'absent'` 分支）。要造「带平台标记」的假 `send_message`，用真的 `defineTool` 再用 `Object.defineProperty(definition, Symbol.for('dsh.subagent.adjacentAgentSendMessageTool'), { value: true })` 补标记（缺省 `enumerable: false` 正是被测的那一点）—— 测试自己拼这个 Symbol，**不 import** 平台内部符号。用例之间不共享可变状态，所以可以任意顺序、并发跑。D 系列夹具的 `KNOWN` **刻意不含任何上下文工具**（放进来的话每条 allow 断言都会跟着目录表漂）；"补了谁、补在哪儿"由 C 系列用自带的最小夹具覆盖（那边复用 `createChildFaces`，不复制 D 系列那套完整夹具）。

## 迁移矩阵

**无。** 本插件不持有持久状态、不产出需要版本迁移的制品：每次调用只读一次工具视图、建立一次子代理会话，会话本身由平台的迁移链负责。

## 消费方契约测试

消费方有三处：preset 的调度 persona（调 `delegate`；本插件不要求 preset 写任何东西 —— `delegate` 是全局层工具名，不需要写进 preset 的委派行，也进不了任何一次委派的 `tools`：它在内置 deny 名单里）、**拿到 `ask_user` 的子代理**（它是这条提问通道的唯一调用者），以及**作答的人机界面**（卡片由客户端 `dsh-client-ui-user-questions` 渲染与回收，机制层看不到那一段）。对平台的每一条契约面都被一条用例钉住形状，改名或改形状会当场红：

| 契约面 | 用例 |
|---|---|
| `SubagentRuntime.startActivation(spec)` 的 spec 键（`provider` / `label` / `childId` / `prompt` / `parent` / `signal` / `delivery:'parent'`；`prompt`/`parent` 顶层、**无嵌套 `request`**）与 `SubagentActivation.childId`（预留 id 必须原样回来） | D9 / D31 |
| 能力面窗口：`agent/created` 活实例上的 `tools.restrict(filter)` / `systemPrompt.section('deployment:persona-prefix')`，兜底走 `AgentRegistry.get(childId)` | D22 / D23 / D28–D31 |
| 窗口里的第三件事：`child.ctx.tools.get('send_message', child)` / `register({ ...definition })`（读不到 ⇒ 跳过；形状不符 ⇒ 抛；同 scope 重复注册 ⇒ 吞成 `'shadowed'`；前两者由 `applyFor` 吞成 `failed`） | D35–D41 |
| `ToolRestriction{allow?, deny?}` 的两侧下发与"只减不增"的用法 | D2 / D3 / D5 |
| 摊进 spec 的 `SubagentStartRequest` 字段（只有 `prompt` / `parent`；**永不出现** `maxDepth`，也没有 persona / toolFilter 的位置） | D8 / D9 |
| `tools.view(agent).restrictableNames`（含读不出时的 fail-closed 分支） | D11 |
| `UserQuestionService.ask({questions, agent, signal})` 的请求形状与 `{answers}` 结果 | D15 / D16 / D18 |
| `AgentRegistry.get(id)` 的活实例同一性（取不到 ⇒ 抛错，且不问） | D17 |
| `defineTool` 的作者侧 parameters 方言与 output 对象根方言（两条工具各编一遍） | D1 / D13 / D14 / D21 |

## 验证 ≠ 装载

- **能证明的**：工具计划、请求装配、唯一派发路径的分支、能力面在建立窗口的调用形状与三态收口、错误口径、入口与 bundle 的形状、零依赖。
- **证明不了的**：`subplugins/delegate/cordis.patch.yml` 能被 loader 装载；`delegate` 与 `ask_user` 真出现在调度者 / 子代理的工具面里；子代理真的按这次的 `toolFilter` 与 `persona` 建立；`ask_user` 的卡片真落在调度者会话里、用户作答后答复真回到子代理（后两个假件与客户端渲染那一段）。
- **一条很容易踩的假证据**：用例里的 `subagents` 是假件 —— "D9 通过"只说明本插件**交给平台的 spec 形状**对，不说明平台接受了它。`startActivation` 的前置校验（parent 同一性、capabilities）、provider 是否放行那批名字，只有真实挂载（或一次真委派）能观测。
- **第二条同样的假证据**：用例里的假子代理与假建窗回调都是本插件自造的 —— "D22 / D28 通过"只说明**调用形状与时点**对；`tools.restrict` 与 `systemPrompt.section` 在真子代理身上是不是活生效、平台的 `agent/created` 是否真在首轮装配之前（I7b），只有真会话能观测。
- **第三条**：用例里的 `agents` / `userQuestions` 也是假件 —— "D15 通过"只说明**请求形状**对；用户提问服务的 `assertLiveRoot` 同一性判定、卡片的渲染与回收、答复走的耐久路径，只有真会话能观测。
- **第四条（影子注册专有）**：D35–D41 里的 `ctx.tools` 是**假件** —— 它们只证明本插件在自己这一侧写对了："注册的是同名同 schema、丢了标记的克隆"，以及"缺件 / 形状不符 / 重复注册时按既定口径收口"。它们**不证明**平台注册表真的会让子代理 own 层那份遮蔽继承层那份、也不证明平台那句提示真的不再出现。遮蔽行为由**独立验证方在真机**的 `@deepseek-ai/dsh-tools` 上复现过（own 层同名注册无条件覆盖继承层、`restrict` 的 allow 与 deny 都裁不掉、`get('send_message', child)` 读到的是无标记克隆、子代理 `scope` 销毁后自动回收、兄弟子代理不受影响），那次复现没有落成仓库里的集成用例 —— 本模块不为它引入 `devDependency`。**复验办法**：dsh 升级后按 `view` / `register` 两个符号名读一遍当前安装的 `@deepseek-ai/dsh-tools`（看 own layer 那段是不是仍**无条件** `visible.set`），再照下面的人工 review 项在新会话里真派一次；两者都过才算机制仍成立。

## 人工 review 项

**未观测**：`agent/created` 是否**恒**在 `startLocal` 返回之前送达（I7b）—— 若平台把子代理的 announce 推迟到投递之后，本插件的建立窗口就会落空、退回创建后窗口，子代理首轮仍会带着调度者 persona；量法：真实会话里委派一次**不给 persona** 的子代理，让它**首轮就**报告自己的 persona 段（应当没有调度者 persona 残留）与工具面（应当已按 `tools_note` 裁过），若首轮不合口径就查 `settlement.status` 是否为 `pending`。
**未观测**：`view` 的非公开性（类型面是 `private`，本机解析到的实现里是原型方法）在 dsh 升级后是否还成立；量法：升级后跑 `cd subplugins/delegate && node --test test`，再做一次真实委派，看是否抛 I6 的自诊断错。
**未观测**：scope key 约定（`exec.agent` 就是 scope key）在别的 dsh 版本里是否也成立 —— 不成立会**静默**退化成"只有全局层"的对照表；量法：真实会话里用 `tools: ["Read"]` 委派一次，断言 `tools_note` 没有把 `Read` 列为忽略。
**未观测**：内置 deny 五个名字与真实 profile 的交集；量法：在新会话里委派一次（`tools` 里点名这五个名字），断言不抛 unknown-name 错，并在 `list_agents` 上确认该子代理的工具面里没有这五个名字（`notify_user` 例外：它不在名单里，给了就该出现）。
**未观测**：persona 的遮蔽净效果；量法：真派一次带 persona 的子代理，读它会话日志里的 `deployment:persona-prefix` 段，确认部署 persona 没有残留。
**未观测**：并发多条委派时对照表读数的稳定性；量法：并发派两条，断言两条的 `tools` / `tools_note` 一致。
**未观测**：`ask_user` 的登录墙端到端链路（子代理开有头窗口 → 直接问用户 → 用户在卡片上作答 → 答复回到子代理 → 它自己复核登录态并继续）；量法：在真站点登录墙前派一次带 `ask_user` 的浏览器委派，读转写：它这一轮调的是 `ask_user` 还是 `notify_user`、卡片落在哪个会话、拿到答复后有没有先复核登录态再继续。
**未观测**：配对表跨越 dsh 重启 / 子代理被 `send_message` 续起之后还能不能取到活着的调度者（预期：重启后旧条目查不到活实例 ⇒ 抛错；续起同一进程内的子代理 ⇒ 仍能问）；量法：派一个带 `ask_user` 的子代理，让它先只报一句、用 `send_message` 续起后再问一次，观察是 `asked_as: 'scheduler'` 还是那条"委派你的调度者此刻不是活着的会话"。
**未观测**：I19 的"装了谁就补谁"在真机上是否成立（单元测试喂的是假对照表，只能证明合并与文案）；量法：重启 dsh 后在新会话里派一个子代理（`tools` 只给一个任务能力），核对 `tools_note` 里那句的名字与子代理首轮自报的工具面逐个相同；换一个没装任何相关插件的 profile 再派一次，那句应当整个不出现。
**未观测**：I17 / I17b 在真实会话里的端到端效果 —— 那段续接提示是否真的不再出现在子代理**首条** prompt 末尾、子代理首轮能否真的调到 `send_message` 并把结果回传、父代理这一轮是否只收到一条结果（机制层只证明「子代理 scope 层里那份 `send_message` 不带平台标记」与「本插件保留了这个通道」）；量法：新会话里让调度者用一次 `delegate`（给 `tools: []`），让子代理**首轮就**报告自己的工具面里有没有 `send_message`、并真的调一次 `send_message` 回传结果，与 `tools_note` 比对；再把它的首条 prompt 末尾取出来，断言**没有** `Your parent agent id is` 那段，且父代理这一轮只收到一条结算、不是两条。

## 交付前的最小闭环

```sh
cd subplugins/delegate && node --test test
cd subplugins/delegate && node --test --test-isolation=none test
```

两条全绿即机制层通过。`node tools/check-preset.mjs` 与四条 `tools/check-bundle-flavor.mjs` 断言验的是 preset 源文件与产物，**不在本模块的闭环里**；但改了 `subplugins/delegate/lib/delegate.mjs` 的 `BUILTIN_DENY`（或改了 `adg-delegate` 注册的工具名）就该跑一次 `node tools/check-preset.mjs` —— 它的 5c 块会从本模块抠那个数组的**字面量**判名字在不在（缺 `agent` / `delegate` ⇒ ERROR；`ask_user` 出现在字面量里 ⇒ ERROR，见 `MUST_BE_AVAILABLE_TO_CHILDREN`）。装载层的复核按 [AGENTS.md](AGENTS.md) 的「生效方式」一节做。
