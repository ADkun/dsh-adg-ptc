---
title: preset — 测试与验证
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-18
---

# preset 模块测试指南

本模块的验证分四层：**静态自检**（源文本）、**产物自检**（生成物）、**真实挂载**（运行期注册与委派）、**人工 review**（脚本看不见的语义）。四层缺一不可 —— 静态自检是逐行文本扫描器，不是 YAML 解析器，证明不了挂载。

## 用例总表

**读数是当场读数，不作锚**：下面所有判据都可以当场跑出来；跑出来的通过/警告条数、字节数、行坐标只属于那一次运行，别抄进文档。

| 用例ID | 对象 | 断言内容 | 对应不变量/迁移 | 载体 |
|---|---|---|---|---|
| PV1 | `preset/` 源文本 | `node tools/check-preset.mjs` 退出 0；ERROR 的含义只有一个 —— 这次委派必然抛错 | `drafted → validated` | `[机检]` 命令 |
| PV2 | `tools/check-preset.mjs` 的定位 | 它只 import `node:fs` / `node:path` / `node:url`，且不提 `ctx.load` / `agentPresets` / `compositionInventory` —— 它是纯文本扫描器，不得被当成挂载证明 | I1 | `[机检]` 源码检索 |
| PV3 | WARN 的归属 | 每条 WARN 都对应一个**条件性注册**的工具名（`bash` / `read_image` / `subagent_codex` / `subagent_claude_code`）、"口径上不需要"的写法（委派行 `allow` 或 `delegate` 的 `tools` 里的 `skill`），或唯一委派行**刻意不写 `toolFilter`** 这一当下的形态（能力面由 `delegate` 的 `tools` 逐次给）。要坐标就当场跑脚本读它自己的输出 | I9 / I15 | `[机检]` + `[评]` |
| PV4 | 生成物的源同步 | 重跑生成器后，产物的 `plugins:` 段与源文件逐行一致（只差一层缩进）；每个稳定落点的文件与对应的 `bundle/adg-*` 逐字节一致 | I3 / `validated → deployed` | `[机检]` |
| PV5 | 上下文工具名进源文件（源侧，**射程＝委派行的 `toolFilter.allow`**） | 写进委派行 `allow:` 的 `compress` / `decompress` / `search_context` / `acp_status` / `acp_cache` / `save_token_expand` / `context_compact` / `history_list` / `history_search` / `history_read` / `fold` / `unfold` / `recall` / `budget` / `delay` 中任一个 ⇒ 退出 1，报错说明这批名字由 `delegate` 在派发时自动补入、不许手写（`acp_cache` 那支多一句「故意不给子代理，要它得同时改两份名单」） | I9 / R9 | `[机检]` |
| PV6 | 上下文工具名进生成物（产物侧） | 按 `node tools/resolve-flavor.mjs --list` 的每一行跑一次 `node tools/check-bundle-flavor.mjs <那份文件> <味道键>` ⇒ 退出 0：报告首行 `context-tools[absent]`、`compaction-basic` 的 `auto` 只在含 bili 的味道里为 `false`（weave 不要求它）。**它钉的只是那句旧说明**（`**本会话的上下文工具` 是唯一 marker，名字一个都没进生成物是机制保证的，不是它扫出来的） | I3 / R9 | `[机检]` |
| PV7 | 味道判定的反例 | 把 bili 产物按 plain 断言、把 plain 产物按 save-token 或 weave 断言都 ⇒ 退出 1；味道键写错（如 `bili-save-token`）⇒ 退出 2「未知的味道键」 | `validated → deployed` | `[机检]` |
| PV8 | 落点味道 | `install.*` 第 4b-1 步断言的是**实际链接到的那一份**的味道（`node_modules/dsh-adg-ptc` 指向哪个稳定目录），判据不能是"包在不在" | `deployed → mounted` | `[机检]` |
| PV9 | 包名核对 | composition 里每个 `@deepseek-ai/*` 包名都对着当前安装存在；用旧名会让 `agentPresets.resolve('adg-ptc').broken` 非空（报 `… never started`） | I7 | `[人]` 真实挂载 |
| PV10 | 后补三行的在位性 | 删掉或改坏 `- id: time-context`、`- id: tool-document`、`skill-filesystem` 的 `customSkillDirs`、`tool-skill` 的 `excludedSkills` 任一处 ⇒ `node tools/check-preset.mjs` 退出 1 并逐条指名。这四条**都不会**在运行期报错（删了只是能力静默消失：模型不知道几点 / 文档工具永不出现 / 技能目录少一条 / 多出一条依赖未挂工具的技能），所以只有它能守 | R28 / 「对外接口」 | `[机检]` |
| PV11 | 技能根锚点真能解析 | `node tools/check-skill-root.mjs` 退出 0：真实解析出的目录里有 `dsh-doc`（`SKILL.md` 的 `name:` 也为 `dsh-doc`）、目录里其余技能都在 `excludedSkills` 里、拿不到 `profileContext` 时表达式不抛且落点不存在。反例：把锚点换成 `baseUrl` ⇒ 由 `node tools/check-preset.mjs` 拦下（退出 1、逐条指名）；`check-skill-root.mjs` 的假 ctx 不提供 `baseUrl`，表达式走 `ReferenceError` 进 catch，报的是「解析出的目录不存在」而不是 `MODULE_NOT_FOUND` | R28 | `[机检]` |
| EV1 | 委派行的 `config.toolName` | 全文件唯一；active 行里恰好一条 `toolName: agent`（唯一委派入口，`provider: spawn` + `backgroundMode: continuable` 对它是硬要求）；重复报 `toolName "X" 重复…每个委派工具名必须全局唯一`，缺失报 `缺少 toolName` | I8 | `[机检]` |
| EV2 | 工具面的合法名 | 委派行 `allow` 里的未注册名报 `allow 里的 "X" 不是本组合注册过的工具名——restrict() 会抛 "names unknown global tool"`；合法集来自脚本内 `KNOWN_TOOLS`，条件性注册名与调度者专属名只给 WARN；经 `delegate` 的 `tools` 点名的未知名由插件剔除后逐条写进 `tools_note`，`run_code` 当场抛错 | I9 / R8 | `[机检]` + `[人]` |
| EV3 | 工具面语义 | 把 `agent` / `delegate` 写进委派行 `allow` ⇒ WARN（策略越界）；把 `workflow` / `ralph` 写进 `allow` ⇒ ERROR（这两个名字不在 composition 的注册面里 ⇒ `names unknown global tool ...`）；在 `delegate` 的 `tools` 里点名 `agent` / `delegate` / `workflow` / `ralph` / `ask_user_question` ⇒ 都不进子代理工具面（`BUILTIN_DENY`）；点名 `ask_user` ⇒ 进（它是子代理唯一的提问通道，出现在 `BUILTIN_DENY` 里即 ERROR）；点名 `notify_user` ⇒ 进 | I10 / I16 / I17 / R5 / R12 | `[机检]` + `[评]` |
| EV4 | 新增已注册工具 | 新工具注册后忘了同步 `KNOWN_TOOLS` 会误报 ERROR（改名即可修）；反向的"该报没报"没有自动门，只能人工比对 | I9 | `[评]` |
| EV5 | `backgroundMode` | 委派行不是 `continuable` ⇒ WARN；唯一委派入口那条不是 `continuable` ⇒ ERROR | I11 | `[机检]` |
| EV6 | `maxDepth` | 交付前检索 `maxDepth`：委派行里出现即违规（当前唯一命中应是两条 disabled 行的 `maxDepth: provider-managed`）；`delegate` 也不给子代理传 `maxDepth` | I12 | `[机检]` + `[评]` |
| EV7 | jobs 三件套 | 给了 `pwsh` 的每一次委派必须同时给 `job_list` / `job_output` / `job_kill`（落在 `delegate` 的 `tools` 上） | I14 | `[机检]` + `[评]` |
| EV8 | 工具面不写 `skill` | 委派行 `allow` 或 `delegate` 的 `tools` 里出现 `skill` ⇒ WARN；需要技能时由调度者给技能文件的绝对路径 +「先 read 该文件再动手」，不内联技能正文 | I15 | `[机检]` + `[评]` |
| EV9 | 调度者专用工具 | `schedule_create` / `schedule_list` / `schedule_view` / `schedule_edit` 在 `KNOWN_TOOLS` 里（合法名，写进 `allow` 不会报 ERROR），但运行期对子代理一律返回 `subagent_session`（`runForCaller` 的 `delegationDepthOf > 0`）—— 静态检查抓不到这层语义，只能评审「有没有把它们写进某次委派的 `tools`」；期望是**从不出现**在 `tools` 里 | I9 | `[评]` |
| SV1 | prefix 块与委派入口 | 找不到 prefix 块报 `没找到顶部 persona 的 prefix: \|- block`；**空 prefix 块合法**（正文可迁到技能）；非空 persona 既没点名任何委派行的工具名、也没提到 `delegate` ⇒ ERROR `调度 persona 既没点名 X，也没提到唯一委派入口 delegate` | I20 | `[机检]` |
| SV2 | persona 形态 | `prefix` 块应为空（正文已迁到 `skills/agsi-elegance/SKILL.md`）；全文 `【` 计数为 0。若有人回填了七段，按 I22 判违规。**没有脚本查块内容**（`tools/check-preset.mjs` 只切 `prefix: \|-` 块判 `suffix:` 与非空时的委派入口），靠对抗评审对照 `preset/agent.cordis.yml` 原文 | I22 | `[评]` |
| SV3 | 正文归属 | 调度正文只住在 `skills/agsi-elegance/SKILL.md`；`prefix` 块里不许出现任何段或条目（回填即违规）。`## 脱敏` 那条在技能正文里必须在 | I22 | `[评]` |
| SV4 | 段内条目语义 | 不得出现预算 / 字数 / 次数上限；不得被改写成"先做 A 再做 B"的分步流程或固定字段表。旧 `【…】` 段承载的编排口径已退场（合并 / 接续 / digest / 闸门 / 挂号），**别按旧描述去找段或判漏写** | I23 / R4 / 见 R14–R17 的载体栏 | `[评]` |
| SV5 | 提问纪律 | `ask_user_question` 不进任何一次 `delegate` 的 `tools`（它在 `BUILTIN_DENY` 里）；给了 `ask_user` 的子代理撞上必须问人的岔路时**直接问用户**（卡片落在调度者与用户对话的那个会话里，答复回到它手上），不再走"停手 → 等调度者转达"。persona 侧已无"不确定就问 / 一次问齐 / 不设次数上限"这一段（见 `preset/design.md` 的「退场结论」），别按它判 | I17 / R12 | `[机检]` + `[评]` |
| SV6 | 权限闸门 | 口径由 `skills/adg-browser-use/SKILL.md` 承担：受限沙箱起不来与"停手 + 如实报出"。不得写成"权限强制"；切换权限后只能重派，不得写成"旧子代理自动就能用" | R10 / R11 | `[评]` |
| SV7 | 登录入口 | 不存在"预先禁止登录"或把"请用户手动登录"写成失败的措辞 | R13 | `[评]` |
| SV8 | 浏览器模式 | 保留"模式由**调度者**在派发前判定并写进委派"（确定不需要登录 / 验证码 → 无头；确定需要 → 有头；拿不准 → 先无头、真撞上登录墙 / 验证码再换成有头），且不再出现"派发前问用户有头 / 无头、每任务问一次"的措辞；工具层默认 `browser/lib/target.mjs` 的 `MODE_DEFAULT = 'headless'` 不得被改 | R19 | `[评]` + `[机检]` |
| SV9 | 浏览器命令行契约 | `skills/adg-browser-use/SKILL.md` 与各能力带的委派建议里给子代理的命令名与输出行（`profile` / `launch` / `status` / `text` / `eval` / `shot` / `close`、`STATE=` / `PORT=` / `PROFILE=`）与 `browser/lib/` 的实现一致：当场跑 `cd browser && node cli.mjs help` 读出实际命令清单，再拿技能里出现的每个命令名与输出行逐项对照，多一个少一个都不算过（persona 里已无这段） | R19 | `[评]` |
| SV10 | 委派一律后台 | 委派行 `config.backgroundMode` 是 `continuable`（唯一委派入口那条不是 ⇒ ERROR，见 EV5）；真实委派可续：子代理在跑时 `send_message` 能送达、结算后能接回。persona 侧已无"不许阻塞等待"那一段，别按它判 | R18 | `[机检]` + `[人]` |
| SV11 | 人工介入那一段 | 子代理侧的人工介入默认走 `ask_user` 直问；`notify_user` 是 `BUILTIN_DENY` 之外**刻意可给**的**单向补充**，不是替代 —— `ask_user` 走不通时子代理才退回"喊一声 + 把未决问题写进最终结果报回调度者"（调度 persona 里已不再有"转达"这段，改由技能与 `subplugins/notify/design.md` 承担） | R20 | `[评]` |
| SV12 | `suffix` 不在位 | 组合文本里 `- id: persona` 的 `config` 内**没有** `suffix:` 字段行：0.2.1-rc.2 起 `{{cwd}}` 不再是注册的 prompt 变量（只有 `provider` / `model`），persona suffix section 走插值路径会抛 `unknown prompt variable "{{cwd}}"`；工作目录由 `working-directory:current` 运行时上下文提供（`interpolate:false`） | 「SchedulerPersona」 | `[机检]` + `[评]` |
| SV13 | plan mode 不挂进 preset | `preset/agent.cordis.yml` 里没有 `planning` 组、没有 `@deepseek-ai/dsh-plan-mode` 行（摘掉处留一段中文注释，写明两条理由与加回方法）；评审时顺带确认会话里的 `/plan` 与 `exit_plan_mode` 来自 host 组合而不是本 preset —— 从本 preset 拿掉它不影响它们存在，只影响它们由谁提供 | R27 | `[评]` |
| BV1 | 真实挂载 | `agentPresets.resolve('adg-ptc')` 的 `.broken` 为空，且委派行的形状符合根 `README.md` 的「真实挂载验证」一节的判据 | `deployed → mounted` / I1 / I2 | `[人]` 真实挂载 |
| BV2 | 真实生效 | 改一个可观察点（例如某次委派经 `delegate` 的 `tools` 少给一个工具），重启 dsh 后在新对话里委派一次，子代理报出的工具目录随之变化 | I2 / I18 | `[人]` 真实委派 |
| BV3 | 成本结论 | 任何成本结论都附改动前后各一次的会话审计数字，且比较看比例与量级 | I4 / I6 | `[人]` 会话审计 |
| DV1 | `delegate` 的动态工具面 | 调度者给的 `tools` 就是子代理那次可见的工具目录；未知名剔除后逐条落在 `tools_note`；`run_code` 当场抛错 | I9 / I16 / I18 | `[人]` 真实委派 |
| DV2 | `BUILTIN_DENY` 的下发 | 在 `tools` 里点名 `agent` / `delegate` / `workflow` / `ralph` / `ask_user_question` ⇒ 都不进子代理工具面；点名 `ask_user` ⇒ 进（它是子代理唯一的提问通道，出现在 `BUILTIN_DENY` 里即 ERROR）；点名 `notify_user` ⇒ 进 | I16 / I17 / R5 / R12 | `[机检]` `cd subplugins/delegate && node --test test` + `[人]` 真实委派 |
| NV1 | 未观测项的写法 | 每条未观测都写成一行 `**未观测**：<问题>；量法：<怎么测>`；不得写成实测，也不得写成"不可观测" | 全模块 | `[评]` |

