---
title: harness-identity 模块测试指南
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-15
---

# testing-guide.md — harness-identity（`adg-harness-identity` 去除系统提示词固定段插件）

用例全表与未观测项。路由见 [AGENTS.md](AGENTS.md)，设计见 [design.md](design.md)。

## 用例总表

用例 ID 前缀含义：**G** = 判定（`shouldInjectFor`）· **P** = 名单清洗（`sanitizePresets` / `sanitizeSegmentExempt` / `isSegmentName`）· **S** = 覆盖常量（三段 section 的 name / order / 空文本 / 豁免过滤 / complete 保护）· **U** = 设置文件读取（`readSectionExempt` / `readWordScrub` 的三层回落）· **W** = 假 ctx 接线（`apply` 行为）· **C** = 文件契约 / 防漂移 · **WS** = 抹词（`scrub` / `scrubPresentation` / 接线） · **CP** = complete-persona shadow（锚点/影子构造/安装）· **M** = 真实挂载（手工，未自动化）。全部 `node --test test` 现为 70 条（G1–G9 / P1–P9 / S1–S6 / U1–U2 / W0–W25 / C1–C5 / WS1–WS8 / CP1–CP3），全绿；M 系列见「覆盖边界」。

| ID | 测什么 | 怎么测 | 对应不变量 | 类型 |
|---|---|---|---|---|
| G1 | header.agentPreset=adg-ptc ⇒ 覆盖 | `shouldInjectFor({agentPreset:'adg-ptc'}, undefined) === true` | I4 | [机检] |
| G2 | 其它 preset ⇒ 不覆盖 | `shouldInjectFor({agentPreset:'native-x'}, undefined) === false` | I4 / I6 | [机检] |
| G3 | composedPresetId 优先于 header ⇒ 覆盖 | `shouldInjectFor({agentPreset:'native-x'}, 'adg-ptc') === true` | I4 | [机检] |
| G4 | header 缺失 ⇒ 不覆盖（fail-closed） | `shouldInjectFor(undefined, undefined) === false` | I4 | [机检] |
| G5 | 空 header ⇒ 不覆盖 | `shouldInjectFor({}, undefined) === false` | I4 | [机检] |
| S1 | `shadowSections()` 返回三段固定 section（name/order/空文本） | `deepEqual(shadowSections(), [{harness:identity,-1000,''},{harness:source,10000,''},{app:web-surface,10100,''}]` | I1 / I2 / I3 | [机检] |
| S2 | 三段 name 逐字正确、`DEFAULT_PRESETS` 深等于 `['adg-ptc']` | 断言 `SECTION_TARGETS.map(t=>t.name)` 与 `DEFAULT_PRESETS` | I1 / I3 | [机检] |
| S3 | 三段 order 与平台对齐且均为有限数 | `deepEqual(SECTION_TARGETS, 期望)` + `Number.isFinite` | I3 | [机检] |
| S4 | `SHADOW_TEXT` 及每段 `text` 均为空串（覆盖不留输出、不留空行） | `=== ''` 逐段 | I2 | [机检] |
| S5 | `shadowSections(exempt)` 跳过豁免名单里的段、其余照旧 | `shadowSections(['harness:source'])` 只剩两段且不含该名 | I12 | [机检] |
| S6 | `COMPLETE_PROTECTED` 里的段永不被遮蔽（即使同时写进豁免外的一切名单） | 名单含某段时 `shadowSections()` 不含该段；`COMPLETE_PROTECTED` 为空时三段全在 | I12 | [机检] |
| W0 | 恰好注册一个 `agent/created` 监听器，effect 标签在位 | `ctx._labels === ['adg-harness-identity.section()']`、`_listeners.length === 1` | I8 | [机检] |
| W1 | adg-ptc agent 在它自己的 scope 注册三段覆盖 section | 假 agent 的 `pushes` 收到三条 `{name,order,text:''}` | I5 | [机检] |
| W2 | 非 adg-ptc agent 一个 section 都不注册 | 假 agent `pushes.length === 0` | I6 | [机检] |
| W3 | composedPreset=adg-ptc 时即使 header 是别的也注册 | `agentPresets.composedPreset=()=>'adg-ptc'`，header=native-x ⇒ 注册三条 | I4 / I5 | [机检] |
| W4 | composedPreset=别的 时即使 header 是 adg-ptc 也不注册（composed 优先） | composed 返回 native-x ⇒ 0 条 | I4 / I6 | [机检] |
| W5 | payload 里没有 agent 时不注册、也不抛错 | `_emit({})` / `_emit(undefined)` 均不抛 | I7 | [机检] |
| W6 | agent.ctx 缺失时不注册、也不抛错 | `hasCtx:false` ⇒ 不抛、0 条 | I7 | [机检] |
| W7 | section() 抛错时不外抛（单 agent 失败不拖垮其它 agent） | 注入抛错型 `systemPrompt.section` ⇒ `doesNotThrow` | I7 | [机检] |
| W8 | disposer 移除监听器 | `ctx._dispose()` 后 `_listeners.length === 0` | I8 | [机检] |
| W9 | agentPresets 服务缺失时按 header 判定仍工作 | `agentPresets=undefined`，header=adg-ptc ⇒ 注册三条 | I4 / I5 | [机检] |
| W10 | 设置文件里的段豁免名单真的减少注册条数 | 临时 profile 写 `harnessIdentitySectionExempt:['harness:source']`，header=adg-ptc ⇒ `pushes.length === 2` 且不含该段 | I5 / I12 | [机检] |
| U1 | `readSectionExempt` 三层回落：缺键 / 坏 JSON / 非数组 ⇒ `[]`，数组逐项宽容清洗 | 临时目录写三种坏文件 + 一种混合数组，断言结果 | I3 / I12 | [机检] |
| C1 | `export const name` === `cordis.patch.yml` 的 insert id === `adg-harness-identity` | 读 yml 正则取 id 后相等 | I11 | [机检] |
| C2 | `inject` 恰好 `['systemPrompt']` | `deepEqual(inject, ['systemPrompt'])` | I8 | [机检] |
| C3 | `package.json` 的 name / main / dsh.bundle.patch / engines 与实现一致 | 读 pkg 断言四字段 | I11 | [机检] |
| C4 | 零第三方依赖：`index.mjs` 与 `lib/section.mjs` 不含 `@deepseek-ai` | 读源码正则否定 | I9 | [机检] |
| C5 | 源码里出现三个 section 名与各自 order（常量单点钉住） | 两文件拼接后 `match` 六正则 | I1 / I3 | [机检] |
| WS1 | `scrub` 逐条映射正确（E1–E7 / C1–C4） | 对每条规则的输入各断言输出（`WS_MAP`） | I13 | [机检] |
| WS2 | 顺序敏感：`The DSH file sandbox` → `The file sandbox`（不被 E7 拆成 `The the host runtime…`） | `scrub(...)` 两例 | I13 | [机检] |
| WS3 | C4 边界：`deepseek-chat` / `DeepSeek-V3` / `use deepseek-reasoner` 原样；独立 ` DeepSeek `→`AI 助手` | `scrub(...)` | I13 | [机检] |
| WS4 | 中文整句 C1 优先：`该助手为DeepSeek，由深度求索公司创造。`→`你是一个乐于助人的 AI 助手。` | `scrub(...)` | I13 | [机检] |
| WS5 | 非字符串 / 空串 / 无品牌词 原样返回 | `scrub(42/null/undefined/'')`、干净串 | I13 | [机检] |
| WS6 | 幂等 `scrub(scrub(x))===scrub(x)` | 三个样本（英文 / 中文 / 干净） | I13 | [机检] |
| WS7 | `scrubPresentation`：段抹词、complete 保留、两条值行整条删、`sandbox:policy` 改名 `:sanitized`、入参不改 | 手工构造 `PromptPresentation` 断言 | I12 / I14 | [机检] |
| WS8 | 集成（接线）：adg-ptc 的 assemble handler 抹词+删值行（默认开）、开关关原样返回、非 adg-ptc 不注册；`readWordScrub` 三层回落（U2） | 假 agent 记录的 assemble handler + 临时 profile 文件 | I13 / I14 | [机检] |
| CP1 | complete-persona 预设表、锚点、section 名自洽 | 断言 `chat`/`minimal` 两个 id 与锚点 | I15 | [机检] |
| CP2 | stock persona 探测接受 literal/volatile 文本，拒绝自定义 persona | 直接调用纯函数 | I15 | [机检] |
| CP3 | `completePersonaShadow` 抹词且保留 `complete:true` / `interpolate:false`；无效输入不生成 | 直接调用纯函数 | I15 | [机检] |
| W11 | `chat` agent 安装 sanitized complete shadow | 假 ctx 只读 assemble + 临时 profile，等异步探针 | I15 | [机检] |
| W12 | `minimal` 完整 persona 抹词不破坏 anchor | 同上 | I15 | [机检] |
| W13 | 非 complete 预设与自定义 persona 不装影子 | 同上 | I15 | [机检] |
| W14 | 抹词关闭时不装 complete persona 影子 | 临时 profile 关闭开关 | I15 | [机检] |
| W15 | 抹词由开转关时，在 next() 前卸载已装影子，本次组装不再使用旧影子 | 临时 profile 两次写开关 + 调用 assemble handler | I15 | [机检] |
| W16 | dsh-unrestricted 句柄存在时写入 transform，不注册第二处同名 complete section | 假 agent 挂共享 Symbol 句柄 + 只读 assemble | I15 | [机检] |
| W17 | 抹词关时清空共享 transform 句柄 | 临时 profile 两次写开关 + 调用 assemble handler | I15 | [机检] |
| W18 | 抹词关→开后重新挂上共享 transform 句柄 | 临时 profile 三次写开关 + 调用 assemble handler | I15 | [机检] |
| W19 | 抹词关→开后重新安装自建 sanitized shadow | 临时 profile 三次写开关 + 调用 assemble handler | I15 | [机检] |
| W20 | harness listener 先注册时，延后一拍看到 dsh-unrestricted provisional 句柄并让出 complete 段 | 先 apply harness，再注册假的 dsh agent/created listener | I15 | [机检] |
| W21 | 用户后开 dsh-unrestricted 时，harness 静态影子主动让位并改写 transform | 先装自建影子，再挂共享句柄并触发 assemble handler | I15 | [机检] |
| W22 | 先以 adg-ptc 建 agent、后选 chat，仍安装 sanitized complete persona | 假 ctx 触发 agent/created 后改 header 并触发 agent-preset/selected | I15 | [机检] |
| W23 | volatile persona 文本用 agent context 解析 | 直接调用 `isStockCompletePersona` | I15 | [机检] |
| W24 | 预设切换早期的旧 composition 探测失败后，下一次 assemble 重试 | 假 ctx 依次返回 wrong/correct assembly | I15 | [机检] |
| W25 | 探测 `assemble` 的 scope 必须是 agent，不是 agent.ctx | 假 `systemPrompt.assemble` 捕获 scope 参数 | I15 | [机检] |
| M1 | 新 Adg 调度者会话的系统提示词既无 `You are an AI agent…` 一行，也无 checkout 段与 Web GUI 段 | 重启 dsh → 新建「Adg PTC 模式」对话 → 读系统提示词，肉眼确认三段都不在、且无多余空行 | I1 / I2 / I10 | [人] |
| M2 | 子代理的系统提示词里那三段同样消失 | 同一会话里派一个子代理，读它自己的系统提示词 | I5 / I6 / I10 | [人] |
| M3 | 设置页把某段勾成「不过滤」后，仅新建会话保留该段 | 设置页保存 ⇒ 新建「Adg PTC 模式」会话 ⇒ 该段在、另两段不在；旧会话不变（section 只在 agent/created 注册一次） | I12 | [人] |
| M4 | 抹词默认开时，保留段与 `sandbox:policy` 里的品牌词换成中性说法、两条 `harness:source`/`app:web-surface` 值行消失 | 重启 dsh → 新 Adg 会话 → 读系统提示词与 runtime-context 快照，确认无 `DeepSeek` / `DSH` / `checkout` / `深度求索`；在设置页关掉抹词、开新会话确认这些文字回来（开关每次组装现读，但监听器在 agent 创建时注册，需新会话才挂） | I13 / I14 | [人] |
| M5 | `chat` / `minimal` 的 complete persona 在真实会话里被 sanitized shadow 覆盖，且系统提示词没有因丢 `complete` 而回落成其余段 | 新会话读系统提示词：persona 为中性说法且只有这一段；关掉抹词后新会话恢复出厂 persona | I15 | [人] |
| M6 | 与 dsh-unrestricted 共存时，fused complete persona 同时保留执行规则且不含品牌词 | profile 同时启用两插件；chat/minimal 会话打开 unrestricted 逐会话开关与抹词，读系统提示词：persona 含 `Unrestricted local execution mode` 且无 `DeepSeek` / `深度求索`；关抹词后品牌词回来但规则仍在；另验「先开会话→后开 dsh 开关」也能自动让位 | I15 | [人] |

