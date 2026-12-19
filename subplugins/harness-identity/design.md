---
title: harness-identity 模块设计
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-15
---

# design.md — harness-identity（`adg-harness-identity` 去除系统提示词固定段插件）

设计与不变量。路由见 [AGENTS.md](AGENTS.md)，验证见 [testing-guide.md](testing-guide.md)。

## 1. 这个插件到底做什么（先说清边界，别夸大）

**做什么**：对每个 **`adg-ptc` preset 的 agent**（调度者与子代理都算），在**它自己的 scope** 上注册 **name 与平台那段逐字相同、正文为空字符串**的系统提示词 section，把平台在每个 agent 系统提示词里固定添加的这几段默认文本 **从渲染结果里去掉**：

| # | section 名 | 被去掉的默认文本 | 全局层注册者 |
|---|---|---|---|
| 1 | `harness:identity` | `You are an AI agent, powered by DeepSeek Harness.` | 平台 `SystemPrompt` 构造时（`includeHarnessIdentity`） |
| 2 | `harness:source` | `The runtime context names the … implementation checkout …` 一段 | `dsh-harness-dev-context` 插件 |
| 3 | `app:web-surface` | `You are interacting with the user through the … Web GUI …` 一段 | `dsh-harness-dev-context` 插件 |

**不做什么**（四条边界，写下来是为了不让下一个读者误读）：

- **三段固定段是"删除"，不是"替换"。** 这三段正文是空串，不是另一句话，渲染时整段被丢弃 —— 既不出现旧话，也不出现新话，也不留空行（见 3.3）。要给 Adg 会话加自定义开场白/提示，请另开一个自有 section 名的模块。（"删三段"与下面的"抹词"是两档能力，互不改写。）
- **另有一档独立的"抹词"（保留但改词，见 3.6）。** 设置键 `harnessIdentityWordScrub`（默认开）：对被**保留**的提示词文本里的品牌指纹词逐词替换（不是删段），并把 `harness:source` / `app:web-surface` 那对 **`systemPrompt.context()` 值行**（`Current … checkout: "<路径>"` / `Current … Web GUI URL: "<url>"`，另一套机制见 3.4）整条删掉 —— 真实安装路径 / URL / checkout 本身就是指纹。抹词**关**时这两行走原样（与旧行为一致）。
- **complete-persona 预设另走 sanitized shadow（见 3.7）。** `chat` / `minimal` 的 persona 段带 `complete:true`，平台在 waterfall 后按注册快照整条还原，普通抹词改不到它。本插件只在只读 `assemble` 探测到出厂锚点、且抹词开启时，按 agent scope 注册同名 `complete:true` 影子，正文为抹词后的原 persona。
- **预设可在 agent 创建后切换**：DSH 先以默认 preset 建 agent，随后发 `agent-preset/selected`（实测新会话 seq 0 agentPreset=adg-ptc，seq 3 才 selected chat）。覆盖不能只在 `agent/created` 判一次：必须同时监听 `agent-preset/selected`，并按事件后的 preset 重新判定 complete persona。
- **不改任何工具、不加任何能力。** 本插件不注册工具、不改写工具入参/结果，它只影响系统提示词里的几段。
- **不碰非 `adg-ptc` 的会话。** 按 preset 身份逐 agent 判定（拿不到就不覆盖，见 3.1）；别的 preset / 别的 profile 的 agent 一个字都不动。

## 2. 挂载点

`inject: ['systemPrompt']` + 全局层 `ctx.on('agent/created', handler)`，覆盖 section 注册挂到 `agent.ctx` 上。

- **为什么是 `agent/created`**：这是"这个 agent 刚存在、它的 scope 已定下来"的那一刻 —— preset 身份已可判定、section 还来得及在第一次组装之前注册。
- **为什么逐 agent 判定**：同一进程里不同 preset 的 agent 并存是常态，且系统提示词是**每个 agent 各自组装**的。所以"要不要覆盖"只能逐 agent 回答。
- **为什么挂在 agent 自己的 scope 上（而不是全局层）**：上面三段都已经在全局层注册（平台构造 + 内置插件），同层重名会直接抛错；而且只有 scoped 层才能"按 agent 覆盖"。注册在 `agent.ctx` 上，agent 注销时随 scope 自动拆除，本插件只负责拆 `agent/created` 监听器。
- **为什么落全局层（无 scope）的插件行 + 逐 agent 的 section**：插件行挂全局层才能收到所有 agent 的 `agent/created`；而真正生效的覆盖 section 逐 agent 注册到各自 scope。反过来把覆盖写进 `preset/agent.cordis.yml` 不行 —— preset 侧不挂 `system-prompt` 服务（host 拥有），且 preset composition 的 scoped section 会经 composeFrom 一并落到子代理，给不出"按 scope 逐个判定"。

