# AGENTS.md — super-power（`adg-super-power` 超能开关）

本模块是仓库的第十三枚第一方子插件：包名 `adg-super-power`，`cordis.patch.yml` 的行 id 与它同名。它把「超能」做成**逐会话**的开关 —— 开着的会话在 **agent/pre-step** 被追加一条 user 角色提醒（整份 `$DSH_HOME/adg-super-power.md`，包在 `<system-reminder>` 里），并在浏览器里于**输入框（composer 卡片）**四周显示一圈随主题配色的状态光晕（开为主题色柔光，关为珍珠白微光）；点光晕即关，关掉的会话显示珍珠白微光（可点回）。另有**键盘快捷键**（默认 `Ctrl+Alt+Shift+S`，可在「Adg 设置」里重新绑定 / 恢复默认）直接开关当前会话。状态只记「关」，因此跨 dsh 重启、跨机器导入的会话默认都是开的；开着的会话其子代理**实时**跟着开。设计细节在 [design.md](design.md)，判据在 [testing-guide.md](testing-guide.md)。

它由两个半边组成：
- **宿主半边** `index.mjs`：`agent/created` 时为每个 agent 建一份内存投影（`lib/projection.mjs` 的 `SuperPowerProjection`）并挂 `agent/pre-step` waterfall —— 每步入队前按开关与投影状态往 `decision.messages` 追加一条 user 提醒（整份正文或 follow/stop 一句话）；另开同源路由 `/api/adg-super-power/session`（读写某会话的开关）与 `/api/adg-super-power/config`（`GET` 当前快捷键的结构化载荷，见 `shortcutPayload()`）。
- **浏览器半边** `client.js`：按 `[data-composer-card]`（输入框那张圆角卡片）的矩形画光晕与四条命中带，点它写状态；会话 id 仍从 `[data-conversation-content]` 读。另监听全局 `keydown`：按下配置的快捷键即切换**当前会话**（与点光晕同一条 `toggle()` 路径），并监听设置页保存后派发的 `adg:settings:saved` 事件重取一次快捷键。
- **快捷键契约**：规范串（如 `Ctrl+Alt+Shift+S`）存在 `adg-settings.json` 的 `superPowerShortcut`（由 `adg-settings` 的设置页读写）；`lib/hotkey.mjs` 是解析/格式化/匹配的唯一实现，`lib/user-settings.mjs` 按文件契约宽容读它（缺/坏回落默认）。匹配一律用 `event.code`（与键盘布局、大小写无关）。

它**不注册任何工具**，不进 `KNOWN_TOOLS`，也不写进 `preset/agent.cordis.yml`。

## 命令

零依赖，只要 Node（`package.json` 声明 `>= 22`）。

```sh
cd subplugins/super-power && node --test test                        # 单元测试（纯函数 + 假 DOM 真跑 mount）
cd subplugins/super-power && node --test --test-isolation=none test  # DSH 沙箱（workspace-write）里必须加这个 flag
node tools/check-subplugin-deploy.mjs                               # 改过 install.ps1 清单或本包文件后必跑
```

## 红线

每条只写结论、理由与载体（**违反即返工**）。根 `AGENTS.md` 的「关键红线」同样适用。