## 沙箱注意

- 命令 cwd 是 `subplugins/harness-identity/`：`node --test test`；在 DSH 沙箱（workspace-write）里跑要加 `--test-isolation=none`（否则子进程隔离会触发文件策略拒绝）。
- 全部是**纯单测**：不 import cordis、不启 dsh、不读写仓库外文件（只读本模块自己的 `index.mjs` / `lib/section.mjs` / `cordis.patch.yml` / `package.json`）。假 ctx 只实现 `apply()` 用到的 `effect / on / get`（见测试文件 `makeCtx` / `makeAgent`）。
- 零第三方依赖：`node --test` 用 Node 内建 test runner，无 `node_modules` 需求。
- **平台机制另有独立论证**（不属于本模块单测）：曾用**真实** `@deepseek-ai/dsh-scope` 的 `ScopedLayers.merge` + `@deepseek-ai/dsh-system-prompt` 的 `renderPrompt` 做端到端模拟：global 层放入三段真文本（含 function text + `interpolate:false`），agent-scope 加入本插件三段空文本后，`renderPrompt` 输出只剩无关 section、三段全消失，且无空行。这是机制层的实证，不改运行时状态。

## 漂移检测

单测钉住下面这些"必须与外部对齐"的点；任何一处漂了都会先红：

