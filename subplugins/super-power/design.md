---
title: super-power 模块设计 —— 超能开关（adg-super-power）
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-31
---

# design.md — super-power（`adg-super-power`）

## 一句话

「超能」= 开着的会话在 **agent/pre-step** 被追加的一条 user 角色提醒（整份 `$DSH_HOME/adg-super-power.md`，包在 `<system-reminder>` 里）+ 输入框四周一圈随主题配色的光晕（开为主题色柔光，关为珍珠白微光）；两者都按**会话**开关，开关状态只记「关」，跨重启保留，开关着的会话其子代理实时跟着开。

范围：只管「这条提醒发不发、以哪种形态发（整份全文 / 重新激活一句 / 停用一句）」和「界面显示开还是关」。**不管**技能注入本身（那是 `adg-skill-inject` 的事，它出厂给调度者注入的 `agsi-elegance`、`agent-sediment` 等正文不受本插件影响，关超能也不动它；出厂统一组为空，子代理默认无技能）、不管模型行为、不注册工具。

## 两个文件契约（都在 `$DSH_HOME`）

| 文件 | 谁写 | 形状 | 缺了会怎样 |
|---|---|---|---|
| `adg-super-power.md` | **`install.*` 每次安装都用出厂种子整份覆盖**（种子 = `defaults/adg-super-power.txt`）；要长期定制就改种子 | 整份注入正文，原样包进 `<system-reminder>…</system-reminder>` 发出去。种子含 `<SUPER-POWER INSTRUCTION BEGIN>/END>` 围栏内的**一句超能正文 + 定稿尾句** | 本步不发（不报错、不补默认话术） |
| `adg-super-power.json` | 本插件（浏览器点光晕 / `POST` 路由） | `{"v":1,"off":{"<sessionId>":<关闭时刻 ms>}}` | 当空表读 ⇒ 全部会话都是开的 |

另有一项**只读**的跨插件契约：**快捷键**存在 `adg-settings.json` 的 `superPowerShortcut`（由 `adg-settings` 设置页写，本插件用 `lib/user-settings.mjs` 现读、坏值回落默认 —— 与 `adg-notify` 读同一份设置文件同一个道理）。

**整份正文只有这一个家**：`adg-super-power.md`（装种子）是注入正文的唯一来源，`lib/text.mjs` 的 `readInstructionText` 整份现读（只归一 CRLF 与首尾空白，按 mtime + size 缓存）。**不读 `skills/thinking-framework/SKILL.md`** —— 那是独立的用户手动技能，与超能正文各归各的家，本插件只发 `adg-super-power.md` 这一份。

`homeDir()` 的解析顺序：`DSH_PROFILE_DIR` → `DSH_HOME` → `~/.dsh`（两个文件都落在这）。

## 状态模型

判定 `effectiveFor(header, off)`，一次一层：

| 会话 | 判据 | source |
|---|---|---|
| 自己有关闭记录 | 关 | `self` |
| 子代理，且父会话有关闭记录 | 关 | `parent` |
| 子代理，父会话开着 | 开 | `parent` |
| 其余（含拿不到 id 的） | 开 | `self` |

- **实时**：`pre-step` 每步入队前现读文件与开关、现算继承，所以父会话一关，之后子代理的每一步都不再背这条提醒；不需要重启、也不需要在改开关时去追子代理。
- **只走一层**：本 preset 的 `BUILTIN_DENY` 禁止子代理再委派，孙代理不存在。真出现深度 ≥ 2 时按"直接父会话"判，不递归——递归需要父会话的 header，而插件手里只有子代理自己的。
- **上限 500**：超过按关闭时刻淘汰最旧，和 `scroll-memory` 的淘汰同一个理由（表不能无界长）。
- 坏文件（半截 JSON、字段类型不对、坏 id）逐项丢掉当空表读：宁可"都开"，也不要因为一个逗号让整条注入失效。

## 注入装配（agent/pre-step 追加 user 提醒）

不再挂 `systemPrompt` section（旧的 order 99 预算 / 101 框架两段已撤）。注入走 **agent/pre-step waterfall**：