## 3. 核心数据模型

### 3.1 判定（`shouldInjectFor(header, composedPresetId)`，在 [lib/section.mjs](lib/section.mjs)）

```
const presetId = composedPresetId ?? header?.agentPreset;
return presetId === 'adg-ptc';
```

- **composedPresetId 优先**：来自 `ctx.get('agentPresets')?.composedPreset?.(agent.ctx)`（组合后的实际 preset 身份）；取不到时退回 `agent.session.header.agentPreset`。
- **fail-closed**：两者都拿不到（`undefined`）⇒ 返回 `false`，不覆盖。
- 与 `subplugins/skill-inject/lib/section.mjs` 的 `shouldInjectFor` 同口径（同一 preset 身份判据，模块各自持一份，不互相 import）。

### 3.2 覆盖 section 的注入（`index.mjs` + `lib/section.mjs`）

`lib/section.mjs` 的 **`SECTION_TARGETS`** 是唯一书写点，逐项一个 `{name, order}`：

| name | order | 说明 |
|---|---|---|
| `'harness:identity'` | `-1000` | 平台 `SECTION_ORDERS.HARNESS_IDENTITY === -1e3` |
| `'harness:source'` | `10000` | 平台 `SECTION_ORDERS.HARNESS_SOURCE === 1e4` |
| `'app:web-surface'` | `10100` | 平台 `SECTION_ORDERS.WEB_SURFACE === 10100` |

`shadowSections(exempt)` 把每个目标（跳过 `exempt` 名单与 `COMPLETE_PROTECTED` 名单里的段）展开成 `{name, order, text: SHADOW_TEXT('')}`，每次返回一份全新数组与对象。`index.mjs` 在 `agent/created` 里对判为 `adg-ptc` 的 agent 先 `const exempt = readSectionExempt()` 现读豁免名单，再逐个 `agentCtx.systemPrompt.section(section)`：

- `name` 必须**逐字等于平台全局那一段的名字**才能覆盖；每个 agent 的 scope 内唯一。
- `order` 与平台对齐（段最终被丢弃，order 只要求有限数）。
- `text` 恒为空串（`SHADOW_TEXT`），渲染时被 `filter(text => text.length > 0)` 丢弃 ⇒ 无输出、无空行。
- 挂载层：每个 `adg-ptc` agent 自己的 `agent.ctx`。

### 3.3 为什么"注册同名空文本 section"等于"删除那一段"（平台机制，升级 dsh 后重核第 5 节）

三步，缺一不可（对三段通用）：

1. **平台把固定文本放进 global 层。** 身份段由 `SystemPrompt` 构造时 `this.section({ name:'harness:identity', order: -1000, text:'You are an AI agent, powered by DeepSeek Harness.' })` 注册；checkout 段（`harness:source`）与 Web GUI 段（`app:web-surface`）由 `dsh-harness-dev-context` 插件在自己的 `apply(ctx)` 里 `ctx.systemPrompt.section({…})` 注册。两者 `this.ctx`/`ctx` 都是 host 的全局 ctx，故都落进 **global 层**。
2. **scoped 同名项覆盖 global 同名项。** 我们在某 agent 的 ctx 上调用 `agentCtx.systemPrompt.section({name, text:''})` —— cordis 服务代理把 `this.ctx` 绑定到访问者（agent）的 scope，注册落进**该 agent 的 scoped 层**；组装时 `sectionByName = layers.merge(scope, …sections)` 先装 global（`new Map(global.entries())`）再按 `chainLayers(scope)` **逐层 `merged.set`**，同名以最近 scope 为准，于是全局那条被这条空文本顶掉。
3. **空文本段在渲染时被丢弃，不留空行。** `renderPrompt`：`sections.map(s => s.interpolate===false ? s.text : interpolate(s.text)).filter(text => text.length > 0).join('\n\n')` —— 空串被 filter 滤掉，既不产出文本也不产出分隔空行。

