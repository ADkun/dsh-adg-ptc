# AGENTS.md — harness-identity（`adg-harness-identity` 去除系统提示词固定段插件）

本模块 = 一个 dsh 插件包 **`adg-harness-identity`**：**不注册任何工具**，在全局层监听 `agent/created`，对每个 **`adg-ptc` preset 的 agent**（调度者与子代理都算）在**它自己的 scope** 上注册**三段**与平台全局同名的空文本系统提示词 section（`harness:identity` / `harness:source` / `app:web-surface`），覆盖掉平台固定添加的三段默认文本（开头 `You are an AI agent, powered by DeepSeek Harness.` 一行、checkout 说明一段、Web GUI 说明一段）。另有一档独立的「抹词」（设置键 `harnessIdentityWordScrub`，默认开）：把保留下来的提示词文本里的品牌指纹词逐词换成中性说法，并把 `harness:source` / `app:web-surface` 两条 path/URL 值行整条删掉（`lib/brand-scrub.mjs`，见 design.md 3.6）。设计与不变量见 [design.md](design.md)，验证见 [testing-guide.md](testing-guide.md)。

**它解决的问题**：DSH 默认在每个 agent 的系统提示词里固定加几段平台默认话术 —— 开头一行 `You are an AI agent, powered by DeepSeek Harness.`，以及 `dsh-harness-dev-context` 插件注册的 checkout 说明段（`harness:source`）与 Web GUI 说明段（`app:web-surface`）。本仓库要把这**三段**都**完全去掉**（不是替换成别的话，是让它们不存在、也不留空行）。用一个第一方插件做，而不是改 profile 配置。注意：那两段同名还各有一条 runtime-context 的“当前值行”（`Current … checkout` / `Current … Web GUI URL`），那是另一套机制，本插件在抹词**关**时一个字不动、抹词**开**时整条删掉（见 design.md 3.4 / 3.6）。此外，凡保留下来的文本里带品牌指纹词（如 `sandbox:policy` 里的 `Current DSH file policy`），抹词开启时都会换成中性说法。

**为什么本模块有独立文档**（三样信号都在）：有独立命令（`cd subplugins/harness-identity && node --test test`）；有模块特有红线（覆盖必须靠"同名 section + 空文本"，section 名必须逐字对齐平台）；有跨模块路由（`install.ps1` 部署它）。

三个名字**不同名也不同物**，别串：

| 名字 | 值 | 用在哪 |
|---|---|---|
| 包名 | `adg-harness-identity` | profile 的 `dependencies` 与 `dsh.profile.bundles`、`subplugins/harness-identity/cordis.patch.yml` 的 `name:`、`package.json` 的 `name` |
| 行 id（= 插件模块的 `export const name`） | `adg-harness-identity` | `subplugins/harness-identity/cordis.patch.yml` 的 `id:` |
| section 名（三个） | `harness:identity` / `harness:source` / `app:web-surface` | 注册到 agent scope 上的那三段（每段**必须逐字等于平台全局同名那段**才能覆盖；**不是**工具名） |
| 工具名 | **无**（本插件不注册工具） | 不进 preset 的任何 `allow`，也不进 `delegate` 的 `tools` |

## 命令

下列命令的 cwd 都是仓库的 `subplugins/harness-identity/` 目录：

```sh
node --test test                        # 单元测试：判定 + 覆盖常量 + 假 ctx 接线 + 文件契约，零依赖、零副作用
node --test --test-isolation=none test  # DSH 沙箱（workspace-write）里必须加这个 flag
```

零第三方依赖：只用 Node 内建能力与本仓库内文件（`index.mjs` / `lib/section.mjs` / `lib/user-settings.mjs` / `lib/brand-scrub.mjs`）。没有构建步骤 —— `main` 直接指 `./index.mjs`。**没有 `node_modules` 依赖**：本模块不 import 任何 `@deepseek-ai/*` 包（平台契约按 [design.md](design.md) 第 5 节抄录的 section 名 / order / 过滤口径写死判据）。

## 红线

