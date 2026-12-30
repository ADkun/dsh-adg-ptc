---
title: delegate 设计
owner: Adg preset 维护者
status: current
last_reviewed: 2026-10-23
---

# design.md — delegate（`delegate` 工具）

本文件是 `delegate` 的设计真相：它负责什么、依赖什么、哪些不变量不许破、对外交出什么形状。
红线（违反即返工的清单）在 [AGENTS.md](AGENTS.md)，判据与用例全表在 [testing-guide.md](testing-guide.md)。

## 职责与边界

**负责**

- 在全局层注册工具 `delegate`，让调度智能体**在每一次委派时**现给子代理指定工具集合与 persona。
- 在调用平台**之前**把调用方给的 `tools` 与本次可用的全局工具名对照：未知名与内置禁用名剔除并回显，`run_code` 当场拒绝；并把上下文工具按本进程实际注册的名字**自动补进**这次的工具面（I19）。
- 把请求装配成平台的 `SubagentActivationSpec` / `SubagentStartRequest` 形状，经**唯一的可续路径** `startActivation` 派发。
- 在**创建后窗口**把这次的能力面贴到子代理身上：`tools.restrict(filter)` + persona 注册成 `deployment:persona-prefix` 段（平台 0.2.x 已把 per-child 组合从委派缝隙里拿掉，见 I16）。
- 如实回报这次下发了什么（`tools` / `tools_note`）、子代理 id（`kind`）、有没有给 persona。

**不负责**

- 不等待子代理跑完、不汇总它的输出 —— 子代理的结局由会话与 `subagent/catalog` 承担。
- 不改任何既有状态：不动会话日志、不动文件权限、不动别的子代理（只建立会话并投递；权限属于平台，不由本插件改）。
- 不实现"前台一次性"路径（`background:false` 当场报错，见 I4），因此也不解析 `jobs` 服务。
- 不写 persona 的内容、不校验 persona 模板里的 `{{…}}`（那是平台 `deployment:persona-prefix` 的事）。
- 不给自己做装载：`install.ps1` / `install.sh` 的接线、以及 preset 侧要不要提到它，都不在本模块内。

## 依赖关系

- **Node 内建**：无 —— 纯逻辑层只 import 同目录那份纯数据表（`lib/context-tools.mjs`，见 I19），其余零依赖；入口只 import `@deepseek-ai/dsh-tools` 的 `defineTool`。
- **可选 peer**：`@deepseek-ai/dsh-tools`（运行期由 dsh 供给；版本以根 `AGENTS.md` 的「外部依赖与 ref 解析」的解析结果为准，本文件不写版本字面量）。
- **运行期服务**：`tools`（由 `inject` 声明，用于 `ctx.tools.register`）；`subagents`（`SubagentRuntime`）、`agents`（AgentRegistry，创建后窗口取回子代理活实例；`ask_user` 也用它）、`userQuestions`（`ask_user` 用）—— 后三个都在**调用那一刻**才 `ctx.get`。
- **不依赖**：`jobs`（没有一次性路径，见 I4）；`sessions`、`sessionPersistence`、`sandboxPolicy` 一概不碰。
- **被依赖**：preset 的调度 persona（唯一消费方：它调 `delegate`）；`subplugins/delegate/cordis.patch.yml`（装进 profile 的 bundle 入口）。
- **跨模块改动路由**：改工具名 → `preset/agent.cordis.yml` 的调度 persona + `tools/check-preset.mjs` 的 `KNOWN_TOOLS`；改装法 → `install.ps1` / `install.sh`。

## 核心数据模型

### ToolPlan（`planToolFilter(requested, knownNames)` 的产物，只读）

```
{
  provided: boolean,                     // 调用方有没有给 tools
  denyNames: string[],                   // 内置名单 ∩ 本次可用名 —— 真正下发的 deny
  tools: string[],                       // 真正下发的 allow（未给 tools 时是 []）；顺序＝点名的 → 自动补入的上下文工具 → 平台续接通道 send_message
  autoAdded: string[],                   // 真补进去的上下文工具（点名过的、本进程没注册的都不算）；I19
  namedTools: string[],                  // 点名且通过校验的**任务能力**（顺序＝点名顺序；已剔掉 send_message）—— tools_note 只列这一份
  namedCount: number,                    // = namedTools.length —— 判"空清单"用它，不用 tools.length（后者含自动补入的）
  ignored: [{name, reason}],             // 点名叫不动的：reason = 'denied' | 'unknown'，保持点名先后顺序
  filter: {allow?: string[], deny: string[]} | undefined,   // 创建后窗口交给 tools.restrict 的滤镜；undefined = 不下滤镜
}
```

`filter` 的两种形状就是全部内容：省略 `tools` ⇒ 只 deny；给了 `tools` ⇒ allow + deny。
它**不进平台 request**（平台契约没有这个字段），经创建后窗口贴到子代理身上（I16）。
`allow` 里必含平台续接通道 `send_message`（只要它在本次可用名里）：它不是任务能力、不随调用方是否点名它而变（I17）；也必含本进程注册过的上下文工具（I19）。两者都只在**给了 `tools`** 的分支里出现 —— 省略 `tools` 时子代理继承全部，补它们反而是开口子。

### 不变量

