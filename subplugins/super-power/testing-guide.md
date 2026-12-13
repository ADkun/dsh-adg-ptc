---
title: super-power 模块验证判据
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-13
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

## 未观测

**未观测**：`ctx.get('agents')?.get?.(sessionId)` 在本机 dsh 上是否真能按会话 id 取到 agent —— 取不到时子代理会话被单独打开会显示成"开"，而它其实跟着关着的父会话。量法：点关父会话 → 在侧边栏打开一个它派出的子代理会话的页面 → 看那圈是灰光晕（取到了）还是绿光晕（没好），并在 devtools 里看 `GET /api/adg-super-power/session?id=<子会话>` 的 `source` 是不是 `parent`。

**未观测**：四条命中带贴在 `[data-composer-card]` **外面** 6px 时，上沿那条会不会压到消息区底部可点内容（卡片上沿紧贴消息区）。量法：M1 状态下在输入框正上方 6px 一带点选消息里的文字，确认不会误触关闭；若会误触，把上沿那条改到内侧或收窄（改 `bandsOf` 一处即可）。

**未观测**：`install.ps1` 第 2b-13 的"种一次出厂正文"在**老机器**（`$DSH_HOME/adg-super-power.md` 已存在）上确实一个字都不覆盖。量法：手改该文件一行 → 重跑 `install.ps1` → 那行还在，且安装摘要写「已在（未覆盖）」。