1. `agent/created` 时为每个 agent 建一份内存投影 `SuperPowerProjection(agentCtx, session)`（见「提醒状态机」），在它的 `agent/pre-step` 上挂 waterfall：先 `await next()` 拿到底层 decision。
2. `decision.kind === 'enter'` 且未中止时，读整份正文（`readInstructionText`，mtime 缓存）与开关（`readOff`），`projection.propose({ header, off, text })` 算「这一步要不要发一条、发哪种」。
3. 非 null 就 append 进 `decision.messages`，消息形状：
   `{ role:'user', content:[{type:'text', text:'<system-reminder>\n…整份正文 / 一句话…\n</system-reminder>'}], source:{ kind:'super-power', form:'full'|'follow'|'stop' } }`。
4. 读正文 / 投影出错时保留原 decision（最坏这一轮没有提醒，不让一条提示拖垮整轮）。

**三种 form**：`full` = 整份正文；`follow` = 只一句「重新激活」；`stop` = 只一句「停用」。`form` 不在 UI 的 known forms 里，所以聊天区把消息当不透明正文展示，**只显示一行「上下文注入 · super-power」**。

**为什么从固定 section 改成 pre-step 消息**：① 注入源只有一份（整份 md），不必再为「预算段 / 框架段」拆两个 order、也不再和 `adg-skill-inject` 的 order 100 抢夹心次序；② 开 / 关切换现在能表达成一条**进对话历史**的短消息（整份 / 重新激活 / 停用），比"某段系统提示词这轮不渲染"更贴近用户心智，也便于压缩后按投影重判；③ 正文改动只影响之后发出的全文，历史里的旧全文原样保留、由「取代声明」标出新版。

## 提醒状态机与投影（`lib/projection.mjs`）

**保留态 `retained`（每个 agent 一份内存，不落盘）**：记「surface 里还留着的最新一条 super-power 消息」——`{ seq, form, text, fullSeq }`（`text` = 最近一份仍留在 surface 的整份正文，`fullSeq` = 那份 full 的 seq；正文基线丢了时两者置空）。三个取值：`undefined` = 从没见过提醒；`null` = 原有提醒已被压缩（replacement）整条遮掉；否则是当前那条。

- **建时重建**：`agent/created` 时扫一次已提交事件 + surface，按 `source.kind === 'super-power'` 找 surface 内最新一条；顺带记下最近一份 `full` 的正文与其 seq（`retained.fullSeq`）—— `follow` / `stop` 自身不带全文，靠它补 `retained.text` 供"正文变没变"比较。
- **只听 `session/event`**：自己发的消息（`source.kind === 'super-power'`）更新 `retained`（full 记 `text`+`fullSeq`；follow/stop 沿用上一份 `text`/`fullSeq`）。别人发的 replacement 事件（`surfaceOp` 存在且非 `'append'`）分两种：`sourceEventSeqs` 覆盖当前 `retained.seq` → 整条被遮，`retained` 置 `null`；只覆盖最近一份全文的 `retained.fullSeq`（没遮住它后面的 follow/stop）→ 保留 `form`，但把 `text`/`fullSeq` 清空（句子还在、正文基线没了）。
- **pre-step O(1)**：`propose()` 只读内存字段 + 传入的正文，**不按步扫上下文文案**；正文与开关仍每步现读（正文靠 `lib/text.mjs` 的 mtime+size 缓存，开关 `readOff` 是一次小文件读），不做逐条消息匹配。

判定 `nextReminder({ header, off, retained, text })`（先用 `effectiveFor` 算 on/off；正文为空直接不发）：

| retained（surface 里的提醒） | 开 | 关 |
|---|---|---|
| 无（`undefined` / 被整条遮成 `null`） | 发**整份全文**（`full`） | 不发 |
| `full` / `follow`，正文基线在、没变 | 不动（`null`） | 发**停用句**（`stop`） |
| `full` / `follow`，正文变了 | 发**新全文**（`full` + 取代声明） | 发**停用句**（`stop`） |
| `full` / `follow`，正文基线丢了（`text`/`fullSeq` 被清空） | 发**整份全文**（`full`，不带取代声明——没有可比版本，按首份发） | 发**停用句**（`stop`） |
| `stop`，正文基线在、没变 | 发**重新激活句**（`follow`，只一句、不重贴全文） | 不动（`null`） |
| `stop`，正文变了 | 发**新全文**（`full` + 取代声明） | 不动（`null`） |
| `stop`，正文基线丢了 | 发**整份全文**（`full`，不带取代声明，按首份发；不能只发 `follow`） | 不动（`null`） |

