# AGENTS.md — dsh-adg-ptc

Adg PTC 模式：一份 DSH agent preset（一个调度智能体 + 它按需派出的通用子代理；子代理的目标、边界、验收标准与工具面都在委派那一刻由调度者经 `delegate` 现给，没有固定专家名册），外加两条本机操作工具链（`browser/`：无头 Chromium 系浏览器驱动；`desktop/`：零依赖 Windows 桌面操控 CLI）、十九个仓库内部第一方子插件（`subplugins/notify/`→`notify_user`、`subplugins/delegate/`→`delegate`+`ask_user`、`subplugins/settings/`、`subplugins/skill-inject/`、`subplugins/tool-parallel/`、`subplugins/turn-bookmarks/`、`subplugins/harness-identity/`、`subplugins/sandbox-notice/`、`subplugins/tool-timeout-mgm/`、`subplugins/pinned-sessions/`、`subplugins/scroll-memory/`、`subplugins/super-power/`、`subplugins/effort-scrub/`（模型位上按住左右拖即改推理等级，星云滑块）、`subplugins/windows-notifier/`（Windows 桌面提醒，事件驱动）、`subplugins/subagent-mgm/`（子智能体目录倒序 + 右侧栏自动开关）、`subplugins/bigger-choice/`（放大模型选择框）、`subplugins/git-bash/`→`bash`、`subplugins/maximize/`（会话全屏边缘按钮）、`subplugins/skill-tool/`（`adg-skill-tool`：给 adg-ptc 调度者的 agent scope 遮蔽官方 `skill` 工具并注册 `list_all_skills`）；其中 notify / delegate / git-bash / skill-tool 注册工具，其余十五个不注册工具）、八十三份用户技能（`skills/`：本仓库自建 10 份（含沉淀准则 `agent-sediment` 与用户验证准则 `verif`，均适用于任意工作区；另有仅用户调用的技能查找入口 `find-skill`（依赖 `adg-skill-tool`）与并发提速开关 `parallel`）+ Matt Pocock 原文技能 13 份 + Cursor pstack 全量原文技能 60 份（605 个源文件；另将上游两份 agent persona 收进对应技能目录）；出厂由 `adg-skill-inject` 的仅调度者组把 `agsi-elegance`、`agent-sediment` 正文依次只注入调度者；统一组出厂为空，子代理默认不收任何技能，需要共享时手动把技能加入统一组；`thinking-framework` 与 `verif` 都不在任何出厂注入清单 —— 前者整份正文已搬进超能种子（超能开关控制它发不发），文件保留供手动调用；后者由用户手动 `/verif`；`thinking-framework` 管「怎么想」，`agsi-elegance` 管「做成什么样」）、一个静态自检脚本与一个 bundle 生成脚本、两个安装脚本。每个模块的职责、包名、注册的工具与红线见其 `AGENTS.md`；文件在哪、改一块读哪份用 `dk` 代码索引定位（见文末「认知与导航」）。

本文件是**给改这个仓库的人/agent 看的常驻约束**：只写命令、红线、生效方式、外部依赖 ref 规则、质量门与能力边界；模块在哪、改一块读哪份文件这类导航交给 `dk` 代码索引（见文末「认知与导航」）。**给人看的项目总览与安装/使用说明在 `README.md`**（改任何东西之前先读它对应的小节）。

## 命令

零运行时依赖；只要求 Node（`browser/package.json`、`desktop/package.json`、`subplugins/notify/package.json`、`subplugins/delegate/package.json`、`subplugins/skill-inject/package.json`、`subplugins/tool-parallel/package.json`、`subplugins/turn-bookmarks/package.json` 与 `subplugins/harness-identity/package.json` 都声明 `>= 22`）。仓库根没有 `package.json`、没有 monorepo 构建、没有 lint 配置。

```sh
# preset 静态自检（零依赖，逐行文本扫描）：exit 0 通过 / 1 有 ERROR / 2 读不到目标文件。
# 它读的就是仓库里的 preset/agent.cordis.yml —— 那是唯一真相源，没有"已安装的第二份"可以传路径。
node tools/check-preset.mjs
# 技能根求值：把 skill-filesystem 的 customSkillDirs 那行 !!js 用真实安装位置跑一遍（exit 0 / 1 / 2）。
# 为什么非跑不可：check-preset 只扫形状，表达式到底解析出什么只有它看得见 —— 照抄 standard 的 baseUrl 写法会让整份 preset 变 broken。
node tools/check-skill-root.mjs
# DSH 兼容预检（升级 dsh 之前先跑）：20 份清单的 engines.dsh 全等且接受这棵安装树的版本，且 preset /
# 子插件点到的 @deepseek-ai/* 包名都在这棵树里存在。不带参数查 PATH 上的 dsh；--install 指任意候选树。
node tools/check-dsh-compat.mjs
node tools/check-dsh-compat.mjs --install <npm 前缀 | @deepseek-ai 目录 | dsh 包目录>
node --test tools/check-dsh-compat.test.mjs      # 它的范围求值器与两条 CLI 判据
# 升级前还要按升级指南逐版核对（check-dsh-compat 只核包名/engines，不核行为差异）：先加载 dsh-doc 技能、
# 读它的 references/upgrading.md 选对 docs/upgrade-guide/v<T>/ 目录（v<T>=被离开的版本、非目标；prerelease
# 目标另核目标自己的 v<T>/，逐条对照本仓代码）；修复→重启用→验证的顺序见随包分发的 dsh-upgrade-plugin 技能。
# 下面几条把上面这段做成可复跑：
node tools/check-dsh-dom.mjs                            # 10 个 dsh 提供的客户端 data-* 契约是否还在已装 dsh 里（--install 同上）
node tools/check-dsh-upgrade-guide.mjs --from <被离开版本>   # 选对 v<T> 目录并逐条扫本仓（--install / --target 可选）
node tools/precheck-upgrade.mjs --from <被离开版本> [--install <树>]   # 一键：按序 check-dsh-compat → check-dsh-dom → check-dsh-upgrade-guide，给一句结论
# pstack 全量镜像的本地门（lock、60 个 SKILL.md、跨 skill 引用、Cursor-only 残留）与升级流程单测：
node tools/pstack-upstream.mjs verify
node --test tools/pstack-upstream.test.mjs
# 部署计划（子插件装哪些文件的唯一推导处）：给模块加删文件、改入口或 dsh.deploy.extra 之后跑 --verify。
node tools/deploy-plan.mjs --verify
node tools/deploy-plan.mjs --list
# 部署一致性（改过任何 install.* 或文件集之后必跑）：exit 0 通过 / 1 有 ERROR / 2 读不到安装脚本。
# 判据三件：计划自身完整、两份脚本都调 deploy-plan.mjs、两份脚本里没有第二份手写清单。
node tools/check-subplugin-deploy.mjs
# 两套跨包契约（新增 section 写者 / 新增 z-index 之后必跑）+ vendored 副本的字节门：
node tools/check-section-order.mjs
node tools/check-overlay-layers.mjs
node tools/vendored.mjs --check
# 生成 preset bundle（产物不入库，落在被 .gitignore 排除的 bundle/adg-<味道>/；install.* 每次按探测结果重跑）
# 不带旗标 = plain；不传位置参数时才落到缺省目录 bundle/adg-ptc/（install.* 每次都显式传位置参数）
node tools/gen-preset-bundle.mjs

# 其余命令按模块分家：各模块的单元测试、各味道的产物自检、探测与味道映射、首装/重装都在它自己那份
# `AGENTS.md` 的「命令」节 —— 生成 / 味道自检 / 探测 / `install.*` 见 `preset/AGENTS.md`，生成器与校验器
# 的全部命令与退出码见 `tools/AGENTS.md`（含"按味道清单逐条生成 + 断言"）；人向的安装说明见 `README.md`。
```