**未观测**：`check-preset.mjs` 对纯文本要求的假绿范围有多大；量法：故意改坏一个纯文本锚点（删一段纪律、删一个 `notify_user`），看脚本是否仍然退出 0 —— 它只应拦"这次委派必然抛错"的错误，文本语义靠本节的人工 review 项。

**未观测**：`delegate` 的动态工具面是否真的落成子代理那次的可见工具目录（DV1 / DV2 的判据都还没量过）；量法：派一次子代理，在 `tools` 里混入一个未注册名与 `agent`，读返回的 `tools` / `tools_note`，再让子代理报一次它自己的工具目录。

**已观测**（2026-12-18，本机 web profile，重装并重启 dsh 后的新会话）：`time-context` 在 turn 10 step 1 注入了一条 `source.kind = "time-context"`、`form: "snapshot"` 的持久 user 消息，正文为 `Time sampled while preparing turn 10, step 1: 2026-12-18T03:27:25+08:00[Asia/Shanghai]` / `Browser time zone for this request: Asia/Shanghai. …` / `Elapsed since the preceding model-visible message: 2m 29s.` —— 即 ISO 形状带偏移与 IANA 区、时区取浏览器（Asia/Shanghai）。同会话随后在 turn 12 step 27 又注入一条 `2026-12-18T03:37:31+08:00[Asia/Shanghai]`（距上一条约 10m 6s），10 分钟节流在本会话直接可见；更早的历史会话转写里也一直如此（`Elapsed since the preceding step context: 10m 0s` 一类；源：`~/.dsh/sessions/--D-dsh-plugins-dsh-adg-ptc--/*/session.v4.jsonl.zstd`，2026-11/12）。

