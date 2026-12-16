---
title: super-power 模块设计 —— 超能开关（adg-super-power）
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-16
---

# design.md — super-power（`adg-super-power`）

## 一句话

「超能」= 两段随系统提示词注入的文本（预算段 + 思考框架正文）+ 输入框四周一圈绿光晕；两者都按**会话**开关，开关状态只记「关」，跨重启保留，开会话的子代理实时跟着开。

范围：只管「这两段发不发」和「界面显示开还是关」。**不管**技能注入本身（那是 `adg-skill-inject` 的事，它出厂给调度者注入的 `agsi-elegance`、`agent-sediment` 等正文不受本插件影响，关超能也不动它；出厂统一组为空，子代理默认无技能）、不管模型行为、不注册工具。

## 两个文件契约（都在 `$DSH_HOME`）

| 文件 | 谁写 | 形状 | 缺了会怎样 |
|---|---|---|---|
| `adg-super-power.md` | **用户**（安装脚本只在不存在时种一份出厂正文） | 纯注入正文，写什么发什么 | 预算段不发（不报错、不补默认话术） |
| `adg-super-power.json` | 本插件（浏览器点光晕 / `POST` 路由） | `{"v":1,"off":{"<sessionId>":<关闭时刻 ms>}}` | 当空表读 ⇒ 全部会话都是开的 |

另有一项**只读**的跨插件契约：**快捷键**存在 `adg-settings.json` 的 `superPowerShortcut`（由 `adg-settings` 设置页写，本插件用 `lib/user-settings.mjs` 现读、坏值回落默认 —— 与 `adg-notify` 读同一份设置文件同一个道理）。

思维框架正文不在这两个文件里：它读 `$DSH_HOME/skills/thinking-framework/SKILL.md` 的正文（剥掉 frontmatter）。**这是刻意的**——同一段话只能有一个家，复制进插件就等于给未来的自己埋一份会漂移的副本。

`homeDir()` 的解析顺序：`DSH_PROFILE_DIR` → `DSH_HOME` → `~/.dsh`；技能根固定 `(DSH_HOME || ~/.dsh)/skills`（与 `adg-skill-inject` 同一口径，否则两处会读不同的文件）。

## 状态模型

判定 `effectiveFor(header, off)`，一次一层：

| 会话 | 判据 | source |
|---|---|---|
| 自己有关闭记录 | 关 | `self` |
| 子代理，且父会话有关闭记录 | 关 | `parent` |
| 子代理，父会话开着 | 开 | `parent` |
| 其余（含拿不到 id 的） | 开 | `self` |

- **实时**：`text` 是 provider，每次组装现读文件、现算继承，所以父会话一关，之后子代理的每一步都不再背这两段；不需要重启、也不需要在改开关时去追子代理。
- **只走一层**：本 preset 的 `BUILTIN_DENY` 禁止子代理再委派，孙代理不存在。真出现深度 ≥ 2 时按"直接父会话"判，不递归——递归需要父会话的 header，而插件手里只有子代理自己的。
- **上限 500**：超过按关闭时刻淘汰最旧，和 `scroll-memory` 的淘汰同一个理由（表不能无界长）。
- 坏文件（半截 JSON、字段类型不对、坏 id）逐项丢掉当空表读：宁可"都开"，也不要因为一个逗号让整条注入失效。

## 注入装配

| order | section | 正文来源 | 归属 |
|---|---|---|---|
| 99 | `adg:super-power:budget` | `$DSH_HOME/adg-super-power.md` | 本插件 |
| 100 | `adg:skill-inject`（`adg-skill-inject` 那一段） | 按该插件两组清单现读技能文件：出厂调度者依次为 `skills/agsi-elegance/SKILL.md`、`skills/agent-sediment/SKILL.md`；子代理默认没有正文 | `adg-skill-inject` |
| 101 | `adg:super-power:framework` | `skills/thinking-framework/SKILL.md` | 本插件 |

**为什么拆两段**：拆之前这两段就是「预算最前、思维框架最后」的形状；合成一段只能落在一个 order 上，必然把框架挪到预算旁边 —— 模型读到的次第就变了。空串的语义是"这一段没有内容"，渲染时丢弃，等价于没注册；**不许**补默认话术（默认话术写在代码里，用户就永远改不动它）。

## HTTP 面