每条一行结论 + 就地理由 + 来源与载体（`[机检]` 给命令与期望判据，`[评]` 给评审判据）。**违反即返工。**

- **R1 覆盖只能靠"同名 section + 空文本"，禁止改用配置 `includeHarnessIdentity:false` 或注册工具。** 理由：用户明确要求以一个插件完成；且本模块要让**只读本仓库的人**也能看出这一行是怎么被去掉的。来源：design.md 第 3 节。载体：[评] 读 `index.mjs`（只有一个 `agent/created` 监听器与一处 `section()`）。
- **R2 三段 section 名必须逐字 `harness:identity` / `harness:source` / `app:web-surface`，一个字都不能改。** 理由：覆盖的机制是"scoped 同名项覆盖 global 同名项"，名字不相等就不覆盖，那一段还在（且静默失效）。这三段分别由平台构造（`harness:identity`）与 `dsh-harness-dev-context` 插件（另两段）注册在 global 层。来源：design.md 第 3.3 / 第 5 节。载体：[机检] S2 / C5。
- **R3 判定只对 `adg-ptc`，且拿不到身份时一律不覆盖（fail-closed）。** 理由：不属于本 preset 的会话不该被本仓库的插件改动；判据拿不到时宁可不动。来源：design.md 第 3.1 节。载体：[机检] G1–G5。
- **R4 注册必须落在 agent 自己的 scope（`agent.ctx`），禁止在全局层注册同名 section。** 理由：全局层已有一条 `harness:identity`（平台构造时注册），同层重名注册会**直接抛错**、拖垮整个 profile 的插件加载；只有逐 agent 的 scoped 层才能覆盖且不撞名。来源：design.md 第 2 / 第 5 节（平台自己的报错文案也明说"per-agent override 请走 agent.ctx"）。载体：[机检] W1 / W3；[评] 读 `index.mjs` 用的是 `agentCtx.systemPrompt.section`。
- **R5 禁止把本插件行写进 `preset/agent.cordis.yml`。** 理由：preset 侧并不挂载 `dsh-system-prompt`（`systemPrompt` 服务是 host 拥有的）；且 preset composition 里的 scoped section 会经 composeFrom 一并落到子代理，那种形状给不出"逐 agent 按 preset 身份判定"。来源：design.md 第 2 节。载体：`subplugins/harness-identity/cordis.patch.yml` 顶注；`node tools/check-preset.mjs`（preset 里没有它就是对的）。
- **R6 这三段覆盖 section 的正文必须都是空串（`SHADOW_TEXT`），禁止往里塞任何非空文本。** 理由：本插件的语义是"删除固定段"；一旦写了非空文本，就变成"用新话术替换旧的"，那是另一个需求。要加提示词请另开一个自有 section 名，别复用这三个名字。来源：design.md 的 I2。载体：[机检] S1 / S4。
- **R7 禁止只装包、不写 `dsh.profile.bundles`（或反过来）。** 理由：bundle 装载只遍历该列表；只写列表而包装不上会让这个 profile 启动报错。来源：与 `subplugins/notify/AGENTS.md` 的 R7 同源。载体：[机检] `install.*` 的 4c 段的读回断言三格（`node_modules` 里是真目录 + `dependencies` + `dsh.profile.bundles`）。
- **R8 禁止写死本机绝对路径。** 理由：本模块落点由安装脚本按环境变量解析，源码里出现盘符路径就换了机器跑不了。来源：根 `AGENTS.md` 的同类红线。载体：[评] 读 `index.mjs` 与 `lib/section.mjs`。
- **R9 三段 section 的 name / order（`SECTION_TARGETS`）与出厂白名单 `DEFAULT_PRESETS` 只在 `lib/section.mjs` 一处**（`COMPLETE_PROTECTED` / `MAX_SEGMENT_*` / `SEGMENT_NAME` 同样只在这一处；实际生效白名单由 `harnessIdentityPresets` 给出、段豁免由 `harnessIdentitySectionExempt` 给出，缺省分别回落到出厂白名单与空数组）。理由：另抄一份就是漂移源，改一处漏一处会静默失效。来源：design.md 的 I3。载体：[机检] C5（源码里三个 section 名与 `-1000` / `10000` / `10100` 只从 lib 来）。
- **R10 禁止为了装 / 换插件去杀或重启正在跑的 dsh。** 理由：宿主进程就是用户正在用的会话；宿主占着 `node_modules` 时 `pnpm` 报 `os error 32` 是**预期**。载体：[评] 按「生效方式」如实报告"需重启"，不擅自杀进程。
- **R11 `complete:true` 的段绝不允许被空文本遮蔽；`COMPLETE_PROTECTED` 静态名单必须生效，`shadowSections` 永不解蔽名单里的段。** 理由：遮蔽 complete 段时 scoped 同名整条替换（`dsh-scope` 的 `src/store.ts`）会把那条 section 连同 `complete` 标志一并丢掉，于是 `dsh-system-prompt` 的 `src/index.ts` 不再走「只呈现该 complete 段」的分支，而是早返回其余所有非空段——系统提示词变成「其余段拼起来」，**并非空串**（空串只在 complete 段自身 `text` 本为空时出现，如 persona `prefix=''`）；而 `assemble()` 输出不带 complete 标志、运行时无法判定，只能静态登记 + 页面标注。唯一例外是 R14 的 sanitized complete shadow：它保留 `complete:true` / `interpolate:false`、正文为抹词后的原 persona，绝不变空段。段级豁免（`harnessIdentitySectionExempt`）只能减少被遮蔽的段（fail-open），不能增加。来源：design.md 的 3.5 / 3.7 / I12 / I15。载体：[机检] S5 / S6 / W10 / W11–W15；[评] 读 `section.mjs` / `index.mjs`。
- **R12 「删三段」与「抹词」是两档能力，互不改写：抹词（独立 scoped `system-prompt/assemble` waterfall 监听器，`lib/brand-scrub.mjs`）只改**其它**保留文本与 context，绝不能把三段固定段写回非空（I2 铁律不变）。context 抹词必须改名加 `:sanitized` 以躲过 `refreshContext` 按名重解析；`harness:source`/`app:web-surface` 两条值行只在抹词开时整条删、关时原样。** 理由：只改 text 不改名会被 `refreshContext` 每步按原名把带品牌的原文覆盖回来（brand 复现）；把三段写非空则从「删除」变成「替换」，破坏本插件语义。来源：design.md 的 3.6 / I2 / I13 / I14。载体：[机检] WS1–WS8；[评] 读 `index.mjs` / `lib/brand-scrub.mjs`。
- **R13 上游原仓库出现指纹/品牌去标识相关更新时，必须先询问用户是否重实现到 harness-identity，禁止自动合入或自动排除。** 理由：用户 2026-12-19 明确要求这类更新先问；自动决策会把功能放错仓库或漏掉用户想要的更新。载体：[评] 每次上游发版评估时先报告指纹项并等待用户确认。
- **R14 complete-persona 去指纹只处理白名单内 `chat` / `minimal` 的 stock persona，且必须保留 `complete:true` / `interpolate:false`；抹词关时必须卸载，自定义 persona 不得安装。** 理由：平台在 waterfall 后用注册快照还原 complete 段，普通抹词到不了它；但同名空段遮蔽会让系统提示词回落成其余段，属更严重故障。若 dsh-unrestricted 已占用同 scope 的 complete shadow，必须先经 setImmediate 延后一拍仲裁，再走共享 `Symbol.for('adg.complete-persona.transform')` 句柄写入 `scrub`，禁止注册第二处同名 section；只有延期后仍无对端句柄时才自建 sanitized shadow；自建时在 `Symbol.for('adg.complete-persona.owner')` 留 `release()`，后开 dsh 开关时对端先让它让位再注册。抹词规则仍只在本插件实现一份。来源：design.md 的 3.7 / I15。探测 `assemble` 的 scope 必须是 agent，不是 agent.ctx；预设切换早期旧 composition 探测失败不得缓存，下一次 assemble 必须重试。必须同时监听 agent-preset/selected：DSH 新会话先以默认 preset 建 agent，再切换 chat，只在 agent/created 判一次会漏掉 complete persona。载体：[机检] CP1–CP3 / W11–W25 / C4；[评] 读 `index.mjs` / `lib/complete-persona.mjs`。