**未观测**：换浏览器时区后注入是否跟着变（时间戳里的区名应同步改变）；量法：切换浏览器时区后继续一轮，读下一条注入里的 `Browser time zone for this request` 与时间戳 `[区名]`。

**已观测**（2026-12-18，同上会话）：加载 `office` 技能前本会话工具面里没有 `document_*`；调用 `skill({ name: "office" })` 之后，`document_render` / `document_convert` / `document_recalculate` 三件出现在**下一个 run_code 程序 / 后续轮次**的工具声明里（含完整 schema）—— 即"只在 `office` 技能加载后按 agent 注册"成立。注意 PTC 的 `tools` 是程序起始快照：同一个程序里 `document_render in tools` 恒为 false（本会话实测过这个假阴性），探测必须放到下一个程序里做。

**未观测**：不加载就直接调用时具体返回的错误码与文案（应含 `UNKNOWN_TOOL`）；量法：在未加载 `office` 的新会话里直接调 `document_render`，读返回的错误码与文案。

**已观测**（2026-12-18，同上会话）：技能目录里有 `dsh-doc`、没有 `dsh-upgrade-plugin`；`$DSH_HOME/skills/` 下 46 份用户技能照旧都在，且其中没有 `dsh-doc` / `dsh-upgrade-plugin` —— 故 `dsh-doc` 只能来自 `customSkillDirs` 指向的包内目录，`excludedSkills` 也确实隐去了 `dsh-upgrade-plugin`。