`/api/adg-super-power/session`（`kind: 'prefix'`，比内核的 `/api` 长，按最长前缀优先派发）：

- `GET ?id=<sessionId>` → `{ ok, id, on, source, offCount }`
- `POST { id, on }` → 写盘后返回同一个形状；`on` 只认布尔，`id` 只认 `isSessionId` 的形状

两件事值得记：
1. **答复一律报有效态**。子代理会话被单独打开时，界面要显示的是"跟着父会话"的值；如果 POST 之后回显"我刚写进去的值"，用户会看到一个点了没反应的开。所以 `describe()` 会在能拿到 agent 时用它的真会话头算（`ctx.get('agents')?.get?.(id)`，拿不到就退回只看自己的记录）。
2. 栅栏与 `adg-settings` 同一套：优先用 composition 的 `connection.admit`，没有就复刻（回环 Host、非 cross-site、Origin/Referer 与 Host 同源）。它写的是会影响系统提示词的状态，不能放开给任意来源。

## 界面

- **画在哪**：`[data-composer-card]` 的矩形 —— 就是输入框那张圆角卡片（实测是 28px 圆角、独立的卡面）；光晕沿用它的圆角，所以看起来是"裹住输入框"，而不是贴窗口的一整页边。会话 id 仍从 `[data-conversation-content]` 自己或祖先的 `[data-conversation-session]` 取（输入框卡片上不挂 id）。没有这张卡片（非对话视图、hero 空页）就不画。
- **装饰层**：一个 `position:fixed` 的 div，圆角逐帧照搬卡片的 `border-radius`（取不到才退回 12px），`pointer-events:none`。开：`1.5px solid #22c55e` + `0 0 18px rgba(34,197,94,.45)`；关：**同形同宽、只换色** —— `1.5px solid rgba(148,163,184,.95)` + `0 0 18px rgba(148,163,184,.42)`，悬停时描边转绿、发光换绿。
- **命中带**：四条 6px 真 div，贴在卡片矩形**外面**（不盖住输入框本身与文字），贴到视口边时退回内侧。悬停浮出一行说明并（关闭态）给底色一点绿。
- **继承态只读**：`source === 'parent'` 时 `data-readonly="1"`，点了不发写请求，提示写「随父会话（只读）」—— 否则那个手势永远是"点了没反应"。
- **拿不到答复就不画**：路由失败 / 形状不对时 `state = null`，不显示任何颜色。宁可空着，也不要显示一个可能相反的颜色。
- 几何每 600ms 对一次（`getBoundingClientRect` 两次，可忽略），并监听 `resize` 与 `MutationObserver`（`data-conversation-session` 变化，外加抽屉开合的两个 `data-sidebar-*` 属性 —— 后者只用来把重画提前到属性一变的那一帧，判定仍只用 `elementFromPoint`，避免展开侧栏瞬间绿光晕在侧边栏上残留小半秒）。矩形小于 80px 就不画（分栏拖拽中的中间态）。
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
| 界面用什么表达"开" | 环绕**输入框卡片**的静态描边 + 外发光 | 角落一个图标 = 多一个常驻控件，且关掉之后要留一个灰图标提醒；描边不占位置、关掉自然只剩一道线 |
| 点击目标 | 四条真元素命中带 | CSS `outline` 不接点击（点了穿过去）；`box-shadow` 同理 |
| 关掉之后留什么 | 与开启态**同形同宽**的灰色光晕，悬停转绿并浮出「超能已关 · 点开」 | 什么都不留 = 用户再也点不回来（只能去翻文件）；常驻按钮 = 违背"关闭是常态"。第一版留的是 1px 灰线，真机验收时用户判定"关掉以后基本看不见，除非 hover" —— 关闭态本来就有两种读者：不怕它显眼（形状不变），只怕它不存在（改成同形换色） |
| 状态记哪一头 | 只记「关」 | 记「开」会让表随会话数无界增长；「关」是明确动作、量级天然有限 |
| 子代理怎么跟 | 每次组装实时取父会话 | 出生快照：父会话中途关掉，正在跑的子代理还会继续背 |
| 两个 section | 99 / 101 | 合成一段会把思维框架挪到预算旁边，破坏原有次第 |
| 全局总开关 | **不做** | 多一条轴就多一层优先级（全局关 + 会话开？），用户定稿不做 |
| 思维框架正文 | 读技能文件 | 复制进包：两份同文必然漂移 |
| 装配位置 | `cordis.patch.yml` 全局层 | 写进 preset 会随 `composeFrom` 落到每个子代理 scope，重复挂载 |
| 光晕的范围（2026-12-13 修订） | 只裹**输入框卡片** | 第一版按"整个对话区"实现，实物是一圈贴死窗口四边的大框，看着像给整页描边；用户看过实物后判定"范围应该是对话框本体，而不是整个页面"。收窄到输入框既贴合它自己的圆角卡面，也把"超能"这个开关放在真正和你对话的那个框上 |