**I1 内置 deny 名单是安全边界，这五个名字恒不给子代理。**
`agent` / `delegate` / `workflow` / `ralph` / `ask_user_question`，硬编码在 `BUILTIN_DENY`。
前四个是**能再开子代理**的入口：`agent` 是 preset 里那条静态委派行的 toolName（子代理从祖先层继承得到它）、`delegate` 是本插件的动态版、`workflow` 与 `ralph` 是编排引擎（`ralph` 那行的 config 是 `subagentProvider: spawn`）—— 放进任何一个，"一跳可达"当场失效，孙代理对调度者不可见、不可 steer。后一个（`ask_user_question`）只认 live runtime root。
`notify_user` **刻意不在名单里**：它是单向、不阻塞的提醒，`subplugins/notify/design.md` 与 `preset/design.md` 的 R20 明确允许给子代理用，好让撞上登录墙的后台子代理自己第一时间喊人，不必等调度者中转。
下发方式：调用方给了 `tools` ⇒ `{allow: <清单∩可用名>, deny: <内置名单∩可用名>}`；省略 `tools` ⇒ 只 `{deny: …}`（平台 `tools.restrict` 的语义是"先按 deny 去掉、再按 allow 只留"，两者都只减不增）。载体是创建后窗口（I16），不是平台 request。
载体：D5；`subplugins/delegate/lib/delegate.mjs` 的 `BUILTIN_DENY`。

**I2 内置名单必须与本次可用名求交，禁止整体照发。**
理由：名单里可能含本 profile 未注册的名字（例如某 profile 没装 `adg-notify` 就没有 `notify_user`），而平台 `tools.restrict()` 对 allow 与 deny 里的未知名**都**校验（`tools.restrict() names unknown global tool "x"; known global tools: …`）—— 整体照发会让每次委派都当场失败（根 `AGENTS.md` 红线 7 / 10 同源）。
载体：D2 的瘦 profile 断言。
**未观测**：真实 profile 里这五个名字与本次可用名的交集到底有几个；量法：在新会话里委派一次（`tools` 里点名这五个名字），断言不抛 unknown-name 错，并在 `list_agents` 上确认该子代理的工具面里没有这五个名字。

**I3 未知名与内置禁用名一律"剔除 + 回显"，不让整次调用失败。**
`tools_note` 逐条列出 `名字（内置禁用）` / `名字（这次没有这个工具名）`，保持点名顺序。
理由：`tools_note` 是模型唯一能看见"我点名的名字没生效"的地方；静默丢弃会让它以为工具已经给下去了。
载体：D4。

**I4 派发只有一条路：`subagents.startActivation({provider:'spawn', label, childId, ...request, signal, delivery:'parent'})`（`request` 是 `buildRequest` 产出的 `{prompt, parent}`，摊进 spec），取 `childId`；没有"前台一次性"，`background:false` 当场报错。**
平台契约（DSH 0.2.2-rc.5）：`SubagentActivationSpec` 直接**继承** `SubagentStartRequest`（只去掉 `label` / `signal`），`prompt` 与 `parent` 是 spec 的**顶层字段** —— 所以要把 `request` 摊成 `...request`；0.2.1 及更早是嵌套的 `request` 字段，0.2.2 起改扁平，引擎 `startActivation` 直接读 `spec.parent.id` 校验活父，读不到就当场崩（本模块升级适配的就是这处破坏性变化）。本机平台（0.2.2-rc.5）的 `SubagentRuntime` 没有 `start` / `startContinuable`，唯一入口是 `startActivation`；spawn provider 声明了 `prepareContinuable`，对它一律走可续的 `startLocal`。与其静默把「前台」建成可续，不如当场说清 —— 让调用方拿到一条能改行为的报错，而不是一个假装符合预期的结果。`kind` 的 enum 因此只剩 `continuable`（`SUBAGENT_KINDS`）。
理由：可续子代理是活的、能接续、能 steer，本仓库全部消费方（调度 persona、`ask_user` 配对表）都按这个语义工作；平台那条一次性路径要经 `jobs.start` 与 `settleStart`，本插件用不到，也就不解析 `jobs` 服务。
载体：D9 / D10；`subplugins/delegate/index.mjs` 的 `apply`。

**I5 `run_code` 当场拒绝 —— 选"抛错"，不是"剔除并写明"。**
理由三条：①它不是拼错的名字，而是要 PTC 传输本身，放行会让调用方以为子代理能跑程序；②平台对 allow 与 deny 两侧都为它抛错，本插件替它挡在前面并给出可诊断的中文消息；③剔除后继续会让这次委派"看起来成功"，与「不许把失败写成成功」相冲。
（另一条可选口径——剔除并写进 `tools_note`——被否掉，理由如上；要改回必须由人决定，见 AGENTS.md 的「停止并升级人类」。）
载体：D6。

**I6 读不出可用工具名 ⇒ fail-closed 抛错，不许跳过校验继续派。**
对照表 = `exec.agent.ctx.tools.view(exec.agent).restrictableNames`。`view` 不是函数、或返回值不是非空 `Set`，都抛一条自诊断错（消息里带上"读到了什么"）。
理由：没有对照表，既保证不了 I1（名单里可能有未注册名），也替模型挡不下未知名 —— "跳过校验继续派"只有两种结局：丢掉边界，或让平台在子代理建立时才抛未知名错。
载体：D11。
**未观测**：`view` 在 `@deepseek-ai/dsh-tools` 的类型面是 `private`（本机解析到的实现里它是原型上的普通方法，运行期可调用）；哪天它变成 `#private` 或改名，本插件会以自诊断错拒绝委派，而不是静默放过；量法：升级 dsh 后跑 `cd subplugins/delegate && node --test test`，再做一次真实委派看是否抛 I6 的自诊断错。

