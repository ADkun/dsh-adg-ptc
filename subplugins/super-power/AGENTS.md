# AGENTS.md — super-power（`adg-super-power` 超能开关）

本模块是仓库的第十三枚第一方子插件：包名 `adg-super-power`，`cordis.patch.yml` 的行 id 与它同名。它把「超能」做成**逐会话**的开关 —— 开着的会话在系统提示词里多两段（`## 预算` 与思考框架正文），并在浏览器里于**输入框（composer 卡片）**四周显示一圈绿色光晕；点光晕即关，关掉的会话**换成同形同宽的灰色光晕**（可点回）。另有**键盘快捷键**（默认 `Ctrl+Alt+Shift+S`，可在「Adg 设置」里重新绑定 / 恢复默认）直接开关当前会话。状态只记「关」，因此跨 dsh 重启、跨机器导入的会话默认都是开的；开着的会话其子代理**实时**跟着开。设计细节在 [design.md](design.md)，判据在 [testing-guide.md](testing-guide.md)。

它由两个半边组成：
- **宿主半边** `index.mjs`：`agent/created` 时给每个 agent 挂两段 `systemPrompt` section（order 99 / 101），每次组装现读状态文件与两份正文；另开同源路由 `/api/adg-super-power/session`（读写某会话的开关）与 `/api/adg-super-power/config`（`GET` 当前快捷键的结构化载荷，见 `shortcutPayload()`）。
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
| R1 | 两段必须**是两个** section（`ORDER_BUDGET = 99` / `ORDER_FRAMEWORK = 101`），禁止合成一段、禁止改序。 | 原来这两段的位置就是「预算最前（order 99）、思维框架最后（order 100/101）」，中间是 `adg-skill-inject` 的 order 100 段（出厂调度者依次收 `agsi-elegance`、`agent-sediment`；子代理默认没有该段正文）。合成一段就必然把框架挤到预算旁边，模型读到的次第就变了。 | `index.mjs` 的常量 + `test/index.test.mjs` |
| R2 | **禁止把正文复制进本包**：预算正文从 `$DSH_HOME/adg-super-power.md` 现读，框架正文从 `$DSH_HOME/skills/thinking-framework/SKILL.md` 现读。包里的 `defaults/adg-super-power.txt` 只是**首装种子**，安装脚本只在目标文件不存在时拷一次。种子内只放 order 99 那一段的正文（现行的「预算 / 执行框架 / 用户暗号」三节）；**思维框架正文一个字都不许进种子** —— order 101 已经从技能文件现读，种里再放一遍等于同一段话发两遍，且两处末句会各自漂移。 | 两份同文必然漂移：技能更新后包里那份就是旧话；用户改了 `adg-super-power.md` 后包里那份就是废纸。 | `lib/text.mjs` 的 `readBudgetText` / `readFrameworkText`；`test/text.test.mjs`、`test/seed.test.mjs`（种子的一级标题清单：多一个标题就说明别处正文被复制进来） |
| R3 | **禁止把本插件行写进 `preset/agent.cordis.yml`**。 | preset 里的 scoped 注册会随 `composeFrom` 落到每个子代理 scope，等于每个 agent 重复挂一遍；而"给谁开"必须按会话逐个判。 | `cordis.patch.yml` 顶注；`node tools/check-preset.mjs`（preset 里没有它就是对的） |
| R4 | 状态文件**只记「关」**（`{"v":1,"off":{"<sessionId>":<ms>}}`），上限 500 条按时刻淘汰；禁止改成"记开"。 | 记「开」会让表随使用无界增长（每个新会话一行），而「关」是明确动作、量级天然有限；默认开也是用户定稿的口径（历史会话一起生效，不搞装机扫目录）。 | `lib/state.mjs` 的 `toggleOff` / `trimOff`；`test/state.test.mjs` |
| R5 | 子代理判据**只走一层且实时求值**：`origin === 'subagent'` 且 `parentSession` 存在 → 取父会话**此刻**的开关。禁止缓存成"出生快照"。 | 父会话中途关掉超能，正在跑的子代理应当立刻跟着停发这两段；缓存会让它继续背着。 | `lib/state.mjs` 的 `effectiveFor`；`test/state.test.mjs` 的「父会话开回来，下一次求值就跟着开」用例 |
| R6 | 光晕必须由**真元素**承受点击。禁止只用 CSS `outline` / `box-shadow` 当点击目标。 | `outline` 那一圈不接点击，点上去会穿过到下面的内容 —— 看起来能点、其实点不着。所以装饰层 `pointer-events:none`，接点击的是四条真 `div`。 | `client.js` 的 `ensureDom` / `onBandClick`；`test/client.test.mjs` 的点击用例 |
| R7 | 关闭态是**与开启态同形同宽的灰色光晕**（1.5px 描边 `rgba(148,163,184,.95)` + 18px 外发光 `.42`，只换颜色），悬停转绿并浮出「超能已关 · 点开」；不新增任何常驻控件（图标、按钮、设置项都不加）。 | 用户定稿两条：①不做常驻控件、关闭是常态；②第一版做成 1px 灰线后实测"关掉以后基本看不见，除非 hover" —— 形状不变只换色，既保住"关闭是常态"的分量，又始终看得见这里可以点回来。 | `client.js` 的 `CSS`（`[data-on="0"]` 那一档）；`test/client.test.mjs` 的 CSS 形状用例 |
| R8 | 浏览器半边只认公开 DOM 契约（`[data-conversation-content]` / `[data-conversation-session]` 取会话 id，`[data-composer-card]` 取输入框几何与圆角），禁止 import dsh 内部模块、禁止读别的插件的私有状态。 | 那是唯一跨版本稳定的接口；读内部模块会在升级时静默碎掉。另：光晕只裹输入框，不裹整页 —— 用户看过实物后的定稿。 | `client.js` 顶部注释；`test/client.test.mjs` 的假 DOM 只提供这三个契约 |
| R9 | 禁止写死本机绝对路径或用户根。 | 默认路径按 `DSH_PROFILE_DIR` → `DSH_HOME` → `~/.dsh` 逐级拼（`lib/state.mjs` 的 `homeDir` / `skillsDir`），技能根按 `DSH_HOME` → `~/.dsh`。 | `lib/state.mjs` |
| R10 | 禁止为装插件杀进程或重启正在跑的 dsh。 | dsh 在跑时 pnpm 报 `os error 32` 是**预期**；安装脚本如实报告并继续。 | `install.*` 的 2b / 4c 段 |
| R11 | 路由必须走同源栅栏（回环 Host + 非 cross-site + Origin/Referer 与 Host 同源），禁止放宽成"任意 Host 都能写"。 | 它写的是会影响系统提示词的状态；放开就等于给任意网页一个改提示词的入口。 | `index.mjs` 的 `rejectionFor`；`test/index.test.mjs` 的栅栏用例 |
| R12 | 光晕/命中带的 `z-index` 必须**高于输入框底座**（dsh 的 `.composerSeat` 为 `z-index:9`），当前取 30/31/32；禁止回落到 9 以下。 | 它们是 append 到 `body` 的 `fixed` 元素。压在 9 之下时只有底座顶部那 36px 透明渐变里的一小段顶边露得出来，左右/下边被底座和贴在其上的「任务」面板盖住，命中带也被盖住 —— 表现为"有任务面板时绿光晕消失、点不动"（用户 2026-12 报的真实故障）。抬高后整个矩形（含左右两边）都在最上层，即便上方被盖住也能看见、点得到。 | `client.js` 的 `CSS`（`z-index:30/31/32`）；`test/client.test.mjs` 的「z-index 高于 composerSeat」用例 |
| R13 | 快捷键的**唯一语义**是"切换当前会话"，与点光晕走同一条 `toggle()`；匹配只用 `event.code` + 四个修饰键的精确布尔，禁止按 `event.key`（Shift 会改大小写）。规范串 Grammar 的三处实现（本包 `lib/hotkey.mjs`、设置页 `schema.mjs` 的 `normalizeKeybinding`、设置页录制 `client.js`）必须一致，由漂移用例钉住。 | 按 `event.key` 匹配会让"带 Shift"与"不带 Shift"两种组合互相错位；三处 Grammar 任一处漂移都会导致"设置页存下的键与运行时认的键对不上"。 | `lib/hotkey.mjs` + `subplugins/settings/test/settings.test.mjs` 的 superPowerShortcut 漂移用例 |
| R14 | 输入框被别的层**整块盖住**时（手机窄屏把左/右侧边栏收成抽屉，抽屉＋遮罩压住输入框）**不得再画光晕**：每次落笔前用 `elementFromPoint` 问「卡片正中那一点最上面的是谁」，命中的不是卡片或其子孙就整圈（光晕＋提示＋四条命中带）撤掉，`rect` 置空，等它重新露出再画。禁止改成读抽屉内部类名/属性来判（它们只可当「额外的重画触发信号」，判定自身永远用 `elementFromPoint`：属性若改名最坏退化成 600ms 轮询、仍正确），或临时压低 z-index 来解。 | 光晕是 append 到 `body` 的 `fixed` 元素：dsh 应用根自成层叠上下文时它会浮到抽屉之上、把侧边栏糊住（用户 2026-12 在手机窄屏展开左侧边栏时报的真实故障）；而抽屉层号（≈70＋）高过光晕（30），靠 z 号在两种层叠结构下都对不齐。`elementFromPoint` 是浏览器自己判「谁在最上面」，与层号、类名都无关；改读内部类名会随 dsh 改版静默失效，压低 z-index 会复发 R12 的旧故障。判不了（无 `elementFromPoint`／点在视口外／返回空）一律按“没盖住”处理，保持原样绘制。 | `client.js` 的 `covered` / `within` / `layout` / `start` 的观察器（attributeFilter 含抽屉两属性）；`test/client.test.mjs` 的「covered」与「被盖住就撤、撤掉再画」两个用例 |

