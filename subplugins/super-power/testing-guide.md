---
title: super-power 模块验证判据
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-27
---

# testing-guide.md — super-power

## 机检（`cd subplugins/super-power && node --test --test-isolation=none test`）

| # | 用例 | 钉住什么 |
|---|---|---|
| S1 | `state.test.mjs`「parseState：坏 JSON / 空串 / 数组 / 坏 id / 坏时刻一律丢掉，不抛」 | 坏文件当空表读 ⇒ 全开，不让一个逗号废掉整条注入 |
| S2 | `state.test.mjs`「serializeState / parseState 往返，空表也写出可读骨架」 | 文件形状 `{v,off}` 稳定 |
| S3 | `state.test.mjs`「readOff：文件不存在 / 是目录 / 权限坏 → 空表」 | 读不到就当全开，插件不失效 |
| S4 | `state.test.mjs`「toggleOff：关记时刻、开撤记录，且不改入参」 | 只记「关」；副本进副本出 |
| S5 | `state.test.mjs`「trimOff：超过上限按时刻淘汰最旧的」 | 500 上限与淘汰次序 |
| S6 | `state.test.mjs`「setOff / writeState：落盘后可读回，写盘是整份替换」 | 原子写（临时文件必须被 rename 掉） |
| S7 | `state.test.mjs`「isOff / isSessionId」 | 坏 id / 超长串 / 原型链键都进不了表 |
| S8 | `state.test.mjs`「effectiveFor：自己关 → 关；子代理跟着父会话实时走；其余 → 开」 | 自己关 / 子代理继承父关 / 父开回来就跟着开（实时）/ 拿不到身份不拦 |
| S9 | `text.test.mjs`「readInstructionText：缺文件 / 目录 / 空文件 → 空串，不发也不报错」 | 缺正文这一步就不发，不补默认话术 |
| S10 | `text.test.mjs`「readInstructionText：整份原样（只归一 CRLF 与首尾空白）」 | 整份正文原样发出，只做 CRLF/首尾空白归一 |
| S11 | `text.test.mjs`「readInstructionText：mtime + size 不变就复用缓存，变了才重读」 | 同大小但 mtime 变也重读；文件消失让缓存失效 |
| S12 | `projection.test.mjs`「wrapBody / unwrapBody：整份正文往返，取代声明只在重发时出现」 | `<system-reminder>` 外壳可逆；`replaces earlier versions` 只在全文重发时出现 |
| S13 | `projection.test.mjs`「nextReminder：无提醒时开→全文、关→不发；空正文→不发」 | 无 retained：开发 `full`、关不发、空正文不发 |
| S14 | `projection.test.mjs`「nextReminder：全文 / follow 关→停用句，开且没变→不动，开且正文变了→新全文」 | `full`/`follow` 三态：停用句 / 不动 / 带取代声明的新全文 |
| S15 | `projection.test.mjs`「nextReminder：stop 关→不动，开且没变→只发重新激活句，开且正文变了→新全文」 | `stop`：关不动 / 开只发 `follow` 一句（不重贴全文）/ 正文变发新全文 |
| S16 | `projection.test.mjs`「nextReminder：子代理跟着父会话开关走」 | 子代理 header 走同一套 effectiveFor 判据 |
| S17 | `projection.test.mjs`「SuperPowerProjection：创建时从 surface 里恢复最新提醒，并带上最近一份全文」 | 建时重建 retained（取 surface 内最新一条、补最近全文）；`dispose` 解绑 |
| S18 | `projection.test.mjs`「被压缩遮掉的消息不算 retained（含只遮旧全文的场景）」+「只遮掉旧全文、没遮住 stop 时清掉正文基线，开回来重发全文」 | 整条遮掉 retained.seq → `null`、重发首份不带取代声明；只遮最近 full（fullSeq）→ 保留 form、清 text/fullSeq，开回来重发**整份全文**（不是 follow、不带取代声明） |
| S19 | `projection.test.mjs`「自己的消息更新 retained；别人的替换与别的 session 不动它」 | 只听本 session 事件；自己发的更新、别人的非替换不动 |
| S20 | `index.test.mjs`「authorityOf：scheme / hostname / port 三格」 | 同源解析（缺端口按 scheme 补默认） |
| S21 | `index.test.mjs`「rejectionFor：回环 Host 才放行…」×2 | 四类拒绝 + connection 服务优先 + 服务抛错时退回复刻 |
| S22 | `index.test.mjs`「shortcutPayload：读设置文件里的 superPowerShortcut…」 | config 载荷：缺文件 / 坏值回落默认 |
| S23 | `index.test.mjs`「apply：pre-step 注入全文，投影接住自己的消息后再开关只发一句」 | pre-step waterfall：首步发 `full`；接住自己消息后没变化不发；关→`stop`、再开→`follow` |
| S24 | `hotkey.test.mjs`「parseShortcut / formatShortcut / normalizeShortcut / keyNameToCode / codeToKeyName」 | 规范串解析 / 格式化 / 归一幂等；修饰键顺序固定、至少一个；两张表互为逆 |
| S25 | `hotkey.test.mjs`「matchesShortcut」+ `client.test.mjs`「matchesChord / shortcutState」 | 只比 event.code 与四个修饰键（精确相等）；答复形状不对当「没有快捷键」 |
| S26 | `hotkey.test.mjs`「readShortcut：合法值如实读；缺文件 / 坏值 / 坏 JSON 回落出厂默认」 | 读设置宽容 |
| S27 | `client.test.mjs`「bandsOf」×2 | `bandsOf` 按传入厚度贴外（纯函数用例传 6）；mount 默认 12px 命中带覆盖外扩光晕且不压卡片内部；贴视口边退回内侧 |
| S28 | `client.test.mjs`「stateOf / hintFor」+「mount：没有输入框那张卡片就不画」 | 答复形状不对当「不知道」；继承态文案只读；无卡片不画 |
| S29 | `client.test.mjs`「mount：开着画主题色光晕…」+「光晕外扩离开卡片边框」+「光环亮芯落在命中带覆盖内」+「子代理会话跟着父…点了不发写」+「拿不到答复就不画」 | 开启态主题色光晕→关闭态微光、POST `{id,on:false}`；28px 圆角外扩 4px（r+4）、0px 直角外扩 3px 且保持 0px；亮芯被命中带覆盖且不压卡片；继承态 `data-readonly=1` 不发写；失败不画、卸载清节点 |
| S30 | `client.test.mjs`「CSS：开启/关闭态用主题变量三层柔光…」+「CSS：光晕与命中带的 z-index 高于输入框底座…」 | 开用 `--dsw-alias-state-success-primary` 三层 box-shadow 无硬描边，关用 `--dsw-alias-label-primary` 有可见外发光；无旧灰边 / 18px 灰雾 / band hover 底色，悬停 ring 光效变化转主题色且 `cursor:pointer` 在；z-index > 9 且 < 100 |
| S31 | `client.test.mjs`「covered」+「被侧边栏抽屉等整块盖住时撤掉、露出后重画」+「抽屉两属性进了 MutationObserver 白名单，回调即撤」 | 卡片正中命中卡片/子孙＝露着；命中别层＝被盖住；判不了当没盖住；抽屉属性变更即撤 |
| S32 | `client.test.mjs`「按快捷键即切换当前会话」「只读会话按快捷键不发写」「`adg:settings:saved` 触发重取」 | 快捷键等同点光晕；只读不发；保存事件重取 |
| S33 | `seed.test.mjs`「整份围栏 + 定稿尾句，正文含预算 / 思维框架」 | 首行 `BEGIN`、倒数第三行 `END`、尾句定稿；一级标题恰为 `预算` / `思维规范框架`；框架末节在 |