**本仓库没有"一条命令跑完全部"的入口**：这些命令彼此独立，各自覆盖一层。验收方式是这些命令 + 一次真实挂载，见「Quality Gates」。

## 关键红线

改任何文件前先读本节；每条都只写结论、理由与载体（**违反即返工**）。

1. **禁止加回通用 `subagent` / `subagent_fork` 委派行。** 子代理继承父代理的整套 composition，一旦存在通用行，子代理就能绕过自己那次的能力面再开一个不受限的子代理；`allow` 白名单是第二道保险。载体：`tools/check-preset.mjs`。
2. **`delegate` 的 `tools`（以及委派行若写的 `toolFilter`）是真实的能力边界，不是提示。** 子代理那次可见的工具目录恰好等于它（连 preset 自己注册的工具一起被裁；`toolFilter` 是交集、只减不增），所以禁止在 prompt / persona 里要求它做那次工具面之外的事，也禁止承诺"子代理之间默认能互相转交"。载体：`tools/check-preset.mjs` 的名字校验 + 一次真实委派。
3. **禁止给承载体积旋钮的三行写回覆盖值**（`compaction-basic` / `tool-result-pruner` / `tool-web`）。本 preset 一律用插件出厂默认值 —— 截断工具结果会把工具**已经取到**的事实切掉，模型只能重取、换查询或拿残缺证据下结论，三者都比不裁更贵。载体：`tools/check-preset.mjs`。
4. **禁止在 persona 里写 token／读取预算**（"结论控制在 N 字符内""委派 prompt 自带读取预算"之类）；理由同上一条：那是把子代理的注意力从"做对"挪到"少写"。**persona 现在是空 `prefix` 块**（2026-12-03 起）：正文已迁到 `skills/agsi-elegance/SKILL.md`，由 `adg-skill-inject` 注入，**禁止往 `prefix` 回填正文、也不要把技能正文复制回来**（那会让同一段约束两处漂移）。原有七段结构（`## 预算` / `## 第一原则：优雅与审美` / `## 执行框架` / `## 子代理` / `## 程序化` / `## 提示` / `## 约束`）不再是现行判据；旧形态那 12 个 `【…】` 段承载的编排口径（合并委派 / 接续已读过的子代理 / digest / 必要性闸门与挂号 / 浏览器模式闸门）已整体退场、当前无载体，要用先给它一个载体（见 `preset/design.md` 的「SchedulerPersona」与其中的「退场结论」）。**往里加话一律从简**：persona 是每次请求都原样重发的固定前缀，**不可压缩** —— 每多一句都是永久成本，判据是"再删一句会不会损失约束力"，不是"要不要写全"；**禁止长篇大论**。载体：`tools/check-preset.mjs` 只钉两条（`prefix: |-` 块在位、**非空**时让调度者知道委派入口 —— 空块合法），正文检查是**对抗评审**（`preset/testing-guide.md` 的 SV1–SV4）＋人工 review。
4b. **禁止把 `agent` / `delegate` / `workflow` / `ralph` / `ask_user_question` 从 `adg-delegate` 的 `BUILTIN_DENY` 里去掉或放宽，也禁止经 `delegate` 的 `tools` 把它们发给子代理。** 子代理能再委派就破坏一跳可达的链路（孙代理对调度者不可见、不可 steer），并让本 preset 的一条跳可达的调度链路当场失效。`ask_user` **不在**这条名单里（`adg-delegate` 注册的第二个工具，子代理唯一的提问通道，owner 是派它的那个调度者）—— 禁止把它加进 `BUILTIN_DENY`，也禁止改用平台的 `ask_user_question` 让子代理问人；给了 `tools` 时它默认并入 `allow`（不点名也在，见 `subplugins/delegate/AGENTS.md` R18）。载体：`tools/check-preset.mjs`（`MUST_BE_AVAILABLE_TO_CHILDREN` 判 `ask_user` 是否被 deny）+ `cd subplugins/delegate && node --test test`。
5. **禁止给任何请求设 `maxTokens` / `agentOptions` / `reasoningEffort`。** 输出只占账单很小一份，压它损伤质量；`reasoningEffort` 在手工声明的路由上会让每次委派直接报 `UNSUPPORTED_REASONING_EFFORT`。载体：`tools/check-preset.mjs`。
6. **禁止给委派行写 `maxDepth`，也不许 `delegate` 给子代理传 `maxDepth`。** 写 `0` 会让每一次委派以 `subagent depth 1 exceeds maxDepth 0` 失败（一跳可达靠内置 deny 加上平台 `maxDepth` 默认 `1`）。载体：`tools/check-preset.mjs`。
7. **`allow` 里只能写已注册的工具名。** `dsh-tools` 的 `restrict()` 遇到未知名直接抛 `names unknown global tool ...`，那一次委派当场失败；合法名单见 `tools/design.md`。载体：`tools/check-preset.mjs` 的 `KNOWN_TOOLS`。
8. **`install.ps1` 必须保留 UTF-8 BOM。** Windows PowerShell 5.1 没有 BOM 时会按系统 ANSI 代码页读脚本，中文乱码并直接解析失败；编辑工具会**悄悄**去掉它，改完单独确认前三个字节仍是 `EF BB BF`。载体：改完手动核前三个字节。
9. **`browser/` 工具链的边界**：禁止引入第三方依赖（`playwright` / `puppeteer` / `ws`）；禁止把 profile 放进会话工作区、或写死任何本机绝对路径；禁止代填账号密码、读取 profile 的 cookie 库、验证码识别与指纹伪装。来源与不变量见 `browser/design.md` 与 `browser/AGENTS.md` 的「红线」一节。载体：`cd browser && node --test test` + 人工 review。
10. **上下文工具名不进系统提示词、也不进生成物：`delegate` 在派发那一刻把它们自动补进那次委派的工具集合。** 名单唯一源是 `subplugins/delegate/lib/context-tools.mjs` 的 `CONTEXT_TOOL_GROUPS`（billion-context 的 `compress` / `decompress` / `search_context` / `acp_status`（同属该插件的 `acp_cache` 故意不给子代理）、save-token 的 `save_token_expand`、compaction-weave 的 `context_compact` / `history_list` / `history_search` / `history_read`、dsh-adg-compact 的 `fold` / `unfold` / `recall` / `budget` / `delay`），新装相关插件只需加一条。**补什么由"这台机器真注册了什么"决定**（`tools.view(agent).restrictableNames` ＝ 平台 `restrict()` 用的同一张校验表）：没装的静默不出现，绝不把未注册的名字写进 `allow` —— 那会让整次委派抛 `names unknown global tool …`（红线 7 同源）。两头都是缺陷：**不给** —— 子代理收到"去调某个工具"的 nudge 却没有工具可调；**靠系统提示词求模型自己照抄** —— 那段话每轮重发、还赌模型自觉（2026-12-14 随 `adg-context-tools` 插件一起退场，不要加回来）。载体：`cd subplugins/delegate && node --test test` 的 C1–C6 + `tools/check-preset.mjs`（写进委派行的 `allow:` 即 ERROR）+ `tools/check-bundle-flavor.mjs`（生成物残留旧说明即 ERROR）。