**I7 persona 恒被"钉住"：给了就遮蔽成它，没给就遮蔽成空段；载体是子代理的**建立窗口**。**
`SubagentStartRequest`（spec 继承它）里没有 `persona` 字段。子代理经 `composeFrom` 继承整份 preset，**包括调度者的 `deployment:persona-prefix` 段**；给了 `persona` ⇒ 在该子代理 scoped ctx 上注册同名的 `deployment:persona-prefix` 段（`systemPrompt.section({name, order: getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'), text})`，与平台 `applyChildOverrides` 同形），**遮蔽**部署 persona；没给 ⇒ 照样注册一段**空串**（空段渲染时被丢弃，净效果＝"没有 persona 段"）。**"没给就不注册"是错的**：不注册等于不遮蔽，子代理会带着调度者的 persona 开工。
载体：D8（buildRequest 只产 prompt / parent，spec 里没有 persona）/ D22（空段也注册）/ D32（`buildFace` 恒为字符串）。
**未观测**：遮蔽的净效果（部署 persona 是否真的整段落下去）；量法：真派一次不给 persona 的子代理，读它会话日志里的 `deployment:persona-prefix` 段，确认调度者 persona 没有残留。

**I7b 时点：persona 必须在子代理**第一轮装配之前**贴上，不能等 `startActivation` 返回。**
平台在 `startLocal` 里一次做完三件事：`composeFrom` 装配子代理（调度者 persona 落进它的 scope）→ 投递首条 prompt → 返回。子代理的 loop 可以在返回之前就 claim inbox 并装配第一轮请求；等返回后再贴 persona，子代理首轮系统提示词已经带着调度者 persona 定型了（轨迹里那条「系统提示词已更新」就是这次迟到的窗口 —— 它改的是后续轮次，不是首轮）。因此：
- 本插件**自己预留 `childId`**（`newChildId()` = `randomUUID()`，与平台缺省生成同形），把它放进 `SubagentActivationSpec.childId`；
- 派发**之前**把 `(childId → face)` 登记进 `createChildFaces()` 的表；
- 全局层监听 `agent/created`，按 `agent.id` 认领并在**同步**的监听里贴能力面（`section()` / `restrict()` 都是同步注册、活生效）；
- `startActivation` 返回后用 `take(childId)` 收口三态：`applied` ＝ 已抢在首轮前贴上；`failed` ＝ 贴的时候抛了错（带着原始错误抛给调用方，先 `dispose()` 回收）；`pending` ＝ **没赶上建立窗口**，退回创建后窗口贴一次（兜底不静默，但正常装配下不该出现）。
监听器里**吞掉**异常只记状态、不往外抛：`agent/created` 抛错会让平台整个 create 失败，既拿不到可诊断错误、又绕过"先回收再抛错"（I9）。真正报错由 `take` 之后那一步做。返回的 id 与预留 id 不一致 ⇒ 抛错（能力面贴到了一个没有先验登记的 id 上，边界不可信）。
载体：D28（建立窗口）/ D29（兜底）/ D30（失败回收）/ D31（id 不一致）/ `subplugins/delegate/index.mjs` 的 `apply`。
**未观测**：`agent/created` 在本机平台是否**恒**在 `startLocal` 返回之前送达（本插件按 `dsh-agent` 的 `announce` → `ctx.serial('agent/created')` 推断，且 `setup` 回调先于它）；量法：真派一次不带 `persona` 的子代理，让它**首轮就**报告自己的 persona 段与工具面，确认没有调度者 persona 残留、且 `tools` 已被裁过 —— 若首轮仍带调度者 persona，读回调里的 `settlement.status`（应当出现 `pending` 兜底）。

**I8 `maxDepth` 一律不传。**
一跳可达 = 平台默认值 1 + deny `delegate`；写 `0` 会让每次委派以 `subagent depth 1 exceeds maxDepth 0` 失败。
载体：D8 / D9。

**I9 工具结果只声明"建立 + 投递 + 能力面下发"，不声明子代理的结局；失败路径宁可回收也不假报成功。**
`childId` 取不到 ⇒ 抛错（子代理可能已建立，但没有可接续的 id，不能当成功回报）；能力面下发失败 ⇒ 先 `started.dispose()` 回收这个子代理再抛错 —— 绝不留下一个没受限、没 persona 的子代理，还回报"按清单下发了"。回收失败不掩盖原始错误。
载体：D9 / D23。

**I10 对照表从**调用方自己的**工具视图读：`view(exec.agent)`。**
理由：dsh-scope 的 scope key 就是持有 `.ctx` 的那个 Agent 对象（`dsh-agent-loop` 里 `this.scope = createScope(loopCtx, this); this.ctx = this.scope.ctx;`），旁证是 dsh-agent 的路由一律 `scopeTarget(agent, agent)`。
载体：D9（断言 `view` 的实参就是那个 Agent 对象）。
**未观测**：若某个 dsh 版本里 Agent 不再是 scope key，`view()` 会**静默**返回"只有全局层"的集合（不抛错）⇒ 点名的 agent 面工具会被误报成"这次没有这个工具名"；量法：真实会话里让调度者用 `tools: ["Read"]`（它自己工具面里的一个 agent 面名字）委派一次，断言 `tools_note` 里没有把 `Read` 列为忽略。