另有 `node tools/check-subplugin-deploy.mjs`（部署清单：含 `lib/projection.mjs`）与 `node tools/check-preset.mjs`（preset 静态）两道门，判据是退出码。

## 真机闭环（重启 dsh 之后，按顺序走一遍）

前置：装好 `adg-super-power` 并**重启 dsh**（客户端半边随 web 包加载），`$DSH_HOME/adg-super-power.md` 在位（安装每次用种子整份覆盖）。

| # | 做什么 | 期望 |
|---|---|---|
| M1 | 新开一个会话（已有会话记录），发一轮 | **输入框**四周外扩一圈开启态主题色光晕（原生绿、rhine-lab 青柠，同心圆角；0px 直角卡保持直角）；悬停浮出「超能已开 · 点关」 |
| M2 | 点一下光晕 | 立刻变成同位置的**关闭态珍珠白微光**（更低不透明度）；悬停转主题色并浮出「超能已关 · 点开」 |
| M3 | 在开启状态发一轮，看聊天区 | 出现一条「上下文注入 · super-power」行（整份正文不铺开、只显示这一行 opaque 正文），对应 `full` |
| M4 | 点关，再发一轮 | 出现一条新的「上下文注入 · super-power」行，对应 `stop` 停用句；问模型「现在还遵循 SUPER-POWER INSTRUCTION 吗」应答**不再遵循**（当轮上下文里仍有旧全文，下一轮才干净，见 design「已知边界」） |
| M5 | 再点开，发一轮 | 只多一条 `follow` 重新激活句（一句、**不重贴整份全文**） |
| M6 | 在一个**关着**的会话里派一个子代理 | 子代理上下文里**没有** super-power 提醒（父会话实时继承） |
| M7 | 在同一点开的会话里派一个子代理 | 子代理有整份提醒（不用重启、不用重开父会话） |
| M8 | 改 `$DSH_HOME/adg-super-power.md` 里的一行，**不重启**，发一轮 | 重发**整份新全文**，且开头一句 `A newer SUPER-POWER INSTRUCTION follows. It replaces earlier versions.`（取代早先版本） |
| M9 | 开着的会话里触发一次压缩（长会话 / 压缩）：① 整条提醒被遮；② 只遮掉最近那份全文、没遮住后面的 stop（先关过一次再开） | ① 整条被遮 → 下一步**补发整份全文**（首份、不带取代声明）；② 只遮全文 → 保留当前 form、清正文基线，开回来**重发整份全文**（不是只补一句 follow）；若当时关着则不补、之后再开也按首份发整份 |
| M10 | 点关某会话 → **重启 dsh** → 重开该会话 | 仍是关闭态微光（状态跨重启保留）；其他会话仍是开启态主题色光晕 |
| M11 | 在**有「任务」面板**的会话里看光晕 | 四周整圈光晕仍在（左右两边也可见），贴任一条边浮出提示、可点关再点回 |
| M12 | 按 `Ctrl+Alt+Shift+S`；再到「Adg 设置 → 超能快捷键」重绑保存、回会话 | 旧 / 新组合分别切换当前会话；新组合立即生效、旧的不再触发；「恢复默认」回默认 |
| M13 | 把窗口拖窄（或手机浏览器打开同一 WEB 版）到侧边栏收成抽屉，再点开边栏 | 展开**那一帧内**光晕撤掉、不糊边栏也点不到；收起后光晕回输入框四周 |
| M14 | 手机上 / IM 端看同一会话 | 看不到光晕（预期），但状态生效（关着的会话后续无 super-power 提醒） |
| M15 | 手改 `$DSH_HOME/adg-super-power.md` 一行 → 重跑 `install.*` | 那行**被种子整份覆盖回去**（每次安装都覆盖），安装摘要写「已用出厂种子覆盖」 |
| M16 | 压缩摘要里替换掉那条 super-power 提醒后，看聊天区 | 旧的那行「上下文注入 · super-power」不再显示（retained 已置 null 的界面表现），且如 M9 在开着的会话里会补发新全文 |

