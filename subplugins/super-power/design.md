---
title: super-power 模块设计 —— 超能开关（adg-super-power）
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-13
---

# design.md — super-power（`adg-super-power`）

## 一句话

「超能」= 两段随系统提示词注入的文本（`## 预算` + 思考框架正文）+ 输入框四周一圈绿光晕；两者都按**会话**开关，开关状态只记「关」，跨重启保留，开会话的子代理实时跟着开。

范围：只管「这两段发不发」和「界面显示开还是关」。**不管**技能注入本身（那是 `adg-skill-inject` 的事，它注入的 `agsi-elegance` 其余部分不受本插件影响，关超能也不动它）、不管模型行为、不注册工具。

## 两个文件契约（都在 `$DSH_HOME`）

| 文件 | 谁写 | 形状 | 缺了会怎样 |
|---|---|---|---|
| `adg-super-power.md` | **用户**（安装脚本只在不存在时种一份出厂正文） | 纯注入正文，写什么发什么 | 预算段不发（不报错、不补默认话术） |
| `adg-super-power.json` | 本插件（浏览器点光晕 / `POST` 路由） | `{"v":1,"off":{"<sessionId>":<关闭时刻 ms>}}` | 当空表读 ⇒ 全部会话都是开的 |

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
| 100 | `adg-skill-inject` 那一段 | `skills/agsi-elegance/SKILL.md` | `adg-skill-inject` |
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
- 几何每 600ms 对一次（`getBoundingClientRect` 两次，可忽略），并监听 `resize` 与 `MutationObserver`（`data-conversation-session` 变化）。矩形小于 80px 就不画（分栏拖拽中的中间态）。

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
2. `~/.dsh/adg-settings.json` 的 `skillInjectSkills` 收窄为 `["agsi-elegance"]`（原来是 `["agsi-elegance","thinking-framework"]`）：框架正文改由本插件注入，若仍留在 skill-inject 的列表里，每个会话会**收到两遍**框架，且关掉超能时那一段还留着。
   - 代价：`agsi-elegance` 现在只由 `adg-skill-inject` 注入，**本插件关掉时不减它**（用户定稿：关闭只压掉 super-power 的两段）。
3. `install.ps1` 加第 2b-13 / 4c-26 / 4c-27 步；`defaults/adg-super-power.txt` 进包的 `files` 清单（否则装进 profile 少文件，`check-subplugin-deploy.mjs` 会拦）。

## 已知边界

- **光晕只在浏览器端可见**：手机 / IM 端看不到那圈绿，但开关状态照样生效（它决定的是提示词，不是界面）。
- **点关的那一轮仍背旧提示词**：组装发生在请求发起时；点了关，正在生成的那一轮不会变，下一轮才变。这是"provider 现求值"的必然边界，不是 bug。
- **`ctx.get('agents')` 的可用性**：拿不到就退回"只看自己的记录"，界面此时对子代理会话可能显示成开（若父会话关着）。真机验收清单里有这一条（见 testing-guide 的未观测项）。
- **路由只在有 `webServer` 的 composition 里注册**：没有 HTTP 载体的组合（纯 headless）只少一条路由，注入照旧；界面自然也看不到。
- `install.sh` 不管本模块（与 `pinned-sessions` / `scroll-memory` 同一种现状），Linux 上要手动 `dsh plugin add file:`。