**I11 工具名三处一致，且本插件不注册任何别的名字。**
`subplugins/delegate/index.mjs` 的 `export const name`（`adg-delegate`）= `subplugins/delegate/cordis.patch.yml` 的 insert 行 `id`；包名同值。global 层重名注册会让整个 profile 的插件加载失败 ⇒ preset 里禁止再插同名行。
载体：D12；`node tools/check-preset.mjs`。

**I12 子代理必须有一条提问通道，但内置 deny 名单一个名字都不动。**
本插件注册第二条工具 `ask_user`（`ASK_TOOL_NAME`），它与 `delegate` 一样只给调度者与子代理两面可用；平台的 `ask_user_question` **仍然在 `BUILTIN_DENY` 里**（它是 preset 注册给调度者的那条，只认 live runtime root）。理由：子代理撞上登录墙 / 验证码 / 必须有人拍板的岔路时，唯一的出路要么是"停手 + 等重派"，要么是"单向喊一声"。`ask_user` 把这条路走通，而**不**绕过平台源码 —— 它只是把一个真的 live root（派它的调度者）交给 `userQuestions.ask()`。
`ask_user` 是提问通道、不是任务能力：调用方给了 `tools`（含 `[]`）时，只要本进程注册了它（`knownNames` 含它，或读不出对照表）就**默认**并入 allow，不点名也在；点名过就不再重复追加。`namedTools` / `namedCount` 不含它（与 `send_message` 同口径），`autoAdded` 仍只记上下文工具，`tools_note` 单独一句说明它被保留。省略 `tools` 时它本来就在继承目录里。
载体：D19 / D43；`planToolFilter` / `toolsNote`；`node tools/check-preset.mjs` 的 `MUST_BE_AVAILABLE_TO_CHILDREN`（`ask_user` 出现在 `BUILTIN_DENY` 里即判 ERROR）。

**I13 owner 是"派它的那个调度者"，取不到活实例就抛错 —— 绝不降级。**
本插件在建立子代理时把 `(childId → 调度者)` 记进一个闭包 `Map`（`createOwnerIndex()`），`ask_user` 调用时按 `exec.agent.id` 取回 owner 的 **id**，再用 `ctx.get('agents').get(id)` 换成**活着的那个 Agent 实例**（用户提问服务的 `assertLiveRoot` 要求 `agents.get(id) === agent` 的精确同一性，不能用 id 或快照顶替）。dsh 重启、配对丢失、或 agents 服务缺失时，**抛错**并让子代理把未决问题与可选项写进最终结果 —— 不退回"以子代理自己的名义问"（那会拿 `DELEGATED_CALLER`，只会把失败包装成另一种失败）。
理由：一个"问不到人但看起来问过了"的路径比没有这条路径更坏。
载体：D15 / D17 / D20；`resolveAskOwner()`。

**I14 问题与答案的形状当场校验，坏值一律抛错。**
问题至少 1 个；每个要有非空字符串 `id`；同一次调用里 id 不许重复；`question` 正文不许空白；`multi_select`（蛇形）映射成平台的 `multiSelect`（驼峰），没给就不带这个键；答案是脱拷贝的新数组/新对象（不把服务返回的引用交出去）。服务没回 `answers` 数组时报出"拿到了什么"。
理由：这些坏值都会在**用户已经看到卡片之后**才让答复落不下来。
载体：D14 / D16 / D18。

**I15 `ask_user` 刻意不设 `timeoutMs`。**
等的是人去登录 / 过验证码 / 拍板，可以等几分钟到几十分钟；平台对工具调用**没有**默认超时（`defineTool` 的 `timeoutMs` 省略即不声明），这也是平台自带的 `ask_user_question` 能无限等答复的前提。`isConcurrencySafe: false` —— 它改的是"这次调用有没有拿到答复"这件事本身。
载体：D14（定义里没有 `timeoutMs`）；对照 `delegate` 的 `timeoutMs: 15000`（那边只等建立与投递）。

**I16 能力面（persona / toolFilter）经**建立窗口**下发（兜底落到创建后窗口），且 fail-closed。**
平台 0.2.x 把 per-child 组合从委派缝隙里拿掉了：`SubagentStartRequest` 没有 persona / toolFilter 字段，`startLocal` 组装子代理 composition 时只带 `agentPreset`，子代理经 `composeFrom` 继承整份 preset。平台参考实现（tool-subagent）把这件事挪进了 Agent Preset（点名这两个字段直接抛 "no longer supported"）；本插件要保住「每一次委派现给工具面与 persona」，载体是**子代理建立窗口**（`agent/created` + 预留 `childId`，见 I7b）：在它的 scoped ctx 上 `tools.restrict(filter)` + `systemPrompt.section('deployment:persona-prefix')` —— 两者都活生效，且抢在首轮装配之前。
形状与平台 `applyChildOverrides` 一致（`subplugins/delegate/lib/delegate.mjs` 的 `applyChildFace`）；取不回活实例、`restrict` / `section` 形状不符 ⇒ 抛错（先回收，见 I9）。漏过建立窗口（`settlement.status === 'pending'`）时退回创建后窗口贴一次，绝不静默跳过。
载体：D8（buildRequest / 平台 spec 里没有这两个字段）/ D22（窗口形状与 fail-closed）/ D23（失败回收）/ D28–D31（建立窗口的时点、兜底、失败与 id 一致性）。
**未观测**：竞态 —— 建立窗口与子代理 loop claim inbox 的先后（I7b 那条未观测项是同一个问题，量法见那里）。