## 跨模块路由

| 你要做什么 | 先读 | 再读 |
|---|---|---|
| 改开关判据 / 状态文件形状 / 上限 | [design.md](design.md) 的「状态模型」 | `lib/state.mjs`（唯一事实源）+ `test/state.test.mjs` |
| 改注入正文的来源或 section 次序 | [design.md](design.md) 的「注入装配」 | `lib/text.mjs`、`index.mjs` 的 `ORDER_*` 常量 |
| 改光晕的样子 / 命中带几何 / 悬停文案 / z-index | [design.md](design.md) 的「界面」 | `client.js` 的 `CSS` / `bandsOf` / `hintFor` |
| 改快捷键（默认值 / 匹配规则 / 规范串 Grammar） | [design.md](design.md) 的「快捷键」 | `lib/hotkey.mjs` + `lib/user-settings.mjs` + `index.mjs` 的 `shortcutPayload` + `client.js` 的 `matchesChord` |
| 改快捷键在设置页的绑定项 | `subplugins/settings/lib/schema.mjs` 的 `superPowerShortcut` 登记 | `subplugins/settings/client.js` 的 `KeybindingControl` / DICT |
| 改装载形状 | `install.*` 的 2b / 4c 段 | `subplugins/notify/design.md` 的装载不变量（同一种装法） |
| 改「预算」正文本身（现含预算 / 执行框架 / 用户暗号三节） | `$DSH_HOME/adg-super-power.md`（用户文件，本仓库不存） | 出厂种子 `defaults/adg-super-power.txt`（只种一次：改它只影响新装机器） |
| 改思维框架正文 | `skills/thinking-framework/SKILL.md`（与 `adg-skill-inject` 同一份，改它两边一起变） | [design.md](design.md) 的「迁移账」 |