- **压缩**：要看遮掉了什么。整条提醒被遮（覆盖 `retained.seq`）→ `retained = null`：开着下一步补发整份全文、关着不发、之后再开按"无提醒"发全文（首份，不带取代声明）。只遮掉最近一份全文（覆盖 `fullSeq`、没遮住后面的 follow/stop）→ 保留 `form`、清掉 `text`/`fullSeq`：于是 `stop` 之后重新打开、或 `follow` 状态下正文基线丢失时，会**重发一整份全文**（没有可比对的版本，按首份发，不带取代声明），而不是只补一句 `follow`。
- **正文变**：`readInstructionText` 的 mtime + size 变了 → `text` 与 `retained.text` 不同 → 发整份新全文，并在前面加一句 `A newer SUPER-POWER INSTRUCTION follows. It replaces earlier versions.`，让新全文压得住摘要里的旧文。
- **两句定稿英文**（`lib/projection.mjs` 常量）：重新激活 `Follow the SUPER-POWER INSTRUCTION from now on until the system says otherwise.`；停用 `Do not follow the SUPER-POWER INSTRUCTION from now on until the system issues a new instruction.`

## HTTP 面

`/api/adg-super-power/session`（`kind: 'prefix'`，比内核的 `/api` 长，按最长前缀优先派发）：

- `GET ?id=<sessionId>` → `{ ok, id, on, source, offCount }`
- `POST { id, on }` → 写盘后返回同一个形状；`on` 只认布尔，`id` 只认 `isSessionId` 的形状

两件事值得记：
1. **答复一律报有效态**。子代理会话被单独打开时，界面要显示的是"跟着父会话"的值；如果 POST 之后回显"我刚写进去的值"，用户会看到一个点了没反应的开。所以 `describe()` 会在能拿到 agent 时用它的真会话头算（`ctx.get('agents')?.get?.(id)`，拿不到就退回只看自己的记录）。
2. 栅栏与 `adg-settings` 同一套：优先用 composition 的 `connection.admit`，没有就复刻（回环 Host、非 cross-site、Origin/Referer 与 Host 同源）。它写的是会影响系统提示词的状态，不能放开给任意来源。

## 界面