## 跨模块路由

| 你要做什么 | 先读 | 再读 |
|---|---|---|
| 改判定口径 / section 名 / order | [design.md](design.md) 的「核心数据模型」 | [testing-guide.md](testing-guide.md) 的「用例总表」 |
| 想给开头再加/改一段话（不是删除） | 本文件 R6 | 另开一个新 section 名的模块；不要改这三个名字（`harness:identity` / `harness:source` / `app:web-surface`） |
| 改抹词词表 / 开关 / context 处理 | [design.md](design.md) 的 3.6 | `lib/brand-scrub.mjs` 的 `SCRUB_RULES`（词表单点）；开关键 `harnessIdentityWordScrub`；改词表要同步重跑 WS1 逐条映射用例 |
| 改 complete-persona 影子 / 锚点 / 安装条件 | [design.md](design.md) 的 3.7 / I15 | `lib/complete-persona.mjs` 与 [testing-guide.md](testing-guide.md) 的 CP1–CP3 / W11–W25 |
| 改装载形状 | `install.*` 的 2b / 4c 段 | （同一种装法：稳定副本 + `dsh plugin add` + 读回断言三格） |

**`lib/settings-file.mjs` 是 vendored 副本**（作者版 `tools/vendored/settings-file.mjs`，六个包逐字相同，`node tools/vendored.mjs --check` 判等）：改它要改作者版再 `node tools/vendored.mjs --write`。本模块自己的业务读取在 `lib/user-settings.mjs`，其中一处**刻意分叉**：`readWordScrub` 只认真布尔 —— `'false'` 字符串算「读不出」→ 回落 `true`（抹词默认开，读不出就开是 fail-safe）。