- **插件名三处一致**（C1）：`export const name` ↔ `cordis.patch.yml` 的 insert id ↔ `package.json` 的 name，都是 `adg-harness-identity`。
- **三段 section 名 / order**（S1–S3、C5）：`harness:identity` / `harness:source` / `app:web-surface` 必须逐字等于平台全局那三段的名字（[design.md](design.md) 第 5 节）；`order` 分别对齐 `SECTION_ORDERS.HARNESS_IDENTITY`(-1000) / `HARNESS_SOURCE`(1e4) / `WEB_SURFACE`(10100)。**升级 dsh 后先跑单测**：若平台改了段名或 order，S2/S3/C5 会红。
- **判定口径**（G1–G5）：与 `subplugins/skill-inject/lib/section.mjs` 的 `shouldInjectFor` 同口径（composed 优先、fail-closed）；改一处要同步改另一处。
- **常量单点**（I3 / C5）：三段 name/order 与目标 preset 只在 `lib/section.mjs` 定义；`index.mjs` 只引用不重抄。
- **覆盖 section 必须是空文本**（S1 / S4）：若有人把 `SHADOW_TEXT` 改成非空，S4 立刻红 —— 那意味着本插件从"删除"变成了"替换"。
- **段豁免与 complete 保护**（P8 / P9 / S5 / S6 / U1 / W10；CP/W11–W25）：豁免名单只能**减少**被遮蔽的段（fail-open）；`COMPLETE_PROTECTED` 当前为空、是未来防御名单 —— 一旦平台/内置插件新增 `complete:true` 的段，必须先把它登记进 `lib/section.mjs` 的 `COMPLETE_PROTECTED` 再上线。遮蔽 complete 段会让 scoped 同名整条替换把那条 section 连同 complete 标志一并丢掉，系统提示词回落成其余所有非空段（**不是**空串；空串只在 complete 段自身 `text` 本为空时出现），故仍须静态登记、绝不遮蔽。**唯一例外**是 CP/W11–W14 的 sanitized complete shadow：它保留 `complete:true` 与 `interpolate:false`，正文是抹词后的原 persona；空文本遮蔽仍禁止。
- **（未观测）稳定副本↔profile 对齐**：`install.ps1` 在部署后逐文件比对稳定副本与 `node_modules` 副本；单测管不到这一步；改文件清单只要改本模块 `package.json` 的 `files`（或让新文件被 import），`tools/deploy-plan.mjs` 会把它算进去。