**这正是平台自己推荐的做法**：平台在全局层重名时抛出的报错文案就写着 —— `prompt section "<name>" is already registered (for a per-agent override, register through that agent's \`agent.ctx\` instead)`。本模块走的就是"per-agent override via agent.ctx"这条官方路径。

**两个边界情形（都不出错）**：

- 目标 profile 本就没启用某一段（例如 `includeHarnessIdentity:false` 时 global 层没有 `harness:identity`；或未装 `dsh-harness-dev-context` 时没有 `harness:source`/`app:web-surface`）：我们那条 scoped 空文本就成了"孤立空段"，同样被 `renderPrompt` 丢弃 —— 无副作用。
- 平台将来不再注册某段：同理，空段被丢弃，无副作用（但也就不再"删除"任何东西，因为本就没了）。

### 3.4 与本插件无关的同名 context（别混淆）

`dsh-harness-dev-context` 除 section 外，还以同名（`harness:source` / `app:web-surface`）注册了 **`systemPrompt.context()`**，渲染成 `Current … implementation checkout: "<路径>"` 与 `Current … Web GUI URL: "<url>"` 两行，进的是每步的"Current runtime context"快照、**不是 system prompt**。它们走 `assemble` 的 `contexts` 分支（`renderContextSnapshot`），与本插件的 section 覆盖互不影响。本插件对它们分两种情形：抹词**关**时一个字不动（旧行为）；抹词**开**时整条删掉（见 3.6）。

### 3.5 段级豁免与 complete 保护（设置键 `harnessIdentitySectionExempt`）

- **段级豁免**：`user-settings.mjs` 的 `readSectionExempt()` 每次 `agent/created` 现读设置文件的 `harnessIdentitySectionExempt`（与白名单同一份文件、同一种宽容读法）。值是「不过滤（豁免）」的段名数组；缺键 / 读不出 / 非数组 => `[]` ＝全部过滤（保持现状）。`shadowSections(exempt)` 跳过名单里的段 ⇒ 那些段保留（fail-open，不遮蔽）。插件升级后新增的段若不在名单里，默认仍被过滤。
- **complete 保护（安全红线）**：`complete:true` 的段一旦被同名**空段**遮蔽，scoped 同名整条替换（`dsh-scope` 的 `src/store.ts`：按 name 整条覆盖，值就是整个 section 对象）会把那条 section 连同它的 `complete` 标志一并丢掉，于是 `dsh-system-prompt` 的 `src/index.ts` 不再走「只呈现该 complete 段」的分支（`sections: [completeSection]` 那一支），而是早返回 `{...transformed}`＝其余所有非空段；系统提示词因此变成「其余段拼起来」，**并不是空串**（空串只在 complete 段自身 `text` 本为空时出现，如 persona `prefix=''`）。而 `assemble()` 的输出（`AssembledSection`）不带 `complete` 标志，运行时无法判定。故 `section.mjs` 用静态名单 `COMPLETE_PROTECTED`（当前为空，属未来防御）硬性排除：`shadowSections` 永不遮蔽名单里的段，无论设置怎么写。设置页对名单里的段显示「受保护·不可过滤」并禁用复选框，并对「无法运行时判定 complete」统一给出警告。**唯一例外**是 3.7 的 sanitized complete shadow：它保留 `complete:true` 与 `interpolate:false`，正文是抹词后的原 persona，绝不变空段。
- 生效方式不变：豁免名单在 `agent/created` 判定一次，**只对新建会话生效**，已在跑的旧会话不补挂。

### 3.6 抹词：保留但改词（设置键 `harnessIdentityWordScrub`，默认开）

本插件另有一档独立能力（`lib/brand-scrub.mjs`）：**不删段，而是把保留下来的提示词文本里的品牌指纹词逐词换成中性说法**。与"删三段"并存、互不改写：三段固定段仍是空串（I2 不变），抹词作用在**其它**保留文本与 context 上。