11. **段次序与覆盖层层号都是跨包契约。** 提示词里 `skill-inject` 的 100、`tool-parallel` 的 810（落在平台工具段 800 之后）；`super-power` 已不占 section，改由 `agent/pre-step` 追加一条 user 消息（`source.kind = super-power`），不要再把旧 99 / 101 加回 `systemPrompt`。`<style>` 的层号是十九个子插件共用的命名空间（四带 30 / 100 / 1199 / 2147483000）。两者改错都不报错、也没有日志，只有人读提示词或看界面才发现。
    来源：这两类数字此前只活在各自的注释里、没有主人；载体：[机检] `node tools/check-section-order.mjs` + `node tools/check-overlay-layers.mjs`（新增 section 写者 / 新增 `z-index` 必须先在各自的表里登记）。
12. **`lib/settings-file.mjs` 是 vendored 副本，作者版在 `tools/vendored/settings-file.mjs`。** 七个包各存一份是硬需求（profile 里可能只装了其中一个，import 不到别的包），但改副本必漏 —— 改作者版再 `node tools/vendored.mjs --write`，`--check` 用字节判等。
    来源：同一段「文件名 / 落点优先序 / 宽容信封 / 两个 coercer」曾在七个包里各一份、已文本分叉；载体：[机检] `node tools/vendored.mjs --check`。
13. **pstack 的 60 个技能是上游快照 + 可重放补丁，不手改、不改成一锤子副本。** 上游升级走 `node tools/pstack-upstream.mjs check | plan | apply`（冲突见 `.agents/skills/pstack-upgrade/SKILL.md`）；DSH 适配改动要同时更新 `tools/pstack-adaptation/<slug>.patch` 与 `tools/pstack-upstream.lock.json` 的 `dshFiles`，源文件 sha 不是可改对象。
    来源：pstack 全量移植的用户确认（Q1–Q10）；载体：[机检] `node tools/pstack-upstream.mjs verify` + `node --test tools/pstack-upstream.test.mjs`。

## 子插件的装法（19 枚两个循环，没有手写清单）

装一枚子插件是两件事，`install.ps1` 与 `install.sh` 各有一段、逻辑相同：

- **2b 段 —— 拷稳定副本**：拷到 `$DSH_HOME/plugins/<包名>/`（目录名 = 包名）。拷哪些文件由 `node tools/deploy-plan.mjs` 现算（四路并集：`package.json` 的 `files`、入口声明 `main` / `bin` / `exports` / `dsh.*`、这些 js 的相对 import 闭包、`package.json` 自身 + `dsh.deploy.extra`），两份脚本只消费这张表。按 SHA256 比对，内容没变就不碰。
- **4c 段 —— 逐 profile 装**：`dsh plugin --profile <p> add "file:<稳定副本>"`，然后读回来断言三格（`node_modules/<包名>` 是真目录 + `package.json` 的 `dependencies` 有它 + `dsh.profile.bundles` 有它）。**包装上了不等于被选中**：只写列表不装包会让那个 profile 启动报错。这一段还留两个迁移格，把已退场的 `adg-context-tools` / `adg-health` 从 `dsh.profile.bundles` 里摘掉。

三件必须记住的：

1. **特例只有两处**：`super-power` 的注入正文种子 `$DSH_HOME/adg-super-power.md` **每次安装都用稳定副本里的出厂种子无条件覆盖**（排在拷贝循环**之后**，所以拿到的是拷完的副本；用户定稿，已取代“只种一次、文件归用户改”），要保留手改就先备份；`notify` 的 `cli.mjs` 不在 `files` 里（只被 `scripts.toast` 调），写在 `subplugins/notify/package.json` 的 `dsh.deploy.extra`。
2. **加文件不改脚本**：给任何模块加文件，让它进 `package.json` 的 `files`（或让它被 import）即可；脚本里禁止再出现第二份清单 —— `node tools/check-subplugin-deploy.mjs` 两个方向都拦。
3. **装完重启 + 新会话验收**：`dsh plugin add` 只在下次启动时被 bundle 装载遍历到，运行中的 agent 不会补挂 section、也不会补挂 `tools/execute` 监听。例外两处：`effort-scrub` 的界面半边改完即生效（不用重启、不用刷新），`super-power` 只改开关或正文也不用重启（pre-step 每步现读开关与 mtime 缓存，下一步即按新状态发消息）。

`install.sh` 覆盖同一批 19 枚；Windows 上仍以 `install.ps1` 为准 —— git-bash 下 `pnpm add link:` 会把 `/d/…` 当相对路径、生成坏链接（既有毛病，与本次无关）。

## 生效方式（口径不同，别承诺错）

