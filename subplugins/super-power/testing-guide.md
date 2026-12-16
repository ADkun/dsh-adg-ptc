---
title: super-power 模块验证判据
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-16
---

# testing-guide.md — super-power

## 机检（`cd subplugins/super-power && node --test --test-isolation=none test`）

| # | 用例 | 钉住什么 |
|---|---|---|
| S1 | `state.test.mjs`「parseState：坏 JSON / 空串 / 数组 / 坏 id / 坏时刻一律丢掉，不抛」 | 坏文件当空表读 ⇒ 全开，不让一个逗号废掉整条注入 |
| S2 | `state.test.mjs`「serializeState / parseState 往返」 | 文件形状 `{v,off}` 稳定，空表也写出可读骨架 |
| S3 | `state.test.mjs`「toggleOff：关记时刻、开撤记录，且不改入参」 | 只记「关」；副本进副本出 |
| S4 | `state.test.mjs`「trimOff：超过上限按时刻淘汰最旧的」 | 500 上限与淘汰次序 |
| S5 | `state.test.mjs`「setOff / writeState：落盘后可读回，不留半截文件」 | 原子写（临时文件必须被 rename 掉） |
| S6 | `state.test.mjs`「isOff / isSessionId」 | 坏 id / 超长串 / 原型链键都进不了表 |
| S7 | `state.test.mjs`「effectiveFor」 | 自己关 / 子代理继承父关 / 父开回来就跟着开（实时）/ 拿不到身份不拦 |
| S8 | `text.test.mjs`「stripFrontmatter」 | 头段剥掉、无头段原样、只有开头没有结尾不当成 frontmatter、BOM |
| S9 | `text.test.mjs`「readBudgetText / readFrameworkText / sectionTexts」 | 缺文件 / 空文件 = 空串（这一段不发），CRLF 归一 |
| S10 | `index.test.mjs`「textsFor」×4 | 两段按会话状态取舍；关着连文件都不读；子代理跟着父；缺正文只少那一段 |
| S11 | `index.test.mjs`「rejectionFor / authorityOf」×3 | 同源栅栏四类拒绝 + connection 服务优先 + 服务抛错时退回复刻 |
| S12 | `client.test.mjs`「bandsOf」×2 | 四条带贴外 6px；贴视口边退回内侧 |
| S13 | `client.test.mjs`「stateOf / hintFor」 | 答复形状不对当"不知道"；继承态文案写明只读 |
| S14 | `client.test.mjs`「mount：开着画绿光晕…」 | 真跑 mount：绿 → 点一下发 POST `{id,on:false}` → 变灰光晕；悬停出提示 |
| S15 | `client.test.mjs`「mount：子代理会话…」 | 继承态 `data-readonly=1`，点击**不发**写请求 |
| S16 | `client.test.mjs`「mount：拿不到答复就不画…」 | 失败不显示错误颜色；卸载后节点全部撤走 |
| S17 | `hotkey.test.mjs`「parseShortcut / formatShortcut / normalizeShortcut / keyNameToCode / codeToKeyName」 | 规范串解析/格式化/归一幂等；修饰键顺序固定、至少一个；人读键名 ⇄ event.code 两张表互为逆 |
| S18 | `hotkey.test.mjs`「matchesShortcut」+ `client.test.mjs`「matchesChord / shortcutState」 | 只比 event.code 与四个修饰键（精确相等，多按少按都不算）；答复形状不对当"没有快捷键" |
| S19 | `hotkey.test.mjs`「readShortcut」+ `index.test.mjs`「shortcutPayload」+ `client.test.mjs`「按快捷键即切换」 | 读文件宽容（缺/坏回落默认）；config 载荷正确；按快捷键发一次 POST、不匹配不发；`adg:settings:saved` 触发重取 |
| S20 | `client.test.mjs`「CSS：z-index 高于 composerSeat」 | 光晕/命中带 z-index > 9（否则被输入框/任务面板盖住），且 < 100（不盖弹层） |
| S21 | `client.test.mjs`「covered」+「输入框被侧边栏抽屉等整块盖住时撤掉光晕，撤掉后重新画出来」 | 卡片正中命中卡片/子孙＝露着；命中别的层（抽屉/遮罩/弹层）＝被盖住；判不了（无 elementFromPoint／返回空／点在视口外）一律当没盖住、照常画；mount 在盖住时整圈撤掉、露出后恢复 |
| S22 | `client.test.mjs`「抽屉开合的两个属性进了 MutationObserver 白名单，且观察器回调即撤」 | attributeFilter 含 `data-sidebar-collapsed` / `data-sidebar-drawer`（否则展开侧栏要等 600ms 才撤、命中带短暂吞点击）；响应观察器回调(不手动 refresh)即把光晕撤掉 |
| S23 | `seed.test.mjs`「种子的一级标题正好是 order 99 那几节」 | 出厂种子只承载 order 99 那段正文（现行 `预算` / `执行框架`，`## 用户暗号` 也在其中）；把别处正文（思维框架）复制进来即变红 —— 那样新装机器上同一段话会发两遍 |

另有 `node tools/check-subplugin-deploy.mjs`（部署清单）与 `node tools/check-preset.mjs`（preset 静态）两道门，判据是退出码。

## 真机闭环（重启 dsh 之后，按顺序走一遍）

前置：装好 `adg-super-power` 并**重启 dsh**（客户端半边随 web 包加载），`$DSH_HOME/adg-super-power.md` 在位。