- **词表（单点常量 `SCRUB_RULES`，顺序即语义）**：E1–E4 精确串 → E5–E7 英文正则 → C1–C4 中文正则。出处：上游 `yexi-by/dsh-unrestricted@v0.2.19`（commit `6380eea`）`src/rules.js` 的 `sanitizeSectionBrandText`；本仓自持副本、不 import 上游（两包各自发布）。**顺序不能乱**：E1–E4 必须在 E7（`\bDSH\b`）前，否则 `The DSH file sandbox` 会被拆成 `The the host runtime …`；C1（整句）必须在 C2/C3 前，否则被碎片规则拆碎；C4 用 `(?<![A-Za-z0-9_-])…(?![A-Za-z0-9_-])` 边界护住 `deepseek-chat` / `DeepSeek-V3` 之类模型 id。
- **挂载点**：`agent/created` 判定为 adg-ptc 后，在 `agent.ctx` 上 `agentCtx.on('system-prompt/assemble', …)` 注册一个 **scoped** waterfall 监听器。该事件 `@mode waterfall`、scope-filtered（`scopeTarget`）：监听器只收到本 agent scope 的组装 ⇒ 与"删三段"同一条 fail-closed 白名单、同样逐 agent、随 scope 自动拆除。handler：`const original = await next()`（next 在 try 外）；`readWordScrub()` 为真则 `return scrubPresentation(original)`，否则原样返回；`scrubPresentation` 抛错则回退 `original`。
- **`scrubPresentation`（纯函数）对一次 `PromptPresentation` 做两件事**：
  - `sections`：逐条 `text = scrub(text)`，保留 order/name/complete/replacement/retire/interpolate 等一切其它字段（I12：complete 段**只可能被动词、绝不丢 complete 标志**；而平台在 waterfall 后会用注册时的 complete 快照把该段整条还原，所以普通抹词对 complete 段不会落地——见第 5 节；要改 complete persona 必须走 3.7 的 sanitized shadow）。
  - `contexts`：先整条删掉 `HOST_IDENTITY_CONTEXTS`（`harness:source` / `app:web-surface` 两条值行——真实安装路径、URL、checkout 记号本身就是指纹）。其余把 `text = scrub(text)`；**命中则改名加 `:sanitized`**（`SANITIZED_SUFFIX`）。
- **为什么 context 必须改名（关键坑）**：每步 `step()` 都会 `refreshContext(assembly)` 重新解析 contexts（`dsh-system-prompt` 的 `refreshContext`：对每条 `accepted`，`providers.get(accepted.name)` 命中就用 provider 的**原文**覆盖）。若只把 `sandbox:policy` 的 text 抹词、不改名，下一步它会被按原名 `sandbox:policy` 重新解析回带 "DSH" 的原文（brand 复现）；改名成 `sandbox:policy:sanitized` 后 `providers.get` 落空 ⇒ 保留已抹词的 accepted 值。sections 不受 refreshContext 影响（"Sections… retain the accepted assembly"，waterfall 不重跑），故不需要改名。**复核点（升级 dsh 时）**：这套改名只在「带品牌词的 context 非 `required:true`」时成立 —— 若平台把 `sandbox:policy` 改成 `required:true`，`refreshContext` 会对 required 未消费项按原名把 provider 原文补回来、brand 复现；升级后按第 5 节重核这条前提。
- **开关**：`readWordScrub()` 每次组装现读设置文件（默认开；缺键/读不出/非布尔都回落到开）。改开关对**下一次组装**即生效（不需要重启、也不需要新会话）——因为 handler 在每次 assemble 现读现判。
- **幂等与透传**：`scrub(scrub(x)) === scrub(x)`；非字符串 / 空串原样返回；不新增/不留空行（只替换既有文本里的子串）。
- **不做**：不改 `sandbox:policy` 等 context 里的**工作目录根路径**（那是模型判断可写范围所需的功能信息，且不在本档范围——本档只中和两条值行）；不抹模型 id；不碰工具名/入参/结果。

### 3.7 complete-persona shadow（chat / minimal）