## 未观测

**未观测**：pre-step 追加的 user 提醒在真实 dsh 聊天区是否恰好显示为单独一行「上下文注入 · super-power」、整份正文 opaque 不铺开 —— 本机未在真机 dsh 上跑。量法：M3 / M4，看那行文字与展开行为。

**未观测**：压缩（replacement）遮掉提醒后，真实 dsh 的压缩事件是否带 `surfaceOp` 与 `sourceEventSeqs` 分别命中我记的 `retained.seq`（整条被遮 → null）或 `retained.fullSeq`（只遮最近全文 → 清基线）—— 投影逻辑单测已覆盖（S18），真机时序未跑。量法：M9 / M16。

**未观测**：改正文后带「取代声明」的整份重发，在真实会话里是否真能压过摘要里的旧全文（模型按新版走）—— 量法：M8，改一处可判读的正文（如预算里的一个数），看模型后续是否按新值。

**未观测**：子代理在真实 dsh 上是否也逐 step 走本插件的 pre-step waterfall 并按父会话开关实时投影 —— 量法：M6 / M7，比对子代理上下文里有无那条提醒。

**未观测**：`ctx.get('agents')?.get?.(sessionId)` 在本机 dsh 上是否真能按会话 id 取到 agent —— 取不到时子代理会话被单独打开会显示成「开」，而它其实跟着关着的父会话。量法：点关父会话 → 侧边栏打开它派出的子代理会话页面 → 看是关闭态微光（取到了）还是开启态主题色光晕（没好），并在 devtools 看 `GET /api/adg-super-power/session?id=<子会话>` 的 `source` 是不是 `parent`。