- **画在哪**：`[data-composer-card]` 的矩形 —— 就是输入框那张卡片（原生实测 28px 圆角，皮肤可为 0px 直角）；光晕按卡片圆角外扩离开卡片自带边框，圆角规则为 `r === 0 ? 0 : r + gap`，外扩间距 `gap` 方卡（0px 直角）取 3px、圆角卡取 4px（避开 rhine-lab 位于卡片外 -5~-9px 的四角裁切方块并留 1px 空隙），`radiusOf` 解析数值圆角（0 原样保留，抛错 / NaN / 负数退回 12）。会话 id 仍从 `[data-conversation-content]` 自己或祖先的 `[data-conversation-session]` 取（输入框卡片上不挂 id）。没有这张卡片（非对话视图、hero 空页）就不画。
- **装饰层**：一个 `position:fixed` 的 div（圆角为 `r + gap` 或 0），`pointer-events:none`，`border:0`，用三层负 spread / 外发光 `box-shadow` 经 `color-mix` 配色：开用 `var(--dsw-alias-state-success-primary,#22c55e)`（68% / 32% / 26%，第三层 spread -4px），关用 `var(--dsw-alias-label-primary,#f9fafb)` 同位置更低不透明度微光（40% / 20% / 14%），悬停（开或关）都加强并转主题成功色。`--dsw-*` 由主题设在 `body` 上，光晕 append 到 `body` 直接继承（原生绿、皮肤青柠自适应）；颜色只走 CSS `var(...)` 兜底值，不读任何皮肤私有类名。
- **命中带**：四条 12px（`BAND_PX`）真 div，贴在卡片矩形**外面**（不侵入输入框内部与文字），正好覆盖外扩后的光环 1px 亮芯（开与关都可点），贴到视口边时退回内侧。悬停只浮出一行说明（位置外移到卡片上沿外 34px，避开亮芯）并把光晕悬停态加强，命中带本身不铺任何底色。
- **继承态只读**：`source === 'parent'` 时 `data-readonly="1"`，点了不发写请求，提示写「随父会话（只读）」—— 否则那个手势永远是"点了没反应"。
- **拿不到答复就不画**：路由失败 / 形状不对时 `state = null`，不显示任何颜色。宁可空着，也不要显示一个可能相反的颜色。
- 几何每 600ms 对一次（`getBoundingClientRect` 两次，可忽略），并监听 `resize` 与 `MutationObserver`（`data-conversation-session` 变化，外加抽屉开合的两个 `data-sidebar-*` 属性 —— 后者只用来把重画提前到属性一变的那一帧，判定仍只用 `elementFromPoint`，避免展开侧栏瞬间光晕在侧边栏上残留小半秒）。矩形小于 80px 就不画（分栏拖拽中的中间态）。
- **z-index 必须在输入框底座之上**（R12）：光晕/命中带是 append 到 `body` 的 `fixed` 元素；dsh 的 `.composerSeat` 是 `position:sticky; z-index:9`（含它顶部 36px 透明渐变与贴在其上的「任务」面板）。若 z-index 低于 9，就只有底座顶部透明区里那一小段顶边露得出来（用户此前只看到"上方一条绿"），左右/下边被底座与任务面板整块盖住，命中带也被盖住 —— 表现为"有任务面板时绿光晕消失、点不动"。故取 30/31/32（光晕/命中带/提示），在 9（输入框底座）与 20（AppFrame 的 .overlayLayer）之上、100/1100（弹层/菜单）之下。抬高后整个矩形（含**左右两边**）都在最上层，即使上方被任务面板盖住也能看见、点得到。
- **被盖住就不画**：光晕/命中带是 `fixed` 到 `body` 的，手机窄屏把左/右侧边栏收成抽屉时，抽屉连同遮罩整块压住输入框，那圈光晕会浮到抽屉之上、把侧边栏糊住（用户实测）。所以每次落笔前用 `elementFromPoint` 问「卡片正中那一点最上面的是谁」：命中的不是卡片或其子孙，就当作输入框已被盖住，整圈（光晕＋提示＋四条命中带）撤掉、`rect` 置空，等它重新露出来再画。判不了（没有 `elementFromPoint`、点在视口外、返回空）一律按「没盖住」处理，保持原样，免得读不到就把光晕凭空藏掉。抽屉层号（≈70＋）高过光晕（30），靠 z 号在两种层叠结构下都对不齐；命中测试是浏览器自己判「谁在最上面」，与层号、类名都无关。

## 快捷键（keyboard shortcut）

| 项 | 值 |
|---|---|
| 默认 | `Ctrl+Alt+Shift+S`（登记表 `superPowerShortcut` 的 default；本包 `lib/hotkey.mjs` 的 `DEFAULT_SHORTCUT` 同值，漂移用例钉住） |
| 存哪 | `adg-settings.json` 的 `superPowerShortcut`（规范串，如 `Ctrl+Alt+Shift+S`） |
| 谁读 | 宿主半边 `index.mjs` 的 `GET /api/adg-super-power/config` → `shortcutPayload()`：`lib/user-settings.mjs` 现读文件、`lib/hotkey.mjs` 解析成 `{ctrl,alt,shift,meta,code}`；解析不出回落默认 |
| 语义 | 按下 → 切换**当前会话**的超能（与点光晕同一条 `toggle()`）；继承态只读、切换中不发 |
| 匹配 | 只比 `event.code` + 四个修饰键的**精确布尔**（多按少按都不算）。用 `event.code` 而非 `event.key`：Shift 只改 `event.key` 的大小写、不改 `event.code`，所以带不带 Shift 都稳定 |
| 重绑 / 恢复默认 | 在「Adg 设置」页的「超能快捷键」项：点「重新绑定」进入录制（按下新组合即捕获，Esc 取消），点「恢复默认」设回 default；保存写 `adg-settings.json` |
| 即时生效 | `/config` 每次现读文件；设置页保存成功后派发 `adg:settings:saved` 事件，本半边监听并重取 → 已打开的会话无需刷新页面即用新绑定（仅同一 window；另一浏览器标签需刷新，见 testing-guide 的未观测） |
| 防抖 | `onKeyDown` 忽略 `event.repeat`（按住不放的自动重复不触发），避免一次长按来回翻转 |