| # | 红线 | 理由 | 载体 |
|---|---|---|---|
| R1 | 注入走 **`agent/pre-step` waterfall 追加一条 user 提醒**（`source.kind='super-power'`，`form` ∈ `full`/`follow`/`stop`），**禁止改回挂 `systemPrompt` 的两段 section**（旧 order 99 / 101 已撤）。 | 提醒要能表达"整份 / 重新激活 / 停用"三种过渡、进对话历史、被压缩后按投影重判；固定 section 只是"这轮渲不渲染"，既表达不了过渡、压缩后也补不回来。 | `index.mjs` 的 pre-step 接线 + `lib/projection.mjs`；`test/index.test.mjs`、`test/projection.test.mjs` |
| R2 | **注入源只有整份 `$DSH_HOME/adg-super-power.md` 一份**：种子 `defaults/adg-super-power.txt` 就是完整正文（`BEGIN/END` 围栏内的 预算 + 完整思维规范框架 + 尾句），`install.*` 每次安装整份覆盖过去。**禁止再单独读 `skills/thinking-framework/SKILL.md`**（框架已在种子里，再读就是同一段话发两遍），也禁止把正文另存一份进包。 | 同一段话只能有一个家：从技能文件另读一次 = 两份同文必然漂移、改一次要动两处。 | `lib/text.mjs` 的 `readInstructionText`；`test/seed.test.mjs`（围栏 / 尾句 / 一级标题）、`test/text.test.mjs` |
| R3 | **禁止把本插件行写进 `preset/agent.cordis.yml`**。 | preset 里的 scoped 注册会随 `composeFrom` 落到每个子代理 scope，等于每个 agent 重复挂一遍；而"给谁开"必须按会话逐个判。 | `cordis.patch.yml` 顶注；`node tools/check-preset.mjs`（preset 里没有它就是对的） |
| R4 | 状态文件**只记「关」**（`{"v":1,"off":{"<sessionId>":<ms>}}`），上限 500 条按时刻淘汰；禁止改成"记开"。 | 记「开」会让表随使用无界增长（每个新会话一行），而「关」是明确动作、量级天然有限；默认开也是用户定稿的口径（历史会话一起生效，不搞装机扫目录）。 | `lib/state.mjs` 的 `toggleOff` / `trimOff`；`test/state.test.mjs` |
| R5 | 子代理判据**只走一层且实时求值**：`origin === 'subagent'` 且 `parentSession` 存在 → 取父会话**此刻**的开关。禁止缓存成"出生快照"。 | 父会话中途关掉超能，正在跑的子代理应当立刻跟着停发这条提醒；缓存会让它继续背着。 | `lib/state.mjs` 的 `effectiveFor`；`test/state.test.mjs` 的「父会话开回来，下一次求值就跟着开」用例 |
| R6 | 光晕必须由**真元素**承受点击。禁止只用 CSS `outline` / `box-shadow` 当点击目标。 | `outline` 那一圈不接点击，点上去会穿过到下面的内容 —— 看起来能点、其实点不着。所以装饰层 `pointer-events:none`，接点击的是四条真 `div`。 | `client.js` 的 `ensureDom` / `onBandClick`；`test/client.test.mjs` 的点击用例 |
| R7 | 开启态为**主题色柔光**（`var(--dsw-alias-state-success-primary,#22c55e)` 三层贴边 `box-shadow`、无粗硬描边），关闭态为同位置低亮**珍珠白微光**（`var(--dsw-alias-label-primary,#f9fafb)` 更低不透明度）；光晕外扩离开卡片自带边框（圆角卡外扩 4px、同心圆角 r+4，直角卡外扩 3px、保持 0px 直角），悬停光晕加强并转主题色、浮出提示；四条 12px 命中带覆盖光晕外缘且 hover 不铺色块；不新增任何常驻控件（图标、按钮、设置项都不加）。 | 2026-12-27 用户从 3 案原型中选定 C「纯净光晕」，已在真实 rhine-lab 页面注入实测；旧 1px 硬描边 + 18px 灰蓝雾与皮肤的直角 1px 墨框、-9px 四角裁切方块及青柠主题冲突。主题变量保证原生绿 / 皮肤青柠自适应（`--dsw-*` 由主题设在 body 上，光晕 append 到 body 直接继承，纯 CSS var 兜底）。用户定稿的两条前提不变：不做常驻控件、关闭是常态；同位置同光形换色与亮度保证关态仍可见、可点回。 | `client.js` 的 `CSS` / `radiusOf` / `layout`；`test/client.test.mjs` 的 CSS 契约与几何用例 |
| R8 | 浏览器半边只认公开 DOM 契约（`[data-conversation-content]` / `[data-conversation-session]` 取会话 id，`[data-composer-card]` 取输入框几何与圆角），禁止 import dsh 内部模块、禁止读别的插件的私有状态。 | 那是唯一跨版本稳定的接口；读内部模块会在升级时静默碎掉。另：光晕只裹输入框，不裹整页 —— 用户看过实物后的定稿。 | `client.js` 顶部注释；`test/client.test.mjs` 的假 DOM 只提供这三个契约 |
| R9 | 禁止写死本机绝对路径或用户根。 | 默认路径按 `DSH_PROFILE_DIR` → `DSH_HOME` → `~/.dsh` 逐级拼（`lib/state.mjs` 的 `homeDir`）。 | `lib/state.mjs` |
| R10 | 禁止为装插件杀进程或重启正在跑的 dsh。 | dsh 在跑时 pnpm 报 `os error 32` 是**预期**；安装脚本如实报告并继续。 | `install.*` 的 2b / 4c 段 |
| R11 | 路由必须走同源栅栏（回环 Host + 非 cross-site + Origin/Referer 与 Host 同源），禁止放宽成"任意 Host 都能写"。 | 它写的是会影响系统提示词的状态；放开就等于给任意网页一个改提示词的入口。 | `index.mjs` 的 `rejectionFor`；`test/index.test.mjs` 的栅栏用例 |
| R12 | 光晕/命中带的 `z-index` 必须**高于输入框底座**（dsh 的 `.composerSeat` 为 `z-index:9`），当前取 30/31/32；禁止回落到 9 以下。 | 它们是 append 到 `body` 的 `fixed` 元素。压在 9 之下时只有底座顶部那 36px 透明渐变里的一小段顶边露得出来，左右/下边被底座和贴在其上的「任务」面板盖住，命中带也被盖住 —— 表现为"有任务面板时绿光晕消失、点不动"（用户 2026-12 报的真实故障）。抬高后整个矩形（含左右两边）都在最上层，即便上方被盖住也能看见、点得到。 | `client.js` 的 `CSS`（`z-index:30/31/32`）；`test/client.test.mjs` 的「z-index 高于 composerSeat」用例 |
| R13 | 快捷键的**唯一语义**是"切换当前会话"，与点光晕走同一条 `toggle()`；匹配只用 `event.code` + 四个修饰键的精确布尔，禁止按 `event.key`（Shift 会改大小写）。规范串 Grammar 的三处实现（本包 `lib/hotkey.mjs`、设置页 `schema.mjs` 的 `normalizeKeybinding`、设置页录制 `client.js`）必须一致，由漂移用例钉住。 | 按 `event.key` 匹配会让"带 Shift"与"不带 Shift"两种组合互相错位；三处 Grammar 任一处漂移都会导致"设置页存下的键与运行时认的键对不上"。 | `lib/hotkey.mjs` + `subplugins/settings/test/settings.test.mjs` 的 superPowerShortcut 漂移用例 |
| R14 | 输入框被别的层**整块盖住**时（手机窄屏把左/右侧边栏收成抽屉，抽屉＋遮罩压住输入框）**不得再画光晕**：每次落笔前用 `elementFromPoint` 问「卡片正中那一点最上面的是谁」，命中的不是卡片或其子孙就整圈（光晕＋提示＋四条命中带）撤掉，`rect` 置空，等它重新露出再画。禁止改成读抽屉内部类名/属性来判（它们只可当「额外的重画触发信号」，判定自身永远用 `elementFromPoint`：属性若改名最坏退化成 600ms 轮询、仍正确），或临时压低 z-index 来解。 | 光晕是 append 到 `body` 的 `fixed` 元素：dsh 应用根自成层叠上下文时它会浮到抽屉之上、把侧边栏糊住（用户 2026-12 在手机窄屏展开左侧边栏时报的真实故障）；而抽屉层号（≈70＋）高过光晕（30），靠 z 号在两种层叠结构下都对不齐。`elementFromPoint` 是浏览器自己判「谁在最上面」，与层号、类名都无关；改读内部类名会随 dsh 改版静默失效，压低 z-index 会复发 R12 的旧故障。判不了（无 `elementFromPoint`／点在视口外／返回空）一律按“没盖住”处理，保持原样绘制。 | `client.js` 的 `covered` / `within` / `layout` / `start` 的观察器（attributeFilter 含抽屉两属性）；`test/client.test.mjs` 的「covered」与「被盖住就撤、撤掉再画」两个用例 |
| R15 | 提醒状态机只在 `lib/projection.mjs` 的纯函数里判：pre-step 只读内存 `retained`（`{seq,form,text,fullSeq}`）+ mtime 缓存的正文，**禁止扫上下文文案、禁止落盘**。replacement 遮当前 `retained.seq` → `null`（整条没了）；只遮最近全文的 `retained.fullSeq`（没遮住后面的 follow/stop）→ 保留 `form`、清 `text`/`fullSeq`（正文基线没了）—— 于是下次开回来**重发整份全文**而不是只补一句 follow。 | 扫文案既贵又不可靠；不把"整条被压缩"记成 null 会误以为提醒还在、永远不再补发；不记"只剩句子、正文基线丢了"，开回来只会发一句 follow、模型手里却没有正文可循。 | `lib/projection.mjs` 的 `nextReminder` / `SuperPowerProjection`；`test/projection.test.mjs` |