## 迁移账（这次动的东西不止本包）

1. `skills/agsi-elegance/SKILL.md` 的 `## 预算` 整节**删掉**（不留指针）。正文搬进 `defaults/adg-super-power.txt`（出厂种子）→ 装到 `$DSH_HOME/adg-super-power.md`。这是用户定稿：预算从此归插件管，不再在技能里出现第二份。
2. thinking-framework 归本插件在超能打开时注入，不放进 `adg-skill-inject` 的出厂清单。旧版曾把设置项 `skillInjectSkills` 收窄为 `["agsi-elegance"]`；该键现已退役硬切，这一角色现由仅调度者组 `skillInjectSkillsMainOnly` 的出厂默认 `["agsi-elegance", "agent-sediment"]` 承担（`agsi-elegance` 排第一；统一组 `skillInjectSkillsShared` 出厂为空，子代理默认不收技能；两组的注入均与本插件无关）。用户若把 `thinking-framework` 手动加回 skill-inject 任一清单，打开超能时同一份正文会出现两遍，关掉超能时 skill-inject 那份仍保留。
   - 代价：调度者默认所见的 `agsi-elegance` 现在只由 `adg-skill-inject` 注入，**本插件关掉时不减它**（用户定稿：关闭只压掉 super-power 的两段）。
3. 部署由 `install.*` 的 2b / 4c 段承担（文件集从 `package.json` 推导，加文件只需进 `files`）；`defaults/adg-super-power.txt` 进包的 `files` 清单（否则装进 profile 少文件，`check-subplugin-deploy.mjs` 会拦）。
4. 2026-12-16：`skills/agsi-elegance/SKILL.md` 的 `## 执行框架`（含 `### 验证子代理`）与 `## 用户暗号` 两节**删掉**，正文并进超能正文（order 99 那段，`defaults/adg-super-power.txt` 同步）；三份技能（agsi-elegance / agent-sediment / thinking-framework）同日加 `disable-model-invocation: true`（用户主动执行；两处注入都直接读文件，不受影响）。两处代价：① 这两节原先只在**仅调度者组**里（子代理读不到），进了超能正文后**子代理也读得到**（两段对每个 agent 都挂）—— 而「（必须）子代理独立对抗检查」是它们没有 `delegate` 就办不到的事；② 种子只在目标文件不存在时种一次，**已有装机**的 `$DSH_HOME/adg-super-power.md` 仍是旧文（没有这两节），跑完 `install.*` 之后这两节会整段消失 —— 要生效就手把新种子（35 行）覆盖上去。种子只承载 order 99 那段正文；思维框架正文不进种子（order 101 现读技能文件，复制进来就是同一段话发两遍，`test/seed.test.mjs` 钉住种子的一级标题清单）。

## 已知边界

- **光晕只在浏览器端可见**：手机 / IM 端看不到那圈绿，但开关状态照样生效（它决定的是提示词，不是界面）。
- **点关的那一轮仍背旧提示词**：组装发生在请求发起时；点了关，正在生成的那一轮不会变，下一轮才变。这是"provider 现求值"的必然边界，不是 bug。
- **`ctx.get('agents')` 的可用性**：拿不到就退回"只看自己的记录"，界面此时对子代理会话可能显示成开（若父会话关着）。真机验收清单里有这一条（见 testing-guide 的未观测项）。
- **路由只在有 `webServer` 的 composition 里注册**：没有 HTTP 载体的组合（纯 headless）只少一条路由，注入照旧；界面自然也看不到。
- `install.sh` 同样覆盖本模块（18/18 同一批包），Linux 上不必手动 `dsh plugin add`；Windows 上仍以 `install.ps1` 为准。