平台在 `assemble()` 最后把 complete 段按注册快照还原，因此 3.6 的 waterfall 抹词对 `chat` / `minimal` 的 persona 段无效。本插件用另一条路径处理它：

- **识别**：`lib/complete-persona.mjs` 只登记两个出厂锚点：`chat` = `该助手为DeepSeek，由深度求索公司创造。`；`minimal` = `You are a helpful software engineer assistant.`。从只读 `ctx.systemPrompt.assemble({ scope: agent })` 探测 `deployment:persona-prefix`；`scope` 必须是 **agent scope key（agent 本身）**，不是 `agent.ctx`，否则只会拿到 global 默认 persona（实测 `You are a coding agent powered by the {{model}} model.`）。文本（可能是函数）必须以对应锚点开头；自定义子代理 persona 一律跳过。预设切换早期 assemble 可能仍返回旧 composition，探测不匹配时不得缓存失败，下一次组装必须重试。
- **安装**：抹词开启时才做。把探测到的原 persona 用同一个 `scrub()` 抹词；若确实产生变化，就在 agent 自己的 scope 注册同名 section：`{ name: 'deployment:persona-prefix', order: 0, complete: true, interpolate: false, text: sanitized }`。同名 scoped 覆盖会替换平台 original，而 `complete:true` 让平台继续只呈现这一段；空文本遮蔽仍被 R11 禁止。
- **开关与幂等**：`agentCtx -> undefined | null | { dispose } | { kind: 'transform', handle }` 的 WeakMap 记录探针状态；`undefined` 表示可探测，`null` 表示已探测但不装。每次 assemble 只在抹词开时触发一次 `ensure`，不会重复注册；抹词关时删除条目并递增 generation（挡住仍在飞的探针回写），同时卸载影子/清空 transform，恢复平台原 persona。重新开启会重新探测，因此同一会话关→开仍生效。探针失败、同 scope 重名、自定义 persona 都 fail-closed 不安装。
- **与 dsh-unrestricted 共存**：`agent/created` 与 waterfall 中的 `ensure` 都经 `setImmediate` 延后一拍，让同批 listener 先跑完；dsh-unrestricted 在异步探测前就挂出共享 provisional 句柄，因此即使本插件的 listener 先注册，也会在延期后看到句柄并让出所有权。若用户在本插件已装静态影子后才打开 dsh-unrestricted 的逐会话开关，本插件会在 `agent[Symbol.for('adg.complete-persona.owner')]` 留下 `release()`，让对端先释放静态影子再注册；waterfall 也会在看到新句柄时主动让出并改写 transform。若 `agent[Symbol.for('adg.complete-persona.transform')]` 存在，则把 `scrub` 写进它的 `setTextTransform`，**不注册第二处同名 section**；抹词关时写 `undefined`。只有确认无对端句柄时才走自建影子路径。抹词规则仍只在本插件实现一份。
- **不越界**：不 import `@deepseek-ai/*`，不注册工具，不改平台代码；只处理白名单内 `chat` / `minimal` 的 stock persona，不碰标准段的空文本遮蔽。
## 4. 不变量