## 迁移矩阵

行＝当前状态，列＝事件，格＝迁移后的状态（「—」＝不动，「非法」＝不允许，括号里是拒绝理由）。状态与判据见 [`design.md`](design.md) 的「PresetRevision」。

| 当前状态 \ 事件 | 改源文件 | 跑 `check-preset.mjs` 绿 | 跑 `check-preset.mjs` 红 | 重跑生成 + `install.*` | 重启 dsh + 新对话 | 重启前宣称已生效 |
|---|---|---|---|---|---|---|
| `drafted` | — | `validated` | `drafted`（先修 ERROR） | 非法（没自检就装） | 非法（装的是旧文本） | **禁止** |
| `validated` | `drafted` | — | `drafted` | `deployed` | 非法（等于回到 drafted） | **禁止** |
| `deployed` | `drafted` | — | `drafted` | — | `mounted` | **禁止** |
| `mounted` | `drafted` | — | `drafted` | `deployed`（换味道另说） | `live` | **禁止** |
| `live` | `drafted`（只影响下一次新对话） | — | `drafted` | `deployed` | `live`（已锁定的会话不换组合） | **禁止** |

**它不是什么**：`validated` 不等于 `deployed`（文件绿了但没生成、没安装）；`deployed` 不等于 `mounted`（落点了但注册失败）；`mounted` 不等于"已开的会话也换了"（预设选择在会话起步时锁定）。