## 跨模块路由

| 你要做什么 | 先读 | 再读 |
|---|---|---|
| 改开关判据 / 状态文件形状 / 上限 | [design.md](design.md) 的「状态模型」 | `lib/state.mjs`（唯一事实源）+ `test/state.test.mjs` |
| 改注入正文的来源 / 提醒状态机 | [design.md](design.md) 的「注入装配」「提醒状态机与投影」 | `lib/text.mjs`（整份 + mtime 缓存）、`lib/projection.mjs`（状态机 + 投影） |
| 改光晕的样子 / 命中带几何 / 悬停文案 / z-index | [design.md](design.md) 的「界面」 | `client.js` 的 `CSS` / `bandsOf` / `hintFor` |
| 改快捷键（默认值 / 匹配规则 / 规范串 Grammar） | [design.md](design.md) 的「快捷键」 | `lib/hotkey.mjs` + `lib/user-settings.mjs` + `index.mjs` 的 `shortcutPayload` + `client.js` 的 `matchesChord` |
| 改快捷键在设置页的绑定项 | `subplugins/settings/lib/schema.mjs` 的 `superPowerShortcut` 登记 | `subplugins/settings/client.js` 的 `KeybindingControl` / DICT |
| 改装载形状 | `install.*` 的 2b / 4c 段 | `subplugins/notify/design.md` 的装载不变量（同一种装法） |
| 改正文本体（预算 / 思维规范框架 / 尾句） | `$DSH_HOME/adg-super-power.md`（安装每次用种子覆盖；长期定制改种子） | 出厂种子 `defaults/adg-super-power.txt`（每次安装覆盖过去） |
| 改验证准则（现为独立用户技能） | `skills/verif/SKILL.md`（`disable-model-invocation: true`，不进任何注入清单，用户 `/verif` 调用）；任务四问在 `skills/agsi-elegance/SKILL.md` 的「任务原则」 | 本模块不参与 |