**`lib/settings-file.mjs` 是 vendored 副本**（作者版 `tools/vendored/settings-file.mjs`，六个包逐字相同，`node tools/vendored.mjs --check` 判等）：改它要改作者版再 `node tools/vendored.mjs --write`。本模块自己的业务读取（开关与快捷键）在 `lib/user-settings.mjs`。

## 文档（真相与判据）

`subplugins/super-power/AGENTS.md`（本文件，路由与红线）→ [design.md](design.md)（设计、不变量、取舍与迁移账）→ [testing-guide.md](testing-guide.md)（用例全表与未观测项）。三份都进 git、改了就原地更新，不建「最新稿」；过程件住 `.gitignore` 排除的 `docs-work/`。**文件在哪、各文件讲什么由 `dk` 代码索引覆盖**，本模块不再另抄清单；给人看的说明在根 `README.md`。

## 生效方式

| 改了什么 | 怎么生效 | 怎么复核 |
|---|---|---|
| `subplugins/super-power/` 任何文件 | 重装子插件（`install.*` 的 2b / 4c 段）+ **重启 dsh** + 新会话（section 在 agent 创建那一刻注册；`client.js` 随 web 包加载） | `cd subplugins/super-power && node --test test`；再按 [testing-guide.md](testing-guide.md) 的「真机闭环」逐条走 |
| **只**改 `defaults/adg-super-power.txt`（出厂种子） | **只对新装机器生效**：`install.*` 仅在 `$DSH_HOME/adg-super-power.md` **不存在**时种一次，已存在的文件一个字都不覆盖；已装的机器要生效就手改那个用户文件（它每轮现读，改完下一轮即生效、不用重启） | `diff` 新机器首装后的用户文件与仓库里的种子；已有机器上看该文件有没有被改过 |
| 只改 `$DSH_HOME/adg-super-power.md` 的正文 | **下一轮请求就生效，不用重启**（两个 section 的 text 都是 provider） | 改一行 → 下一条消息里看系统提示词那段是否变了 |
| 只改设置页里的「超能快捷键」 | **保存即生效、不用重启**：`/config` 每次现读 `adg-settings.json`；已打开会话靠 `adg:settings:saved` 事件重取 | 改绑定 → 回到会话按新组合键看光晕切换 |
| 只改某个会话的开关（点光晕 / 快捷键） | **下一轮请求就生效，不用重启**；界面状态即时变 | 点关 → 光晕变同形灰光 → 再点回来 → 重启 dsh 后该会话仍是关的 |
| `skills/thinking-framework/SKILL.md` | **重跑一次 `install.*`（技能目录整目录拷）+ 新会话**；本插件不做缓存，拷过去就跟着变 | 新会话里看系统提示词末尾那段的正文 |
| 本模块任何 `.md` 文档 | 立即生效（只是文件） | 按 `adg-doc-criterion` 技能自检 |