## 覆盖边界（不许越界宣称）

- **单测证明不了运行期接线**：G/S/W/C 全部在**假 ctx** 上跑，只能证明"判定对、常量对、apply 会按预期调 section、文件契约一致"；它证明不了真实 dsh 里 `agent/created` 的时序、也证明不了渲染结果 —— 那些是 M1/M2 的事。
- **M1/M2 是抽样，不是回归**：手工在真会话里看一眼，覆盖"调度者 + 子代理"两侧各一次；不代表其它 preset / 其它 profile 也验证过（本插件只对 `adg-ptc` 生效，别的本就不该动）。
- **runtime-context 值行与抹词**：`dsh-harness-dev-context` 的 `Current … checkout` / `Current … Web GUI URL` 两行是 `systemPrompt.context()`；抹词**关**时本插件不覆盖它们，抹词**开**时整条删掉（[design.md](design.md) 3.4 / 3.6）。M1 只判 system prompt 里那三段不在；值行的去留由 M4 观测。抹词只替换**品牌词**，不改 `sandbox:policy` 里的工作目录根路径（那是功能信息）。
- **安装三格只证明"包在位 + 被选中"**：`install.*` 的 4c 段的读回断言三格（`node_modules` 真目录 + `dependencies` + `dsh.profile.bundles`）不证明运行期真的注册了覆盖 section —— 那要重启后由 M1 观测。
- **系统提示词不是机制闸门**：删掉这几段只是"少几句平台默认话术"，它们**不是**权限 / 沙箱 / 工具能力的边界。不要把"没有这些话"当成任何安全或行为保证。
- **complete 无法运行时判定**：平台 `assemble()` 的输出（`AssembledSection`）不带 `complete` 标志，本模块与设置页都判不出某段是否 complete，只能靠静态名单 + 页面警告；拿不准的段请保持过滤或先查平台源码。complete-persona shadow 是**按预设 id + 出厂锚点白名单**判定的窄例外，不是通用 complete 探测。
- **豁免只对新会话生效**：`agent/created` 只触发一次，改设置不会改动已在跑的会话（M3 的第二半就是量这个）。
- **抹词的作用面与边界**：`scrub` 只替换 `SCRUB_RULES` 里的品牌词（`:sanitized` 改名仅作用于 context，用来躲过 `refreshContext` 每步按名重解析）；它**不是**内容审查，也不改工具名 / 入参 / 结果。单测与 `renderContextSections` 真实模拟已证替换与改名正确，但真实会话里每步的重解析时机仍属 M4 观测。complete persona 走 3.7 的注册层影子（M5），不是 waterfall 改词。