| # | 做什么 | 期望 |
|---|---|---|
| M1 | 新开一个会话（已有会话记录） | **输入框**四周一圈绿色光晕，圆角贴着输入框那张卡片、不是贴窗口边；鼠标贴到任一条边，浮出「超能已开 · 点关」 |
| M2 | 点一下光晕 | 立刻变成**同形同宽的灰色光晕**（粗细、外发光范围不变，只是颜色换灰，能一眼看出还在）；悬停转绿并浮出「超能已关 · 点开」 |
| M3 | 在这一轮之后的下一轮问它「你的系统提示词里有 `## 预算` 那段吗」 | 说**没有**（就是点关之后的第一轮仍可能背旧提示词，见 design 的「已知边界」） |
| M4 | 点灰光晕 | 光晕回来；下一轮再看，两段正文都在（`## 预算` 在最前、思维框架在最后） |
| M5 | 点关某一个会话 → **重启 dsh** → 再打开这个会话 | 仍是灰色光晕（状态跨重启保留）；同一时间其他会话仍是绿光晕 |
| M6 | 在一个**关着**的会话里派一个子代理 | 子代理的系统提示词里没有这两段（父会话实时继承） |
| M7 | 在同一个会话里点开 → 再派一个子代理 | 子代理有这两段（不需要重启、不需要重开父会话） |
| M8 | 改 `$DSH_HOME/adg-super-power.md` 里的一行，不重启 | 下一轮请求那段正文就变了 |
| M9 | 手机上 / IM 端看同一个会话 | 看不到光晕（预期），但状态生效（关着的会话提示词里没有那两段） |
| M10 | 在**有「任务」面板**（输入框上方那排 ⚙/☰「任务 N 进行中」）的会话里看光晕 | 四周整圈绿光晕仍在（**左右两边也可见**），鼠标贴任一条边浮出「超能已开 · 点关」，点它变灰、可再点回 —— 不再因任务面板盖住上方而消失或点不动 |
| M11 | 按 `Ctrl+Alt+Shift+S`；再去「Adg 设置 → 超能快捷键」点重新绑定换成别的组合保存、回会话来 | 旧组合/新组合分别按预期切换当前会话；换成新组合后旧的不再触发、新的立即生效（不用刷新页面）；点「恢复默认」回 `Ctrl+Alt+Shift+S` |
| M12 | 把浏览器窗口拖窄（或手机浏览器打开同一 WEB 版）到左侧边栏收成抽屉，再点开边栏 | 展开边栏的**那一帧内**绿光晕就撤掉，**看不到**它压在侧边栏上、也点不到它（不是等半秒才没）；收起边栏后光晕回到输入框四周 |

## 未观测

**未观测**：`ctx.get('agents')?.get?.(sessionId)` 在本机 dsh 上是否真能按会话 id 取到 agent —— 取不到时子代理会话被单独打开会显示成"开"，而它其实跟着关着的父会话。量法：点关父会话 → 在侧边栏打开一个它派出的子代理会话的页面 → 看那圈是灰光晕（取到了）还是绿光晕（没好），并在 devtools 里看 `GET /api/adg-super-power/session?id=<子会话>` 的 `source` 是不是 `parent`。

**未观测**：四条命中带贴在 `[data-composer-card]` **外面** 6px 时，上沿那条会不会压到消息区底部可点内容（卡片上沿紧贴消息区）。量法：M1 状态下在输入框正上方 6px 一带点选消息里的文字，确认不会误触关闭；若会误触，把上沿那条改到内侧或收窄（改 `bandsOf` 一处即可）。

**未观测**：`install.*` 的 2b 段里那句"种一次出厂正文"在**老机器**（`$DSH_HOME/adg-super-power.md` 已存在）上确实一个字都不覆盖。量法：手改该文件一行 → 重跑 `install.ps1` → 那行还在，且安装摘要写「已在（未覆盖）」。

**未观测**：z-index 取 30/31/32 后，光晕的 6px 命中带在**弹层/下拉菜单贴近输入框上方**时会不会抢走那 6px 边缘的点击（本机菜单 z-index 取 100/1100，理应在上）。量法：在输入框上方打开一个贴近边缘的下拉/「/ 指令」面板，点其最下沿 6px 一带，确认仍作用于面板而不是切超能。

**未观测**：`adg:settings:saved` 事件在「Adg 设置」与对话分处两个 main 面板/标签时是否都能送到（同一 window 内 `dispatchEvent` 应能送达，但设置页在另一浏览器标签打开则收不到 —— 那种情况需重开页面）。量法：在设置页改绑定保存 → 切回同一页面的对话看是否立即生效；另开标签改绑定 → 回原标签按新键是否生效（预期否，需刷新）。

**未观测**：真实 dsh-mobile／手机浏览器上展开左侧边栏时，光晕是否确在抽屉之上、修复后是否不再糊住边栏 —— 本机未装 dsh-mobile，也不便重启正在跑的 dsh，故只在真实 Chromium 里用 390×740 的手机几何 ＋ 真实 `client.js` ＋ 真实抽屉遮罩复现验证（抽屉开→光晕撤、关→光晕回；层叠上下文两种变体都验过），**未在真机 dsh 上跑**。量法：M12。

**未观测**：真实 dsh-mobile 上抽屉开合到光晕撤/回之间的实际时延是否跟手 —— 代码已把抽屉两个 `data-sidebar-*` 属性纳入 MutationObserver（属性一变的那一帧 rAF 内重画；真实 Chromium 时序复现约 1 帧），但仍**未在真机 dsh 上跑**。量法：真机快速开合边栏，确认光晕在展开的同一帧内撤掉、且该帧点不到命中带；若仍滞后，缩短 `client.js` 的 `TICK_MS`。