## 消费方契约测试

改本模块的源文件格式时，下面的消费方会一起坏 —— 它们的依赖点就是本模块的对外契约。

| 消费方 | 它依赖本模块的什么 | 改坏了会怎样 | 怎么验 |
|---|---|---|---|
| `tools/check-preset.mjs` | 委派行必须落在「4 空格 + `- id: agent…`」的形状上；块条目以 `- ` 开头；`KNOWN_TOOLS` / `EXPECTED_ROWS` / persona 段名 | 委派行被漏扫或误判 ⇒ 假绿（比误报更危险） | 改完跑 EV1–EV8 对应的用例，并抽查一条真实委派行是否被扫到 |
| `tools/gen-preset-bundle.mjs` | `preset/preset.yml` 的顶层标量 `name` / `order`；`agent.cordis.yml` 顶层是条目列表 | 生成器 exit 1（报「`preset/preset.yml` 里没有可用的 `name:`」或「order 不是数字」） | 改 `preset.yml` 后重跑生成器，判据 exit 0 |
| `tools/check-bundle-flavor.mjs` | 味道键（唯一来源 `tools/flavors.mjs`）与它钉的那个 marker（`tools/check-bundle-flavor.mjs` 的 `NOTE_MARKER`） | 断言假绿或误报 | 跑 PV6 / PV7 |
| `install.ps1` / `install.sh` 与 `dsh.profile.bundles` | 稳定落点目录名（每种味道一个，由 `tools/flavors.mjs` 的 `dirNameFor(key)` 推导、可用 `node tools/resolve-flavor.mjs --list` 现取，**不要写死**）与注册行里的 preset id `adg`；外加 `adg-delegate` 的三格（node_modules 真目录 + dependencies + `dsh.profile.bundles`） | 装上了但 profile 拿不到（光有依赖不算选中）；只装了 bundle 却没装 `adg-delegate` ⇒ 调度者手上没有任何委派工具 | 跑 PV8；再看该 profile 的 `dsh.profile.bundles` 是否含两个包名，并核对 `install.*` 2b / 4c 段 的断言 |
| `subplugins/delegate/` 子插件 | `delegate` 的工具名与参数（`description` / `prompt` / `tools` / `persona` / `background`）、`ask_user` 的工具名与它的提问语义（owner＝派它的调度者）、`BUILTIN_DENY`（含"`ask_user` 不在里面"这条 `MUST_BE_AVAILABLE_TO_CHILDREN` 断言）、`tools_note` 的形状 | 调度 persona 教出插件不认的用法，或点名的工具静默失效 | `cd subplugins/delegate && node --test test` + 一次真实委派（DV1 / DV2） |
| `subplugins/notify/` 子插件 | 委派时经 `delegate` 的 `tools` 给子代理的 `notify_user`（人工介入的**单向补充**；默认那条问人通道是 `adg-delegate` 的 `ask_user`，见上一行） | 插件没同时装 ⇒ 每次委派抛 `names unknown global tool "notify_user"` | `cd subplugins/notify && node --test test` + 一次真实委派让子代理调它 |
| `tools/check-skill-root.mjs` | `skill-filesystem` 的 `customSkillDirs` 必须是「`- !!js <表达式>`」一项、`tool-skill` 的 `excludedSkills` 是纯名字列表 | 它退出 2（读不到形状）或把锚点错误报成解析失败 | 改这两个键后跑 PV10 / PV11 |