**`lib/settings-file.mjs` 是 vendored 副本**（作者版 `tools/vendored/settings-file.mjs`，六个包逐字相同，`node tools/vendored.mjs --check` 判等）：改它要改作者版再 `node tools/vendored.mjs --write`。本模块自己的业务读取（开关与快捷键）在 `lib/user-settings.mjs`。

## 文档（真相与判据）

`subplugins/super-power/AGENTS.md`（本文件，路由与红线）→ [design.md](design.md)（设计、不变量、取舍与迁移账）→ [testing-guide.md](testing-guide.md)（用例全表与未观测项）。三份都进 git、改了就原地更新，不建「最新稿」；过程件住 `.gitignore` 排除的 `docs-work/`。**文件在哪、各文件讲什么由 `dk` 代码索引覆盖**，本模块不再另抄清单；给人看的说明在根 `README.md`。

## 生效方式

| 改了什么 | 怎么生效 | 怎么复核 |
|---|---|---|
| `subplugins/super-power/` 任何文件 | 重装子插件（`install.*` 的 2b / 4c 段）+ **重启 dsh** + 新会话（投影与 pre-step 监听在 agent 创建那一刻挂上；`client.js` 随 web 包加载） | `cd subplugins/super-power && node --test test`；再按 [testing-guide.md](testing-guide.md) 的「真机闭环」逐条走 |
| **只**改 `defaults/adg-super-power.txt`（出厂种子） | **重跑 `install.*` 即覆盖**：安装每次都用种子整份覆盖 `$DSH_HOME/adg-super-power.md`，下一轮即生效、不用重启 | 重跑安装 → 看 `$DSH_HOME/adg-super-power.md` 与仓库种子逐字相同 |
| 只改 `$DSH_HOME/adg-super-power.md` 的正文 | **下一步 pre-step 就生效，不用重启**（按 mtime 缓存现读）；但下次 `install.*` 会被种子覆盖，长期定制请改种子 | 改一行 → 下一条消息里看那条提醒的正文是否变了（正文变会带「取代早先版本」重发整份） |
| 只改设置页里的「超能快捷键」 | **保存即生效、不用重启**：`/config` 每次现读 `adg-settings.json`；已打开会话靠 `adg:settings:saved` 事件重取 | 改绑定 → 回到会话按新组合键看光晕切换 |
| 只改某个会话的开关（点光晕 / 快捷键） | **下一轮请求就生效，不用重启**；界面状态即时变 | 点关 → 光晕转关闭态微光 → 再点回来 → 重启 dsh 后该会话仍是关的 |
| `skills/verif/SKILL.md`（用户技能，不属本插件） | **重跑一次 `install.*`（技能目录整目录拷）+ 新会话**；它不进任何注入清单，只供用户 `/verif` 手动调用 | 新会话里 `/verif` 看正文 |
| 本模块任何 `.md` 文档 | 立即生效（只是文件） | 按 `adg-doc-criterion` 技能自检 |