| 改了什么 | 生效口径 | 复核指针 |
|---|---|---|
| `preset/` 任何文件（含改委派能力 / 工具面映射） | 重新生成 + 重装 bundle + **重启 dsh** + 在**新对话**里选「Adg PTC 模式」（前三步 `install.*` 会自动做） | `README.md` 的「真实挂载验证」一节做一次**真实挂载** —— 静态自检证明不了挂载 |
| 只切换注入组 / 味道（同一份源文件按组组合分多种味道、每种一个稳定落点） | 重新生成 + 重装 bundle + **重启 dsh** + 新会话 | 先看该 profile 的 `node_modules/dsh-adg-ptc` 链接的是哪一份稳定目录，再用 `tools/check-bundle-flavor.mjs <那份文件> <味道键>` 断言那一份（`install.*` 装完已经这么断言） |
| `subplugins/notify/` 任何文件 | 重装子插件 + **重启 dsh** + 新会话（稳定副本 + `dsh plugin --profile <p> add` 的步骤号见 `subplugins/notify/AGENTS.md` 的「生效方式」） | `cd subplugins/notify && node --test test`；再在新会话里把 `notify_user` 写进那次委派的 `tools`、让它真调一次 |
| `subplugins/skill-inject/` 任何文件 | 重装子插件 + **重启 dsh** + **新 Adg 会话**（装法见「子插件的装法」一节；运行中的旧 agent 不补挂 —— section 在 agent 创建或切 preset 那一刻注册 / 拆除） | `cd subplugins/skill-inject && node --test test`；再在新 Adg 会话里按 `subplugins/skill-inject/testing-guide.md` 的 M1–M13 核：出厂统一组为空；调度者默认只收仅调度者组的 `agsi-elegance`、`agent-sediment` 两份正文（依次），子代理默认没有技能；仅调度者组的技能永不出现在任何子代理结果中（写入统一组的才共享），自定义正文仅开 `skillInjectTextSubagent` 才收；两组顺序、跨组统一优先去重、总开关与旧设置硬切均按该表。内容设置保存后下一次组装生效，改预设白名单只影响之后新建或切进白名单的会话 |
| `subplugins/skill-tool/` 任何文件 | 重装子插件 + **重启 dsh** + **新会话**（装法见「子插件的装法」一节；运行中的旧会话不补挂 —— 两个工具在 agent 创建那一刻按 scope 注册、空白会话切 preset 时随切换进出；`install.sh` 覆盖同一批包） | `cd subplugins/skill-tool && node --test test`；再在重启后的**新 Adg 会话**里跑：`/find-skill` → 调度者调 `list_all_skills` → 用 `skill` 按精确名加载一个 `disable-model-invocation: true` 的仅用户调用技能；`/poteto-mode` → `skill` 加载某个 principle 与 `poteto-mode/playbooks/<title>`；确认 `<available_skills>` 技能目录里仍只有模型可调用的技能（仅用户调用技能不进目录），子代理那侧两个名字都不出现（判据见 `subplugins/skill-tool/` 自己的测试指南） |
| `subplugins/tool-parallel/` 任何文件 | 重装子插件 + **重启 dsh** + **新会话**（装法见「子插件的装法」一节；运行中的旧 agent 不补挂 —— section 在 agent 创建那一刻注册；**每个** agent 都挂，呈现模式只决定正文变体） | `cd subplugins/tool-parallel && node --test test`；再在**新会话**里核对系统提示词出现「## 并行执行（一次输出里多做）」段 —— **标准模式（native）与 Adg 模式都应有**；PTC 会话里另多一句 `run_code` 特例（标准模式**不应**出现 `run_code`）；派出的子代理系统提示词里**也有**这一段（判据见 `subplugins/tool-parallel/testing-guide.md` 的 M 系列） |
| `subplugins/turn-bookmarks/` 任何文件 | 重装子插件 + **重启 dsh** + **新会话**（装法见「子插件的装法」一节；`install.sh` 覆盖同一批包） | `cd subplugins/turn-bookmarks && node --test test`；再在重启后的新会话里聊过 3 轮、收藏一轮，核对右侧轨道条变粉、左键点它跳到该轮、右键点它切换收藏、正文提问行左侧出现粉线（判据见 `subplugins/turn-bookmarks/testing-guide.md` 的「未观测项」） |
| `subplugins/harness-identity/` 任何文件 | 重装子插件 + **重启 dsh** + **新会话**（装法见「子插件的装法」一节；运行中的旧 agent 不补挂 —— section 在 agent 创建那一刻注册；`install.sh` 覆盖同一批包） | `cd subplugins/harness-identity && node --test test`；再在新 Adg 会话里读系统提示词，确认那三段（开头 `You are an AI agent…` 一行、checkout 段、Web GUI 段）都不再出现（子代理也无，判据见 `subplugins/harness-identity/testing-guide.md` 的 M1 / M2）；抹词默认开时另确认保留文本里的品牌词已中性化、两条值行消失（判据 M4） |
| `subplugins/sandbox-notice/` 任何文件 | 重装子插件 + **重启 dsh** + **新会话**（装法见「子插件的装法」一节；运行中的旧会话不补挂 —— `tools/post-execute` 监听在插件加载时挂上；`install.sh` 覆盖同一批包） | `cd subplugins/sandbox-notice && node --test test`；再在重启后的新 Adg 会话里跑一次 `run_code`，确认结果末尾不再有 `File sandbox enforcement is partial on this host.` 一行（判据见 `subplugins/sandbox-notice/testing-guide.md` 的 M1 / M2） |
| `subplugins/tool-timeout-mgm/` 任何文件 | 重装子插件 + **重启 dsh** + **新会话**（装法见「子插件的装法」一节；运行中的旧会话不补挂 —— `tools/execute` 监听在插件加载时挂上；`install.sh` 覆盖同一批包） | `cd subplugins/tool-timeout-mgm && node --test test`；再在重启后的新 Adg 会话里把设置页的「run_code 超时」改成某秒数、跑一次不写 `timeoutMs` 的 `run_code` 观察其执行预算（判据见 `subplugins/tool-timeout-mgm/testing-guide.md` 的「未观测」） |
| `subplugins/pinned-sessions/` 任何文件 | 重装子插件 + **重启 dsh** + **新会话**（装法见「子插件的装法」一节；`client.js` 那半随 web 客户端加载，同样要重启；`install.sh` 覆盖同一批包） | `cd subplugins/pinned-sessions && node --test test`；再在重启后的新会话里看侧边栏会话树最上方是否出现「关注」目录（置顶集合 ∪ 此刻有状态的会话）、行点一下是否打开会话且打开后仍暂留到切走别的会话才离场、行首是否按状态显示转环 / 黄点 / 绿点 / 留空、悬停行右侧是否露出图钉且点它能置顶 / 取消置顶（判据见 `subplugins/pinned-sessions/testing-guide.md` 的「未观测项」） |
| `subplugins/scroll-memory/` 任何文件 | 重装子插件 + **重启 dsh** + **新会话**（装法见「子插件的装法」一节；`client.js` 那半随 web 客户端加载，同样要重启；`install.sh` 覆盖同一批包） | `cd subplugins/scroll-memory && node --test test`；再在重启后的新会话里读一段长会话往中间滚、切走再回来（或重启后重开该会话），看视图是否回到上次阅读位置而不是落到底部，且用户一动就立即接管（判据见 `subplugins/scroll-memory/testing-guide.md` 的「未观测项」） |
| `subplugins/super-power/` 任何文件 | 重装子插件 + **重启 dsh** + **新会话**（装法见「子插件的装法」一节；`client.js` 那半随 web 客户端加载，同样要重启；`install.sh` 覆盖同一批包）。**只改开关或 `$DSH_HOME/adg-super-power.md` 的正文不用重启** —— pre-step 每步现读开关，正文按 mtime 缓存，下一步即生效 | `cd subplugins/super-power && node --test test`；再在重启后的新会话里看输入框四周那圈主题色光晕、点它变成关闭态微光、再点回来，重启后仍是关的，开关、压缩、改正文与子代理继承各按 `subplugins/super-power/testing-guide.md` 的「真机闭环」核一遍 |
| `subplugins/effort-scrub/` 任何文件 | 重装子插件即生效（装法见「子插件的装法」一节；`install.sh` 覆盖同一批包）—— **界面半边不需要重启 dsh、也不需要刷新页面**（2026-12-14 用户验收确认）；宿主半边是空壳，故整个插件改完即生效 | `cd subplugins/effort-scrub && node --test test`；再在真实会话里按住模型位左右拖一次（档位变、松手才生效、不拖就开菜单；改界面后不用重启不用刷新，改完直接拖即可；判据见 `subplugins/effort-scrub/testing-guide.md` 的「真机闭环」M1–M6） |
| `subplugins/windows-notifier/`、`subplugins/subagent-mgm/`、`subplugins/bigger-choice/`、`subplugins/git-bash/`、`subplugins/maximize/` 任何文件（并入本仓库维护的上游插件） | 重装子插件 + **重启 dsh** + 新会话（装法见「子插件的装法」一节；`install.sh` 覆盖同一批包） | 有测试的各自跑：`cd subplugins/windows-notifier && node --test test`（上游既有 1 例失败，见 Quality Gates）、`node subplugins/subagent-mgm/verify.mjs`（387 checks）、`cd subplugins/maximize && node --test test`（词条随作用域清理）；再在重启后的会话里核对应界面 / 工具（`bash` 工具、模型选择框、右侧栏子智能体面板、全屏按钮、桌面通知） |
| `subplugins/delegate/` 任何文件 | 重装子插件 + **重启 dsh** + 新会话（装法见「子插件的装法」一节） | `cd subplugins/delegate && node --test test`；再在新会话里让调度者用一次 `delegate`（给 `description` / `prompt` 与要拿的工具名），核对返回的 `tools` / `tools_note` 与子代理实际拿到的工具面（给了 `tools` 时它会自动补入本机注册过的上下文工具，`tools_note` 里那句「另自动补入上下文工具 N 个」要与子代理自报的工具面对得上） |
| composition 里写的 `@deepseek-ai/*` 包名 | 包名会随 dsh 升级**改名 / 移除**（0.4.0-alpha.1 就移除了 `dsh-agent-tool-presentation`），改完必须真实挂载 | 先跑 `node tools/check-dsh-compat.mjs`（包名在这棵安装树里存在、`engines.dsh` 接受这版）；再真实挂载：`agentPresets.resolve('adg-ptc')` 的 `.broken` 为空；用旧名会报 `… never started` |
| `browser/` 任何文件 | **重新跑一次 `install.*` 即生效，不用重启** —— 它是用户根下的普通文件，不是 preset 也不是插件 | `node "${DSH_HOME:-$HOME/.dsh}/browser/cli.mjs" profile` |
| `desktop/` 任何文件 | 同 `browser/` 口径：**重跑一次 `install.*` 即生效，不用重启**（用户根下的普通文件）；但真正驱动普通用户窗口的那一次会话必须跑在完全权限（`danger-full-access`）下 —— 受限会话的 Low 完整性级别会被 UIPI 拦下且**静默丢事件**（细节见 `desktop/AGENTS.md` 的「生效方式」节） | `node "${DSH_HOME:-$HOME/.dsh}/desktop/cli.mjs" profile`；注入类命令只认 `CHANGED=true` 与 `CURSOR_LANDED=true` |
| `skills/` 任何文件 | **重跑一次 `install.*` 即生效，不用重启** —— 技能目录是整目录拷到 `$DSH_HOME/skills/`（先删后拷，不是链接），所以改仓库**不会**自动传播；漏跑这一步，模型在新会话里读到的仍是旧技能 | `diff -rq skills/adg-doc-criterion "$HOME/.dsh/skills/adg-doc-criterion"` 无差异；新会话的技能描述已是新版 |
| 本仓库其它 `.md` 文档（`skills/` 见上一行） | 立即生效（只是文件） | 按 `adg-doc-criterion` 技能自检；并跑 `node skills/adg-doc-criterion/scripts/check-docs.mjs .`；索引新鲜度用 `dk_check` |