| # | 不变量 | 载体 |
|---|---|---|
| I1 | 覆盖 section 的 `name` 逐字为 `harness:identity` / `harness:source` / `app:web-surface`（等于平台全局三段的名字） | S2 / C5 |
| I2 | 每段覆盖 section 的 `text` 都是空串；本插件不往这些 section 写任何非空文本 | S1 / S4 |
| I3 | `SECTION_TARGETS`（name/order 三元组）/ `DEFAULT_PRESETS`（出厂白名单，被设置键 `harnessIdentityPresets` 覆盖）/ `COMPLETE_PROTECTED` / `MAX_SEGMENT_*` / `SEGMENT_NAME` 只在 `lib/section.mjs` 一处 | C5 + [评] 读 `index.mjs` |
| I4 | 判定只对 `adg-ptc`，且 fail-closed（拿不到身份不覆盖） | G1–G5 |
| I5 | 覆盖 section 注册在 **agent 自己的 scope**（`agent.ctx`），绝不在全局层注册同名 | W1 / W3 + [评] 读 `index.mjs` |
| I6 | 非 `adg-ptc` 的 agent 一个 section 都不注册 | G2 / W2 / W4 |
| I7 | 监听器体整个 try/catch 包住：判据或注册失败不外抛，单个 agent 的失败不拖垮其它 agent | W5 / W6 / W7 |
| I8 | 本插件不注册任何工具，只有一个 `agent/created` 监听器 | C2 + [评] 读 `inject` / `apply` |
| I9 | 零第三方依赖；Node `>= 22`；不 import 任何 `@deepseek-ai/*` | C4；`package.json` 无 `dependencies` |
| I10 | 运行中的旧 agent 不补挂 —— section 只在 agent 创建那一刻注册一次 | [AGENTS.md](AGENTS.md) 的「生效方式」 |
| I11 | 插件名 / 行 id / 包名三者一致（`adg-harness-identity`） | C1 / C3 |
| I12 | `complete` 段绝不被**空文本**遮蔽：`shadowSections` 跳过 `COMPLETE_PROTECTED`（静态名单，当前为空）；段级豁免只能减少遮蔽、不能增加。唯一例外是 I15 的 sanitized complete shadow | S6 / W10 + [评] 读 `shadowSections` |
| I13 | 抹词（`scrubPresentation`）只对 adg-ptc agent 的 assemble 生效、受 `harnessIdentityWordScrub`（默认开）控制；不改写"三段固定段仍为空串"（I2）与 complete 保护（I12）；词表单点在 `lib/brand-scrub.mjs` 的 `SCRUB_RULES` | WS1–WS7 + [评] 读 `index.mjs` / `lib/brand-scrub.mjs` |
| I14 | context 抹词必须改名（`:sanitized`）以躲过 `refreshContext` 按名重解析；两条值行在抹词开时整条删除、关时原样 | WS7 + 真实 `renderContextSections` 模拟 |
| I15 | `chat`/`minimal` 的 stock complete persona 只能由 3.7 的 sanitized shadow 处理：保留 `complete:true` / `interpolate:false`，命中出厂锚点才装，抹词关即卸载；自定义 persona 不装 | CP1–CP3 / W11–W25 + [评] 读 `index.mjs` / `lib/complete-persona.mjs` |

## 5. 平台契约速查（升级 dsh 后重核这几条）

来自 `@deepseek-ai/dsh-system-prompt`、`@deepseek-ai/dsh-scope` 与 `@deepseek-ai/dsh-harness-dev-context`（本机解析见根 `AGENTS.md` 的「外部依赖与 ref 解析」）：