## 文档（真相与判据）

本模块三份文档：`subplugins/harness-identity/AGENTS.md`（本文件，路由）→ [design.md](design.md)（设计、不变量）→ [testing-guide.md](testing-guide.md)（用例全表与未观测项）。三份都进 git、改了就原地更新，不建「最新稿」；过程件住 `.gitignore` 排除的 `docs-work/`，交付前清空。**文件在哪、各文件讲什么由 `dk` 代码索引覆盖（`.dk/map.txt` 每个文件一张卡），本模块不再另抄清单**；给人看的说明在根 `README.md`。

## 生效方式

**本模块是 dsh 插件，装进 profile 之后必须重启 dsh**（loader 按解析路径缓存 ES 模块），再在**新建对话**里验收。

判据分三层，缺一层就不算生效：

1. **包在不在**：`<DSH_HOME>/plugins/adg-harness-identity/`（稳定副本）与 `<profile>/node_modules/adg-harness-identity/package.json`（真目录）。
2. **被选没被选**：该 profile 的 `dependencies` 与 `dsh.profile.bundles` 里都有 `adg-harness-identity` —— **装了 ≠ 被选中**。
3. **运行期注册没注册**：只有重启 dsh 之后才能观测。

部署由 `install.*` 的 2b 段（把 `subplugins/harness-identity/` 拷到用户根的稳定副本）与 4c 段（逐 profile `dsh plugin --profile <n> add file:<稳定副本>` + 读回断言）完成；文件集由 `tools/deploy-plan.mjs` 从该模块的 `package.json` 推导，两份脚本都没有手写清单。**注意 `install.sh` 覆盖同一批包**—— Windows 上装本模块走 `install.ps1`。

**未观测**：重启 dsh 后，系统提示词里那三段（`You are an AI agent…` 一行、checkout 段、Web GUI 段）是否真的都消失（调度者与子代理两侧都要看）；量法见 [testing-guide.md](testing-guide.md) 的 M1 / M2。另：抹词默认开时，保留段与 runtime context 里的品牌词是否也换成中性说法、两条值行是否消失（量法见 testing-guide.md 的 M4）；抹词开关本身每次组装现读、改开关不用重启，但监听器在 agent 创建时注册，仍需重启 dsh + 新会话才挂上。