**规范串 Grammar**（唯一形状，三处实现必须一致）：`Modifier ('+' Modifier)* '+' Key`，Modifier ∈ `Ctrl/Alt/Shift/Meta`（按此顺序、不重复、至少一个）；Key ∈ 单个 `A–Z` / 单个 `0–9` / `F1–F24` / 命名键（Enter、Escape、Space、Tab、Backspace、Delete、Insert、Home、End、PageUp、PageDown、ArrowUp/Down/Left/Right）。三处实现：本包 `lib/hotkey.mjs`（解析/格式化/匹配）、settings 的 `lib/schema.mjs` `normalizeKeybinding`（宿主校验）、settings 的 `client.js`（录制 `eventToShortcut` + 本地校验）。为什么是三份而不是一份：本包与 settings 是两个可能只装一半的独立包、互相不能 import；浏览器半边是自包含 bundle、也不能 import。故靠 `subplugins/settings/test` 的 superPowerShortcut 漂移用例把它们钉成同一套接受/拒绝集。

## 取舍记录

| 取舍 | 选择 | 为什么不是另一个 |
|---|---|---|
| 界面用什么表达"开" | 环绕**输入框卡片**外扩的主题色柔光（随 `--dsw-alias-state-success-primary` 走的三层 `box-shadow`） | 角落一个图标 = 多一个常驻控件；硬描边会与皮肤自带边框叠成双框，柔光外扩离开卡片边框则不打架 |
| 点击目标 | 四条真元素命中带 | CSS `outline` 不接点击（点了穿过去）；`box-shadow` 同理 |
| 关掉之后留什么 | 同位置低亮的**珍珠白微光**（`--dsw-alias-label-primary`），悬停加强转主题色并浮出「超能已关 · 点开」 | 什么都不留 = 用户再也点不回来（只能去翻文件）；常驻按钮 = 违背"关闭是常态"。珍珠白微光沿用主题文字色变量，在深浅主题与皮肤下都有柔和辨识度，又不像灰蓝硬边那样抢戏 |
| 状态记哪一头 | 只记「关」 | 记「开」会让表随会话数无界增长；「关」是明确动作、量级天然有限 |
| 子代理怎么跟 | 每次 pre-step 实时取父会话 | 出生快照：父会话中途关掉，正在跑的子代理还会继续背 |
| 注入载体（2026-12-17 修订） | `agent/pre-step` 追加一条 user 提醒 | `systemPrompt` 两段 section：固定前缀，表达不了开/关/正文改的"一句话过渡"，压缩后也补不回来 |
| 开关切换表达 | `full` / `follow` / `stop` 三种 form | 每轮重贴全文（贵、刷屏），或只在系统提示词里增减一段（用户看不见、不进历史） |
| 全局总开关 | **不做** | 多一条轴就多一层优先级（全局关 + 会话开？），用户定稿不做 |
| 超能正文来源 | 只读整份 `adg-super-power.md`（种子覆盖过去） | 再从 `skills/thinking-framework/SKILL.md` 另读：那是独立的手动技能，两份正文各归各的家，混发会串味、改一次要动两处 |
| 装配位置 | `cordis.patch.yml` 全局层 | 写进 preset 会随 `composeFrom` 落到每个子代理 scope，重复挂载 |
| 光晕的范围（2026-12-13 修订） | 只裹**输入框卡片** | 第一版按"整个对话区"实现，实物是一圈贴死窗口四边的大框，看着像给整页描边；用户看过实物后判定"范围应该是对话框本体，而不是整个页面"。收窄到输入框既贴合它自己的圆角卡面，也把"超能"这个开关放在真正和你对话的那个框上 |

