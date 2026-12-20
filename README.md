
一份 DSH 自建 agent preset：**一个调度智能体 + 它按需派出的通用子代理**。你把需求说给调度智能体，它判断范围后自己用 `delegate` 在**每一次委派时现定**：这一次子代理干什么、给哪些工具、什么边界、什么验收标准。子代理做完把结果交回来由它汇总。**一跳可达**：子代理不能再开子代理（`delegate` 的内置 deny 名单 + 平台深度默认 1），带与带之间的越界也由调度者续派。

另外二十一件一起装的东西：

- **`subplugins/delegate/`** —— 仓库内部第一方子插件 `adg-delegate`，在**全局层**注册工具 `delegate`，而且**只有调度智能体拿得到**：它让调度者对**每一次委派**现定 `description` / `prompt` / `tools`（工具名数组；缺省＝让它继承全部）/ 可选 `persona`（平台语义是**遮蔽**该子代理的部署 persona，不是追加）/ `background`（缺省 `true` ＝ continuable 可续跑）。五个内置 deny 名**永不进子代理的工具面**：`agent` / `delegate` / `workflow` / `ralph` / `ask_user_question`；`notify_user` **刻意可以**给子代理（单向提醒，让撞上登录墙的子代理自己喊人）。它同时注册**第二个工具 `ask_user`** —— 子代理的**提问通道**：子代理调用它时，问题以**派它的那个调度者**为 owner 交给用户提问服务，卡片就落在**你与调度者对话的这个会话**里；你答完，答案直接回到子代理手上、它当场接着干（不是"喊一声就停手"）。点名的未知名逐条写进返回的 `tools_note`；点名 `run_code` 当场抛错；**给了 `tools` 时它还会把本机真注册过的上下文工具（`fold` / `compress` / `history_*` 那类）自动补进那次工具面**，调用方不用记这些名字，`tools_note` 里会多一句「另自动补入上下文工具 N 个」；
- **`browser/`** —— 默认无头的 Chromium 系浏览器驱动（Chrome / Brave / Edge 探测）+ 最小 CDP 驱动，零第三方依赖，是**拿到浏览器工具链的那次委派**实际用的工具链；
- **`desktop/`** —— 零依赖的 **Windows 桌面操控 CLI**（唯一入口 `cli.mjs` + 随附桥 `scripts/bridge.ps1`）：截屏 / 窗口与 UIA 枚举 / `SendInput` 合成输入 / 元素自带 UIA pattern 的语义操作 / 动作前后的可观测差异复核，是**拿到桌面工具链的那次委派**那条"真能点按钮"的路；**Windows 专用**，而且**要驱动普通用户窗口，调用它的那一次会话必须是完全权限** —— 受限会话的 Low 完整性级别会被 UIPI 拦下、且是**静默**丢事件，所以注入类命令只认可观测差异（`CHANGED=` / `CURSOR_LANDED=`）、不认 `SendInput` 的返回值；
- **`subplugins/notify/`** —— 仓库内部第一方子插件 `adg-notify`，注册工具 `notify_user`（Windows 桌面提醒，**单向不阻塞**；默认存活时间 **0 ＝ 常驻**，toast 走 `scenario="reminder"`，不再自己消失）；
- **`subplugins/settings/`** —— 仓库内部第一方子插件 `adg-settings`：在左侧边栏「扩展」区与「更多 → 设置」各注册一个入口 **Adg 设置**（两处共用同一个页面），把 `adg-notify` 的**三项行为**（**通知默认标题** / **响提示音** / **通知常驻**）、`adg-super-power` 的**超能快捷键**（一项，可重绑/恢复默认）、`adg-delegate` 的**子模型选择开关**（一项，默认关）与 `adg-skill-inject` 的**五个内容设置**（**启用注入** 总开关（默认开）/ **统一注入（调度者＋子代理）** 有序技能清单（默认为空，子代理默认不收任何技能；加入本组的技能两组都收）/ **仅调度者注入** 有序技能清单（默认依次为 `agsi-elegance`、`agent-sediment`，只给调度者，任何子代理都收不到）/ **注入正文**（永远排在所有技能之后，空＝不追加）/ **正文也注入子代理** 开关（默认关，只决定子代理是否也收自定义正文；子代理是否收到统一组技能与本开关无关））做成可配置项，改动写进 `${DSH_PROFILE_DIR:-${DSH_HOME:-~/.dsh}}/adg-settings.json`（优先当前 profile 目录；本机实际就是 `<profile>\adg-settings.json`），**保存后立即生效、不用重启**（没有这项设置时通知走出厂默认）。它同时是一套**登记表驱动的框架**：加一项配置只需在 `subplugins/settings/lib/schema.mjs` 的 `FIELDS` 加一条登记 + 在 `subplugins/settings/client.js` 的 DICT 补两条文案（zh/en），宿主与客户端逻辑都不用改 —— 详见下方「设置页（Adg 设置）」一节；
- **`subplugins/skill-inject/`** —— 仓库内部第一方子插件 `adg-skill-inject`：把选中的技能正文与自定义正文注入**白名单 preset（出厂只含 Adg PTC 模式）**的系统提示词，不依赖模型自觉 read；系统提示词不参与会话历史折叠。正文按两组有序技能清单现读 `skills/<技能>/SKILL.md`（剥 frontmatter）：出厂**统一组** `skillInjectSkillsShared=[]`，默认为空，所以子代理默认不收任何技能；加入本组的技能同时给调度者和全部子代理。**仅调度者组** `skillInjectSkillsMainOnly=['agsi-elegance', 'agent-sediment']` 按此顺序只给调度者，因此调度者默认依次收到优雅准则、沉淀准则两份正文。调度者顺序是统一组列表顺序 → 仅调度者组列表顺序（与统一组同名的项忽略，只收一次）→ 非空自定义正文。子代理只收统一组（出厂为空），自定义正文仅当 `skillInjectTextSubagent===true` 时追加在最后；总开关 `skillInjectEnabled=false` 整段为空。旧 `skillInjectSkills` / `skillInjectSkillsSubagent` 已硬切退役，不迁移旧列表（`thinking-framework` 文件保留但不再出厂注入）。设置页可从当前可用技能里增删排序两组清单；不注册任何工具；
- **`subplugins/turn-bookmarks/`** —— 仓库内部第一方子插件 `adg-turn-bookmarks`：**不注册任何工具**，在每一轮回答末尾放一颗星标 —— 点一下把这一轮收藏，已收藏的轮次在**右侧目录栏的轨道条**上染成粉色、正文里该轮提问行左侧加一道粉线；再点一下取消（也可以直接在**轨道条上右键**切换收藏/取消，左键仍是 dsh 原生跳转，插件不拦）。最终仍借 dsh 原生轨道按钮跳转；目标刻度被虚拟化时按公开 DOM 契约探测 `scrollTop` 让它进窗口后补一次 `click`（不改目录栏组件、不接管 `click`）。书签存在**每个会话自己目录**下的 sidecar `adg-turn-bookmarks.json`（宿主半边一条同源栅栏路由读写它），所以删会话时书签跟着一起删；另在**左侧边栏「扩展」区**与**「更多 → 设置」**各有一个**「书签管理」**入口（共用同一个页面），按会话汇总所有已收藏的轮次：书签**按工作区分组**（组名可折叠/展开，工具栏一键折叠全部）、卡上只留会话标题、按**「活跃 / 已归档」分页**、用**一个「编辑」按钮**统一切换全页可删（防误触）、点会话标题或轮次 chip 可**跳到该会话并自动定位到该书签轮次**（借 dsh 原生轨道按钮；目标刻度被虚拟化时探测 `scrollTop` 让它进窗口后补一次 `click`，不另造跳转、不接管 `click`），并可用**「维护」**一键清掉已删除会话的书签（跨会话总览）；细节与边界见 `subplugins/turn-bookmarks/design.md`；
- **`subplugins/tool-parallel/`** —— 仓库内部第一方子插件 `adg-tool-parallel`：**不注册任何工具**，给**每个** agent（调度者与子代理都算，不按 preset、不按呈现模式设门槛）注入一段「并行执行（一次输出里多做）」的系统提示词 —— 讲清无依赖的调用该在**一次输出里一次全发**、有依赖的串行接、平台按每个工具自己的并发安全声明调度（声明了并发的并行跑，没声明的一律独占形成 barrier）；**PTC 呈现只是特例**：那种会话里正文多一句「所谓一次输出里多发，就是在同一次 `run_code` 程序里并发 `await tools.x()`」；末尾那份**可并发 / 独占清单每次组装提示词时现算**（按该 agent 当前可见的工具），不写死工具名；
- **`subplugins/harness-identity/`** —— 仓库内部第一方子插件 `adg-harness-identity`：**不注册任何工具**，在**每个 `adg-ptc` 的 agent（调度者与子代理都算）自己的 scope** 上注册**三段**与平台固定段**同名（`harness:identity` / `harness:source` / `app:web-surface`）、正文为空**的系统提示词 section —— scoped 同名 section 覆盖 global 同名那条、空文本在渲染时被丢弃，于是系统提示词里**开头那一行** `You are an AI agent, powered by DeepSeek Harness.` 与 checkout 说明段、Web GUI 说明段这三段平台默认话术被**完全去掉**（不替换成别的话、不留空行；含子代理；那两段同名的 runtime-context“当前值行”是另一套机制——抹词开时整条删掉、关时原样保留）。**另有一档独立的「抹词」**（设置键 `harnessIdentityWordScrub`，默认开）：把保留下来的提示词文本里的品牌指纹词（DeepSeek / DSH / 深度求索 等）逐词换成中性说法，两条值行的真实安装路径 / Web GUI URL 也随之消失。设置页「去除固定段」可把生效范围限定到某些 preset、**逐段豁免**（只保留某几段）、开关抹词；`complete` 段受静态名单保护、永不被过滤（平台 `assemble()` 丢弃 complete 标志，页面无法运行时判定，故其余段请谨慎）。
- **`subplugins/sandbox-notice/`** —— 仓库内部第一方子插件 `adg-sandbox-notice`：**不注册任何工具**，在全局层监听 `tools/post-execute`，把 `run_code` 结果末尾由 PTC 渲染层追加的 `File sandbox enforcement is partial on this host.` 一行剥掉（只剥末尾整行；denied 拒绝句与其它内容都不动）；
- **`subplugins/tool-timeout-mgm/`** —— 仓库内部第一方子插件 `adg-tool-timeout-mgm`：**不注册任何工具**，在全局层监听 `tools/execute`，在 `run_code` 出队前把设置页里的 `runCodeTimeoutSeconds`（默认 300 秒、范围 1–3600）同步进 PTC 运行时的 `config.timeoutMs`（并保证 `maxTimeoutMs` 不小于它），使「省略 `timeoutMs` 的 `run_code`」以该值为默认执行预算；改完设置页即时生效、不用重启，但装插件本身仍要重启 dsh；
- **`subplugins/pinned-sessions/`** —— 仓库内部第一方子插件 `adg-pinned-sessions`：**不注册任何工具**，在侧边栏**会话树的最上方**加一个**「关注」目录**，把**所有工作区**里被置顶的会话，加上没置顶但**此刻有事**的会话（正在跑 / 子代理在跑 / 等你答复 / 输出结束了你还没看）聚到一起（置顶与状态都是跨工作区的，但 dsh 把它们画在各自所属的工作区里）。组头像工作区分组一样**可折叠**（折叠状态记在浏览器本地），行点一下就打开那个会话，**不能删除** —— 它不是真工作区，只是「我在关心哪些会话」的一份视图；点开后它会**暂留**在最上方，直到你切到别的会话（置顶的留着）。每行**行首**挂着与原生会话行同款的**状态**：正在跑（或父会话已停、子代理还在跑）是一个转着的圆环、等你答复（审批 / 计划确认 / 提问）是一个黄点、输出结束且你还没打开过是一个绿点，其余留空。行上不写工作区（一列放不下），**鼠标停上去**会在行的右侧浮出一张卡片告诉你它属于哪个工作区（工作区名 + 路径，与 dsh 自己的悬停卡片同款，且不会盖住侧边栏里的任何会话标题）。置顶行右侧另常显一颗小钉（「我钉住了」与「它又有状态了」否则在界面上分不开）；**悬停时整条右侧带换成一颗图钉**：置顶行上是**取消置顶**（实心钉）、只因状态进来的行上是**置顶**（空心钉，钉住就不再随状态消失）—— 这两个是仅有的写操作，判据与原生行同一条资源权限（权限不允许时那颗按钮根本不建）；不提供删除、不落盘、不新增路由；宿主半边是空的（置顶集合本来就在 `workspaces.list` 的 `pinnedSessionIds` 里、状态本来就在 `uiSession` 里）。只依赖公开 DOM 契约（`data-sidebar-list-area` / `data-row-key` / `role=tree` 与主题变量），类名哈希一个都不碰；细节与边界见 `subplugins/pinned-sessions/design.md`；
- **`subplugins/scroll-memory/`** —— 仓库内部第一方子插件 `adg-scroll-memory`：**不注册任何工具**，把每个会话**最后的阅读位置**（最上面那张可见锚点行 + 它距视口顶的偏移 + 原始 `scrollTop`）记在**浏览器 `localStorage`**；重开该会话时 dsh 先把视图拉到底（它内存里没有跨重启的记忆），本插件随即起一个有限帧循环把 `scrollTop` 对回保存的锚点，**用户一动（滚轮 / 触摸 / 指针 / 翻页键）就收手**、**贴底不记忆**；宿主半边是空的（位置只活在浏览器本地，不落盘、不新增路由）。只依赖公开 DOM 契约（`data-conversation-scroll` / `data-conversation-session` / `data-chat-anchor-key` / `data-chat-following-tail` / `data-composer-seat`）；细节与边界见 `subplugins/scroll-memory/design.md`；
- **`subplugins/super-power/`** —— 仓库内部第一方子插件 `adg-super-power`：**不注册任何工具**，把「超能」做成**逐会话**的开关 —— 开着的会话在 **agent/pre-step** 被追加一条 user 角色提醒（整份 `${DSH_HOME:-~/.dsh}/adg-super-power.md`，包在 `<system-reminder>` 里；种子即完整正文，含预算 + 完整思维规范框架 + 尾句），并在浏览器里给**输入框四周**画一圈绿色光晕（贴着输入框那张圆角卡片的边）；**点光晕即关，关掉后换成同形同宽的灰色光晕**（悬停变绿并浮出「超能已关 · 点开」，不新增任何常驻控件）；也可按快捷键（默认 `Ctrl+Alt+Shift+S`，可在「Adg 设置」里重新绑定 / 恢复默认）直接开关当前会话。状态**只记「关」**（`${DSH_HOME:-~/.dsh}/adg-super-power.json`，上限 500 条按时间淘汰），所以跨重启保留、历史会话默认是开的；开着的会话其子代理**实时**跟着开。开关切换在**下一步 pre-step** 就体现成一条新提醒（开→整份全文 / 关→一句停用 / 再开→一句重新激活，只一句不重贴全文）；改正文（mtime 变）→ 下一步重发整份新全文并注明「取代早先版本」；被压缩遮掉→按投影重判（开着补整份、关着不发）。**都不用重启**；细节与边界见 `subplugins/super-power/design.md`。安装每次用出厂种子 `subplugins/super-power/defaults/adg-super-power.txt` **整份覆盖** `${DSH_HOME:-~/.dsh}/adg-super-power.md`（不再只种一次；长期定制请改种子）；
- **`subplugins/effort-scrub/`** —— 仓库内部第一方子插件 `adg-effort-scrub`：**不注册任何工具**，把 composer 模型位上的「按住左键左右拖」接到已有的模型选择服务上 —— 拖动中旋钮 1:1 跟手、档位按最近档判定（无级滑动、有级档位），模型位上方浮出一条星云渐变滑块；**松手才提交一次**，未达 6px 位移阈值时完全让位给原生点击（照旧开菜单），Esc 取消，提交失败会自己收起。档位与当前值来自公开客户端服务 `ctx.modelDirectories`（与 `/model` 弹窗、模型位菜单同一份数据），提交走同一个 `ModelDirectory.select`，所以胶囊文字自然跟着更新。锚点 / 服务 / 档位任一不满足就**静默失效**（等于没装）；细节与边界见 `subplugins/effort-scrub/design.md`；
- **`subplugins/windows-notifier/`** —— 仓库内部第一方子插件 `dsh-windows-notifier`（并入自上游同名插件）：**不注册工具**，在宿主侧监听会话事件，在「对话完成 / 提问 / 等待审批 / 出错」四种要把控制权交回用户的时刻弹一条 **Windows 原生 toast**（走 Windows PowerShell 5.1 的 WinRT 投影，零第三方依赖）；开关与文案时长等可在「插件」页按字段配置；
- **`subplugins/subagent-mgm/`** —— 仓库内部第一方子插件 `dsh-subagent-mgm`（并入自上游同名插件）：**不注册工具**，把会话顶部的子智能体目录按创建时间**倒序**排列，并在子智能体运行时**自动在右侧栏打开它的会话**、结束时自动关闭（用户提前关闭会被尊重）；五个开关存 `${DSH_PROFILE_DIR:-${DSH_HOME:-~/.dsh}}/subagent-mgm.json`；
- **`subplugins/bigger-choice/`** —— 仓库内部第一方子插件 `dsh-bigger-choice`（并入自上游同名插件）：**不注册工具**，纯客户端：把输入框模型选择器的下拉框放大（一屏多看到十几个模型），加「免费」「收藏」两枚可叠加筛选开关与行内收藏星标，并按价格从低到高排序；
- **`subplugins/git-bash/`** —— 仓库内部第一方子插件 `dsh-git-bash`（并入自上游同名插件）：在**全局层注册工具 `bash`**，直接调用本机 Git Bash（`bash.exe`，路径可在插件页配置）执行命令 —— 会话里那个 `bash` 工具就是它供给的；
- **`subplugins/maximize/`** —— 仓库内部第一方子插件 `dsh-maximize`（并入自上游同名插件）：**不注册工具**，纯客户端：在会话页最右侧贴一条边缘悬浮按钮，点击进入 / 退出全屏（全屏时隐藏顶栏、底栏输入框与左侧栏，ESC 也可退出）；
- **`skills/`** —— 四十九份技能，装到 `${DSH_HOME:-~/.dsh}/skills/`，按**渐进式披露**承载可复用经验（用法：调度者把技能文件的**绝对路径**写进委派 prompt，要子代理先 `read` 再动手）。分四组：
  - **本仓库自建**：
    - `adg-browser-use` —— 给**拿到浏览器工具链的子代理**看：`cli.mjs` 用法、默认无头与换模式的不变量、登录墙人工协议、profile 是资产、标签页纪律、**必须完全权限**与三家浏览器的失败签名去哪看；
    - `adg-computer-use` —— 给**拿到桌面工具链的子代理**看：`${DSH_HOME:-~/.dsh}/desktop/cli.mjs` 的子命令（`screen` / `windows` / `uia` / `click` / `type` / `key` / `invoke` / `verify`）、**必须完全权限**（受限令牌的 Low 完整性级别会被 UIPI **静默**拦下，只认 `CHANGED=` / `CURSOR_LANDED=`、不认返回值）、UIA pattern 的可得性边界；
    - `adg-doc-criterion` —— 给**写文档的调度者与子代理**看：项目「文档工程师」角色规范 —— 文档首先写给人看（清晰、可审核第一）、人类可读与可审核契约、引用形式规范（同仓库相对路径 / 跨仓库绝对 URL + 显式 ref、**禁止行号**）、`AGENTS.md` / `design.md` / `roadmap.md` / `testing-guide.md` / `glossary.md` / `docs/adr/` / `coding-standards.md` 的写作规范、质量红线清单与反模式；
    - `thinking-framework` —— 早期的思考框架技能：文件保留、仍可被用户手动加入任一注入清单或由其他技能按路径引用；**已不在 `adg-skill-inject` 的任何出厂注入清单**。**它整份正文已搬进超能种子**（`subplugins/super-power/defaults/adg-super-power.txt` 里的「思维规范框架」一节，超能开关控制它发不发），`adg-super-power` 不再从这里读；文件只是保留供用户手动 `/thinking-framework` 调用；
    - `agsi-elegance` —— 给**做交付的 agent**看：用户自己的一份准则（`D:/dsh/agsi.md` 的入库版）—— 优雅与审美（结果优雅七条 / 过程优雅三条 / 交付前自问）、程序化（代码化）与脱敏；**执行框架（四问 + 四级验收 + 验证子代理）与用户暗号不在这份文件里** —— 它们已拆成独立用户技能 `execute-framework`（见同组），不进任何注入清单；超能正文只含 预算 + 思维规范框架，与这两个技能无关；与 `thinking-framework` 分工：后者管「怎么想」，它管「做成什么样」。它出厂在仅调度者注入组中排第一：默认只注入调度者，子代理不收；需要共享给子代理时由用户把它加入统一注入组；
    - `agent-sediment` —— 给**任意工作区的 agent**看：判断对话中的认知与发现该怎样留痕、修正、淘汰，以及什么可晋升为可复用资产。工作记录自动记、会做减法（就地修正或谨慎删除，不留墓碑），只有够格且验证过的才按形态晋升为技能 / 工具 / 权威文档 / 机检；原生文档、代码、PPT 不因留痕被直接改写。它出厂在仅调度者注入组中排第二（在优雅准则之后）：只注入调度者，子代理不收；
    - `simple-this-time` —— 给**用户自己**用的一次性减负开关：只有消息里打 `/simple-this-time` 才注入，且不进模型目录（`disable-model-invocation: true`）；带上它的那一次请求走最短的简单路径，跳过验证与不直接产出结果的仓库流程（自检、验收、索引回写、文档同步等），到最终答复为止；之后的消息恢复原样。最终回复照常，让用户仍能判断完成质量；正确性、安全与硬红线、用户明确要求、其他同时点名技能的核心做法都不省；
    - `execute-framework` —— 主代理的任务执行框架（`## 执行框架`：目标 / 为谁服务 / 范围 / 验证标准 + 四级验收；`### 验证子代理`；`### 用户暗号` 的 `wz/无子/wuzi`）；从原超能正文拆出的独立用户技能，带 `disable-model-invocation: true`，不进任何注入清单，用户手动 `/execute-framework` 调用；
  - **Matt Pocock 原文**（[mattpocock/skills](https://github.com/mattpocock/skills)，MIT，按上游 SKILL.md 原样收录，附属文件一并带上）：
    - `grill-me` —— 用户入口：把方案 / 决策画成**设计树**，按「轮」追问整个前沿、每问附推荐答案，直到每个分支都定下来（正文即上游 `grilling` 全文，自含；本仓库不再单列 `grilling`）；
    - `grill-with-docs` —— 拷问 + 就地建领域词汇表（`glossary.md`）与 ADR，边聊边沉淀文档（委派 `grill-me` 与 `domain-modeling`）；
    - `tdd` —— 红-绿-重构的测试驱动，一次一个垂直切片（附 `tests.md` / `mocking.md`）；
    - `diagnosing-bugs` —— 疑难 bug / 性能回退的纪律化诊断闭环：先建会变红的反馈回路，再最小化→假设→插桩→修→回归（附 `scripts/hitl-loop.template.sh`）；
    - `code-review` —— 双轴审 diff：规范（本仓库标准 + 坏味道）与 Spec（是否忠实实现原需求），两个子代理并行；
    - `improve-codebase-architecture` —— 扫全库找「加深模块」的机会，出可视化 HTML 报告（`HTML-REPORT.md`），再挑一条逐层拷问；
    - `research` —— 对高可信一手资料调研，产出带引用的 Markdown，可丢后台跑；
    - `retro` —— 一次编码会话后复盘，按严重程度提环境改进（导航 / 自动检查 / 规范 / 工具）；
    - `handoff` —— 把当前对话压成交接文档，交给另一个 agent 接着干；
    - `teach` —— 多会话教学，把当前目录当有状态教学工作区（随附 `MISSION-FORMAT.md` / `RESOURCES-FORMAT.md` / `LEARNING-RECORD-FORMAT.md`）；
    - `wait-what` —— 上一句没听懂就发它：让 agent 带上缺失上下文、用大白话（ASD-STE100）重讲；
    - `prototype` —— 先定分支（问「逻辑/状态对不对」读 `LOGIC.md`、问「长什么样」读 `UI.md`）再写一个**丢弃式**原型回答一个设计问题：逻辑分支是双击即开的单文件 HTML 分享 demo（纯 reducer/状态机/纯函数、域语言标签、自由试玩 + 引导流程）；UI 分支是同路由 `?variant=` 切换的约 3 个结构迥异变体 + 底部浮动切换条；不写测试、不接真库、答完把结论并回真码、原型本身进丢弃分支留作一手证据（附 `LOGIC.md` / `UI.md`；上游无 disable-model-invocation，故进模型侧技能目录）；
    - `to-questionnaire` —— 把你独自答不了的决定变成交别人异步填的**问卷**：只拷问「发给谁、要拿回什么」这两件你能答的，再据收件人的知识缺口出题，产出 `to-questionnaire-<slug>.md`（发现式模板：目的 / 收发件人 / 背景 / 如何作答 / 按主题分组、最重要优先的问题 / 兜底问）；带 disable-model-invocation: true（人用 `/to-questionnaire`，模型不自动触发）；
  - **随附依赖**（上面几份「薄壳」原文按名字把活委派给它们，缺了就跑不动，故一并收录）：
    - `domain-modeling` —— 主动打磨领域模型：挑战术语、边缘场景压测，就地更新 `glossary.md` 与 ADR（附 `ADR-FORMAT.md` / `GLOSSARY-FORMAT.md`）；
    - `codebase-design` —— 深模块设计共用语汇：小接口藏大行为、放在干净接缝、可经接口测试（附 `DEEPENING.md` / `DESIGN-IT-TWICE.md`）；
    - `writing-for-agents` —— 写给 agent 看的文档的写法：skill、`AGENTS.md` / `CLAUDE.md`（`retro` 会调用；附 `SKILL-MECHANICS.md`）。
  - **Cursor pstack 原文**（[cursor/plugins](https://github.com/cursor/plugins) 的 `pstack` 集合，MIT（© Lauren Tan），按上游 SKILL.md 原样收录，附属文件一并带上）：
    - `bro` —— 上一条答得太密就发它：**用大白话把上一条消息重讲一遍**（不说行话、像一个人跟另一个人说话）；整个技能只有一个文件（267 字节：frontmatter + 一句正文），原文见 `cursor/plugins@99559f2:pstack/skills/bro/SKILL.md`；
    - `in-your-own-words` —— 动手前先用自己的话复述「我理解的你的目标和你要解决的问题」，让理解偏差在开工前暴露；
    - `reframe` —— 教你这个行当里「你正在做的东西」的专业叫法：从你自己的文件与描述出发给 8–12 个术语（每个附真实项目 / 论文 / 系统的链接，并逐个打开核实用法）、借两三个相邻领域的同形解法（说清什么能搬、类比在哪里断）、点出你没想到但该在意的，最后用新词重写你的描述；
    - `sharpen` —— 把任务做**深**而不是做**大**：先说这行顶尖的人在这里会多做哪些你没要的事、他从哪些原始材料起步（而不是别人嚼过的成品）、用什么方法与工具、除你我之外还有什么能证明结果对，再据此重写 prompt；能被实验定下来的选择让它先做原型，剩下的偏好选择留给你；
    - `create-verification-skill` —— 访谈仓库（界面 / 怎么起 / 怎么驱动 / 采什么证据 / 能否并行跑两份）后生成项目本地的**验证技能**：启动、体检（doctor）、驱动、证据标准、清理五节 + 功能地图索引与逐功能配方（附 `references/feature-map-example/` 三份样张）；生成完必须自己跑通一遍才算交付；
    - `maintain-verification-skill` —— 给「项目本地验证技能」做定期保养：按**功能**（不是按句）覆盖源码 + 真机驱动一遍，只出「已证」的文档 / harness / 地图修正，最多一个分支一次提交；只许改验证技能自己的目录，产品行为坏了只报告、不在地图里糊。本仓当前没有 `verify-*` 技能，第一次用先跑 `/create-verification-skill`；带 disable-model-invocation: true；
    - `correct` —— 把 agent 在这仓库**反复**犯的错变成**犯不出来**的错：先架构（状态单一归属、内部藏起来、单一真相源）、再类型、再报错即指路的 lint、再测试，文档与规则最后；每条新检查都要在一个真实旧错误上先变红，同一件事第二次被纠正就连根修；
    - `no-prose` —— 审计写给 agent 看的散文：能写成类型 / lint / 测试的先落成代码并**删掉**对应文字（不留重复），剩下的用盲测消融（A/B/C 三条件、预登记剪枝规则）证明其价值，通不过就删；
    - `unslop` —— 删掉任何写作里的「AI 味」：按一组带稳定编号的规则扫描再改写，保义、对齐语气（去冗余 -ing 收尾 / 含糊归属 / AI 高频词 / em 破折号 / 「not just X but Y」/ 三连凑数 / 装饰 emoji / 聊天腔 / 填充词 / 抽象隐喻名词 等）；编号是别处技能会引用的稳定 id，删规则要留空号（自含单文件）；
    - `technical-writing` —— 技术写作的分层标准（文档 / RFC / README / PR 描述 / commit message 都适用），四层依次收口：先定文档**模式**再动笔（Diátaxis 四型：tutorial 边做边学、how-to 达成目标、reference 查阅事实、explanation 讲清为什么；一篇一种，混了就拆开互链）；句子写给读者（Google developer style：第二人称现在时、说清谁做什么、被动只在施动者不明时用、条件在指令前、少术语不比喻、标题 sentence case、序号给步骤其余用项目符号）；**一句只装一件事**（STE：一句一指令、指令超约 20 词与其它句超约 25 词就拆、警告与前提放在它守的那步之前、保留 the / a、一个动作只用一个词）；不留第二种读法（Global English：only / not 贴紧所修饰词、拆长名词串、it / this 指一件明确的事、不用分号破折号斜杠与 (s)、不搬成语与拉丁缩写）；正文点名 `unslop` 技能扫 AI 味（已随附），并规定 PR 描述与 commit message 除 Diátaxis 外每层都适用；带 disable-model-invocation: true（人用 `/technical-writing`，模型侧不可见，要让模型用须在委派 prompt 写绝对路径先 read）；
    - `how` —— 讲清一个子系统怎么跑，以及「该放哪 / 谁拥有 / 哪一层」：派一个只读子代理写一份「让不熟悉这块的资深工程师敢动手」的解释，回来只轻度编辑、不重写。问当初为什么这么定用 `why`，问会崩哪里用 `blast-radius`；带 disable-model-invocation: true；
    - `why` —— 从记录里回答「为什么当初这么做」：读引入它的提交与之后每次改动（本仓无 PR 流程，commit message 就是记录）以及 design / ADR / `.agents` 的决策记录，引作者原话、自己的推断标成推断、记录没答就直说没答。它的价值在**逼出「不知道」**，而不是编一个听起来对的理由；带 disable-model-invocation: true；
    - `blast-radius` —— 合并前找出改动在 diff **之外**会打断什么：不列调用方（grep 一秒就出），只找「它之所以安全就因为这一两个事实」并跑真码证明（库源码与被 pin 的版本、时序、wire 格式、另一门语言读同一批字节、三跳之外）；只读、交证据五段，与 `code-review`（看 diff 内部）分轴；带 disable-model-invocation: true；
    - `show-me-your-work` —— 长跑 / 无人值守工作的决策台账：一个 TSV 一行一个决策（ts / phase / decision / why / evidence / result），证据是指针不是散文，只追加、记错就补一行取代；收尾两步是对记录审台账、再让一个不同模型路由的子代理复看并在回复末尾留 Attention 段。本仓台账默认落 `_tmp/<英文名称>/decisions.tsv`（随附 `scripts/log.sh` 与表头模板）；带 disable-model-invocation: true；
    - `principle-encode-lessons-in-structure` —— 与其把同一条指令写第二遍，不如把规则**编码进结构**（lint / 元数据标志 / 运行时检查 / 脚本），文字只留给判不了的判断并附一个失败样例（`no-prose` 第 2 步点名先加载它，故一并收录；自含单文件）；
    - `principle-prove-it-works` —— 任务做完、宣布完成之前，用**真东西**证明它真能跑：跑功能、读真实值、看 diff，而不是拿代理指标（文件时间 / 自述 / 缓存 /「能编译」）充数；检查失败先怀疑自己的观测方法、而不是系统；能脚本化就脚本化，把输出留在人能看见的地方（自含单文件）；
    - `principle-subtract-before-you-add` —— 演进系统时先做减法再构建：先删死代码 / 冗余校验 / 空壳引用，再在更简单的基座上动手；默认倾向减法 —— 砍到最小再打磨、只为观测到的用法设计（不写超出规格的投机校验 / 解析 / 守卫）、简化提示词（删冗余指令与过度模板）、引用没新内容就删而不是留空壳（自含单文件，原样收录）；
    - `principle-fix-root-causes` —— 调试时把每个症状追到系统第一次做错的地方、在那里修（根因 = 第一处做了不该做的事、或没处理本该处理的状态）；判定触发症状的状态是否本就合法 —— 合法就在代码坏处处理，本不该存在则加检查只会藏 bug、要去找它的生产者（guard / 重试 / 吞异常 / 钳值 / 丢弃状态都是藏 bug 的常见手法）；修模式不修个例；若定位靠了深挖，补一个一开始就能照出它的廉价常驻信号（自含单文件，原样收录）；
    - `principle-type-system-discipline` —— 让编译器挡掉不可能的状态、混用的原始类型与漏掉的变体：语义原始类型各自 brand、创建时校验一次；外部数据（JSON / RPC payload / CLI 参数 / 配置 / 环境变量 / 数据库行）在边界先 parse 成带类型模型；有权威 schema 就由它派生类型、别手搓平行类型（自含单文件；原样收录，仅删去指向 `typescript-best-practices` 的末句 —— 该技能未随附）。
    - `principle-redesign-from-first-principles` —— 把新需求塞进既有设计时别硬拼上去：当作这个需求一开始就是地基假设来**重设计**——先读全部受影响文件、问「若从零写会怎么建」，再把改动传导到每个引用（类型 / 文档 / 示例 / 理由段），想清整套再增量交付（自含单文件，原样收录）；
    - `principle-outcome-oriented-execution` —— 计划内的重写/迁移里，为**可验证的终态**优化、别为保每个中间态都平滑而堆一次性兼容代码（那会变长期债）：允许有界、可逆的中间破损，但先声明哪段可破，迁移中只留被触碰区的高信号检查，收尾再做全量静态 + 运行时验证（自含单文件，原样收录）；
    - `principle-experience-first` —— 当实现便利和用户愉悦冲突时选愉悦：每个功能/控件/选项都要有用例支撑、少而精胜过糙而多、先做丢弃式原型再定（HTML 里试错比生产码便宜）、抠细节（过渡/对齐/间距/反馈/错误态）、收紧核心回路；「用户」含调用你 API 的同事与接手维护的人，按同一标准权衡（自含单文件，原样收录）；
    - `principle-never-block-on-the-human` —— 人是异步监督的，agent 不该卡住等人：对**可逆**的工作（写码/改笔记/拆任务）直接做、做完呈现并说明理由，让人事后纠偏，别问「我要不要做 X」；发现问题先记账、下一轮修掉；只有**不可逆**动作（force-push / 删生产数据 / 对外发消息）才需确认（自含单文件，原样收录）；
    - `principle-boundary-discipline` —— 校验、类型收窄、错误处理只做在数据**跨系统边界**处（CLI / 配置 / 外部 API / 网络）；边界内信任类型，不重复校验、不冗余判空；原始数据在边界 parse 成领域类型，传输与框架类型不进对外表面，业务逻辑住纯函数、壳很薄。两个自检：这份数据此刻在跨边界吗、这段能提成「壳只调用」的纯函数吗（自含单文件，原样收录）；
    - `principle-separate-before-serializing-shared-state` —— 并发执行者可能写同一文件 / 分支 / 键 / 对象时，先问「它们真需要同一个对象，还是各自在发布独立的事实」：默认各给自己的文件、键、分支、状态目录，只在读处合并（两人往同一个 state.json 各写自己的字段仍是共享写）；只有一个共享写目标本身是真实不变量时才结构化串行（锁文件 / 单一写者 / 串行阶段 / CAS）—— 指令不是并发控制，「我们需要一把锁」是先要查的坏味道（自含单文件，原样收录）；
    - `poteto-mode` 的 `playbooks/eval.md` —— 盲测消融的**对照 / 盲化 / 评分卫生** playbook（预登记剪枝规则、A/B/C 三条件、去标识评分；`no-prose` 第 3 步点名照它做盲测判定）；**只收这一份 playbook，不收整套 `poteto-mode`** —— 后者是依赖 `arena` / `swarm` / `architect` 等一整套兄弟技能与 Cursor 专用脚本的编排技能，单搬进来无法自洽；

> 注：`code-review` 原文在没配 issue tracker 时会提示先跑 `/setup-matt-pocock-skills`；该配置技能未随附，需要时按上游说明自行安装即可。
>
> 注：**Cursor pstack** 那二十五份按上游惯例带 `disable-model-invocation: true`（正文多写「Use for `/reframe`」这类入口；`bro` 的正文只有一句重述指令）—— DSH 照这行把**模型调用**关掉：它们不进模型侧技能目录，`skill` 工具按名调会抛 `skill "x" is not available for model invocation`；但**人侧照旧可用**：你在消息里打 `/reframe`（`/` + 技能名、两侧留空白）就把该技能正文注入成一条用户消息。要让模型（含子代理）也用上，走本仓既有口径 —— 把技能文件的**绝对路径**写进委派 prompt，让它先 `read`。这个字段本仓早就有六份 Matt Pocock 原文带着（`teach` / `handoff` / `retro` / `wait-what` / `grill-with-docs` / `improve-codebase-architecture`），口径一致。本仓自建的 `agsi-elegance` / `agent-sediment` / `thinking-framework` / `execute-framework` 也带这一行（`simple-this-time` 同，见上）。正文照旧由 `adg-skill-inject`（`agsi-elegance` / `agent-sediment` 两份，出厂仅调度者组）按文件读入注入；`thinking-framework` 的正文已搬进超能种子（超能开关控制发不发），`execute-framework` 仅供用户 `/execute-framework` 手动调用——它们都不进模型侧技能目录。
>
> 注：**Cursor pstack** 里两处 Cursor 专有落点换掉再用 —— `create-verification-skill` 的产物落点原写 `.cursor/skills/verify-<app>/`，本仓已改成用户技能根 `${DSH_HOME:-~/.dsh}/skills/verify-<app>/`（原文三处：开头、`SKILL.md`、`features/README.md`；DSH 没有项目本地技能目录）；`no-prose` 的审计范围仍按 Cursor 目录写（`.cursor/rules/**`、`.cursor/skills/**`），在别的仓库里换成该仓库自己的审计范围。`create-verification-skill` 点名的 `/maintain-verification-skill` 已随附（本仓当前没有任何 `verify-*` 技能，第一次用先跑 `/create-verification-skill`）；`no-prose` 原先缺的两处依赖 —— `principle-encode-lessons-in-structure` 技能与 `poteto-mode` 的 `playbooks/eval.md` —— 已随附（见上）。该 playbook 里另点名的 `arena` 技能未随附，本 harness 用 `delegate` 自行扇出并按它的盲化规则评分即可。另：`principle-type-system-discipline` 原末句指向 `typescript-best-practices`，该技能未随附，收录时已删去该句。
>
> 注：**本轮收入的 7 份 pstack 技能**只在 4 处换成本仓口径，其余一字未改（上游 `cursor/plugins@37a77f7`；前一个提交是原文，差异全在适配提交里，可 `git diff` 那一提交核对）：`how` 的 Task 子代理 → `delegate` 派一个只读意图的子代理；`maintain-verification-skill` 的 `.cursor/skills/verify-*` → DSH 用户技能根（`${DSH_HOME:-~/.dsh}/skills/`）里**已安装**的 `verify-*`（DSH 没有项目本地技能目录；`at most one PR` 保留原文）；`show-me-your-work` 的 `agent-transcripts/` 会话记录 → `recall` / `unfold` 回读（拿不到记录就退化为台账自检 + 独立子代理复看）、「另一家厂商模型的子代理」 → `delegate` 的 `provider` / `model`（开关关着就用另一个独立子代理，并在 Attention 首行说明）。上游更新时按这几句重放。
>
> 注：为与 `adg-doc-criterion` 的文档类型总表对齐（统一小写文档名），Matt / pstack 原文里的 `GLOSSARY.md`→`glossary.md`、`GLOSSARY-MAP.md`→`glossary-map.md`、`CODING_STANDARDS.md`→`coding-standards.md`、`MISSION.md`/`RESOURCES.md`/`NOTES.md`→小写，均只改文档名、不改方法与内容；`AGENTS.md` / `README.md` / `CONTRIBUTING.md` / `CLAUDE.md` 等生态标准名保持大写。

要看**怎么改这个仓库**（命令、红线、模块地图、质量门）请看根 `AGENTS.md`；本文是给人看的：怎么装、怎么用、怎么排错。

## 安装

### 最快路径：把仓库地址交给 AI

把仓库地址发给 dsh 里的 AI，说一句「按仓库 README 装到本机」。本文的「给 AI 的安装指令」一节就是写给它看的。

### 手动安装

```sh
git clone <repo-url> ~/dsh-adg-ptc
sh ~/dsh-adg-ptc/install.sh                     # macOS / Linux
```

```powershell
git clone <repo-url> $HOME\dsh-adg-ptc
powershell -ExecutionPolicy Bypass -File $HOME\dsh-adg-ptc\install.ps1   # Windows
```

要求 **Node ≥ 22**。

**安装脚本的参数**（两边行为等价，只是写法不同）：

| 参数 | 作用 |
|---|---|
| 不带参数 | 对**每个"能装 preset 的 profile"**逐个注入组探测，各自决定拿哪一份生成物 |
| 位置参数（`sh install.sh web desktop`；PowerShell 用 `-Profiles web,desktop`） | 只装指定的 profile 子集 |
| `--billion-context=auto\|on\|off`（PowerShell：`-BillionContext`） | `on` / `off` 是**整体覆盖**该注入组的探测结果，覆盖与探测不一致时脚本会多打一行黄字警告 |
| `--save-token=auto\|on\|off`（PowerShell：`-SaveToken`） | 同上，管另一个注入组 |

`auto`（缺省）的语义是"装了什么才注入什么"：脚本对**每个 profile** 探测 billion-context 是否挂着，据此决定 preset realm 的自动压缩要不要关（生成物按 bili/plain 分目录）。**派子代理要带哪些上下文工具名，由 `delegate` 在派发那一刻自动补入** —— 既不进系统提示词、也不进生成物；详见下面「上下文工具：派发时自动补入」一节。不传参数时它只挑 `dsh.profile.bundles` 里含 `@deepseek-ai/dsh-web-app` 的 profile —— 判据是 preset 注册服务由那个 bundle 声明，往缺它的 profile 里塞声明行会让该 profile 启动失败。

### 装完必须重启 dsh

**preset 的改动按"重启 + 新会话"验收，别赌热重载。** 装完重启 dsh，然后在**新建对话**里选「Adg PTC 模式」。重启之前 Adg PTC 模式仍在用旧组合运行，不要拿它做验证。

（`browser/` 与 `desktop/` 是例外：重跑一次安装脚本即生效，**不用重启**。但 `desktop/` 还有一层前提 —— 要真正驱动普通用户窗口，**调用它的那一次会话必须是完全权限**，否则受限令牌的 Low 完整性级别会被 UIPI 拦下、且是静默丢事件。）

### 装到哪里

`${DSH_HOME:-~/.dsh}` 是你的 dsh 用户根。每个稳定副本里**有哪些文件不是手写的**：`node tools/deploy-plan.mjs --list` 现算（从各模块 `package.json` 的 `files` / 入口声明 / import 闭包取并集），两份安装脚本都只消费它 —— 下表里的文件数就是它的读数。旧说明里的 `$xxxFiles` 清单变量已不存在。

| 仓库里的路径 | 安装到 | 生效方式 |
|---|---|---|
| `preset/`（preset 的源文件） | 先由 `tools/gen-preset-bundle.mjs` 生成 bundle（生成物落在被 `.gitignore` 排除的 `bundle/adg-<味道>/`，**产物不入库、不许手改**），再按味道拷到它的稳定目录 `${DSH_HOME:-~/.dsh}/bundles/dsh-adg-ptc`（以及按味道加后缀的其余目录，如 `...-bili` / `...-weave` / `...-bili-save-token-weave`；完整清单用 `node tools/resolve-flavor.mjs --list` 现取），并把包名 `dsh-adg-ptc` 写进目标 profile 的 `dsh.profile.bundles` | **重启 dsh** + 新会话 |
| `skills/`（`skills/<名字>/` 整目录：`SKILL.md` + 附属的 `scripts/`、`review-prompt.md` 等） | `${DSH_HOME:-~/.dsh}/skills/<名字>/`（整目录拷贝） | 用户技能根是热加载的，立即生效 |
| `browser/` | `${DSH_HOME:-~/.dsh}/browser/` | 重跑安装脚本即生效，**不用重启** |
| `desktop/` | `${DSH_HOME:-~/.dsh}/desktop/` | 重跑安装脚本即生效，**不用重启**（但**调用它的那一次会话**要驱动普通用户窗口必须是完全权限） |
| `subplugins/notify/` | 稳定副本 + `dsh plugin --profile <p> add "file:<稳定副本>"` | **重启 dsh** + 新会话 |
| `subplugins/delegate/` | 稳定副本 + `dsh plugin --profile <p> add "file:<稳定副本>"`（`install.*` 的 2b / 4c 段做的就是这个） | **重启 dsh** + 新会话 |
| `subplugins/settings/` | 稳定副本（`plugins/adg-settings/`，12 个文件）+ `dsh plugin --profile <p> add "file:<稳定副本>"`（`install.*` 的 2b / 4c 段做的就是这个） | **重启 dsh** 后左侧边栏「扩展」区与「更多 → 设置」才都出现「Adg 设置」入口；**页面里的改动保存即生效，不用重启** |
| `subplugins/skill-inject/` | 稳定副本（`plugins/adg-skill-inject/`，9 个文件，含 `package.json`）+ `dsh plugin --profile <p> add "file:<稳定副本>"`（`install.*` 的 2b / 4c 段做的就是这个） | **重启 dsh** + 新 Adg 会话 |
| `subplugins/turn-bookmarks/` | 稳定副本（`plugins/adg-turn-bookmarks/`，9 个文件）+ `dsh plugin --profile <p> add "file:<稳定副本>"`（`install.*` 的 2b / 4c 段做的就是这个；`install.sh` 覆盖同一批包） | **重启 dsh** + 新会话 |
| `subplugins/tool-parallel/` | 稳定副本（`plugins/adg-tool-parallel/`，7 个文件）+ `dsh plugin --profile <p> add "file:<稳定副本>"`（`install.*` 的 2b / 4c 段做的就是这个；`install.sh` 覆盖同一批包） | **重启 dsh** + 新会话（**标准模式与 Adg 模式都应有该段**；PTC 会话多一句 `run_code` 特例，标准模式不含 `run_code`；子代理那侧也有该段） |
| `subplugins/harness-identity/` | 稳定副本（`plugins/adg-harness-identity/`，10 个文件）+ `dsh plugin --profile <p> add "file:<稳定副本>"`（`install.*` 的 2b / 4c 段做的就是这个；`install.sh` 覆盖同一批包） | **重启 dsh** + 新会话后系统提示词里开头那行 `You are an AI agent…` 与 checkout 段、Web GUI 段三段平台默认话术都不再出现 |
| `subplugins/sandbox-notice/` | 稳定副本（`plugins/adg-sandbox-notice/`，7 个文件）+ `dsh plugin --profile <p> add "file:<稳定副本>"`（`install.*` 的 2b / 4c 段做的就是这个；`install.sh` 覆盖同一批包） | **重启 dsh** + 新会话后跑 `run_code`，结果末尾才不再有那句状态声明 |
| `subplugins/pinned-sessions/` | 稳定副本（`plugins/adg-pinned-sessions/`，7 个文件）+ `dsh plugin --profile <p> add "file:<稳定副本>"`（`install.*` 的 2b / 4c 段做的就是这个；`install.sh` 覆盖同一批包） | **重启 dsh** + 新会话后侧边栏会话树最上方才出现「关注」目录 |
| `subplugins/scroll-memory/` | 稳定副本（`plugins/adg-scroll-memory/`，7 个文件）+ `dsh plugin --profile <p> add "file:<稳定副本>"`（`install.*` 的 2b / 4c 段做的就是这个；`install.sh` 覆盖同一批包） | **重启 dsh** + 新会话后，切走再回来 / 重启重开该会话才回到上次阅读位置 |
| `subplugins/super-power/` | 稳定副本（`plugins/adg-super-power/`，14 个文件）+ `dsh plugin --profile <p> add "file:<稳定副本>"`（`install.*` 的 2b / 4c 段做的就是这个；`install.sh` 覆盖同一批包）；每次安装都用出厂种子整份覆盖 `${DSH_HOME:-~/.dsh}/adg-super-power.md`（不再只种一次） | **重启 dsh** + 新会话后输入框四周才出现那圈绿光晕；之后换开关 / 改正文下一步 pre-step 即生效 |
| `subplugins/effort-scrub/` | 稳定副本（`plugins/adg-effort-scrub/`，7 个文件）+ `dsh plugin --profile <p> add "file:<稳定副本>"`（`install.*` 的 2b / 4c 段做的就是这个；`install.sh` 覆盖同一批包） | 首次装进 profile 那一次要**重启 dsh** 让客户端加载新包；之后改界面（`client.js`）**既不用重启、也不用刷新页面**就生效（2026-12-14 用户验收确认） |
| `subplugins/windows-notifier/`、`subplugins/subagent-mgm/`、`subplugins/bigger-choice/`、`subplugins/git-bash/`、`subplugins/maximize/`（并入本仓库维护的上游插件） | 稳定副本（`plugins/<包名>/`：windows-notifier 15 / subagent-mgm 5 / bigger-choice 6 / git-bash 8 / maximize 4 个文件）+ `dsh plugin --profile <p> add "file:<稳定副本>"`（`install.*` 的 2b / 4c 段做的就是这个；`install.sh` 覆盖同一批包） | **重启 dsh** + 新会话；界面类（模型框 / 全屏 / 子智能体面板 / git-bash 配置页）随 web 客户端加载 |
| `subplugins/tool-timeout-mgm/` | 稳定副本（`plugins/adg-tool-timeout-mgm/`，8 个文件）+ `dsh plugin --profile <p> add "file:<稳定副本>"`（`install.*` 的 2b / 4c 段做的就是这个；`install.sh` 覆盖同一批包） | **重启 dsh** + 新会话后，设置页「run_code 超时」才被同步进运行时；页面里改该值即时生效、不用重启 |

### 从 `adg-ptc-parallel` 改名成 `adg-tool-parallel` 的迁移顺序

早先这个模块叫 `adg-ptc-parallel`（目录 `subplugins/ptc-parallel/`），只对 **PTC 呈现**的 agent 注入；现在叫 `adg-tool-parallel`，对**每个** agent 都注入，正文降级成"通用并发指引 + 一句 PTC 特例"。**两个包不能共存**：同一进程里两个插件都会在 `agent/created` 注册同类 section，系统提示词里会出现两段近似的话。顺序：

1. `dsh plugin --profile <p> remove adg-ptc-parallel` —— 它是 pnpm 的直通命令（`dsh plugin --help` 明说 "forwarding the remaining arguments to pnpm"），跑完会 `reconcile` 一遍 bundle 选择：`node_modules/adg-ptc-parallel` 与 `dependencies` 那一行被删掉，`dsh.profile.bundles` 里那条**也会一并剔除**（`reconcile` 只保留"仍是依赖且声明了 `dsh.bundle`"的名字）。跑完仍要按下面第 4 步读回三格复核，不拿它的返回码当证据。
2. 删掉用户根下的旧稳定副本 `${DSH_HOME:-~/.dsh}/plugins/adg-ptc-parallel/`。
3. 重跑 `install.ps1`：2b 段按 `node tools/deploy-plan.mjs` 的表建 `plugins/adg-tool-parallel/` 稳定副本，4c 段逐 profile `dsh plugin add` 并读回断言三格。
4. **重启 dsh** + 新建对话验收；`dsh plugin --profile <p> list` 里应只剩新名。

`node_modules` 被正在运行的 dsh 占着时 `pnpm` 会报 `os error 32`：那是**预期**，先关掉 dsh 再删/装，不要杀进程硬删。

## 上下文工具：派发时自动补入

有**四个可选的外部插件**会往全局工具层注册工具，而它们给模型看的指令与通知只看自己的配置、不看这个请求到底有没有那些工具 —— 子代理手上没有那些工具时，就会出现"通知让我去调 `save_token_expand`，可我没有这个工具"。

**这件事由 `delegate` 自己承担，调度者不用记名字、也不用写进任何地方：**派发时若给了 `tools`，它会把**本机真注册过**的上下文工具补进那次工具面（点名的在前、自动补的在后、重复只算一次），并在返回的 `tools_note` 里报一句「另自动补入上下文工具 N 个：…」；省略 `tools`（＝继承全部）不补，也不会因此少给。判据是平台 `restrict()` 用的同一张校验表 `restrictableNames` —— **装了的才出现，没装的静默跳过**，所以既不会给一个不存在的名字（那会让整次委派抛 `names unknown global tool`），也不会把名字写死在任何地方。映射表只有一份（`subplugins/delegate/lib/context-tools.mjs`），新增一个相关插件只加一条 `{ key, package, tools }`；系统提示词里那段"请把工具名一并写进 `delegate` 的 `tools`"的旧说明已随 `adg-context-tools` 插件一起退场（老 profile 的 `dsh.profile.bundles` 里若还留着它，安装脚本会摘掉并打一行「已停用旧的 adg-context-tools」，摘掉即停用，`node_modules` 里的残留不用管）。

| 组键 | 包名 | 自动补入的工具名 |
|---|---|---|
| `billion-context` | `billion-context` | `compress` / `decompress` / `search_context` / `acp_status`（`acp_cache` 是纯诊断，故意不收） |
| `save-token` | `dsh-plugin-save-token` | `save_token_expand` |
| `compaction-weave` | `dsh-compaction-weave` | `context_compact` / `history_list` / `history_search` / `history_read` |
| `dsh-adg-compact` | `dsh-adg-compact` | `fold` / `unfold` / `recall` / `budget` / `delay` |

安装期现在只保留一个**与工具列表无关**的差异：挂了 billion-context 的 profile 会给 preset realm 的 `compaction-basic` 注入 `config.auto: false`（否则 bili 与 dsh 自带自动压缩会抢同一段历史）。因此安装脚本仍按 bili/非 bili 生成两种 bundle；`--save-token` / `--compaction-weave` 旗标与对应目录名保留兼容，但它们与工具名无关。生成物里若出现旧的「本会话的上下文工具」说明，`tools/check-bundle-flavor.mjs` 会判错（报告行变成 `context-tools[LEAK N]`）。

**目录名不要写死**，以 `tools/flavors.mjs` 的 `dirNameFor(key)` 为准；`node tools/resolve-flavor.mjs --list` 可现取完整清单。

## 真实挂载验证

**静态自检证明不了挂载 —— 只有真实挂载算证据。** `node tools/check-preset.mjs` 是逐行文本扫描器、不是 YAML 解析器：exit 0 只说明"这些硬约束在文本上没被破坏"。做法：重启 dsh 后在**新对话**里选 Adg PTC 模式，再挂一个注入 `agentPresets` 的临时插件读运行期状态，判据是这几条：

- `agentPresets.resolve('adg-ptc')` 的 `.broken` 为**空** —— 它是"这份组合能不能用"的**唯一**判据，报的是具体哪一行起不来；
- `agentPresets.list()` 里能看到 `adg-ptc`。
- `compositionInventory()` 里**恰好一条**启用委派行（`agent`），且**没有** `tool-subagent-fork` 行。判据要写准：它报的是**模块名**，所以 `@deepseek-ai/dsh-tool-subagent` 出现的次数 = **1 条启用委派行 + 两条 `disabled: true` 的 codex / claude-code 行 = 3**，按"出现次数 = 委派行数（1）"去断言会误报失败。

后补的三样能力各自怎么算「到位」：

- `time-context` 那条注入**出现**：对话里每 10 分钟左右多一条带时间戳与「距上一条消息」的 user 消息（它是持久消息，不是提示词里的说明）。
- `document_*` 那条**按需出现**：让调度者先加载 `office` 技能，`document_render` / `document_convert` / `document_recalculate` 才进工具目录；加载前直接调用会得 `UNKNOWN_TOOL`。**它们只对调度者生效** —— 子代理手上没有 `skill` 工具、加载不了那个技能，所以别把这三个名字写进某次委派的 `tools`（那一次委派会抛 `names unknown global tool`）。
- 技能目录里**只有** `dsh-doc`（`SKILL.md` 在），没有 `dsh-upgrade-plugin`。

## 子代理与能力带

**没有固定名册。** 调度者每次委派都用 `delegate` 现给 `description` / `prompt` / `tools` / 可选 `persona` / `background`：`description` 是给用户看的一行；`prompt` 是子代理唯一的上下文（它看不到本会话）；`persona` 只在需要专门视角时才给，平台语义是**遮蔽**该子代理的部署 persona；`background` 缺省 `true`，也就是 continuable 可续跑 —— 能被接续、能被你 steer、能被调度者把后续任务接给同一个它。

`tools` 就是那一次的能力边界，而且是**硬的**：平台 `tools.restrict()` 让子代理可见的工具目录**恰好等于**这份名单（连 preset 自己注册的工具一起被裁）。两条派生事实：点名的未知名逐条写进返回的 `tools_note`；内置 deny 的五个名字（`agent` / `delegate` / `workflow` / `ralph` / `ask_user_question`）**点也点不动**。子代理要**问人**走 `adg-delegate` 的第二个工具 **`ask_user`**（不是平台那个 `ask_user_question`）：它是给得下去的提问通道，点名就进面；要人工介入的委派（登录墙 / 验证码 / 需要有人拍板）**都给上它**，否则子代理只能单向喊一声再停手，等下一次委派。

下表是**能力带 → 建议工具面**的对照（不是名册，也不是完整工具清单：能给的名单＝这次会话里已注册的那些名字）。拿不准可以**省略 `tools`** —— 子代理会拿到它继承到的全部（减去那几个永远不给的名字）；配面按「**完成这次委派的所有必需工具**」来配（不要为「以后可能用到」一次塞满），并注意**工具面在子代理创建那一刻就钉死**，它报缺什么只能**新派一个带那个工具的子代理**（`send_message` 只送字、给不了工具），产物用路径交接。带与带之间的越界（例如检索那一带碰上了写入需求）同样由子代理报回、调度者另发一条委派 —— 子代理之间不能直接互相转交。每行的「边界 / 缺口」写的是本环境的真实实现口径，不是宣传语：

| 能力带 | 建议工具面 | 何时派这一带 | 本环境的边界 / 缺口 |
|---|---|---|---|
| 文件与文档 | `read` / `read_image` / `write` / `edit` / `glob` / `grep` / `pwsh` / `job_list` / `job_output` / `job_kill` / `notify_user` | 检索定位、深入阅读与问答、批量整理归类、格式转换与文档生成；包括图片内容理解（`read_image`） | 图片内容理解走 `read_image`（需要模型路由支持图像输入）；文本类文档（PDF / Word / Excel / PPT）用本机已有工具提文本。OCR、人像/场景检索、跨设备传输**取决于本机工具链**：先探测可用工具，缺什么就直说「本机缺少 X，无法完成」并给替代方案，**不允许假装完成** |
| 系统与应用 | `read` / `glob` / `grep` / `pwsh` / `job_list` / `job_output` / `job_kill` / `notify_user`（GUI 闭环另给 `desktop/` 工具链） | 系统与硬件信息、设置修改、优化清理、故障排查、进程与服务控制；桌面软件启停/安装卸载与命令行调用、Android 模拟器上的 App、微信小程序 | 不依赖模拟点击的 **Windows API 路线可用**（PowerShell / CIM / P-Invoke）；软件侧优先 CLI / adb / winget / 软件自带接口。**GUI 闭环也有路**：`desktop/` 工具链（入口 `${DSH_HOME:-~/.dsh}/desktop/cli.mjs`，零依赖）能「`screen` 截屏 → `windows` / `uia` 定位 → `click` / `type` / `key` 合成输入 → 复核可观测变化」，`invoke --id` 还能在**目标应用实现了 UIA provider 时**用元素自带的 UIA pattern 语义操作（不移动真实鼠标、被遮挡也可能点到；pattern 的可得性随"这一次调用的令牌"变化，边界未量全，见 `desktop/testing-guide.md` 的未观测项）；**前提是这一次委派必须完全权限**（`danger-full-access`），受限会话的 Low 完整性级别会被 UIPI 拦下、且是**静默**丢事件（SendInput 照样报"已插入 N 个事件"）—— 所以只认 `CHANGED` 与 `CURSOR_LANDED`，不认调用返回；目标完整性级别更高时工具链会在注入前主动阻断。「完全权限下这条闭环真的成立」来自另一路完全权限会话的实测记载，**不得转述成你自己验证过**。`read_image` 有**两条互相独立的条件**：注册依赖持久 attachments 服务 —— 服务没挂上时这个名字没注册，**那一次委派会直接失败**（不是简单的"看不了图"）；即便注册了，执行时还要求当前会话路由声明图像输入，报错就如实说"看不了图"、改用可查询的状态量作答，不要假装看过。会改变系统状态的操作要先说明影响与回退；不可逆或高风险操作必须先停下、写明需要用户确认（由调度者转达） |
| 网页 | `read` / `read_image` / `write` / `edit` / `glob` / `grep` / `pwsh` / `web_fetch` / `job_list` / `job_output` / `job_kill` / `ask_user` / `notify_user` + `browser/` 工具链（**本次委派必须完全权限**） | 登录态下的站点操作、多步表单、点击与下拉选择、多页跳转抓取 | **本会话必须是「完全权限」（`danger-full-access`）—— 硬约束**（理由见下一节）；走 `browser/` 工具链（默认无头；需要人进去操作时才升级成有头窗口，登录态跨会话复用）；工具链不可用或目标本来就静态可取时**降级**成 `web_fetch` 单次抓取（只能取静态内容、不能交互），并在回答里说明是降级执行；撞上登录墙 / 验证码 / 二次验证时把有头窗口开好，**用 `ask_user` 直接问用户**（登录好了没 / 要不要继续），用户答完它当场接着干；`notify_user` 只是**单向补充**（喊人，不等回话）。截图可以用 `read_image` 自己看 |
| 全网检索 | `web_search` / `web_fetch` / `notify_user` | 多轮联网检索与多源资料综述，结论要带来源链接 | **联网侧只有 `web_search` / `web_fetch`**（另给 `notify_user` 做单向提醒），本地文件与系统级请求被硬性排除（这不是偏好）。天气、汇率、股价这类简单事实、以及一两次抓取就能答完的已知 URL 定点核对由调度智能体**直接回答**，不派子代理 |
| 本地检索与出处 | `read` / `glob` / `grep` / `web_search` / `web_fetch` / `notify_user` | 在本仓库/本机文件里定位实现、配置与出处 | **硬只读** —— 不建议给 `write` / `edit` / `pwsh`，真的改不动东西 |
| 编码改动 | `read` / `read_image` / `write` / `edit` / `glob` / `grep` / `pwsh` / `job_list` / `job_output` / `job_kill` / `notify_user` | 按已确定的方案改动工作区代码，并运行编译/测试自证 | 只在当前工作区内改动文件；不做需求解读、方案设计与系统级运维。能在本机真的跑起来、显示在屏幕上的界面改动后可自己截屏（`pwsh` 截屏 → `read_image` 看图）做**可选**自查；需要浏览器渲染的页面走网页那一带。`read_image` 有两条互相独立的条件：注册依赖持久 attachments 服务（没挂上时那一次委派直接失败），即便注册了、执行时还要求当前路由声明图像输入，报错就如实说明；视觉核对的归属仍是审查那一带 |
| 对抗性审查 | `read` / `read_image` / `write` / `glob` / `grep` / `pwsh` / `web_search` / `web_fetch` / `job_list` / `job_output` / `job_kill` / `notify_user` | 对已有改动做对抗性审查 | 只报告、**不修改被审对象与任何既有文件**。它手上的 `write` 只有一种用途：把程序化验证用的**临时脚本**写进平台临时目录、用完删除；`read_image` 让它能直接看截图做视觉核对；验证仍以只读命令或测试为主 |

**「一跳可达」是机制，不是偏好**：子代理的工具面里没有 `agent` / `delegate`（`adg-delegate` 的内置 deny 名单），开不了子代理；就算绕过去，平台的深度闸门也会当场抛 `subagent depth 2 exceeds maxDepth 1`（平台默认 `maxDepth` 就是 1）。

**能复用的能力不靠名册、靠技能**：某个领域有现成技能时，调度者把技能文件的**绝对路径**写进委派 prompt、要子代理先 `read` 再动手（渐进式披露：技能正文不占调度者每次请求的固定前缀）。

**调度者自己还带四件自动化任务工具**：`schedule_create` / `schedule_list` / `schedule_view` / `schedule_edit`（`@deepseek-ai/dsh-tool-schedule`，背后的 `schedule` 服务由 host 组合提供，与 dsh 内置的 standard / ptc preset 同形）。它们**只给调度者**：子代理调用会被 `subagent_session` 拒掉，所以永远不要写进任何一次委派的 `tools`。

## 浏览器能力需要完全权限

**结论先说：** 拿到浏览器工具链的那一次委派要做真正的浏览器自动化，**必须**让本会话处于 `danger-full-access`（界面 Permissions 选择器里 id 为 `danger-full-access` 的那一项，或 `/permission danger-full-access`）。在 `workspace-write` / `read-only` 下，本机的 Chrome、Edge 与 Brave **三家都起不来**，而且**无头不改变这个结论** —— 有头与无头在受限令牌下同形失败。

**根因（实测到这一层）**：沙箱在 Windows 上用受限令牌运行子进程，而该后端自己的文档把这条边界写在「已知限制」里 —— 受限孙进程的**管道 stdio 捕获不可用**（libuv 的管道 stdio 用有名管道，client 端打开所请求的写访问时没有任何 restricting SID 被授予）。Chromium 的 Mojo IPC 同样走有名管道，于是浏览器在**进程初始化阶段**就死掉，三家浏览器各有自己的失败签名（**签名本体不在这里复述**：三条签名的文本与判读口径见 `browser/AGENTS.md` 的「红线」一节）。同一批命令在 `danger-full-access` 下全部转绿。**换 stdio 救不了浏览器**（它要的是进程内部 IPC，不是它自己的 stdout），`--no-sandbox` / `--single-process` / `--no-zygote`、把 profile 放进工作区或临时目录**都试过、全部无效**。

**这条约束无法从 preset 侧修掉**，逐条原因（都是源码级事实）：

| 问题 | 结论 |
|---|---|
| 父智能体能否给子智能体指定权限范围？ | **不能**。子代理工具行的实例配置里根本没有沙箱相关项 |
| 能否用 preset 文件改默认权限范围？ | **不能**。沙箱模式、权限预设、审批三行都在宿主的部署文件里；模式解析是"请求 > 会话事件 > 部署默认"，**没有 preset 侧入口** |
| 子代理能否自己升权（带 `sandbox_permissions` + 用户批准）？ | **不能**。委派时子会话的审批策略被**钉成 `never`**，策略 `never` 对审批请求直接判拒、**不弹窗** |
| 父级切换权限后，已经在跑的子代理会跟着变吗？ | **不会自动跟**。权限在**委派那一刻**就被捕获并写进子会话 ⇒ 新权限只对"切换之后**新开的**子代理"生效。事后的补救只有一条：**重派**（停掉旧的、新开一个）—— 子代理自己升不了权，也没法被事后改权限 |

**能把子代理送进完全权限的前提只有一条：你在会话里把权限切到 `danger-full-access`。** 切完之后要把新权限交给那个已经派出去的子代理，只有一条路：**新建委派**（旧的先停掉再重派）。**不要等它原地自己变得能用** —— 子代理自己升不了权。

**派发前的处置 = 一道问你的闸门 + 一条它自己判定的口径**（提示级，不是权限强制）。**注意：persona 里已没有浏览器那一段，下面两条因此没有载体去自动执行 —— 它们只是本文写下的做法，执行靠自觉**（见 `preset/design.md` 的「退场结论」）；真正有载体的只有子代理那半：`skills/adg-browser-use/SKILL.md` 的「权限前提」要求「调用我的那次委派必须完全权限」，撞上受限就停手如实报回。

1. **派发前问权限**：调度者先读自己上下文里那行 `Current DSH file policy:`，不是 `danger-full-access` 就先问你，选项是「已切到完全权限，继续派发」／「改用降级方案：只做静态抓取（不能交互）」／「暂不做这项网页操作」。你答已切换后它会**先确认那行真的变了**再派发；没变就如实说没切成功。
2. **模式由调度者自己判定，不再问你**：完全确定这次不需要登录 / 验证码 → **无头**；确定要登录或过验证码 → **有头**；拿不准 → **先无头**，真撞上登录墙 / 验证码再换成有头（换法只有一条：`launch --headed` —— 优雅关掉无头实例、同 profile 同端口开有头窗口，登录态留在原地）。判定的结果会**写进委派文本**（例：「本次先无头开工；撞上登录墙就 `launch --headed` 换有头并停手报回」）—— 子代理问不了你，委派里没写它只能按工具默认（无头）开工。同一条委派的续派 / 重派、以及沿用的同一个实例都用已定模式。**你主动说了模式 → 照办**，并在交付里写明这是你的要求。**工具层的默认值没改**：不给旗标仍是无头，变的只是**谁来决定这一次用哪种模式**。

**刻意没做的事**：本可以把这道闸门做成**确定性拒绝**（`dsh-tools` 的 `tools[].pre-execute` 钩子真实存在，非放行的判定会带 `reason` 变成一次工具错误）—— 没这么做，是因为它会把一条"流程提醒"升级成硬拦（连你想降级执行也会被一并挡掉），而要做对就得再起一个包、一条部署路径与一套测试，收益与体积不成比例。

## 登录墙与验证码：人工介入协议

**能让你手动去登录／过验证码，而且这是默认路径，不是失败。** 需要登录态才拿得到目标时，调度者就该照常派发、请你手动登录一次 —— 它**不许**在派发前就禁止子代理登录，也不许为了回避登录先降级成静态抓取；**只有你明确说过「不想登录／不想验证」时才走收手那条路**。分工是：子代理**把有头窗口开好** → **用 `ask_user` 直接问你** → 你在这个会话的卡片上作答 → **答复直接回到它手上，它当场接着干**（复核登录态、继续取内容）。没有谁来"转达"，也不需要它停手等你重派。撞上登录墙时它**也会**用 `notify_user` 给你发一条**单向**提醒（写清卡在哪、你要做什么）—— 那是补充，不是问答通道：`notify_user` 不阻塞、不等回话，谁也没法在它上面回答你。

**为什么不是把 `ask_user_question` 给子代理（源码级事实）**：`ask_user_question` 按 preset 注册给调度者，而用户提问服务在带上调用者 agent 时只认 **live runtime root**；被委派的子代理会拿到 `DELEGATED_CALLER`，那句错误文本自己就规定了做法 —— 「human interaction is unavailable while the calling agent is owned by another live agent; **include the unresolved question or decision in the child agent's final result**」。所以**不要**指望把平台的 `ask_user_question` 交给子代理（它就在内置 deny 名单里，点名也进不去）。`ask_user` 不是绕过这条边界，而是**换一个真的 live root 去问**：子代理调它时，`adg-delegate` 用建立这个子代理时记下的那个**调度者实例**去调 `userQuestions.ask({ questions, agent: 调度者 })` —— 服务侧的每条断言照旧成立，卡片因此落在**调度者与用户对话的那个会话**里（也就是你正在看的这个），答复再顺着这次调用回到子代理手上。**已知限制**：那条"谁派了谁"的配对表活在插件的内存里，只在**同一个 dsh 进程**里认得出；重启 dsh 之后旧子代理若再调 `ask_user`，它会**如实抛错**、要求把未决问题写进最终结果（不会退化成"以它自己的名义问"那种看起来问过了却没人能答的状态）。

| 你的回答 | 调度者做什么 | 子代理做什么 |
|---|---|---|
| 「我去手动登录／过验证，已完成」 | 重新派发**同一个**浏览器子代理，带上它上一轮报的「CDP 端口 / profile 目录」与「用户已完成」 | **CDP 重连那个已有实例**继续，**不新开浏览器**（登录态在旧实例的 profile 里） |
| 「不想登录或验证」 | 停手，如实汇总「因为未登录，X 拿不到」 | 停手；不绕过、不换路径再试、不拿别的来源冒充 |
| 「试过了还是被挡」 | 停手，把结论交回你换方案（想再试就照常重派 —— 默认**不设次数上限**） | 停手，报「人工验证未通过」并说明还能换的方式；不自己反复催、也不换路径偷试 |
| 「换种方式」 | 走降级路径（静态抓取／换来源），或按你的替代方案另发一条委派 | 说明这次拿不到哪些内容 |

**人工介入没有次数上限。** 需要你本人做的事 —— 登录／验证码／二次验证／切换会话权限／要你拍板的选择／要你在本机某处操作 —— **想做几轮就几轮**，这条口径对**所有子代理、所有任务**都适用（不只浏览器）。它买的是"别把还能请你帮忙错判成已经没救了"，否则智能体会过早放弃、甚至**事前**就禁掉某条路径。**唯一例外是你自己提出的**：说过「不要打扰我 / 别问我」→ 需要介入时直接如实报「因为没有打扰你，X 拿不到」，不许换路径偷试；说过「只介入一轮」→ 该任务最多请你介入一次。真正该收手的判据只有两个：**你说不想做**，或**你自己试过仍被挡**。

**同一份信息默认只在一个站点取。** 浏览器操作很贵，而在两个以上站点取同一份信息基本等于把同一份材料买了 N 次。所以调度者**默认不会**要求同一个信息在两个以上站点各取一遍 —— 除非 ① 你明确要多源 / 对比 / 交叉验证，② 那个站点拿不到、或各站数据互相矛盾，③ 交付物本身就是跨站点比较（比价、同款选型）。真要多源时**设计上**是让**一个**子代理在**一条**委派里串行跑完再合并（当前无载体执行这条：persona 精简后没有落点，见 `preset/design.md` 的「退场结论」）。

## 浏览器工具链与登录态资产

浏览器子代理用的不是"每个任务现写一个脚本"，而是仓库里的工具链：**一个入口** `cli.mjs`、**零依赖**（只用 Node 内建 + 全局 `fetch` / `WebSocket`，要求 Node ≥ 22）、**默认无头**（不抢焦点、不弹窗）、**实例活着就复用**。装完之后它在 `${DSH_HOME:-~/.dsh}/browser/`：

```powershell
node "$env:DSH_HOME\browser\cli.mjs" help        # 契约以它为准（选项、输出行、退出码）
node "$env:DSH_HOME\browser\cli.mjs" profile     # 排错第一站：profile / 端口 / 浏览器可执行文件 / 默认模式
node "$env:DSH_HOME\browser\cli.mjs" launch --url "https://example.com/a"     # 默认无头；活着的是同一种模式就复用（STATE=REUSED）
node "$env:DSH_HOME\browser\cli.mjs" status      # 活着吗、什么版本、现在哪种模式、开着哪些页
node "$env:DSH_HOME\browser\cli.mjs" launch --headed --url "https://example.com/login"   # 需要人登录时才用：优雅关掉无头实例，同 profile 同端口换成有头（STATE=SWITCHED）
node "$env:DSH_HOME\browser\cli.mjs" text --url "https://example.com/a" --out page.txt
node "$env:DSH_HOME\browser\cli.mjs" eval --file probe.js --match example.com
node "$env:DSH_HOME\browser\cli.mjs" tabs        # 看现在开着哪些页（清理前先看这个）
node "$env:DSH_HOME\browser\cli.mjs" close-tab --match hotels.ctrip.com   # 收掉自己开的那些页
node "$env:DSH_HOME\browser\cli.mjs" close       # 唯一让登录态落盘的动作
```

**默认模式为什么是无头**：日常自动化根本不需要人看窗口，而有头窗口会抢焦点、在任务里弹到你面前。**模式不是猜的** —— `/json/version` 的 `User-Agent` 里有没有 `Headless` 就直接决定了它是哪种模式（三家浏览器都成立，无需额外的状态文件）。想全局改默认值用环境变量 `ADG_BROWSER_MODE=headless|headed`（写别的值直接报错，**不静默回落**）；单次覆盖用 `--headless` / `--headed`。

**登录态是资产，不是每任务重来的消耗品。** profile 固定在 `${DSH_HOME:-~/.dsh}/browser-profile`、**与会话工作区无关**（工作区一换 profile 就换，正是"浏览器代理经常被登录拦住"的成因）。于是流程变成：第一次撞登录墙 → 你在那个有头窗口里登录一次 → 每次任务收尾 `close`（cookie 落盘）→ 之后同一个 profile 免登录。要沿用别处已有的 profile 就传 `--profile <绝对路径>`，**不要复制**目录。

**五条不变的行为**（不变量见 `browser/design.md`）：

| 行为 | 为什么 |
|---|---|
| `launch` 幂等：端口活着、模式也一致就 `STATE=REUSED`，**不重启** | 重启会丢内存里的会话态，而"你刚登录完"正是最不该被打断的时刻 |
| 换模式只能**显式**要求：`--headed` / `--headless` 才动手，且只有"活着的正好是另一种模式"时才换；换法唯一＝优雅关掉旧实例 → 等端口落下 → **同 profile 同端口**重开 | 静默统一模式会砸掉你刚登录的窗口；而"直接起第二个实例"根本不成立（同 profile 的第二个有头实例会把启动请求转交给活着的那个再自己退出，无头第二个直接硬失败） |
| 任务进行中**不 `close`**；只有本轮交互全部完成、你不再需要在窗口里操作时才 `close` | `close` 会关掉那个窗口；你可能正登录到一半 |
| 选页必须命中：`--match` / `--tab` 不命中就**报错**，不随便挑一页 | 静默挑错页会让"读到的内容"与"以为在读的内容"不一致 |
| **标签页不堆积**：`text/eval/shot --url <新地址>` 自己开的临时页读完自己收（`--keep` 才留）；存量用 `close-tab` 点名清；不点名不关、**也不许关到只剩 0 个页面** | "读得越多、页越乱"会留下成堆标签页；而关到 0 个页面等于绕过 `close`，你开着登录表单的页更绝不能被自动关掉 |

**边界（不做的事）**：不代填账号密码、不读取 profile 的 cookie 库、不做验证码识别与指纹伪装、不加 `--no-sandbox` 之类降权旗标、不引入 playwright / puppeteer；**不判断**哪一页"已经不需要了"。**登录永远由人在窗口里完成** —— 注意无头模式**没有可操作的窗口**，所以这一步的前提是先把模式升级成有头（同 profile 同端口，登录态留在原地）；无头与有头在受限令牌下**同样起不来**，所以升级模式并不能绕开"需要完全权限"那条硬约束。

## 怎么用

1. 新对话选择 **Adg PTC 模式**，直接说需求。
2. 调度智能体自己负责意图理解、任务拆解、调度与汇总，先判断范围再派发：

派给谁**按上面「子代理与能力带」一节那张表给这一带配 `tools`**（候选工具面、这一带的边界都在那张表里，本节不逐带重复）。只举三个对应关系示意：文件与文档（检索、整理、转换、生成）→ 文件与文档那一带的工具面；系统 / 硬件 / 设置 / 清理 / 故障排查、软件与 App 操作 → 系统与应用那一带；网页登录 / 填表 / 点击 / 多页抓取 → 网页那一带（**需本会话为完全权限**；默认无头，要人工登录或过验证时才换成有头窗口）。

3. 需要多个子代理时，它在同一条回复里并行启动多个委派，而且**一律以后台方式派出**（`delegate` 的 `background` 缺省就是 `true`，不要改成前台）—— 只有后台的可续跑子代理才能被你在界面上发消息、随时停掉。后台不等于结果丢了：子代理结算时会带着收尾正文**唤醒**调度者，后续步骤照常接上，**没有可以阻塞的例外**。
4. 子代理的返回值只是给调度智能体汇总用的中间材料，不是给你的最终答复；最终交付由调度智能体整理后给出。
5. 它做的大产出会**分段交付**（先给结论 / 证据位置 / 未验证的梗概，再分段给大正文）：子代理的单条输出有上限，截断是正常结局（不是失败），被截断时**设计上**是接回同一个子代理续写、而不是重做一遍（能不能真接回来**未观测**，量法见 `preset/testing-guide.md` 的未观测条目）。

**为什么不设 token 预算**：本 preset **不压低任何体积旋钮** —— 上下文压缩阈值、单条工具结果的截断长度、检索与抓取的上限一律用插件**出厂默认值**，persona 里也不写"你能读多少 / 结论写多长"。理由：截断会把工具**已经取到**的事实切掉（模型只能重取、换查询或拿残缺证据下结论，三者都比不裁更贵）；提前压缩不可逆（过了压缩点一切只能基于摘要）；写在 persona 里的预算会把子代理的注意力从"把事情做对"挪到"别写太多"。

## 怎么加一份能力

**没有智能体名册可加**：可复用的能力与经验都做成技能 —— 一个目录 `skills/<名字>/`，正文写在 `skills/<名字>/SKILL.md`；技能可带附属文件（如 `scripts/check-docs.mjs`、`review-prompt.md`），`install.*` 会把**整个技能目录**拷到 `${DSH_HOME:-~/.dsh}/skills/<名字>/`。

技能正文若要自报脚本位置（如 `agent-sediment` 的 `sediment.mjs`），就按这个落点写成一条锚点 —— 注入式技能拿不到 `resourceBase`，不写锚点模型只能靠猜。代价说清：**换 harness（Claude Code、Cursor 等）或换自定义技能根时，这一行是错的**，要人手动把前缀换成实际安装位置。这条说明只写在这里与本仓账本、**不写进技能正文**：对 DSH 里的模型它是每轮请求的常驻成本，对别的 harness 也只降低「不找脚本直接写文档」的概率、免不了每会话找一次。

技能按**渐进式披露**使用：调度智能体只把技能文件的**绝对路径**写进委派 prompt（不要内联、不要复述技能正文），子代理先 `read` 那份文件再动手 —— 技能正文因此不占调度者每次请求的固定前缀，谁用谁读。

**用户技能根是热加载的**：把技能目录放进用户根立即生效，不用重启 dsh。

改完在仓库里跑一次自检：

```sh
node tools/check-preset.mjs
node tools/check-subplugin-deploy.mjs   # 子插件的部署清单是否覆盖了它 package.json 声明的入口（files/main/exports/dsh.*）与运行期 import 的每个文件
```

通过（exit 0）即可。动了哪个模块就再跑那个模块的测试：`cd subplugins/delegate && node --test test`、`cd browser && node --test test`、`cd desktop && node --test test`、`cd subplugins/notify && node --test test`、`cd subplugins/settings && node --test test`、`cd subplugins/skill-inject && node --test test`、`cd subplugins/tool-parallel && node --test test`、`cd subplugins/turn-bookmarks && node --test test`、`cd subplugins/harness-identity && node --test test`、`cd subplugins/sandbox-notice && node --test test`、`cd subplugins/tool-timeout-mgm && node --test test`、`cd subplugins/pinned-sessions && node --test test`（DSH 沙箱里一律加 `--test-isolation=none`）。自检还会核对承载体积旋钮的那三行是否完好（行在、包名对、没被关掉、`config:` 里没有插件不认识的键）；本 preset 刻意不覆盖任何旋钮，所以它打印出来的是插件出厂默认值。

## 设置页（Adg 设置）

装好 `subplugins/settings/` 子插件并**重启 dsh** 之后，左侧边栏「扩展」区与「更多 → 设置」都会出现 **Adg 设置** 入口，点开是同一个页面（它只承载本仓库第一方子插件的行为开关）。当前它承载六组配置：

**技能注入（`adg-skill-inject`，五个内容设置）**

| 配置项 | 默认 | 改掉之后 |
|---|---|---|
| 启用注入 | 开 | 总开关；关掉之后调度者与全部子代理都不再收到技能正文和自定义正文（下一轮请求即生效，不用重启） |
| 统一注入（调度者＋子代理） | 空（子代理默认不收技能） | **有序**技能目录名列表，可增删、上移/下移、清空：出厂为空，需要共享给子代理时手动加入；加入本组的技能按列表顺序读各自的 `skills/<技能>/SKILL.md` 正文，同时注入调度者与全部子代理（下一轮组装即生效，不用重启）。每组最多 50 个不同技能，单个名字最多 100 字符 |
| 仅调度者注入 | 依次为优雅准则（`agsi-elegance`）、沉淀准则（`agent-sediment`） | **有序**技能目录名列表，同样的控件与上限；出厂两项都只追加给调度者（在统一组之后），任何子代理都收不到；调度者默认由此依次收到两份正文。与统一组同名的项在调度者那里忽略：统一组优先、只收一次。两组合计最多 100 个不同技能 |
| 注入正文 | 空（＝不追加） | 自定义文字与两块技能清单独立，**永远追加在所有技能正文之后**；留空 / 全空白＝不追加；上限 20000 字符。调度者始终排在两组技能之后 |
| 正文也注入子代理 | 关 | 打开后子代理也收到这段自定义正文（排在统一组技能之后；出厂统一组为空，因此默认只收到自定义正文；下一轮派出的子代理即生效，不用重启）；只影响自定义正文，不改变两块技能清单的归属 |

旧键 `skillInjectSkills` / `skillInjectSkillsSubagent` 已退役、不迁移；旧设置文件缺新键时直接用上面的新默认，自定义正文两键已有值保留。设置规范化读取时静默忽略旧键（不报 unknown、不告警），下次保存只写新键。

**通知（`adg-notify`，三项）**

| 配置项 | 默认 | 改掉 / 关掉之后 |
|---|---|---|
| 通知默认标题 | `DSH 通知` | 换成你认得出的标题；某一次 `notify_user` 自己带了 `title` 时按那次的来 |
| 响提示音 | 开 | 关掉之后静音弹出（那一次调用显式传 `silent` 也照旧） |
| 通知常驻 | 开 | 关掉之后按 **8 秒**存活投递（会写 `ExpirationTime`）；实测屏幕上在**约 17 秒内**消失（系统回收有粒度，见 `subplugins/notify/testing-guide.md`）；开着＝常驻，直到你处理 |

**工具超时（`adg-tool-timeout-mgm`，一项）**

| 配置项 | 默认 | 改掉之后 |
|---|---|---|
| run_code 超时 | 300 秒 | 决定「省略 `timeoutMs` 的 `run_code`」的默认执行预算（范围 1–3600 秒）；保存即生效、不用重启（每次 `run_code` 出队前重读该值并同步进 PTC 运行时） |

**去除固定段（`adg-harness-identity`，两项）**

| 配置项 | 默认 | 改掉之后 |
|---|---|---|
| 对哪些预设生效 | 只勾 `adg-ptc` | 只对勾选的 preset 会话去掉系统提示词里那三段固定话术；全部取消＝哪个预设都不动。保存后新建会话按新名单走（旧会话不补挂） |
| 段过滤管理 | 全部过滤（＝现状） | 逐段列出会被过滤的三段（段名 / 原文预览 / 当前状态）；勾某段「不过滤」即豁免它（fail-open，不遮蔽）。受保护段（complete）永不被过滤——遮蔽它会让那条 section 连同 complete 标志随同名整条替换一并丢失、提示词回落成其余非空段（不是空串）；页面在运行时无法判定 complete，其余段请谨慎。改动只对新建会话生效 |

**超能快捷键（`adg-super-power`，一项）**

| 配置项 | 默认 | 改掉之后 |
|---|---|---|
| 超能快捷键 | `Ctrl+Alt+Shift+S` | 一条键盘快捷键，用来**快捷开关当前会话的「超能」**（等同于点输入框四周那圈光晕）。点「重新绑定」后按下新的组合键即可（至少含一个修饰键）、点「恢复默认」回出厂值；保存即生效、不用重启（已打开会话下一次按键就用新绑定）。候选键名支持字母 / 数字 / `F1`–`F24` / `Enter` / `Escape` / `Space` / `Tab` / `Backspace` / `Delete` / `Insert` / `Home` / `End` / `PageUp` / `PageDown` / `↑↓←→`。 |

**子模型选择（`adg-delegate`，一项）**

| 配置项 | 默认 | 改掉 / 打开之后 |
|---|---|---|
| 允许 delegate 选择子模型 | 关 | 打开后，调度者用 `delegate` 派子代理时可现选子模型（`provider` / `model` / `reasoning_effort`）；可选模型来自「子智能体」设置里的「允许 Agent 为子智能体选择模型」白名单（本页不放白名单，避免两处维护）。关闭时 `delegate` 只继承父模型、传了模型参数会报错。保存后下一次委派即生效、不用重启。派发前 agent 想知道能选哪些，可调 `list_delegate_models`。 |

**存在哪**：`${DSH_PROFILE_DIR:-${DSH_HOME:-~/.dsh}}/adg-settings.json`（**优先 profile 目录**；本机实际就是 `<profile>\adg-settings.json`，不是用户根那份。原子写；删掉它就回到出厂默认）。页面「当前生效」区逐项标出**这个值从哪来** —— 设置文件 / 插件 Config（行 `config:` 兜底）/ 内置默认，三层优先。**保存即生效、不用重启**：消费方每次调用都重新读那份文件（注入插件在每次组装系统提示词时重读，所以下一轮就换）。

**它同时是一套框架**：加一项配置 = 在 `subplugins/settings/lib/schema.mjs` 的 `FIELDS` 加一条登记（`key` / `kind` / `default` / 界 / `group` / `labelKey` / `hintKey` / `consumer`）+ 在 `subplugins/settings/client.js` 的 `DICT` 补 zh / en 两条文案 —— 宿主半边、页面组件、路由与校验都不用动（客户端从 `fields[]` 拿界，不自己定义界）。**新配置项必须先问用户**：只有用户点名要的项才进 `FIELDS`；`adg-notify` 的 `appId` / `timeoutMs` / `scriptPath` / `powerShellPath` 这类**技术类键刻意不进页面**（本机路径或排错旋钮，暴露出来只会让人改坏）。要给某一项接上真正的消费方，先读 `subplugins/settings/AGENTS.md` 与 `subplugins/settings/design.md` 的「加一项配置的 5 步」。

## 故障排查

| 症状 | 先看这里 |
|---|---|
| 装完没有「Adg PTC 模式」可选 | 重启 dsh 了吗？装的是**能装 preset 的 profile** 吗（判据：该 profile 的 `dsh.profile.bundles` 含 `@deepseek-ai/dsh-web-app`）？ |
| 调度者手上根本没有 `delegate` 工具（开不了任何子代理） | 那个 profile 没装 `adg-delegate` 子插件。重跑 `install.*`，读回时确认 `adg-delegate` 三格齐；它是全局层工具，不在 preset 源文件里 |
| 某次委派里子代理没拿到上下文工具 | 先读返回的 `tools_note`：没有「另自动补入上下文工具 N 个」这句＝那次没给 `tools`（省略时子代理继承全部，本来就不补）；有这句但 N=0＝这台机器一个相关插件都没装。刚装/卸过插件就重启 dsh 再派一次（补入只认本进程真注册过的名字，不读任何文件、也不缓存） |
| 子代理收到“去调 `compress` / `save_token_expand` / `history_*`”却没有这个工具 | 补入只认本进程真注册过的名字，不会凭空写入未装插件的工具名 —— 所以先确认那个 profile 真装了这个插件（`node tools/has-bundle.mjs ~/.dsh/profiles <profile> --package=<包名>`）；真装了却没有，就是那次没给 `tools` 或重启前的老进程 |
| 点名的工具名没进子代理的工具面 | 读 `delegate` 返回的 `tools_note`：那里逐条写着这次哪些点名的名字没生效（未注册 / 内置禁用） |
| `resolve('adg-ptc')` 的 `.broken` 非空 | 它报的就是起不来的那一行；最常见的是 composition 里的 `@deepseek-ai/*` 包名随 dsh 升级改了名（用旧名会报 `… never started`） |
| 改了预设但行为没变 | preset 改动**必须重启 dsh + 新会话**；`browser/` 才是"重跑安装即生效" |
| 浏览器起不来（命中 `browser/AGENTS.md` 的「红线」一节那三条沙箱失败签名里的任意一条） | 本会话不是**完全权限**。切到 `danger-full-access`，然后**新建委派**（已在跑的子代理不会自己跟上新权限） |
| 浏览器子代理说没有可操作的窗口 | 当前是无头实例：需要你操作时用 `launch --headed` 换成有头（同 profile 同端口，登录态留在原地） |
| 手改源文件后在名单里写了个没注册的工具名 | `dsh-tools` 的 `restrict()` 遇到未知名直接抛 `names unknown global tool …`，那一次委派当场失败；回 `node tools/check-preset.mjs` 看它报哪一行（经 `delegate` 的 `tools` 点名的未知名不会走到这里，它们被逐条写进 `tools_note`） |
| 装的时候 `pnpm` 报文件被占用 | dsh 正在运行。要真正装/换依赖先关掉 dsh；脚本会如实报告并继续 |
| `install.ps1` 在 Windows PowerShell 5.1 上直接解析失败 | 检查文件前三个字节是否仍是 `EF BB BF`：这个脚本**必须保留 UTF-8 BOM**，没有 BOM 时 5.1 会按系统 ANSI 代码页读它、中文变乱码 |
| 左侧边栏「扩展」区或「更多 → 设置」没有「Adg 设置」入口 | 那个 profile 没装 `adg-settings` 子插件，或者装完没重启 dsh（插件是挂载期注册的）。重跑 `install.*`，读回时确认 `adg-settings` 三格齐（`node_modules` 真目录 + `dependencies` + `dsh.profile.bundles`）；重启后两处都出现入口 |
| 在设置页里改了通知三项，通知没变 | 三处按顺序看：①页面上「当前生效」区每项的来源是「设置文件 / 插件 Config / 内置默认」—— 写盘成功后再看它是否变成「设置文件」；②消费方是 `adg-notify`，它在**下一次 `notify_user` 调用**时才读设置文件（`${DSH_PROFILE_DIR:-${DSH_HOME:-~/.dsh}}/adg-settings.json`，本机在 profile 目录下）（不用重启，但也不会回头改已经弹出来的那条）；③那一次调用自己带了 `title` / `silent` 参数就会压过设置页 |
| 设置页一直显示「加载失败」 | 宿主半边没挂上：先确认那个 profile 的 `adg-settings` 三格齐、且重启过 dsh（`/api/adg-settings/settings` 是同源路由，另一个 profile 装没装不影响这一个） |
| 想知道某个结论"量过没有" | 先看本文末尾的「未观测」一节与各模块的 `**未观测**：` 条目；都没有的就是还没量过，别当成实测 |

## 许可

`preset` 的包清单（`preset/bundle.package.json`）与 `subplugins/notify/`、`subplugins/delegate/`、`subplugins/settings/`、`subplugins/skill-inject/`、`subplugins/tool-parallel/`、`subplugins/turn-bookmarks/`、`subplugins/harness-identity/`、`subplugins/sandbox-notice/`、`subplugins/tool-timeout-mgm/`、`subplugins/pinned-sessions/` 的包清单都声明 **MIT**。仓库里没有单独的 `LICENSE` 文件；以包清单里的字段为准。

## 未观测

**未观测就地写在它所属模块的文档里，本文不留副本、也没有集中台账**：要判"这条量过没有"，就去该模块的 `design.md` / `testing-guide.md` 里搜 `**未观测**：`，命中处紧跟的一行就是它的量法。跨模块的那几条（编排层规则是否被遵守、不确定时是否先问用户、截断后是否接回续写）不按单个模块切分，所以就地写在 `preset/design.md` 与 `preset/testing-guide.md` 里。

**现行规范（引用任何结论前先看）**：**未观测不许写成实测，也不许写成"不可观测"** —— 每条未观测都必须给出量法与可复跑的判据。引用别人记载的实测必须写明来源，**不得写成自己验证过**。版本区文档只描述当前项目状态，不写变更叙述 —— 变更史由 git 提交历史承担。

## 给 AI 的安装指令

1. `git clone <repo-url> <tempdir>`
2. **生成 bundle**：`node <tempdir>/tools/gen-preset-bundle.mjs bundle/adg-plain`（plain；`--with-billion-context` = bili、`--with-save-token` = save-token、`--with-compaction-weave` = weave，旗标可叠加。全部味道与对应旗标用 `node <tempdir>/tools/resolve-flavor.mjs --list` 看）。输出目录是位置参数；**不传位置参数才**落到缺省 `<tempdir>/bundle/adg-ptc/`，两种写法别混。它读 `preset/preset.yml`（显示元数据）+ `preset/agent.cordis.yml`（插件条目列表）+ `preset/bundle.package.json`（包清单模板），写出 `{cordis.patch.yml, package.json}`。**`bundle/` 是构建产物（在 `.gitignore` 里），任何情况下都不要手改生成物** —— 要改就改 `preset/` 下的源文件再重跑。目标 profile 装着哪个注入组就装哪个味道的产物（**手工装的时候别只装 plain**）；生成完顺手 `node <tempdir>/tools/check-bundle-flavor.mjs <那份文件> <味道键>` 验一遍。
3. **判断每个 profile 该拿哪个味道**：先 `node <tempdir>/tools/has-bundle.mjs "$DSH_HOME/profiles" <profile>` 逐组问一遍（缺省探测 billion-context，换组加 `--package=dsh-plugin-save-token` / `--package=dsh-compaction-weave`），再用 `node <tempdir>/tools/resolve-flavor.mjs --<组> …` 翻成"味道键 / 稳定目录名 / gen 旗标"。**每个 profile 只装它该拿的那一份**，不要把多份都链接进同一个 profile。
4. **装 bundle**：用 `plugin_manager` 的 `install_bundle`，`target` 给 bundle 目录的绝对路径 —— 包安装与 `dsh.profile.bundles` 选中由它自己完成，**不要**用 shell 命令复刻这两步。想让"仓库被删/被挪也不影响已装好的 dsh"，先把生成物整个拷到**它自己的稳定目录**（`${DSH_HOME:-~/.dsh}/bundles/` 下；**目录名不要写死**，以 `tools/flavors.mjs` 的 `dirNameFor(key)` 为准），再拿那个稳定目录当 `target`（`install.ps1` / `install.sh` 就是这么做的）。装完 `list_bundles` 里应能看到 `dsh-adg-ptc`。
5. 复制 `<tempdir>/skills/` 下**所有**目录 → `${DSH_HOME:-~/.dsh}/skills/<名字>/`：含 `SKILL.md` 的是技能目录（计入技能数），不含的（如 `no-prose` 依赖的资源目录 `poteto-mode/playbooks/eval.md`）也整目录照拷、只是不计入技能数（`install.*` 的对应步骤做的就是这件事）。
6. **装 `subplugins/notify/` 子插件**：把 `subplugins/notify/` 拷到一个稳定副本，然后 `dsh plugin --profile <p> add "file:<稳定副本>"`，并读回该 profile 的清单确认它真的在（`install.*` 的第 2b / 4c / 2b / 4c 段做的就是这个）。
7. **装 `subplugins/delegate/` 子插件**：同样拷一个稳定副本 + `dsh plugin --profile <p> add "file:<稳定副本>"` + 读回该 profile 的清单确认三格齐（`install.*`  的 2b / 4c 段做的就是这个）。它是**唯一的委派入口**：只装 preset bundle 而漏装它，调度者手上没有任何能开子代理的工具；它也**不会**出现在任何子代理的工具面里。
8. **装 `subplugins/settings/` 子插件**：同样拷一个稳定副本（9 个文件：`index.js` / `client.js` / `lib/schema.mjs` / `lib/skills.mjs` / `cordis.patch.yml` / `package.json` / `AGENTS.md` / `design.md` / `testing-guide.md`）+ `dsh plugin --profile <p> add "file:<稳定副本>"` + 读回该 profile 的清单确认三格齐（`install.*`  的 2b / 4c 段做的就是这个）。它注册的是「设置」里那一页 **Adg 设置**；没装它只是少一页设置，通知仍走出厂默认。
9. **装 `subplugins/skill-inject/` 子插件**：同样拷一个稳定副本（8 个文件：`index.mjs` / `lib/section.mjs` / `lib/user-settings.mjs` / `cordis.patch.yml` / `package.json` / `AGENTS.md` / `design.md` / `testing-guide.md`）+ `dsh plugin --profile <p> add "file:<稳定副本>"` + 读回清单确认三格齐（`install.*`  的 2b / 4c 段做的就是这个）。它**不注册任何工具**：在全局层监听 `agent/created`，按 preset 身份判定（白名单出厂只含 `adg-ptc`；改白名单只影响之后新建的会话）；白名单内调度者与子代理注册同一段，每次组装系统提示词实时读设置——总开关关整段为空；调度者收统一组（出厂 `[]`）→ 仅调度者组（出厂 `['agsi-elegance', 'agent-sediment']`，与统一组同名项忽略）→ 非空自定义正文，所以出厂默认依次收到优雅准则、沉淀准则；子代理只收统一组（出厂为空，默认不收任何技能），自定义正文仅在 `skillInjectTextSubagent` 为真时追加在最后。各技能按列表顺序现读 `skills/<技能>/SKILL.md` 正文、剥 frontmatter，缺文件只降级该技能——不依赖模型自觉 read；其他 preset 的会话一律不注入。它依赖第 5 步拷的技能文件；两组清单与正文开关**每次组装重新求值**，设置保存后下一轮即生效，不用重启。
10. **装 `subplugins/sandbox-notice/` 子插件**：同样拷一个稳定副本（7 个文件：`index.mjs` / `lib/strip.mjs` / `cordis.patch.yml` / `package.json` / `AGENTS.md` / `design.md` / `testing-guide.md`）+ `dsh plugin --profile <p> add "file:<稳定副本>"` + 读回清单确认三格齐（`install.*` 的 2b / 4c 段做的就是这个；`install.sh` 覆盖同一批包）。它**不注册任何工具**：在全局层监听 `tools/post-execute`，把 `run_code` 结果末尾由 PTC 渲染层追加的 `File sandbox enforcement is partial on this host.` 一行剥掉（只剥末尾整行、其它不动）。同一套稳定副本里还有 **`subplugins/tool-timeout-mgm/` 子插件**（7 个文件：`index.mjs` / `lib/user-settings.mjs` / `cordis.patch.yml` / `package.json` / `AGENTS.md` / `design.md` / `testing-guide.md`；`install.*` 的 2b / 4c 段做的就是这个；`install.sh` 覆盖同一批包）：它同样**不注册任何工具**，在全局层监听 `tools/execute`，在 `run_code` 出队前把设置页里的 `runCodeTimeoutSeconds`（默认 300 秒、1..3600）同步进 PTC 运行时的 `config.timeoutMs`，让省略 `timeoutMs` 的 `run_code` 按该秒数执行。同一批里还有 **`subplugins/pinned-sessions/` 子插件**（7 个文件：`index.mjs` / `client.js` / `cordis.patch.yml` / `package.json` / `AGENTS.md` / `design.md` / `testing-guide.md`；`install.*` 的 2b / 4c 段做的就是这个；`install.sh` 覆盖同一批包）：它同样**不注册任何工具**，只在侧边栏会话树**最上方**插一个「关注」目录（跨全部工作区的置顶会话 + 正在跑 / 子代理在跑 / 等答复 / 输出结束未读的会话；可折叠、不可删除；点开后暂留到切走；行上那颗图钉可置顶与取消置顶），宿主半边是空的 —— 数据本来就在 `workspaces.list` 的 `pinnedSessionIds` 与 `uiSession.sessionStatus` 里。同一批里还有 **`subplugins/scroll-memory/` 子插件**（7 个文件：`index.mjs` / `client.js` / `cordis.patch.yml` / `package.json` / `AGENTS.md` / `design.md` / `testing-guide.md`；`install.*` 的 2b / 4c 段做的就是这个；`install.sh` 覆盖同一批包）：它同样**不注册任何工具**，把每个会话最后的阅读位置（顶行锚点 + 行内偏移 + 原始 `scrollTop`）记在浏览器 `localStorage`，重开该会话时把视图对回上次位置、用户一动即让位、贴底不记忆；不落盘、不新增路由。同一批里还有 **`subplugins/super-power/` 子插件**（14 个文件：`index.mjs` / `client.js` / `lib/state.mjs` / `lib/text.mjs` / `lib/projection.mjs` / `lib/hotkey.mjs` / `lib/user-settings.mjs` / `lib/settings-file.mjs` / `defaults/adg-super-power.txt` / `cordis.patch.yml` / `package.json` / `AGENTS.md` / `design.md` / `testing-guide.md`；`install.*` 的 2b / 4c 段做的就是这个；`install.sh` 覆盖同一批包）：它同样**不注册任何工具**，把「超能」做成逐会话开关 —— 开着的会话在 **agent/pre-step** 被追加一条 user 提醒（整份 `${DSH_HOME:-~/.dsh}/adg-super-power.md`，包在 `<system-reminder>` 里），并在输入框四周画一圈绿色光晕；点光晕即关、关掉后换成同形同宽的灰色光晕（可点回）；状态只记「关」（上限 500 条），跨重启保留，开着的会话其子代理实时跟着开；安装每次用出厂种子**整份覆盖** `${DSH_HOME:-~/.dsh}/adg-super-power.md`（不再只种一次，长期定制改种子）。同一批里还有 **`subplugins/effort-scrub/` 子插件**（7 个文件：`index.mjs` / `client.js` / `cordis.patch.yml` / `package.json` / `AGENTS.md` / `design.md` / `testing-guide.md`；`install.*` 的 2b / 4c 段做的就是这个；`install.sh` 覆盖同一批包）：它同样**不注册任何工具**，在 composer 的模型位上接住指针手势 —— 按住左键左右拖即连续改当前会话的推理等级（松手才提交一次；未达 6px 位移阈值照旧开菜单；Esc 取消；提交失败自己收起），档位来自 `ctx.modelDirectories`（与 `/model` 弹窗同一份数据），失配时静默退化。
11. **拷两个本机操作工具链**：`<tempdir>/browser/` → `${DSH_HOME:-~/.dsh}/browser/`、`<tempdir>/desktop/` → `${DSH_HOME:-~/.dsh}/desktop/`（`install.*` 的第 2 / 2c 步做的就是这个：**先删后拷整个目录**）。两者都是用户根下的普通文件，重跑安装脚本即生效、**不用重启**；但 `desktop/` 还有前提 —— 要真正驱动普通用户窗口，**调用它的那一次会话必须是完全权限**，否则 UIPI 会静默拦下合成输入。
12. **校验（只有真实挂载算证据）**：挂一个注入 `agentPresets` 的临时插件，按「真实挂载验证」一节那三条判据核 —— `.broken` 必须为空、`list()` 里能看到 `adg-ptc`、`compositionInventory()` 里**恰好一条**启用委派行（`agent`）且没有 `tool-subagent-fork` 行（它报的是**模块名**：`@deepseek-ai/dsh-tool-subagent` 出现 3 次＝1 条启用 + 两条 `disabled: true`，按"出现次数 = 委派行数"断言会误报失败）。也可以直接 `node <tempdir>/tools/check-preset.mjs`（exit 0 表示通过），但它只是**文本扫描器**，上面那条真实挂载的校验不能省。
13. 明确告诉用户：**preset 改动与装了的那几个子插件（`subplugins/notify/` / `subplugins/delegate/` / `subplugins/settings/` / `subplugins/skill-inject/` / `subplugins/tool-parallel/` / `subplugins/turn-bookmarks/` / `subplugins/harness-identity/`、`subplugins/sandbox-notice/`、`subplugins/tool-timeout-mgm/`、`subplugins/pinned-sessions/`、`subplugins/scroll-memory/`、`subplugins/super-power/`、`subplugins/effort-scrub/` —— 后几个只有 `install.ps1` 装）都按"重启 dsh + 新会话"验收**（已挂载的会话不会中途换组合；唯一例外是 `subplugins/effort-scrub/` 的界面改动 —— 改完不用重启也不用刷新，直接拖即可）。重启后在新建对话里选择「Adg PTC 模式」。
14. 明确告诉用户：可复用的能力/经验都做成 `skills/<名字>/SKILL.md`，装到 `${DSH_HOME:-~/.dsh}/skills/` 后**热加载、立即生效、不用重启**；要让某次委派用上某份技能，就把它的**绝对路径**写进委派 prompt、要子代理先 `read`。