## 人工 review 项

**脚本的盲区**（逐行文本扫描器抓不到的坏，必须人读）：

| 盲区 | 它会漏掉什么 |
|---|---|
| 同一行写两个键（`- id: agent-x, toolName: agent_x`） | 整行被当成一个条目，字段都没被校验 |
| YAML 锚点 / 别名 / merge key | 展开后的真实取值看不见 |
| flow 风格（`allow: [read, write]`） | 名单被当成一个字符串，逐个名字的校验失效 |
| Tab 缩进 | 层级判定失准，整块可能被跳过 |
| 多文档流（`---`） | 只扫到第一份文档 |
| persona 与工具面语义不匹配 | 要求子代理做那次 `tools` 之外的事（persona 过短只给 WARN，仍可能语义错） |
| 非标准位置的同名 id | 只认「4 空格 + `- id: agent…`」，别处出现的同名行不被扫 |
| 委派行内部空行后写的内容 | 块边界被切断，后半段不受检 |
| `preset/preset.yml` 完全不看 | 兜底在生成器 exit 1 |
| `customSkillDirs` 的列表项（`- !!js …`）与 `excludedSkills` 的名字 | 块扫描遇到 `- ` 列表项就停 ⇒ 这两处只被「行首形状 + 关键词」扫到；表达式到底解析出什么，只有 `tools/check-skill-root.mjs` 真求值才看得见 |