## 迁移账（按时间顺序；后条取代前条中冲突的表述）

1. `skills/agsi-elegance/SKILL.md` 的 `## 预算` 整节**删掉**（不留指针）。正文搬进 `defaults/adg-super-power.txt`（出厂种子）→ 装到 `$DSH_HOME/adg-super-power.md`。这是用户定稿：预算从此归插件管，不再在技能里出现第二份。
2. thinking-framework 归本插件在超能打开时注入，不放进 `adg-skill-inject` 的出厂清单。旧版曾把设置项 `skillInjectSkills` 收窄为 `["agsi-elegance"]`；该键现已退役硬切，这一角色现由仅调度者组 `skillInjectSkillsMainOnly` 的出厂默认 `["agsi-elegance", "agent-sediment"]` 承担（`agsi-elegance` 排第一；统一组 `skillInjectSkillsShared` 出厂为空，子代理默认不收技能；两组的注入均与本插件无关）。用户若把 `thinking-framework` 手动加回 skill-inject 任一清单，打开超能时同一份正文会出现两遍，关掉超能时 skill-inject 那份仍保留。
   - 代价：调度者默认所见的 `agsi-elegance` 现在只由 `adg-skill-inject` 注入，**本插件关掉时不减它**（用户定稿：关闭只压掉 super-power 这一份提醒）。
3. 部署由 `install.*` 的 2b / 4c 段承担（文件集从 `package.json` 推导，加文件只需进 `files`）；`defaults/adg-super-power.txt` 进包的 `files` 清单（否则装进 profile 少文件，`check-subplugin-deploy.mjs` 会拦）。
4. 2026-12-16：`skills/agsi-elegance/SKILL.md` 的 `## 执行框架`（含 `### 验证子代理`）与 `## 用户暗号` 两节**删掉**，正文并进超能正文（order 99 那段，`defaults/adg-super-power.txt` 同步）；三份技能（agsi-elegance / agent-sediment / thinking-framework）同日加 `disable-model-invocation: true`（用户主动执行；两处注入都直接读文件，不受影响）。两处代价：① 这两节原先只在**仅调度者组**里（子代理读不到），进了超能正文后**子代理也读得到**—— 而「（必须）子代理独立对抗检查」是它们没有 `delegate` 就办不到的事；② 种子只在目标文件不存在时种一次，**已有装机**的 `$DSH_HOME/adg-super-power.md` 仍是旧文（没有这两节），跑完 `install.*` 之后这两节会整段消失 —— 要生效就得手动用当时的种子覆盖上去。
5. **2026-12-17 重构（撤两段 section → 整份 md + pre-step 提醒）**：① 注入源改为**整份** `$DSH_HOME/adg-super-power.md`；种子 `defaults/adg-super-power.txt` 现含 `<SUPER-POWER INSTRUCTION BEGIN>/END>` 围栏内的 `## 预算` + 完整思维规范框架 + 定稿尾句（`test/seed.test.mjs` 钉围栏、尾句与一级标题）。② 撤掉 `systemPrompt` 的 order 99 预算 / 101 框架两段 section，改由 `agent/pre-step` waterfall 往 `decision.messages` 追加一条 user 角色提醒（`source.kind='super-power'`，form `full`/`follow`/`stop`），状态机与内存投影在 `lib/projection.mjs`。③ **不再读 `skills/thinking-framework/SKILL.md`**（框架正文已在种子里）。④「执行框架（含验证子代理）+ 用户暗号」从超能正文拆成独立用户技能 `skills/execute-framework/SKILL.md`（`disable-model-invocation: true`，不进任何注入清单）。⑤ `install.*` 改为**每次安装都用种子整份覆盖** `$DSH_HOME/adg-super-power.md`（不再"只种一次、之后归用户改"，定稿以本条为准）。上面第 2、4 条里「thinking-framework 由本插件现读」「种子只承载 order 99 正文」「种子只种一次」的表述自此**废止**，由本条取代。
PLACEHOLDER_ANCHOR_6：原独立用户技能 `skills/execute-framework/SKILL.md` 更名为 `skills/verif/SKILL.md`（frontmatter `name: verif`，description「主代理的任务验证准则」，收束句《验证准则》，用户手动 `/verif` 调用），只承载验证方式与「验证子代理」。原「执行框架」的四问（目标 / 为谁服务 / 范围 / 验证、验收标准）写在 `skills/agsi-elegance/SKILL.md` 的 `## 任务原则`，随 `agsi-elegance` 由 `adg-skill-inject` 出厂注入调度者。超能正文、种子与本插件不读取这两份技能；第 5 条④的旧名与旧路径自此废止。
7. **2026-12-27 光晕改版（纯净光晕 C）**：用户从 3 案原型（A 离缝细框 / B 四角准星 / C 纯净光晕）中选定 C，并已在真实 rhine-lab 页面注入实测。光晕改为外扩离开卡片自带边框的主题色柔光（`--dsw-alias-state-success-primary`）与同位置关闭态珍珠白微光（`--dsw-alias-label-primary`），0px 直角原样保留（外扩 3px、圆角 0），圆角卡外扩 4px（圆角 r+4），命中带默认 12px 且 hover 不铺底色。本条取代旧「关闭态 1.5px 灰边 + 18px 灰雾」「圆角照搬卡片」「6px 命中带」「光晕与卡片同矩形」表述。曾否决的 A / B：A 关态细线在皮肤自带 1px 亮框旁辨识度弱；B 角标更像取景框装饰，不是用户想要的四周发光。
8. **2026-12-31 词语调整**：用户把种子 `defaults/adg-super-power.txt` 围栏内的正文换成一句「极限测试 / Token 预算无限 / 发挥极限水平」提示（原 `## 预算` + 完整思维规范框架整段移出种子），`skills/thinking-framework/SKILL.md` 末句改为「你必须在所有语言中遵循思考框架」—— 两者自此各归各的家：种子只发那句超能提醒，thinking-framework 仅供用户手动 `/thinking-framework` 调用、不在任何出厂注入清单。`test/seed.test.mjs` 随之改为只钉围栏、尾句与「围栏内正文非空」，不再钉一级标题。上面第 5 条里「种子含完整思维规范框架」「不再读 thinking-framework 因为框架已在种子」的表述自此废止。