**未观测**：四条命中带贴在 `[data-composer-card]` **外面** 12px 时，上沿那条会不会压到消息区底部可点内容。量法：M1 状态下在输入框正上方 12px 一带点选消息里的文字，确认不会误触关闭；若会误触，把上沿那条改到内侧或收窄（改 `bandsOf` 一处即可）。

**未观测**：z-index 取 30/31/32 后，光晕的 12px 命中带在弹层/下拉菜单贴近输入框上方时会不会抢走那 12px 边缘点击。量法：输入框上方打开贴近边缘的下拉/「/ 指令」面板，点其最下沿 12px 一带，确认仍作用于面板而不是切超能。

**未观测**：`adg:settings:saved` 事件在「Adg 设置」与对话分处两个 main 面板 / 标签时是否都能送到（同 window 内应能送达，另一浏览器标签收不到、需刷新）。量法：设置页改绑定保存 → 切回同页面会话看是否即时生效；另开标签改绑定 → 回原标签按新键是否生效（预期否，需刷新）。

**未观测**：真实 dsh-mobile / 手机浏览器上展开左侧边栏时，光晕是否确在抽屉之上、修复后不再糊边栏，以及抽屉开合到撤 / 回之间的实际时延是否跟手 —— 本机未装 dsh-mobile，只在真实 Chromium 里用 390×740 手机几何 ＋ 真实 `client.js` ＋ 真实抽屉遮罩复现过（抽屉开→撤、关→回，约 1 帧），**未在真机 dsh 上跑**。量法：M13。

**未观测**：`install.*` 每次安装整份覆盖 `$DSH_HOME/adg-super-power.md` 在**老机器**上确实覆盖手改、且提示语为「已用出厂种子覆盖」—— 量法：手改一行 → 重跑 `install.ps1` → 那行消失、摘要写「已用出厂种子覆盖」。

**未观测**：`readInstructionText` 的 mtime + size 缓存在真实文件系统（FAT / 网络盘 mtime 粒度粗）上是否可靠触发重读（同大小、秒级内连改）—— 量法：把正文改成等长不同内容、连续两步发请求，看是否第二步就换新（否则把缓存键换成更细信号）。