## 外部依赖与 ref 解析

外部依赖的**能力与接口**一律按契约制品引用（包名 + 配置键名 / 导出符号名 / 契约文件名，可 grep），不引对方文档、不引实现行；**版本字面量只出现两处**：本节的表，与 20 份包清单的 `engines.dsh`（逐字相同，机检 `node tools/check-dsh-compat.mjs`），其余文档写"以本节的解析结果为准"，这样本机一直升到最新版时只改这两处。指向对方仓库的文件时用 `<org>/<repo>@<ref>:<path>` 形式，**禁止裸 `main` / `HEAD`**（对方一改就静默指向别处）。

| 依赖包名 | 解析命令（运行时取值） | 当前解析结果 | 引用形式示例 |
|---|---|---|---|
| `@deepseek-ai/dsh` | 版本：`dsh --version`；仓库句柄的 `<ref>`：按下方派生规则拼出 `dsh-v<版本>`，再用 `git ls-remote --tags https://github.com/deepseek-ai/deepseek-harness "refs/tags/dsh-v<版本>"` 核它存在（输出非空） | **以 `dsh --version` 的运行结果为准**（本机升到哪版就跟哪版，不另钉版本基线）；tag = `dsh-v` + 该值 | 版本：`@deepseek-ai/dsh@<dsh --version>`；上游句柄：`deepseek-ai/deepseek-harness@dsh-v<dsh --version>:<path>` |
| `@deepseek-ai/dsh-*`（`dsh-subagent` / `dsh-tool-subagent` / `dsh-compaction-basic` …） | 与 `@deepseek-ai/dsh` 同一版本发布、装在同一个 npm 树里（npm 安装时在 `<dsh 包>/node_modules/@deepseek-ai/<包名>/package.json`）；逐个核就读那个 `package.json` 的 `version` | 与上面同一个值（本机逐个核过） | 正文只写契约名（如 `toolFilter.allow`、`restrict()`、`auto`），要写版本时写"同 `@deepseek-ai/dsh` 的解析结果" |