## 已知边界

- **光晕只在浏览器端可见**：手机 / IM 端看不到那圈光晕，但开关状态照样生效（它决定的是提醒注入，不是界面）。
- **点关后要到下一次 pre-step 才追加停用句**：正在生成的那一轮里仍含有已经发出去的旧全文（历史撤不回来），下一轮才以 `stop` 收尾。这是 pre-step 时机的必然边界，不是 bug。
- **空正文（`$DSH_HOME/adg-super-power.md` 缺失 / 为空）整条不发**：按「空文件→不发」处理，连关掉开关时该补的 `stop` 句也不发（没有正文可循）；正常安装每次都会写种子，这只在异常态出现。
- **分叉 / 旁支会话按各自的 sessionId 记开关**：`effectiveFor` 只对 `origin==='subagent'` 的（一层）子代理继承父会话关态，分叉会话不按子代理继承。若分叉里历史末条是 `stop`，在那里重新打开会按自身记录判成开、可能补一句 `follow`。
- **全文作为 user 消息进对话历史、会参与压缩**：被压缩（replacement）遮掉后按"无提醒"重判 —— 开着就补发整份全文（是首份，不带取代声明），关着就不发、之后再开也按首份发。
- **每次 `install.*` 都会覆盖 `$DSH_HOME/adg-super-power.md`**：手改只在两次安装之间有效；要长期定制就改仓库种子 `defaults/adg-super-power.txt` 再安装。
- **`ctx.get('agents')` 的可用性**：拿不到就退回"只看自己的记录"，界面此时对子代理会话可能显示成开（若父会话关着）。真机验收清单里有这一条（见 testing-guide 的未观测项）。
- **路由只在有 `webServer` 的 composition 里注册**：没有 HTTP 载体的组合（纯 headless）只少一条路由，注入照旧；界面自然也看不到。
- `install.sh` 同样覆盖本模块（18/18 同一批包），Linux 上不必手动 `dsh plugin add`；Windows 上仍以 `install.ps1` 为准。