**I17 `send_message` 是平台续接通道、不是任务能力：只要它在本次可用名里就必须留在 `allow` 里。**
平台在 `startActivation` 时（`delivery !== "caller"`）会按子代理**继承到的**工具目录判定 `isAdjacentAgentSendMessageTool(this.ctx.get("tools")?.get("send_message", child))`；`send_message` 在，就在这次 prompt 末尾追加「用 send_message 把结果回传给父代理」的续接提示（`@deepseek-ai/dsh-subagent` 的 `withContinuableReturnGuidance` / `isAdjacentAgentSendMessageTool`；内部标记见 `lib/types/internal.js` 的 `adjacentAgentSendMessageTool`）。这个判定发生在本插件的创建后窗口**之前**——此刻子代理还没被 `tools.restrict` 裁过，所以提示被追加了。若随后的 `restrict({allow})` 把它剥掉（调用方在 `tools` 里没点名它、或给了空清单），子代理就会拿着"提示让你调 send_message"却没有这个工具，自相矛盾。
因此 `planToolFilter` 在 `knownNames.has(CONTINUATION_TOOL)` 时把它**无条件**并入最终 allow：不随调用方有没有点名它而变，`tools: []` 也照留；调用方点名过就不再重复追加。**条件化**是必需的：不在 `knownNames` 里还并入会让平台 `restrict()` 抛 `names unknown global tool ...`，整次委派当场失败（根 `AGENTS.md` 红线 7 同源）。`requested === undefined` 走纯 deny 分支，`send_message` 本来就在继承目录里，不动。它**不是**内置 deny 的一员，也不得替 `run_code` 开后门（I5 仍然成立）。
`tools_note` 在给了 `tools` 的分支里都点明它被保留的原因（不静默）—— 空清单那一格也说清，否则模型会以为自己的清单被吞了。
载体：D24–D27；`subplugins/delegate/lib/delegate.mjs` 的 `CONTINUATION_TOOL` / `planToolFilter` / `toolsNote`。

**I17b 那段续接提示与工具解耦：本插件在子代理自己的 scope 层注册一份不带平台标记的 `send_message` 克隆（影子注册）。**
平台追加提示的判据是两个条件同时成立：`spec.delivery !== "caller"`，且 `isAdjacentAgentSendMessageTool(this.ctx.get("tools")?.get("send_message", child))` 为真。本插件派出的子代理传的是 `delivery: 'parent'`，第一个条件恒成立；平台也没有任何配置项能关掉这段追加（`delivery: 'caller'` 能跳过，但那样父代理连结算通知都收不到，不可用），所以只能从**标记这一侧**摘。
判据读的不是名字、不是 schema，而是定义上的一个**非枚举** Symbol 标记：`@deepseek-ai/dsh-subagent` 的 `lib/types/internal.js` 里 `adjacentAgentSendMessageTool = Symbol.for('dsh.subagent.adjacentAgentSendMessageTool')`，由 `markAdjacentAgentSendMessageTool(definition)` 用 `Object.defineProperty(definition, adjacentAgentSendMessageTool, { value: true })` 打在平台注册的那份定义上（缺省 `enumerable: false`）。`get(name, scope)` 返回的是 `view(scope).visible` 里的那一份，而 `view(scope)` 对 scope **自己那层**的注册是直接覆盖继承层的（`@deepseek-ai/dsh-tools` 的 `view`）—— 于是本插件在能力面窗口里 `register({ ...原定义 })` 一份同名同 schema 的克隆，平台的 `get` 就只读得到克隆。
五条不变量：
1. **own-layer 遮蔽**：影子注册必须落在子代理**自己的 scope 层**（`child.ctx.tools.register`），不是全局层 —— 全局层那份是平台的、别人还要用；scope 隔离也保证了"只影响这一个子代理"，disposer 随子代理 scope 销毁自动失效。
2. **展开即丢标记**：`defineTool()` 的产物是普通对象字面量，标记是非枚举 ⇒ `{ ...definition }` 只复制可枚举自有属性，克隆天然不带它。**不去 import 那个 Symbol**：本插件零额外依赖，也不需要知道标记长什么样。
3. **行为逐字不变**：克隆的 `execute` / `output.render` 等一律是原定义的**同一个函数对象**（`execute` 闭包捕获的是全局层的 `ctx.subagents`，与 scope 无关）—— 摘掉的只有标记，不是能力。
4. **缺件跳过、形状不符抛错**：读不到 `send_message` ⇒ 不注册也不报错（没有工具就没有那段提示，凭空造一个反而是给子代理开了一条它本来没有的通道）；`child.ctx.tools.get` / `register` 不是函数 ⇒ **抛错**（fail-closed：静默跳过等于让"提示该消失"这件事静默失效，而调用方看到的仍是成功）。抛出的错误由 `createChildFaces().applyFor` 吞下只记 `status='failed'`，再由 `take` 之后那一步报错并先 `dispose()`（I9），不在 `agent/created` 监听里往外抛。
5. **重复注册即幂等**：同一个 scope 第二次 `register` 同名工具会被平台拒绝（`tool "send_message" is already registered in this scope`，出处是 `@deepseek-ai/dsh-tools` 的 `NamedEntries` 断言）。两条贴能力面的路径（`delegate()` 里的 `applied` / `pending`）本就互斥，但那是**调用方的时序**在替影子挡重复，不是影子自己的保证 —— 所以 `register` 抛出的错误消息命中 `/already registered in this scope/` 时按"影子已在"处理：吞掉、仍返回 `'shadowed'`，**别的错误一律照抛**（不拿幂等当挡箭牌去吞真实的注册失败）。**不**做成"注册前先探 own 层"：`@deepseek-ai/dsh-tools` 的 `layers` 是私有的，公开 API 只有混合了继承层的 `get` —— 照它判会把继承层那份**带标记**的原定义误当成自己已注册的影子。
演练：`tools.restrict()` 只过滤 scope **继承**的层、不动 own layer，所以影子注册不会被 I17 的 allow 清单裁掉；两者先后不冲突，实现上排在工具面与 persona 之后收尾（fail-closed 的报错顺序与既有两条一致）。
载体：D35–D41；`subplugins/delegate/lib/delegate.mjs` 的 `shadowSendMessage` / `applyChildFace`。
**定位口径**：这里引的平台位置一律按符号名定位（`withContinuableReturnGuidance` / `isAdjacentAgentSendMessageTool`，以及 `lib/types/internal.js` 的 `adjacentAgentSendMessageTool`），行号随 dsh 版本漂移、不写进文档。
**未观测**：真实会话里那段提示是否真的不再出现、子代理是否真的不再先发一条中途 `send_message` —— 机制层只能证明"克隆已注册进子代理 scope 层且不带标记"；量法：重启 dsh 后新开一个会话，让调度者用一次 `delegate` 派一个子代理，读它的**首条** prompt 末尾（不该再出现 `Your parent agent id is` 那段），并核对父代理这一轮的结算通知只有一条、不是两条。