- **ref 的派生规则**：上游 tag 名 = `dsh-v` + `dsh --version` 的值（**不是** `v<版本>` —— 形状实测全是 `dsh-v*`）。升级后按解析命令重取，不要手抄。**不许取 `ls-remote` 输出的最后一条**：输出按 refname 字典序排，最后一条是比本机**新**的发版（写这条时实测为 `dsh-v0.3.0-rc.1`），引用落在它上面等于指错源码 —— 只认与 `dsh --version` 同名的那一个，并核它在 `ls-remote` 里存在。
- **`engines.dsh` 的口径**：19 个子插件清单 + `preset/bundle.package.json` 都声明**同一条**范围（20 份逐字相同，机检 `node tools/check-dsh-compat.mjs`；改一处漏一处的后果是那个包在升级后被单独拒掉）。dsh 用 `semver.satisfies(运行时版本, engines.dsh, { includePrerelease: true })` 判它，不满足就是 `incompatible-version`、插件不加载（`engines.dsh` 在场时 `peerDependencies` 的 dsh 范围不再参与）。写法 `^<旧线> || ^<新线>`：升级**前**两条线都得过（本机还在旧线时插件照常加载，装上目标版后一行不用改），所以换线时先把新线加进来、跑一次机检与一次真实挂载；等彻底不再需要旧线了，删掉旧线那项再跑一次。**不写 `engines.dsh` 等于对任何版本都放行** —— 那样升级后的失败只会在挂载时以别的样子出现。
- **无仓库可引的本机插件**（`dsh-plugin-save-token`、`billion-context`、`dsh-compaction-weave`）：只引契约制品或版本号，例如 `dsh-plugin-save-token` 的 `package.json` 里 `dsh.bundle.patch = ./cordis.patch.yml`、`billion-context` 注册的全局工具名 `compress` / `acp_status`、`dsh-compaction-weave` 注册的 `context_compact` / `history_list` / `history_search` / `history_read`（替换官方压缩引擎的那一组，见 `subplugins/delegate/lib/context-tools.mjs` 的目录表）。
- 包名会随 dsh 升级**改名**，所以每次升级后按本表重核一遍 composition 里的包名 —— 改名会让整份 preset 变成 `broken` 而不可用。

## Quality Gates