- **SECTION_ORDERS**：`HARNESS_IDENTITY: -1e3` / `HARNESS_SOURCE: 1e4` / `WEB_SURFACE: 10100`。
- **身份段的注册**：`SystemPrompt` 构造函数 当 `config.includeHarnessIdentity ?? true` 为真时 `this.section({ name:'harness:identity', order:-1000, text:'You are an AI agent, powered by DeepSeek Harness.' })`。
- **checkout / Web GUI 段的注册**：`dsh-harness-dev-context` 的 `apply` 里 `ctx.systemPrompt.section({ name: HARNESS_SOURCE('harness:source'), order: getSectionOrder('HARNESS_SOURCE'), interpolate:false, text: (context) => … })` 与 `{ name: WEB_SURFACE('app:web-surface'), order: getSectionOrder('WEB_SURFACE'), interpolate:false, text: (context) => … }`；同名另各有一条 `ctx.systemPrompt.context({…})`（见 3.4）。
- **section() 落进调用方 scope**：`section(section)` 只校验 `Number.isFinite(section.order)`，然后 `this.layers.effect(this.ctx, …)`。cordis 服务代理使 `this.ctx` 绑定到访问者 ctx（即 `agent.ctx`）的 scope ⇒ 落进该 agent 的 scoped 层。
- **scoped 覆盖 global**：`section()` 的文档 "A scoped section shadows a global section with the same name; duplicates within one layer … throw"。
- **重名报错文案点名了正确做法**：`PromptLayer` 的 `NamedEntries` 重复错误 写着 —— `prompt section "<name>" is already registered (for a per-agent override, register through that agent's \`agent.ctx\` instead)`。
- **merge 顺序（最近 scope 赢）**：`ScopedLayers.merge(scope, pick)` `new Map(pick(global).entries())` 后按 `chainLayers(scope)`（`scopeChainOf(scope).reverse()`）逐层 `merged.set`，同名以最近 scope 为准。
- **assemble 取 section 并解析函数文本**：`assemble(context)` `const sectionByName = this.layers.merge(scope, layer=>layer.sections)`，每段 `text: typeof section.text === "function" ? section.text(context) : section.text`，再 `sort(comparePromptSections)` 渲染。
- **空文本被丢弃**：`renderPrompt` `sections.map(s=>s.interpolate===false?s.text:interpolate(s.text)).filter(text=>text.length>0).join('\n\n')`。
- `ctx.systemPrompt.section({name, order, text})` —— `text` 是 `string | ((context) => string)`；本模块用空串常量。
- **`system-prompt/assemble` 是 presentation waterfall**：`@mode waterfall`，签名 `(assembly: PromptPresentation, context: AssembleContext, next) => Promise<PromptPresentation>`；`PromptPresentation = { sections: AssembledSection[], contexts: AssembledContext[], variables }`；scope-filtered（`scopeTarget(this, scope)`：注册在 `agent.ctx` 的 scoped 监听器只收到本 scope 的组装；`scopeTarget` 的过滤逻辑是「监听器 scope 标签等于、或被包含在组装 scope 链里」才触发）。
- **complete 段在 waterfall 后被还原**：`assemble()` 末尾 `if (completeSection !== undefined) presentation.sections = [completeSection]`（注册时快照）——middleware 对 complete 段的改写不落地、也不能增删它；要改 complete persona 必须在注册层用 sanitized complete shadow（3.7），且保留 `complete:true`。
- **`refreshContext(assembly)` 每步重解析 contexts**：`for (const accepted of assembly.contexts)`：`providers.get(accepted.name)` 命中则用 provider 原文覆盖、`undefined` 则保留 accepted —— 故 context 抹词必须改名（见 3.6）；`AssembledContext = { name, text, interpolate? }`；sections 不在此重解析。

## 6. 未观测项

- **未观测**：`agent/created` 触发时该 agent 的 scope 是否已经能挂 section 并在首次组装前生效（契约上 setup 完成先于 `agent/created`，与 `tool-parallel` 同形但未在本仓库实测）；量法：装好重启后在新 Adg 会话里读系统提示词，确认开头没有 `You are an AI agent…` 一行、且没有 checkout / Web GUI 那两段。
- **未观测**：子代理的系统提示词里那三段是否同样消失（子代理由 `delegate` 现建 scope，覆盖按 preset 身份逐 agent 判定）；量法：新 Adg 会话里派一个子代理，看它自己的系统提示词。
- **未观测**：平台是否会在同一 agent 上重复触发 `agent/created`（若重复触发，第二次 `section()` 会因同 scope 重名抛错，但被 try/catch 吞掉、第一次注册仍生效）；量法：查 dsh 日志里同一 agent 的 `agent/created` 次数，并确认那三段仍然消失。
- **未观测**：dsh 升级后三段的名字 / 是否仍由 global 层注册 / 是否仍按 `text.length>0` 过滤空段；量法：升级后跑本模块单测（S2/S3/C5 钉住名字与 order），并在真会话里确认三段仍消失。
- **未观测**：真实会话里抹词是否对保留段与 `sandbox:policy` 生效、两条 `harness:source`/`app:web-surface` 值行是否消失。量法：重启 dsh + 新建 Adg 会话，读系统提示词（section）与 runtime-context 快照（值行），确认不含 `DeepSeek` / `DSH` / `checkout` / `深度求索`。
- **未观测**：`chat` / `minimal` 的 sanitized complete shadow 在真实 DSH 会话里是否覆盖 waterfall 后的注册快照。量法：新会话里读系统提示词，确认 persona 已是中性说法、其它段未被拉回；关闭抹词后新会话恢复出厂 persona。
- **未观测**：`agent.ctx.on('system-prompt/assemble')` 的 scoped 监听器在真实 cordis 里是否只收到本 agent 的组装（`scopeTarget` 过滤）。量法：同一进程开一个非 adg-ptc 会话，确认其系统提示词里品牌词仍在（未被本插件抹）。