**I18 本插件**预留**子代理的 `childId`，并核对平台回显的 id 与它一致。**
`SubagentActivationSpec.childId` 是可选的预留身份（平台签名为 `SessionId`，实现是 `brandString` —— 运行期就是普通字符串），本插件用 `newChildId()`（`globalThis.crypto.randomUUID()`，与 `startLocal` 缺省生成同形）填它。理由：能力面要在**建立窗口**里贴上（I7b），而那个窗口（`agent/created`）拿不到 `startActivation` 的返回值 —— **预留的 id 是双方唯一都知道的那把钥匙**。`startActivation` 需要 `provider.prepareContinuable` 才允许预留 id（spawn 声明了它，`startActivation` 对缺这条能力的 provider 抛 `reserved child ids require a local backend`）。
返回的 `childId` 与预留值不一致 ⇒ **抛错**（并清掉这次登记）：说明能力面被贴到了一个没有先验登记的对象上，这次委派的边界不可信。取不到 id 仍按 I9 抛错。
载体：D9（`spec.childId` = 回报 id）/ D31（不一致 ⇒ 抛错且零残留）；`newChildId()` / `createChildFaces()`。

**I19 上下文工具在**派发那一刻**自动补进那次委派的工具面 —— 不再靠系统提示词点名。**
调度者想的是任务能力（`Read` / `Bash` / `web_search`），会漏掉子代理翻旧账要用的那批工具（折叠掉的历史、被裁掉的工具结果、自己的预算额度）。做法：`planToolFilter` 在**调用方给了 `tools`** 时，把 `contextToolNames(knownNames)` 排在点名清单之后（目录表是 `lib/context-tools.mjs` 的 `CONTEXT_TOOL_GROUPS`；重复只算第一次）。省略 `tools` 不补：那一支子代理本来就继承全部，补它反而是给它开口子。
四条口径：
1. **真相是本进程实际注册的名字**（`knownNames` ＝ 平台 `restrict()` 用的那张校验表）：没装的静默不出现，也**不**写进「忽略了…」那句 —— 那句只反馈调用方点名的名字。
2. `run_code` 与内置 deny 名单里的名字**永不**进自动集：前者会让 `restrict()` 抛错（I5），后者是安全边界（I1）。后者现在没有交集，仍然是代码里的一道判据，不是注释里的约定。
3. `tools: []` 也补：空清单的语义是"不给任何任务能力"，机制件（上下文工具、续接通道 `send_message`）照留。
4. `tools_note` 只在**真补入**时加一句「另自动补入上下文工具 N 个：…」，位置在"只保留…"之后、"忽略了…"之前；N=0 一字不加。「只保留你点名的 N 个：…」那句只列 `namedTools` —— 自动补入的与续接通道各有一句自己点名，同一批名字不为它付两遍钱，三句并集＝这次完整的工具面。`send_message` **不算点名项**（它是机制件，由续接通道那句点名）：只点了它时 `namedCount` 落 0、走「空清单」分支，不说成「只保留你点名的 1 个」。
理由：这件事以前是往系统提示词里塞一句话、求模型照做 —— 每轮都重发（持续付费），还依赖模型自觉。搬进 `planToolFilter` 之后它变成一次派发的**事实**：调用方不用知道这批名字，也不用照抄。
边界：目录表回答"哪些工具属于这一类"，不回答"这台机器装了什么"；`contextToolNames` 只做交集，不探测文件系统、不算 mtime、不缓存。加一个相关插件只加一条映射（`tools/flavors.mjs` 从这份表取包名、`tools/check-preset.mjs` 从这份表取"手写即 ERROR"的名单）。
载体：C1–C6；`subplugins/delegate/lib/context-tools.mjs` 的 `CONTEXT_TOOL_GROUPS` / `contextToolNames`，`planToolFilter` 的合并段，`toolsNote` 的自动补入句。
**未观测**：真机上"装了谁就补谁"的完整闭环 —— 单元测试喂的是假对照表；量法：重启 dsh 后在新会话里派一个子代理，核对 `tools_note` 里那几个名字与子代理自报的工具面逐个相同；再换一个没装相关插件的 profile，那句整个不出现。