| 检查项 | 载体 | 期望结果 |
|---|---|---|
| preset 源文件的静态合规 | 机检：`node tools/check-preset.mjs` | exit 0。**允许 WARN**；ERROR 的含义只有一个 —— 这次委派必然抛错。跑完读它自己打印的摘要行，**不要把读数写进文档**（取值范围与结构性判据都在脚本里，读数会漂） |
| 子插件部署清单与源码一致 | 机检：`node tools/check-subplugin-deploy.mjs` | exit 0。四件：`deploy-plan` 自证（文件都在、import 闭包没漏、包名唯一）、`install.ps1` 与 `install.sh` 都调用它、两份脚本里没有第二份手写清单、两份脚本的旧技能清理表（`$staleName` / `stale_name`）逐项相同（删技能时两边都加，漂移的话旧目录会留在安装里）。ERROR = 那份计划或脚本漏了文件（装进 profile 必然启动即 `ERR_MODULE_NOT_FOUND`，插件不激活，只打一行 warning）。**改了任何 install.* 或给模块加删文件之后必跑** |
| 技能根真能解析 | 机检：`node tools/check-skill-root.mjs` | exit 0。真实安装位置解析出的目录里有 `dsh-doc`（`SKILL.md` 的 `name:` 也对）、目录里其余技能都在 `tool-skill` 的 `excludedSkills` 里、拿不到 `profileContext` 时兜底不抛且指不到真实目录。`check-preset.mjs` 只扫形状，**这条表达式真解析出什么只有它看得见**（照抄 standard 的 `baseUrl` 会让整份 preset 变 broken） |
| DSH 版本兼容 | 机检：`node tools/check-dsh-compat.mjs`（升级前加 `--install <候选安装树>`；它自己的用例 `node --test tools/check-dsh-compat.test.mjs`） | exit 0。20 份清单的 `engines.dsh` 逐字相同且接受这棵安装树的版本；preset、各 `cordis.patch.yml`、`dsh.client.inject` 与 `peerDependencies` 里点到的 `@deepseek-ai/*` 包名都在这棵树里存在。**它不是行为证明**：事件 / 服务 / DOM 契约 / config 键集靠各模块单测、`check-preset.mjs`、升级指南与 `tools/check-dsh-dom.mjs`（DOM 契约另钉） |
| DSH 客户端 DOM 契约 | 机检：`node tools/check-dsh-dom.mjs`（升级后加 `--install <候选安装树>`；用例 `node --test tools/check-dsh-dom.test.mjs`） | exit 0。10 个 dsh 提供的 `data-*` 契约（chat-anchor-key / turn-tail / chat-flow / chat-turn / conversation-scroll / conversation-session / conversation-content / conversation-region / composer-seat / sidebar-list-area）在已装 dsh 的 `dsh-client-*/lib/client.js` 里都还在（kebab 或 dataset camel 任一命中）。缺一个 = 那处界面会静默失效；**不是行为证明**，只挡 DOM 契约被删/改名 |
| 升级指南选取与逐条筛查 | 机检：`node tools/check-dsh-upgrade-guide.mjs --from <被离开版本>`（升级后加 `--install <候选安装树>`；用例 `node --test tools/check-dsh-upgrade-guide.test.mjs`） | exit 0 并列出「应用的指南目录」= `from <= vT < target` 的每个 `v<T>/` 加上 prerelease target 自己的 `v<T>/`（`v<T>` 是**被离开**的版本、不是目标），再逐条给候选/clear（命中>20 次的通用词略去）。它是**筛查不是门**：命中≠破坏，人工判断 |
| 部署计划自身完整 | 机检：`node tools/deploy-plan.mjs --verify` | exit 0。文件都在、import 闭包没漏、包名唯一；`--list` 是「这一枚会带走哪些文件」的唯一读数源，两份安装脚本与核对都以它为准 |
| 提示词段次序没散 | 机检：`node tools/check-section-order.mjs` | exit 0。100 < 810 在位、shadow 段号与 settings 的镜像逐项相等、每处 `.section(` 都在 `WRITERS` 表里登记过、delegate 的 persona 次序不是字面数字；super-power 不应再出现在 `WRITERS` 里 |
| 覆盖层层号不打架 | 机检：`node tools/check-overlay-layers.mjs` | exit 0（跨包同号只给 WARN）。每个 `z-index` 都登记过、落在所属带里、同包不同选择器不同号；改界面新增层号必须先登记 |
| vendored 副本没漂移 | 机检：`node tools/vendored.mjs --check` | exit 0。七份 `lib/settings-file.mjs` 与 `tools/vendored/settings-file.mjs` 逐字节相同 |
| DSH_HOME 双引号 ~ 没被误写 | 机检：`node tools/check-dsh-home.mjs` | exit 0。可跑命令不许把 `${DSH_HOME:-~/.dsh}` 前缀塞进双引号（~ 不展开、node 报 MODULE_NOT_FOUND），要写 `${DSH_HOME:-$HOME/.dsh}`；散文里的落点说明不受限。用例 `node --test tools/check-dsh-home.test.mjs` |
| 各味道的生成物都注入正确 | 机检：以 `node tools/resolve-flavor.mjs --list` 为准，逐条 `gen-preset-bundle.mjs … && node tools/check-bundle-flavor.mjs … <味道键>`（命令见 `preset/AGENTS.md` 与 `tools/AGENTS.md` 的「命令」节；**改了 `preset/agent.cordis.yml` / `tools/gen-preset-bundle.mjs` / `tools/flavors.mjs` 时必须全跑**） | 每条都 exit 0。`check-preset.mjs` 只看源文件，产物是它的盲区，只跑 plain 证明不了注入生效 |
| preset 真的挂得上 | 机检：按 `README.md`「真实挂载验证」一节做一次**真实挂载** | `agentPresets.resolve('adg-ptc')` 的 `.broken` 为空，且委派行**恰好一条、`toolName` 唯一**。静态自检证明不了挂载 |
| 浏览器工具链 | 机检：`cd browser && node --test test`；改了 `browser/` 再按 `browser/testing-guide.md` 的「交付前的最小闭环」一节跑一次真机闭环 | 单元测试全绿；真机闭环每步的 `STATE=` 与期望一致 |
| 通知子插件 | 机检：`cd subplugins/notify && node --test test` | 全绿（零依赖，不弹窗） |
| 注入插件 | 机检：`cd subplugins/skill-inject && node --test test`（纯函数，零依赖）；消费方漂移与设置页文案再跑 `cd subplugins/settings && node --test test`；改了判据或接线后安装，再在新 Adg 会话里按 `subplugins/skill-inject/testing-guide.md` 的 M1–M13 核（默认调度者依次收仅调度者组 `agsi-elegance`、`agent-sediment` → 非空自定义正文，统一组出厂为空；子代理只收统一组、默认没有技能，`skillInjectTextSubagent` 只控制追加自定义正文；跨组同名统一组优先只收一次；其他预设不注入；旧两键硬切不回流） | 单元测试全绿；安装后 M1–M13 与期望一致 |
| 技能工具插件 | 机检：`cd subplugins/skill-tool && node --test test`（沙箱里加 `--test-isolation=none`）；改了工具注册或加载判据再在**重启后的新 Adg 会话**里核（调度者用 `skill` 按精确名加载仅用户调用技能、用 `<技能名>/<相对路径>` 取技能目录内的 .md、`list_all_skills` 列出全部可加载技能；子代理那侧两个名字都不在） | 单元测试全绿；`skill` 与 `list_all_skills` 只在 adg-ptc 调度者的 agent scope 注册（遮蔽官方 `skill` 工具），子代理永不拿到；`<available_skills>` 技能目录仍只有模型可调用技能 |
| 委派插件 | 机检：`cd subplugins/delegate && node --test test`（沙箱里加 `--test-isolation=none`）；再在**新会话**里让调度者真用一次 `delegate` | 单元测试全绿；返回的 `tools` / `tools_note` 与子代理实际拿到的工具面一致（点名未知名要被逐条剔除并记进 `tools_note`，点 `run_code` 当场抛错；给了 `tools` 时上下文工具自动补入，见红线 10） |
| 并行执行提示插件 | 机检：`cd subplugins/tool-parallel && node --test test`（沙箱里加 `--test-isolation=none`）；改了判据、section 或正文再在**新会话**里核对系统提示词出现「## 并行执行（一次输出里多做）」段（**标准模式与 Adg 模式都看**，子代理那侧也应有；PTC 会话多一句 `run_code` 特例、标准模式不含 `run_code`） | 单元测试全绿；动态工具清单随各 agent 当前可见的工具变化（清单不写死在正文里）；正文主体与过渡句里没有硬编码的工具名 |
| 轮次书签插件 | 机检：`cd subplugins/turn-bookmarks && node --test test`（沙箱里加 `--test-isolation=none`）；改了选择器或映射再在**重启后的新会话**里按 `subplugins/turn-bookmarks/testing-guide.md` 的「未观测项」逐条核（两侧入口 / 轨道变粉 / 点击跳转 / 正文粉线 / 星标出现与取消 / 刷新后仍在） | 单元测试全绿；未观测项逐条与期望一致 |
| 去除固定段插件 | 机检：`cd subplugins/harness-identity && node --test test`（沙箱里加 `--test-isolation=none`）；改了覆盖机制、section 名或判定再在**重启后的新 Adg 会话**里核对系统提示词里那三段（`You are an AI agent…` 一行、checkout 段、Web GUI 段）都不再出现（调度者与子代理两侧都看） | 单元测试全绿；调度者与子代理都没有这三段、且无多余空行；抹词默认开时品牌词已中性化、值行消失（M4） |
| 沙箱噪声去除插件 | 机检：`cd subplugins/sandbox-notice && node --test test`（沙箱里加 `--test-isolation=none`）；改了剥除判据或末尾判定再在**重启后的新会话**里跑一次 `run_code`，看结果末尾不再有那句、正文其它字符不变 | 单元测试全绿；正常成功与被拒绝（denied）两种情形都只少该删的那句 |
| run_code 超时调节插件 | 机检：`cd subplugins/tool-timeout-mgm && node --test test`（沙箱里加 `--test-isolation=none`）；改了同步机制再在**重启后的新会话**里把设置页「run_code 超时」改成某秒数、跑一次不写 `timeoutMs` 的 `run_code` 观察执行预算 | 单元测试全绿；设置值被同步进运行时 `config.timeoutMs`（真机实际超时行为见 `subplugins/tool-timeout-mgm/testing-guide.md` 的「未观测」） |
| 侧边栏「关注」目录插件 | 机检：`cd subplugins/pinned-sessions && node --test test`（沙箱里加 `--test-isolation=none`）；改了选择器、几何或聚合规则再在**重启后的新会话**里按 `subplugins/pinned-sessions/testing-guide.md` 的「未观测项」逐条核（目录在最上方 / 点行打开会话且打开后暂留、切到别的会话才离场 / 行首状态四态 / 悬停露出图钉并能置顶与取消置顶 / 置顶与状态变化即时增删 / 切 rail 与搜索态整组消失） | 单元测试全绿；目录位置、两段内容与顺序、折叠与几何与原生分组一致（真机读数见该文件「已在真机 DOM 上验证」各表） |
| 会话阅读位置记忆插件 | 机检：`cd subplugins/scroll-memory && node --test test`（沙箱里加 `--test-isolation=none`）；改了锚点 / 存储 / 还原 / 收手判据再在**重启后的新会话**里按 `subplugins/scroll-memory/testing-guide.md` 的「未观测项」逐条核（切走再回来回到原位 / 重启重开回到原位 / 打开时先到底再对回是否可见闪烁 / 长会话与图片多时稳定 / 快速滚动只落一次盘 / 多标签页最后滚者胜 / 旧锚点越界退回原始 top） | 单元测试全绿；未观测项逐条与期望一致 |
| 超能开关插件 | 机检：`cd subplugins/super-power && node --test test`（沙箱里加 `--test-isolation=none`）；改了判据 / 正文来源 / 界面再在**重启后的新会话**里按 `subplugins/super-power/testing-guide.md` 的「真机闭环」M1–M12 走一遍（主题色光晕 / 点关变关闭态微光 / 点回 / 重启后仍关 / 开关两条路上的子代理 / 改正文不重启即生效 / 压缩后补全文 / UI 注入行） | 单元测试全绿；M1–M12 与期望一致 |
| 推理等级拖动插件 | 机检：`cd subplugins/effort-scrub && node --test test`（沙箱里加 `--test-isolation=none`）；改了锚点判据或档位口径再在真实会话里（界面改动不用重启、不用刷新）按 `subplugins/effort-scrub/testing-guide.md` 的「真机闭环」M1–M6 逐条核（按住拖动改档位 / 不拖仍开菜单 / 无档位模型静默失效 / Esc 取消 / 一次性提示只出现一次 / 松手后立刻再拖无缝接上） | 单元测试全绿；M1–M6 与期望一致 |
| 并入的上游子插件（windows-notifier / subagent-mgm / bigger-choice / git-bash / maximize） | 机检：`node tools/check-subplugin-deploy.mjs`（部署清单一致）；`node subplugins/subagent-mgm/verify.mjs`（387/387 通过）；`cd subplugins/windows-notifier && node --test test`（81 通过 / 1 失败 —— 该 1 例为上游既有、原仓库同跑同样失败，与本仓库无关）；`cd subplugins/maximize && node --test test` | 部署清单一致；subagent-mgm 全绿；windows-notifier 除上游既有 1 例外全绿；maximize 全绿 |
| 设置页框架 | 机检：`cd subplugins/settings && node --test test`（沙箱里加 `--test-isolation=none`）与 `cd subplugins/notify && node --test test`（消费方契约在两边各钉一份，改任一侧都要两边都绿）；再在**重启后的 dsh** 里分别点左侧边栏「扩展」区与「更多 → 设置」的「Adg 设置」入口看同一页 | 两边单元测试全绿；页面能读当前生效值（含来源）/ 改一项保存 / 恢复默认，刷新后仍然生效 |
| 桌面工具链 | 机检：`cd desktop && node --test test`（沙箱里加 `--test-isolation=none`）；改了注入路径再按 `desktop/testing-guide.md` 的「交付前的最小闭环」在**完全权限**会话里跑一次真机闭环 | 单元测试全绿；真机闭环每步的 `CHANGED=` / `CURSOR_LANDED=` 与期望一致（只用 `--dry-run` 证明不了注入） |
| 文档合规 | 机检/评：`node skills/adg-doc-criterion/scripts/check-docs.mjs .`；索引新鲜度用 `dk_check`；再按 `adg-doc-criterion` 技能的质量红线清单逐条自检 | `dk_check` 报「一致」；`check-docs.mjs` 的判据是**不新增 ERROR**（存量那批 LAYOUT 是「版本区文档放模块根」与技能 LAYOUT 规则的历史偏差，别当成自己弄坏的）；行数在技能给的预算内；判据与 why 齐全，不与 `.dk/map.txt` 的卡片重复 |
| pstack 全量镜像 | 机检：`node tools/pstack-upstream.mjs verify`；`node --test tools/pstack-upstream.test.mjs` | 都 exit 0：lock 与 DSH 输出哈希、60 个 `SKILL.md` frontmatter、跨 skill 引用、Cursor-only 残留、sidecar 重放与四条冲突边界单测 |
| 文档里的引用真实存在 | 机检：先取出文档里全部反引号路径引用与链接目标，再逐条判存在（不要抽查几条） | 全存在。命令逐条敲一遍；被 `.gitignore` 排除的临时工作目录只许以反引号路径提及，不许做链接（落点与口径见 `adg-doc-criterion` 技能的「过程与状态文件」一节：`docs-work/`） |