**不许由"自检绿"单独支撑的结论**：preset 能挂载 / 已生效 / 子代理真的能调某工具 / 成本真的降了 / persona 语义正确 / 味道注入正确 / 老会话也换了组合。它唯一能单独支撑的结论是：**源文本里没有被发现"必然抛错"的形状**。

## 怎么重新测量

成本与步数这类结论**必须改动前后各量一次**，且比较看**比例与量级**（语料是活的，两次跑不会一致；绝对值还受"未缓存输入 / 输出 / cache-read"口径差影响）：

1. 读 `${DSH_HOME:-~/.dsh}/sessions` 下的 `session.v*.jsonl.zstd`（注意：它是**多帧 zstd 拼接**，要按 magic `28 b5 2f fd` 切帧后逐帧解；只解第一帧会丢掉大半记录）。
2. 统计口径：按 preset 分组统计请求数与 token 三分类（未缓存输入 / 输出 / cache-read），报告的落点与本次读数写在同一处（本项目**不带**审计脚本，自己按这个口径写一个一次性的即可）。
3. 判据：改动后的比例与量级要好于改动前；拿不出前后对比数字时**不许**宣称省了成本，也不许改体积旋钮。

**未观测**：截断后能不能就地续跑同一个子代理；量法：造一次输出上限截断，然后用 `resume({ resumeSessionId: childId })` 接回同一个子代理，看它是否带着截断前的上下文继续。

**未观测**：重启 dsh 后 `notify_user` 是否真的出现在子代理工具面、子代理是否在正确时机主动调用它、toast 的人眼可见形态；量法：重启后在新会话里委派一次（委派时把 `notify_user` 给它）让它调一次，并核对转录里的调用时点。

**未观测**：`ask_user` 那条登录墙端到端链路是否真的走通（子代理撞墙 → 用 `ask_user` 问用户 → 用户在有头窗口里登录 → 答复回到子代理 → 子代理自己复核登录态 → 抓到登录后内容）；量法：在真站点登录墙前派一次带 `ask_user` 的浏览器委派，在转写里检索它这一轮调的是 `ask_user` 还是 `notify_user`，并核对它拿到答复后有没有自己复核一次登录态（登录口径现由 `skills/adg-browser-use/SKILL.md` 的登录协议承担）。