**I20 子模型选择（`delegate` 可选 `provider` / `model` / `reasoning_effort`）：开关在 Adg 设置、白名单用平台的、参数常驻、调用时校验。**
`delegate` 的三参数**无条件**出现在 schema 里（不随开关变，避免「关→开要重启」）；开关是 Adg 设置里的 `delegateModelSelection`（布尔，默认关，由 `lib/user-settings.mjs` 每次调用现读文件），白名单/默认模型来自平台 `subagentModelSelection` 服务（`allowedRoutes` / `defaultRoute`，Q1 单一真相）。行为按契约镜像平台 `model-selection.ts` 的纯函数：关了却传模型 → `MODEL_SELECTION_DISABLED`；`provider`/`model` 必须成对、`reasoning_effort` 需两者都在；有白名单时路由必须命中（否则 `MODEL_ROUTE_NOT_ALLOWED`），平台 `enabled=false`（`allowedRoutes` 返回 undefined）时只放行父路由；平台 `enabled` 但白名单空/非法 → 抛 `INVALID_MODEL_SELECTION_SETTINGS`。没显式选择且平台配了 `defaultModel` → 用默认路由，否则继承父。选中路由以 `agentOptions` 摊进 `startActivation` 的 spec（provider capability `agentOptions`，`spawn` 支持；continuable provider 跳过 llm preflight）。发现工具 `list_delegate_models` **常驻注册**：先报开关状态，开启再列平台允许路由与默认项，关着如实说「未开启」。
理由：DSH 平台本来就有「模型选择」（工具实例静态 `modelSelection` 决定 schema、volatile 的 host setting 实时放行）。本插件既要「开关默认关、可随时开」又要「不重启即生效」—— 只能学官方：参数常驻 + 开关实时读 + 调用时校验；把「能选哪些」交给平台，一处维护不漂。
边界：依赖平台 `subagentModelSelection.allowedRoutes()` / `defaultRoute()`（dsh 0.3.x）；0.2.2 只有 `current()`、没有这两个方法，届时本功能会静默退化为「只允许父路由」（开关开了也选不了别的）。
载体：`lib/delegate.mjs` 的 `delegationModelRequest` / `requestedAgentOptions` / `assertAllowedModelSelection` / `parentOptionsForDelegation` / `resolveChildAgentOptions` / `delegateModelCatalog` / `listDelegateModels`；`lib/user-settings.mjs`；`test/model-selection.test.mjs` 的 MS1–MS24。
**未观测**：真机 `spawn` provider 上带 `reasoning_effort` 的路由是否被所选模型接受（个别模型会报 `UNSUPPORTED_REASONING_EFFORT`）；量法：重启后在 Adg 设置开启、平台白名单配一条支持 effort 的模型，派一次带 `reasoning_effort` 的 delegate 看子代理是否起得来。

**模型面（工具契约）**

| 项 | 值 |
|---|---|
| 名字 | `delegate`（全 DSH 唯一；模板里的工具名必须是它） |
| 参数 | `description` ✱ / `prompt` ✱ / `tools?`（string[]）/ `persona?` / `background?`（`false` 当前不可用，给了当场报错；缺省即唯一路径）/ `provider?` / `model?` / `reasoning_effort?`（子模型选择，见 I20；常驻、需 Adg 开关开启） |
| 输出 | `description` / `subagent_id` / `kind`（`continuable`）/ `tools` / `tools_note` / `persona`（`set` \| `unset`） |
| render | 一行：`<description> → <kind> 子代理 <subagent_id>（<tools_note>）` |
| 并发 | `isConcurrencySafe: () => true` —— 只建立会话并投递，不改既有状态（实参不成立时平台那层包装会保守地回 `false`） |
| 超时 | `timeoutMs: 15000` —— 只等"建立 + 投递 + 能力面下发"（子代理 inbox 接受初始 prompt）。子代理真正的读写往返不在这段等待里 |

**模型面（第二条工具：`ask_user`）**

| 项 | 值 |
|---|---|
| 名字 | `ask_user`（`ASK_TOOL_NAME`；与平台的 `ask_user_question` **不是一个东西**） |
| 参数 | `questions` ✱（数组，至少 1 个；每项 `id` ✱ / `question` ✱ / `header?` / `options?`（`{label, description?}`[]）/ `multi_select?`） |
| 输出 | `answers`（`{id, selected: string[], custom?}[]`，脱拷贝）/ `asked_as`（`self` \| `scheduler`） |
| render | 一行：问出去了几个问题、以谁的名义（`asked_as`） |
| 并发 | `isConcurrencySafe: false` —— 它问的就是"这一次调用有没有拿到答复" |
| 超时 | **不设** `timeoutMs`（I15）：等的是人 |