**能力的边界（不许越界宣称）**：`tools/check-preset.mjs` 是**逐行文本扫描器，不是 YAML 解析器** —— 它证明不了文件能被 YAML 解析，也证明不了 preset 真的挂载。**未观测的结论不许写成实测，也不许写成"不可观测"**：每条未观测项必须就地写成一行 `**未观测**：<问题>；量法：<怎么测>`（不设集中台账，要判"量过没有"就搜 `**未观测**：`），引用别人记载的实测必须写明来源、不得写成自己验证过 —— 不然下一个读者会把没量过的东西当前提用。

## 认知与导航（dk）

仓库的文件清单、模块职责、"改某块该读哪份"这类导航与检索由 **dk 代码索引**承担：`.dk/map.txt` 一行一个文件，写清 F 职责 / R 关系 / A 契约 / S 约束；`.dkignore` 排除生成物与过程件（当前 `bundle/**`、`_tmp/**`）；索引随代码入库，不加 `.gitignore`。本文件与各模块文档只管真相与判据，不自建 Project Map、文件目录或场景路由（避免与索引双写漂移）。

- **建**：`dk_init` 建 `.dk/` 与 `.dkignore`，并往 `AGENTS.md` 追加受管块。受管清单**只按 `.dkignore` 过滤**（`.gitignore` 不参与，别指望它）；受管块已写入（块内别手改，它算进行数预算）；索引已建好、不必重跑。
- **查**：`dk_map`（给任务描述取最相关的几张卡，也可给 `paths` / `dir`）→ `dk_get`（按路径取整卡，顺带校验卡片是否 stale 并给邻居）；还没建卡的文件用 `dk_sweep` 列。**卡是导航不是事实**：要改的文件必须自己读源码。
- **写**：`dk_put` 一批传完 —— 每项给 `path` 与 F（一句话职责）、R（必须一起考虑的 `code:<路径>`）、A（对外契约）、S（不写就会改错的坑），没有内容就省；不值得建卡的文件（生成物、第三方）传 `skip: true`。源码哈希由工具现算，**不许手填哈希 / 行号 / 字段值**。
- **判据**：`dk_check` 报「一致」= 受管文件数等于卡数（覆盖率 100%）、无 stale、无 missing、无坏行 / 坏关系 / 重复卡。改完不写回卡，下一轮读到的就是过期卡。
- **分工（防漂移铁律）**：同一事实只有一个家 —— `design.md` / `testing-guide.md` / `glossary.md` / `docs/adr/` / `coding-standards.md` 放当前真相、不变量、状态机、接口、验收判据与红线理由（术语→glossary、决策→adr、编码规范→coding-standards）；dk 卡片只回答"在哪 / 改哪份 / 与谁强相关"，不复写实现细节。
- **改代码的走法**：动手前先 `dk_map` / `dk_get`，读完源码再改；改完对每个动过的文件 `dk_put`；新增文件顺手建卡。
- **改完文档的验证**：`node skills/adg-doc-criterion/scripts/check-docs.mjs .` exit 0，且行数在 `adg-doc-criterion` 给的预算内。

<!-- dk:begin -->
本仓库有 dk 索引（一行一文件：职责 / 关系 / 契约 / 约束）。
· 找该读的文件：dk_map {task} 按任务查，已知路径就 dk_get {paths}；别搜完才动手。
· 改某个文件前：先 dk_get 看 R（连带要看的文件）与新鲜度；卡 stale 就先重读源码再改。
· 改完：dk_put 写回你改过的文件（F、R 必写；A、S 没有就省）。
<!-- dk:end -->

> 工作记录（认知 / 发现 / 开放问题）在 `.agents/AGENTS.md`，一行一主题。