**库接口（`subplugins/delegate/lib/delegate.mjs`，只 import 同目录的 `context-tools.mjs`；子模型选择的纯函数见 I20）**

常量：`TOOL_NAME` / `ASK_TOOL_NAME` / `SUBAGENT_PROVIDER`（`'spawn'`）/ `SUBAGENT_KINDS`（只含 `'continuable'`）/ `BUILTIN_DENY` / `RESERVED_PTC_NAME`（`'run_code'`）/ `PERSONA_SECTION`（`'deployment:persona-prefix'`）。
函数：`assertCallerAgent(exec)` / `readRestrictableNames(parent)` / `planToolFilter(requested, knownNames)` / `toolsNote(plan)` / `buildRequest(args, parent)` / `continuableChildId(started)` / `buildFace(args, plan)`（persona 恒为字符串）/ `newChildId()`（预留 id）/ `createChildFaces()`（建立窗口的待贴表：`remember` / `applyFor` / `take`）/ `applyChildFace(child, face)` / `shadowSendMessage(child)`（在子代理 scope 层注册不带平台标记的 `send_message` 克隆，返回 `'shadowed'` / `'absent'`；同 scope 重复注册按幂等处理）/ `delegate(args, exec, deps)`；提问通道另有 `createOwnerIndex()` / `resolveAskOwner(caller, ownerId, agents)` / `questionRequest(questions, agent, signal)` / `answerResult(result)` / `askUser(questions, exec, deps)`；子模型选择另有 `delegationModelRequest` / `hasDelegationModelRequest` / `requestedAgentOptions` / `assertAllowedModelSelection` / `parentOptionsForDelegation` / `resolveChildAgentOptions` / `delegateModelCatalog` / `listDelegateModels`。

**目录表（`subplugins/delegate/lib/context-tools.mjs`，零 import、纯数据 + 纯函数）**

`CONTEXT_TOOL_GROUPS`（四组，冻结：`billion-context` / `save-token` / `compaction-weave` / `dsh-adg-compact`，每组 `{key, package, tools}`；`package` 只给安装期探测用）/ `contextToolNames(knownNames)`（本进程真注册过的名字，按目录顺序、去重）。语义与边界见 I19。

**装配接口（`subplugins/delegate/index.mjs`）**

`name` / `inject` / `TOOL_NAME` / `ASK_TOOL_NAME` / `createDelegateTool(deps)` / `createAskUserTool(deps)` / `createListDelegateModelsTool(deps)` / `apply(ctx)`；`createDelegateTool` 与 `createListDelegateModelsTool` 的 deps 都带 `readModelSelectionEnabled?`（读 Adg 设置文件），`createDelegateTool` 的 deps 还带 `rememberChild?` / `rememberFace?` / `takeFace?`，`createAskUserTool` 的 deps 带 `ownerIdOf?` —— `services()` 回 `{subagents, agents, userQuestions, subagentModelSelection}`（都在**调用那一刻**才取）；`rememberChild` / `ownerIdOf` 由 `apply` 接到同一个 `createOwnerIndex()` 上，`rememberFace` / `takeFace` 接到同一个 `createChildFaces()` 上（后者同时被 `apply` 里的 `agent/created` 监听使用，这就是 persona 抢在首轮之前的那一格）。

## 非功能红线

- **性能预算**：一次调用只做一次 `view()` 读 + 一次 `startActivation` +（给了能力面时）一次 `agents.get`；不遍历子代理目录、不读会话、不写盘、不起进程。
- **一致性纪律**：工具面与 persona 只在**这一次**生效；本插件不注册中间件、不写全局状态、不改别的会话。
- **并发与幂等**：可以并发派发多条（对照表是只读的），每条各建立一个新的可续子代理；"重复调用同一个 id"不在本插件的职责内。
**未观测**：并发多条时 `view()` 的读数在被别的插件改动 scoped layer 的窗口里是否稳定；量法：并发派两条，断言两条的 `tools` / `tools_note` 一致。
- **数据安全**：不读也不写会话内容；不落盘；不写死本机路径；失败一律以抛错回给调用方（不写日志，因此也没有带 prompt 正文的日志出口）。

## For Agents

**动手前先读**：本文件 → `subplugins/delegate/test/delegate.test.mjs`（用例就是契约）→ 平台契约里的 `ToolRestriction`、`SubagentActivationSpec`、`SubagentStartRequest`、`tools.view()`、`applyChildOverrides`。

**绝不能做**：放行内置 deny 名单里的名字；把未知名静默丢掉；剔除 `run_code` 后继续；读不出对照表还继续派；给子代理传 `maxDepth`；解析 `jobs`；把 `background:false` 静默建成可续；能力面下发失败还把子代理留着当成功。

**停止并升级人类**：要改内置 deny 名单的内容或语义、要让子代理拿回 `delegate`、要把 I6 从 fail-closed 改成"跳过校验"、要动工具名、要把能力面载体从创建后窗口换成别的（如 `agentPreset`）—— 这些都在改能力边界或平台契约的用法，必须由人决定。

## 测试与验证

判据、用例全表与未观测项在 [testing-guide.md](testing-guide.md)。
