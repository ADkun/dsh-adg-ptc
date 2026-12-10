---
title: pinned-sessions 模块设计
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-11
---

# design.md — pinned-sessions（设计与不变量）

## 它是什么

一句话：**侧边栏会话树最上方多一个「关注」目录**，里面是两批会话的并集 —— 所有工作区里被**置顶**的，加上虽然没置顶但**此刻有事**的（正在跑 / 子代理在跑 / 等你答复 / 输出结束了你还没看）。组头像工作区分组一样能折叠；行点一下就打开那个会话；点开后它会**暂留**在最上面，直到你切到别的会话（置顶的那批当然一直留着）。行悬停时右侧露出一颗与原生会话行同款的图钉：置顶行上是**取消置顶**，只因状态进来的行上是**置顶**（钉住就不再随状态消失）。行首还能显示**手动「标记未读」的蓝点**（与原生侧栏同源），行上**右键**出菜单（标记已读 / 未读、上移、下移、定位、重命名、复制 Session ID），**还能拖动排序**（顺序只记在本地）。**不能删除** —— 它不是真工作区，只是「我在关心哪些会话」的一份视图。

显示名叫「关注」，技术标识沿用 `adg-pinned-sessions`（目录、包名、行 id、类前缀都没改）：改包名要动 `install.ps1` 的部署步、要在每个 profile 里先卸旧包再装新包，装漏一步就是两套插件同时往同一棵树里插组、互相把对方挤下去；而「关注」本来就是「已置顶」的超集，标识不改也说得通。

**目标**：置顶是跨工作区的概念（宿主的工作区注册表里只有一份 `pinnedSessionIds`），但 dsh 把置顶行画在**各自所属的工作区里** —— 「我置顶了三个，分散在三个工作区」就得挨个展开去找。更要紧的是另一半：**没置顶但正在跑的会话**（尤其别的项目目录里那个跑了十分钟的）在侧边栏里没有任何一处会主动冒出来，用户只能靠记忆挨个分组翻。两件事都靠「把此刻值得看的会话聚到最上面」解决。

**非目标**：不做批量操作、不做删除、不做多选、不做「全部标记已读」、不设行数上限；不新增设置项；不新增路由、不落盘任何**文件**。**右键菜单做单行六件事**（标记已读 / 未读、上移、下移、定位、重命名、复制 Session ID）；**拖动排序**只有一种落点 —— 本地顺序键（见「拖动排序与上移 / 下移」）。写入口 = 置顶那一对（`pinSession` / `unpinSession`）+ 重命名（宿主 `sessions.using`）+ 标记未读（本地两键，详见「行首那颗蓝点」）+ 顺序（本地一键，纯界面偏好）。

## 为什么是 DOM 注入

左侧边栏只有一个 `sidebar.workspaces`（**single**）槽，由 dsh 自己的 `WorkspaceBrowser` 独占，槽契约里**没有**「再插一个分组」的位置（`ui-sidebar` 的 `contract/slots.ts` 里就是这一个 seat，`SidebarRoot` 只 `renderSlot` 它一次）。要做「工作区最上方的目录」，只有一条路：往它渲染出来的会话树里插一个自建节点。

**也复用不了 dsh 自己的会话行 / 侧边栏组件**：会话行只能被 `sidebar.session.row.*` 三个 list 席位**装饰**，分组与行组件本身不经任何导出或席位暴露给第三方去**渲染**，插件拿不到它的 fiber 去挂、也没法把「跨工作区的置顶」塞进它按工作区分组的渲染。所以本模块的边界是**复用数据、不复用组件**：置顶集合、状态表、子代理目录都直接读 dsh 同一批客户端快照（见下节），外观则照原生行自己画。想真正做到「不自己实现一套」，得由 dsh 在 `sidebar.workspaces` 之外再开一个可注入的槽 —— 那不在本插件能改的范围内。

于是本插件的全部耦合只有四个公开契约：

| 契约 | 用途 |
|---|---|
| `[data-sidebar-list-area]` | 限定只在侧边栏列表区里找，别处的 `data-row-key` 一概不认 |
| `[data-row-key^="workspace:"]` | 找第一个**原生**工作区分组，判断「现在有工作区目录可依」 |
| `[role="tree"]` | 插入点：把整组插成这棵树的**第一个子节点** |
| 主题变量（`--dsh-sidebar-*` / `--dsw-*`） | 尺寸、间距、颜色，跟主题一起变 |

类名（`YDXeBa_sessionRow` 之类）是构建期哈希，**一个都不碰**；dsh 自己的 `key` 语义也不碰 —— 我们的头部用 `workspace:adg-following` 这个**保留的假 id**（`<前缀>:adg-following`），不会与真工作区撞名。

## 数据来源（全部现成，不新造一份）

| 需要什么 | 从哪来 | 用法 |
|---|---|---|
| 谁被置顶、顺序 | `ctx.get('workspaces').list` 的 `pinnedSessionIds` | **最近置顶在前**，直接按它的顺序渲染 |
| 谁被归档 | 同上 `archivedSessionIds` | **一律剔除**（与原生 `archivedFilter` 的三种取值无关 —— 理由见下面「成员规则」里那段） |
| 会话标题 / 时间 / 是否占位 / 来源 | `ctx.get('sessions').list` 的 `byId[id]` | 只取持久标题 `title`（`trim`），缺失时由 `read()` 换成 `t('session.untitled')`；`blank`、`origin==='subagent'` 剔除。**不用 `displayTitle`**：它会退到目录名再退到 uuid，而原生行显示的是「未命名」 |
| 谁此刻有事 / 是什么事 | `ctx.get('uiSession').sessionStatus`（`getSnapshot()` 是 `Map<sessionId, {running, pendingInteraction, completionUnread}>`） | 与原生行左侧那颗状态点**同源**。它是**全量**的：`ui-session` 对 `sessions.list` 里每个会话都维护 `running`（`reconcileStatus`），所以别的项目目录里在跑的会话这里也看得见 —— 这正是「关注」能成立的前提 |
| 谁有子代理在跑（原生 `runningSubagentCount`） | `ctx.get('sessions').list` 的 `projectionsBySession[parentId].values.subagentCatalog`，逐个看子会话的 `running`（`statuses.get(child.id)?.running ?? byId[child.id]?.running`） | 与原生 `tree.ts` 的 `runningChildCount` **逐字同源**：父会话自己停下、子代理还在跑时，这一行照样算「进行中」（转环 + 进活跃段），不再凭空消失 |
| 当前显示在主视图的会话 | `ctx.get('layout').panelInfo` 的 `activePanelId` + `retainedBy.mainView > 0` | `activePanelId === null` 时才有选中态（与原生一致：面板打开时侧边栏不点亮） |
| 打开会话 | `ctx.get('uiWorkspace').openSession(id)` | 与原生行同一个入口 |
| 置顶 / 取消置顶 | `ctx.get('uiWorkspace').pinSession(id)` / `unpinSession(id)`；权限 `ctx.get('uiSession').whenAccess(sessionId, action, …)`，`action` 是 `workspace/pinSession` 或 `workspace/unpinSession` | 与原生 `useSessionAccess` **同一个入口**；并**照原生的写法分方向问**（已置顶问 unpin、未置顶问 pin）。这两条动作挂在 **session** 资源上（`source('workspace', …)` 永远是 false） |
| 手动「标记未读」 | 本地两键：面板自己那份 `adg.following.unread` ∪ `dsh-sessions-manager` 的 `dsm-manual-unread-v1`（镜像读取：显示只读；取消未读点不到原生 `[data-dsm-dot]` 时回删此键。两侧存的都是 `session-` 前缀的原始会话 id） | 两集合并集里命中即「未读」，行首画蓝点。原生侧栏那颗蓝点本就不是 dsh 原生、是 dsm 这个第三方插件画的；本面板镜像它，让两处蓝点一致。dsm 不在时只认面板自己那份 |
| 关注列表的显示顺序 | 本地一键 `adg.following.order`（一串原始会话 id，与 `row.id` 同形） | 拖动排序 / 上移下移写这一键；`read()` 用 `applyOrder(默认顺序, 这一键)` 叠一层稀疏重排。纯界面偏好，空 / 缺省 = 默认顺序（置顶段 + 活跃段）。见「拖动排序与上移 / 下移」 |
| 重命名 / 复制 Session ID | 重命名走 `ctx.get('sessions').using(id, {source:'workspaceOperation'}, ref => ref.binding.session.rename(title))`（与原生 RenameForm 同一条路，退回 `sessions.rename`）；复制走 `navigator.clipboard.writeText` | 见「行右键菜单」。都不做乐观更新：成败由宿主 / 剪贴板回报，失败可见 |
| 组名文案 | `ctx.locale.bind('adg-pinned-sessions')` | 「关注」这个词 dsh 的词表里没有（那边只有 `row.pinned`），所以自己注册一份**八语言**的词表（zh 关注 / en Following / ja フォロー中 / es Siguiendo / fr Suivi / de Gefolgt / ru Отслеживаемые / pt Seguindo）。重复注册会抛（两实例并存时），那时退回 dsh 的 `row.pinned` 当组名 |
| 其余文案 | `ctx.locale.bind('workspace')` | 复用 dsh 的 8 种语言：`status.*` / `status.compact.*` / `time.*` / `group.ungrouped` / `menu.pinSession` / `menu.unpinSession` |

## 成员规则（`followMembers`，纯函数）

**两段，先后有序**：

1. **置顶段**：按 `pinnedSessionIds` 的顺序（最近置顶在最上面），重复 id 只留第一次。**这一条与原生不同**：原生置顶段只是「从列表里挑出来，顺序仍随调用方的排序」（`tree.ts` 的 `sectionMembers` 分段后再由 `orderByRecency` 按 `updatedAt` 排），所以那边置顶行是按最近**更新**排的。这里按最近**置顶**排，理由是聚合视图回答的是「我最近关心了什么」—— pinnedSessionIds 的契约本身就是 most recently pinned first；代价是同一批会话在关注里与在工作区分组里的先后可能不同。
2. **活跃段**：`sessions.list.ids`（dsh 侧边栏真正会画的那一批；`byId` 里还有只作保留用的行，从那里捞人会让关注里出现各自分组里找不到的行）里除置顶段已收的之外、状态不是 idle 的会话（在跑 / 子代理在跑 / 待处理 / 未读完成都算非 idle）。排序 = 等待答复（0）> 运行中（1）> 子代理运行中（2）> 未读完成（3）→ 同一档按 `updatedAt` 倒序 → 再同就按 id 升序（保证同一份输入永远同一份输出）。这个先后与原生 `Rows.tsx` 的 `sessionStatuses` 同口径（`pending > running > subagents > completed > idle`），所以同一批会话在关注里和在各自工作区分组里的相对先后不会互相打脸。

**两段共用的剔除**：已归档、`blank`（占位会话）、`origin === 'subagent'`（子代理会话本来就不进侧边栏）、`sessions.list.byId` 里找不到的 id（别的 profile 或已删除）。这些不是新发明的规则，是 dsh 侧边栏自己的过滤口径；照抄它，关注里出现的行才与原生分组里出现的行**一一对应**。

**一处有意不照抄：归档**。原生那三个可见性档位（`default` / `show` / `only`，`tree.ts` 的 `sessionVisible`）由侧边栏自己的组件内 store 管（`stores.ts` 的 `archivedFilter`，`WorkspaceBrowser` 的 `useStore`），**不在任何客户端服务上** —— 插件读不到它。于是这里做了取舍：归档会话一律不进关注。理由是「关注」回答的是「此刻该看什么」，归档的会话用户已经主动收起来了，让它重新冒到最上面反而是反效果；代价是用户把过滤切到「显示已归档」时，那一档会话只在各自的工作区分组里看得见。这条是**有意的不同**，不是漏读。

**没有状态表时的回落**：拿不到 `uiSession`（服务缺席）时，`running` 仍按原生同一条链回落到会话摘要自己的 `running`（`status?.running ?? s.running`），子代理也在跑则靠 `byId` 的 `running` 回落 —— 所以在跑的会话照样会进来；只有待处理 / 未读完成与子代理的「有状态表才拿得到」的那部分没有，且一律不凭空补。宁可少显示，不猜。

**行的进出是状态驱动的副作用，不是本插件的写操作**：点开一个会话，它的 `completionUnread` 被清掉（`ui-session` 的 `isMain` 判据）、或者跑完了、或者你答复了，`sessionStatus` 一通知，活跃段就少一行。置顶行不受影响。**唯一的例外是「点开暂留」（`retained`）**：只因状态进来的行被点开时记下它的 id，只要它还是**主视图里正在看的那个会话**（`retainedBy.mainView > 0`，与行选中态同一个判据）就留在活跃段最末（`RETAINED_RANK`，排在任何真状态之后）；主视图换成别的会话、或它被归档 / 删掉，下一拍就放走（`retainedSeen` 挡住「点了、但主视图还没切过去」那一拍）。点开**置顶**行不产生暂留（它本来就在列表里），并且会把上一次暂留当场作废 —— 两次点击之间那几拍里 `retainedSeen` 还是 false，光靠「下一拍比对主视图」放不掉它。它只延长**去留**：行仍是普通活跃行（非置顶、带图钉、可置顶），不写存储、不改宿主。

**整组为空就不出现**：既没有置顶、也没有活跃会话时，这棵树最上方什么都不加 —— 一个空标题只会白占 32px。

**当前正在对话的这个会话也会进来**（它在跑）：它同时出现在自己的工作区分组里，两处显示同一个会话不是重复渲染错误，而是「关注」的语义 —— 关注的是「此刻有事的会话」，不是「我还能去哪儿找它」。

## 视图结构（不设 `role="group"`，模仿原生 `groupSection`）

```text
div.adg-ps-group[data-adg-follow-group]
├─ div.adg-ps-head[role=treeitem][data-adg-key="workspace:adg-following"][aria-expanded][tabindex=0]
│  ├─ span.adg-ps-slot.adg-ps-folder   → <svg data-icon="dsw-icon-eye-outline-regular">
│  ├─ span.adg-ps-slot.adg-ps-chevron  → <svg data-icon="dsw-icon-triangle-right-fill-regular" class="adg-ps-arrow">
│  └─ span.adg-ps-label                → 「关注」
└─ div.adg-ps-rows
   └─ div.adg-ps-row[role=treeitem][data-adg-key="session:<id>"][aria-selected][tabindex=0][data-adg-follow-row]
      ├─ span.adg-ps-slot（16px 的行首格：空闲时留空，只为让标题与原生会话标题对齐；有状态时画圆点 / 转环）
      ├─ span.adg-ps-title
      ├─ span.adg-ps-resting                        → 静止时可见的那条带（与原生 .rowResting 同形，带内 gap 6）
      │  ├─ span.adg-ps-badge                      → 待处理时的紧凑标签（没有就 hidden）
      │  ├─ span.adg-ps-time                       → 相对时间（有待处理标签时 hidden）
      │  └─ span.adg-ps-pinned[role=img]           → 置顶行的常显实心钉（16×20），只在置顶行上建
      └─ button.adg-ps-pin[data-action] → <svg data-icon> 14×14（悬停 / 键盘聚焦才出现；没有权限时这颗按钮根本不建；字形随方向：pin-outline / pin-fill）
```

行上还挂三份给浮窗用的事实（`data-adg-title` / `data-adg-workspace` / `data-adg-path`），以及一句合成给读屏器的 `aria-label`（「标题 · 工作区 · 状态或时间」）。这三份事实挂在行上而不是浮窗里，是因为行会被整批重建 —— 重建之后不必再喂浮窗一次。

- **整组是一张淡色圆角卡片**：`.adg-ps-group` 自带 `1px solid var(--dsw-alias-border-l2)` 外框、`--dsw-radius-lg`（16px）圆角、`4px` 内边距（`box-sizing:border-box`）。为什么加这一圈：侧边栏里紧挨着的「关注」与下面的原生工作区分组都是**一列会话**，只靠间距（proximity）容易糊成一组；用外框把它们括成「公共区域」（common region）才一眼分得开。外框只取设计系统里**淡而清晰**的一档、不加底色，所以只见分组、不抢内容 —— 与设置卡的 `.as_card` 是同一档边框令牌。（几何取舍见「几何与主题」。）
- 图标取 dsh 自己的 sprite（`<use href="#dsw-icon-...">`）：folder 位用**眼睛**（「关注」就是「盯着」），hover 时换成三角箭头并旋转 90° —— 与原生分组头的行为、尺寸（16 / 14）完全一致。
- 头部与行的**行键写在自己的 `data-adg-key` 上**（值仍照原生的形状：`workspace:` / `session:`），所以无障碍树读起来与原生行同形（`treeitem 「关注」 [expanded]`、`treeitem 「标题 4分钟」`）。**故意不叫 `data-row-key`**：dsh 的 `AnimatedRows.readPositions()` 用 `querySelectorAll('[data-row-key]')` 建 FLIP 位置表，凡不在它这次渲染集合里的键都会被克隆一份当「离场覆盖层」淡出 —— 我们的组永远不在那个集合里，用同名属性就会被它整块复制；`session:<id>` 还会与原生行同键相撞。
- 点击 / Enter / Space 都在本节点处理，并 `stopPropagation()`（见 AGENTS.md R6）；带 Ctrl / ⌘ / Alt / Shift 的组合键不算本行的动作（原生 `Rows` 同样跳过），照常冒泡。
- 行 `draggable="true"`，可以**拖动排序**（拖动本身只改本地顺序，不改会话去留）；不能删。行上有**右键菜单**（标记已读 / 未读、上移、下移、定位、重命名、复制 Session ID，见「行右键菜单」与「拖动排序与上移 / 下移」）。

## 折叠

- 默认展开；`localStorage` 的 `adg.following.collapsed = '1'` 表示收起。**存储不可用时靠内存里那份兜底**：读失败当展开；写失败也先改内存值 —— 只靠存储的话，写失败会让「点组头」当场什么都不发生（点了没反应比记得住更糟）。旧键 `adg.pinnedSessions.collapsed` 不迁移：组的含义变了，回到默认展开是更合理的结果。
- 收起时 `rows` 容器**清空**（不是 `hidden`）：无障碍树里不留幽灵行，也不用处理「隐藏元素的焦点」。
- 头部 `aria-expanded` 是唯一真相，箭头方向由 CSS 从它派生（`.adg-ps-head[aria-expanded="true"] .adg-ps-arrow`），不另存一份状态。
- 键盘：头部 Enter / Space 切换；行 Enter / Space 打开会话。
## 状态指示：行首那一格

原生会话行把「这个会话现在怎么样」画在标题左边那一格里，我们照同一套画 —— 聚合行离开它自己的工作区分组之后，这是唯一还能看出「谁在跑、谁在等我」的地方；对活跃段来说，它同时还是「这一行为什么在这里」的唯一解释。

| 状态 | 画什么 | 颜色 | 原生对照 |
|---|---|---|---|
| 待处理（`pendingInteraction.kind` 在白名单里） | 10px 的实心圆点 | `--dsw-alias-state-warn-primary`（黄） | `StateDot` 的 `warning` |
| 运行中 | 14px 的转环（24 视框、两条 r=9.5 的弧、stroke 2：轨道 opacity .25 + 12/150 的弧） | `--dsw-alias-label-tertiary` | `StateDot` 的 `ongoing` |
| 子代理在跑（`runningSubagentCount > 0`） | 14px 的转环（与「运行中」同一个，只是文案不同） | `--dsw-alias-label-tertiary` | `StateDot` 的 `ongoing`；读屏用 `status.subagentsRunning.one` / `.other`（`{n}` 个） |
| 输出结束、还没打开过（`completionUnread`） | 10px 的实心圆点 | `--dsw-alias-state-success-primary`（绿） | `StateDot` 的 `done` |
| 其余（idle） | 什么都不画，留空 | — | 原生也是 `state !== 'idle'` 才画 |

排序是 `pendingInteraction` > `running` > `runningSubagentCount > 0` > `completionUnread`：等你答复的时候，转环要让位给黄点（正在跑但卡在问你，状态就是「等你」）；父会话停下但子代理还在跑，仍是转环，不比「已完成」低一档。三种待处理的 `kind`（`approval` / `plan-review` / `question`）共用黄点，读屏念的是各自的完整说法（`status.waitingApproval` / `status.planReview` / `status.waitingAnswer`）。这张 kind→文案的**白名单就是判据**（与原生 `tree.ts` 的 `sessionStatuses` 同一张）：`kind` 本身是开放字符串，将来多出一种交互类型时，凭空认领会造出一行「排在最上面、却既没点也没标签」的行 —— 所以不认识的 kind 一律当没发生。

**右侧那一格不用字重复状态**：待处理时写紧凑标签（`status.compact.*`，原生也这么写），其余写相对时间 —— 两者是**替代关系**，不是并排（与原生 `trailingLabel ?? timeLabel(...)` 一样）。实现上仍是两个节点（`.adg-ps-badge` / `.adg-ps-time`），因为触屏要**只藏时间、留下标签**（原生 `Rows.module.css` 的 `hover:none` 分支就只藏 `.timestamp`）；合成一段就做不到这件事。

## 行首那颗蓝点：手动标记未读

行首那一格（`.adg-ps-slot`，与原生会话行同槽）平时画运行转环 / 待处理黄点 / 未读完成绿点。**另有第四种：手动「标记未读」的蓝点** —— 命中未读集合时用 `makeDot(doc,'unread')`（`data-state="unread"`，取 `--dsw-alias-state-business-primary`，与 dsm 原生蓝点同色）取代状态指示。

- **为什么是「镜像第三方插件」而不是自造一套**：原生侧栏那颗可点的蓝点**不是 dsh 原生的**，是第三方插件 `dsh-sessions-manager`（dsm）的功能 —— 它把置未读的会话 id 存进 `localStorage['dsm-manual-unread-v1']`（`session-` 前缀的原始会话 id）画成 `.dsm-dot`。dsh 核心没有「标记未读」的 API（`completionUnread` 是另一个概念「完成未读」，绿点）。所以本面板**镜像读取** dsm 那份（显示时只读；取消未读点不到原生点时回删它的键）、并上自己那份 `adg.following.unread`，`readUnreadIds()` = 两者并集、命中即画蓝点，两处蓝点因此一致。这是**可选软耦合**（属性选择 + try/catch）：dsm 卸了仍能用自己那份；dsm 从它自己界面置的未读，面板也能镜像到。
- **标记未读只写自己那份、标记已读清净两份**：置未读往 `adg.following.unread` 加 id（不动 dsm、不动会话真实已读态）；取消时删自己那份，并**优先点原生行 `[data-dsm-dot]`**（`[data-row-key="session:<id>"] .dsm-dot`）让 dsm 自己的缓存 / 存储 / 重绘一起更新，点不到（行没渲染 / dsm 不在 / 结构变了）才退回删 `dsm-manual-unread-v1` 里的 id。全程 try/catch，绝不因 dsm 缺席而抛；存储不可用（隐私模式）时退化为本次打开内有效，与折叠同口径。

## 行右键菜单：标记已读 / 上移 / 下移 / 定位 / 重命名 / 复制 Session ID

注入的行没有 React fiber，原生那套 portal 菜单挂不到它上面，所以行上 `contextmenu` 截默认后**自建一张轻量浮层**（`role=menu`、`data-adg-follow-menu`，`.adg-ps-menu`，`position:fixed` 贴指针、四周留 8 越界回收，永远整张在视口内）。

- **六件事，各走一条既有入口**：① **标记已读 / 未读**（文案随当前态切换）调 `setUnread(id, !row.unread)`（见上一节），点完即收起；② **上移 / 下移**各挪一格（边界行用 `aria-disabled` 置灰），见「拖动排序与上移 / 下移」；③ **重命名**开居中弹窗（`.adg-ps-modal`、`role=dialog`、`aria-modal`，预填原始标题（空标题留空并以占位提示）、Enter 提交、Esc / 点遮罩取消），提交调 `renameSession` —— 与原生 RenameForm **同一条路** `sessions.using(id,{source:'workspaceOperation'},ref=>ref.binding.session.rename(title))`，拿不到 `using` 才退回 `sessions.rename`，失败在弹窗内报错不关窗；④ **复制 Session ID** 走 `navigator.clipboard.writeText(id)`，底部弹一条 `.adg-ps-toast`（`role=status`、`data-adg-follow-toast`，1.6s 消失）报「已复制 / 复制失败」；⑤ **定位**（只读、不打开会话）：按 `workspaces.list` 的 `sessionIds` 认出所属工作区，纯函数 `revealGroupPath(items,id)` 给出从最外层注册祖先到该工作区的展开次序（工作区树模式下逐层展开折叠祖先），再只走 `[data-sidebar-list-area]` / `[data-row-key]` / `[role=tree]`：行在树上直接用、分组折着点开、被行数水位线挡着点该组「显示更多」，最后 `scrollIntoView` 并给宿主行加自有属性 `data-adg-reveal` 描一圈业务色 1.3s 淡出；找不到（rail / 搜索态）返回 false 由调用方弹「无法定位到原工作区」。

**键盘与关闭**：打开即聚焦第一项，`↑` / `↓` 在项间循环、`Esc` 关闭、关闭后焦点回到触发行；键盘（Shift+F10 / Menu 键）也能在行旁弹出；点菜单外 / 滚动 / 窗口 resize / 失焦都关闭（这些全局监听在关闭时摘掉，防泄漏）。**不做乐观更新**：成败由存储 / 宿主 / 剪贴板回报，失败必须可见（弹窗错误 / 气泡），不许只剩 console。**不提供删除 / 批量已读 / 跨工作区移动**（删除见「明知不做的事」；跨工作区移动是另一回事，见「明知不做的事」）。

## 拖动排序与上移 / 下移

行可**拖动排序**（HTML5 原生拖拽：`dragstart` 拿起、`dragover` 里把被拖行实时搬到指针所在行前、`dragend` 落盘）；右键菜单另有**上移 / 下移**各挪一格。两者都只做一件事：算出新的可见行序 → `reorder(ids)` 写 `ORDER_KEY` → 重画。

- **顺序只存本地**（`localStorage['adg.following.order']`，一串原始会话 id）：纯界面偏好 —— 不落盘文件、不改宿主、不碰会话本体；空 / 缺省 = 默认顺序（置顶段 + 活跃段）。`applyOrder`（纯函数，已导出供单测）在默认顺序之上叠稀疏重排：列入 `order` 的行按 `order` 次序排，未列入的行锚定到「默认顺序里它前面最近的已列入项」之后（无则最前），所以新置顶 / 新起状态的会话仍落在默认位置附近、不被甩到最末；重复 id 认第一次。边界用 `aria-disabled="true"` 置灰（可聚焦、读屏可读、点了不动），文案走八语言词表；行 `draggable="true"`、图钉按钮 `draggable="false"`，键盘路径由菜单兜住。

## 置顶行上那颗常显的钉

置顶行除了排在前面，右侧还挂着一颗**静止常显**的实心图钉（16×20 的框、`--dsw-alias-label-caption`，与原生 `PinnedIndicator` 同值）。

没有它，「这个会话是我钉住的（不会再走）」与「它此刻又有状态了」在界面上完全分不开 —— 用户钉住一个刚跑完的会话，看到的唯一变化只是它挪到了上面；下次再看到它，只能靠位置猜。所以这颗钉是需求③的可见落点，不是装饰。它对读屏器是 `role="img"` + `aria-label`（「已置顶」），行上的合成 `aria-label` 里也会念一次。

几何与节奏都照原生抄（1.5s 一圈、`stroke-dasharray` 12→24→12 的呼吸），并带 `prefers-reduced-motion` 分支（不转、弧停在 18/150）。指示器本身 `aria-hidden`，状态由行的 `aria-label` 念出来（`标题 · 工作区 · 状态 · 时间`），读屏不会听到两遍。

## 行右侧那颗图钉：两个方向

聚合把会话从各自的工作区里搬了出来，那两件事就得在这里能做：置顶行要能**取消置顶**，只因状态进来的行要能**钉住**（否则它一跑完就从眼前消失，想留住得回原生分组去找它）。

| 项 | 做法 | 为什么 |
|---|---|---|
| 形态 | `button.adg-ps-pin`：24×24 的点击框 + `margin:-4px` 把视觉缩到 16、`--dsw-radius-xs` 圆角、14px 图钉、`--dsw-alias-label-tertiary`（hover 转 primary）；`data-action` 记着这次是 `workspace/pinSession` 还是 `workspace/unpinSession`，**字形也跟着方向走**（与原生 `PinSession` 一致：可置顶是空心钉 `pin-outline`、已置顶是实心钉 `pin-fill`） | 与原生会话行的 hover 按钮同一个控件规格（`.iconButton` + 14px 实心图钉）；用户看到的是同一颗图钉，两个方向靠读屏名区分 |
| 时机 | 静止时 `display:none`；行 `:hover` / 行 `:focus-visible` / 图钉自己 `:focus-visible` 时才出现，同一时刻行右侧那格**时间让给按钮** —— 但只有这一行真有按钮时（`:has(.adg-ps-pin)`）才让，否则时间不许消失 | 原生那排 hover 按钮就是这个节奏（静止是时间，指针一进换按钮）。用 `:focus-visible` 而不是 `:focus-within` —— 鼠标点完行不会把图钉留在那里；`:has()` 那条单独成规则，不被支持时只废掉它自己；`@media (hover:none)` 里按钮常显、时间让位，与原生行的退化同款 |
| 权限 | 与原生同一条资源权限，走**同一个入口** `uiSession.whenAccess(sessionId, action, …)`，并且**照原生分方向问**（`PinSession.tsx` 的 `allowed` 就是 `pinned ? 'workspace/unpinSession' : 'workspace/pinSession'`）：授权期间回调生效（记「可以」），撤销时回调被拆掉（记「不行」），两个方向都会重画。按「会话 + 动作」记账，行换了方向就摘掉旧登记。`whenAccess` **抛错**时按错误分两类：报的是「没有 remoteAccess 服务」就是「本机使用」，放开；别的异常说明判定本身坏了，按**不行**处理（不建按钮） | 不造死按钮：权限说不行时这颗按钮**不建**。资源是 **session** 不是 workspace（两条动作都挂在 session 资源上，拿 workspace 的 id 去查永远 false）；入口必须是 `whenAccess`，`remoteAccess.source()` 是资源 kind 拥有者自己用的，第三方查会判错 kind |
| 行为 | `click` 里 `preventDefault` + `stopPropagation`，先收浮窗再调对应的那一个方法；行上的 `click` 仍是「打开会话」 | 两件事不能共用一个手势；`stopPropagation` 还挡住冒泡到 React 根代理（见 AGENTS.md R6） |
| 失败 | `.catch` 里一条 `console.warn` **加行上的可见失败态**（`data-adg-pin-failed`，1.2 秒错误色）；行留在原地 | 被宿主拒掉时不该静默假装成功。dsh 没有对插件开放的 toast 服务（原生那条 `pinFailed` 弹窗在 `navigation` 内部），所以回应只能落在那一行上；异常也不许抛到事件循环外 |
| 之后 | 不做乐观更新：宿主改了 `pinnedSessionIds` → `workspaces.list` 通知 → 重画（钉住的挪进置顶段；取消置顶的**如果此刻还有状态就留在活跃段**，否则消失） | 与「在原生行上置顶 / 取消置顶」走同一条链路，不另造一份本地状态 |

键盘：Tab 到行 → 图钉跟着出现；再 Tab 到图钉 → Enter / Space 归这颗按钮（行上的 `keydown` 看到 `event.target !== element` 就放行，不再当成「打开会话」）。

## 浮窗：这一行属于哪个工作区

一列只有 264px，标题与相对时间已经占满，行上放不下第三个信息；而「关注」恰恰是把几个工作区混在一起的视图 —— 光看标题，用户不知道该去左边哪个分组里找它。所以悬停给一张卡片：

| 行 | 内容 | 字号 / 颜色 | 为什么是它 |
|---|---|---|---|
| 1 | 会话标题（完整，不受省略号截断） | 14/20 `--dsw-alias-hovercard-label-primary` | 行上那份可能被截断，这里给全的 |
| 2 | 工作区名（`WorkspaceView.title`） | 12/16 `--dsw-alias-hovercard-label-secondary` | 用户唯一见过的名字 —— 就是分组头上那个 |
| 3 | 工作区路径（`WorkspaceView.path`） | 12/16 `--dsw-alias-hovercard-label-tertiary` | 同名工作区靠它分开；未分组行没有这一行 |

**为什么不直接用 dsh 自己那张**：dsh 的会话行确实有悬停卡片（标题 / 路径 / 时间 / 状态），但那张卡片是 React 组件的产物，挂在我们碰不到的 HoverCard 上；本插件的行是注入的纯 DOM 节点，没有 fiber 可挂。于是照它的**外观**自己造一张：同一批令牌（`--dsw-alias-hovercard-bg` / `--dsw-shadow-lv3` / `--dsw-radius-lg`）+ 同一套字号（14/20 + 12/16）+ 同一条位置规则（卡片左边缘落在行的右边缘之外 8px）。

**文字必须用 `--dsw-alias-hovercard-label-*` 那一族，不能用正文的 `--dsw-alias-label-*`**：卡片底色在深浅两种主题里都是深色（`#2c2c2e`），而正文标签族在浅色主题里是近黑色 —— 那样标题的对比度只有 1.4:1，整句话读不出来。悬停卡片这一族是给深色底配的（浅色主题下仍是浅灰白），原生卡片用的也正是它。

**位置契约**（硬规则，见 AGENTS.md R9）：整张卡必须落在行的**右边缘之外** —— 侧边栏里的会话标题一个都不许压住。

- 左边缘 = 行的 `rect.right + 8`；右边放不下就**收窄换行**（`max-width = min(244, 可用宽度)`，下限 160），**绝不往左翻**。
- 上边缘 = 行的 top，越界时夹进 `[8, innerHeight - 8 - 高度]`。
- `position: fixed` 且挂在 `document.body` 上：放进会话树会被侧边栏的滚动容器裁掉（`overflow` 在祖先上）。
- `z-index: 100`（与原生卡片同层）；`pointer-events: none` —— 它只是「看」，不抢行上的点击与拖拽。
- 退化情形：窗口窄到「行右 + 160」已经出了屏幕时（侧边栏本身就占了近整个窗口），宁可卡片被裁在屏幕外，也不往左翻去压侧边栏 —— 这条与「不挡会话标题」是同一个取舍，不是遗漏。

**时机与输入模态**：`mouseenter` 后 **800ms** 出现（与原生 HoverCard 的 `openDelayMs={800}` 同拍 —— 比它快就是在一列行上乱闪），`mouseleave` 立刻收起；键盘 Tab 到行上立刻出现、失焦收起。`focus` 要按输入模态判一次 —— **点行**时浏览器也会把焦点给行，那时不该弹卡（用户要的是打开会话，不是看卡片），所以只在最近一次输入是键盘时才在 `focus` 里弹。出场只淡入 100ms，与原生卡片的 `--dsh-hover-preview-fade` 同拍。

**滚动不是收起而是重锚**：正文流式输出时页面一直在滚，一滚就收会让卡片在用户还没看完时消失；而侧边栏自己滚动时卡片本来就该跟着行走。所以滚动 / 缩放后按自己的行键找回那一行、重算 left/top 贴回去；只有行滚出视口、或指针已不在这一行上时才收起。

**重建不闪**：相对时间那格每分钟会改一次签名，签名一变整批行就重建 —— 此时鼠标还停在同一行上，但不会再有 `mouseleave`。所以重建前记下「浮窗说的是哪一行」，重建后拿**最近一次组内 `mousemove` 的位置**做一次 `document.elementFromPoint` 命中测试（不用 `:hover`：刚 `replaceChildren` 出来的节点要等下一次 hit-test 才认 hover），命中**哪一行**就接回哪一行（行集合可能刚变过：置顶、取消置顶、状态进来又走掉）；键盘驱动时焦点优先，指针驱动时命中优先；命中不在本组里才收起。

**已知边界**：读屏器读不到浮窗（`role="tooltip"`，不做 `aria-describedby` 关联）；补偿是行的 `aria-label` 本身已写成「标题 · 工作区 · 状态/时间」。

| 项 | 本插件实测 | 原生工作区卡片实测 |
|---|---|---|
| 尺寸 / 圆角 | 244 × 92 / 16px（`--dsw-radius-lg`） | 244 × 92 / 16px |
| 底色 / 阴影 | `rgb(44,44,46)`（= `--dsw-alias-hovercard-bg`） / `--dsw-shadow-lv3` | 同色 / 同一条 lv3 |
| 内边距 / 行距 | 12px 16px / 8px | 12px 16px / 8px |
| 层级 / 左边缘 | `z-index: 100`；左边缘 = 行右 + 8（实测 280 = 272 + 8） | 100；280 |
| 指针 | `pointer-events: none` | 卡片可点（点一下复制） |

## 几何与主题（行与原生逐项相同〔真机实测〕；整组外框为新加项，证据等级见行内注）

| 项 | 值 | 来源 |
|---|---|---|
| 行高 | 32px | `height` |
| 行内边距 | `0 8px`，`padding-inline-start: calc(--dsh-sidebar-row-padding - --dsh-sidebar-paint-inset)` = 9px | 与原生同形（原生另有 `border-inline: 3px solid transparent` + `background-clip: padding-box`，本插件照抄，差值必须保留，否则整体左移 3px） |
| 圆角 | 12px（`--dsw-radius-md`） | 继承主题 |
| 整组外框 | `1px solid var(--dsw-alias-border-l2)` / 圆角 `--dsw-radius-lg`（16px）/ 内边距 `4px` / `box-sizing:border-box` | 新加（**唯一不照抄原生的一处**）：把「关注」与下面的原生分组用公共区域分开；淡边框首选（与设置卡 `.as_card` 同档），不加底色。16 圆角 = 行 12 圆角 + 4 内边距，内外同心。**证据等级：离线复刻（真实 STYLE + 深/浅令牌）已验，真机未量**，见 testing-guide「未观测」 |
| 字号 / 颜色 | 14px / `--dsw-alias-label-primary` | 继承侧边栏 |
| 间距 | 组内 `gap: 6px`（`--dsh-sidebar-label-gap`）；组间距 `margin-bottom: 4px`；行与行 `margin-top: 2px` | 与原生 `.groupSection` 同值（后者在本组之后不再命中，由本组自己补） |
| 时间 / 状态文案 · hover/选中 | 时间 10px / 16px `--dsw-alias-label-tertiary`；hover/选中 `--dsw-alias-interactive-bg-hover` | 原生时间格 / `.sessionRow.selected` 同值 |

结果：**行本身**照抄原生几何（无外框时三者标题同在 `x = 42`）。但**整组**因为多了 `1px` 外框 + `4px` 内边距，组内容盒左右各内缩 5px：左对齐的组头/标题**右移**约 5px（`x ≈ 47`），右对齐的时间/状态**左移**约 5px —— 相对下面原生分组就是整体内缩一圈。这是刻意取舍 —— 卡片必须有内边距、内容不贴边框（公共区域的通例）；加框后组内容的真实 `x` 以真机 `getBoundingClientRect` 复核为准，见 testing-guide「未观测」。

## 自愈与性能

- `MutationObserver(document.body, {childList, subtree})` + `requestAnimationFrame` 节流：切 rail、切分组/扁平模式、打开面板导致整棵树重挂载时，下一次刷新把它插回去。探针已证明插进去的节点能跨 React 重渲染存活，但**整树替换**会带走它，所以自愈不能省。
- 每次刷新读一遍状态并算一份 `JSON.stringify` 签名，签名不变**不动 DOM**（重渲染的抖动与焦点丢失都由此避免）。签名里含「那一格文案」，所以时间格子按分钟自己走；另有一个 60 秒定时器兜住「整页静止」的情况。
- 签名是**整行**的（含行首那颗指示器的状态）：跑完 / 被提问 / 子代理起停那一刻行首换样，签名跟着变，所以状态切换一定重画，不会因为「标题和时间都没变」而漏掉。
- 那条 `<style>` 带引用计数，**卸载也只收自己那一份**：每个 `mount` 实例在组上写 `data-adg-follow-owner`，`dispose` 只清带自己记号的节点；删样式前再按 DOM 判一次（树上还有组或浮窗就说明别的模块副本还在用）。页面里可能同时活着两个实例（HMR / 插件重挂 / 探针），**多收**和**少收**都是缺陷：少收留下孤儿节点，多收会让幸存者瞬间变成无样式方块、浮窗还会丢掉 `position:fixed` 变成 `body` 末尾一根常驻、可点的 div。
- 两条配套：**实例记号必须全局唯一**（`randomUUID`，退化用时间戳 + 随机串）—— 两份**独立模块副本**各有自己的自增计数器，撞号就等于「先卸载的把幸存者的组一起摘掉」；而样式被别人的卸载带走后，**下一轮 `refresh` 会把它补回来**（`addStyles` 同时给出 `ensure`），不必等重新 mount。
- 重建行时记住聚焦行的行键（`data-adg-key`）再恢复焦点（在按钮上的还回那颗按钮），防止 Tab 到某行时被一次刷新踢回文档开头。
- **代价**：观察范围是 `body` 子树、刷新是整份重算（一次性读全部会话摘要，不按行做增量），因为「整棵树被换掉」这件事只会在祖先上体现出来 —— 收窄到会话树容器就会漏掉那次重挂载。流式输出时 DOM 变化很密，rAF 节流保证了每帧最多一次；若将来实测代价明显，先收的是「只读签名相关字段」而不是观察范围。**未观测**：这条开销没量过；量法：一个会话持续输出时录 10 秒 Performance，看 `refresh` 占比。

## 明知不做的事（都是取舍，不是遗漏）

1. **不改包名 / 目录名**：见「它是什么」里那段 —— 改标识要动部署脚本、要在每个 profile 里先卸后装，装漏一步就是两套插件抢同一棵树的第一个位置（真机上已经见过这种互抢：一次探针漏了两个实例，它们每分钟把对方挤下去一次）。
2. **不设行数上限**：用户要的是「该看的都看得到」；真长了，折叠一下就是一行。
3. **不做「全部标记已读」（批量）**：那等于替用户打开所有会话，效果与「清空关注」无法区分，且会把正在跑的东西一起按掉。**单行**的「标记已读 / 未读」在右键菜单里有；这里不做的是**一键全清**。
4. **不做删除**：需求就是「不能删除」，而且它本来不是一个实体。
5. **不在行上内联标注所属工作区**：会新造文案、挤占时间格子；「它是谁家的」改由悬停浮窗回答。
6. **浮窗不可点**（原生卡片点一下可以复制标题/路径）：要可点就得先做「鼠标从行移到卡上不许收起」的桥接，否则移到卡上它就消失了；换来的只是「复制一个标题」，而它还要横在正文区上面多抢一次点击。不如让人直接读。

## 不变量

- **I1** 只能是侧边栏会话树的**第一个子节点**；没有原生工作区分组时不出现（不是为了省事，而是那时用户看不到任何工作区目录，凭空多一个「关注」会失去参照）。
- **I2** 写操作只有四处，各走一条既有入口：`uiWorkspace.pinSession(id)` / `uiWorkspace.unpinSession(id)`（没有路由、没有 `fetch`）、重命名 `sessions.using(...)`、标记未读（本地两键）。不落盘任何**文件**、无路由；图钉只在对应方向权限允许时才存在，被拒时那一行必须出现可见的失败态（不许只剩一条 console）；重命名 / 复制失败也要可见（弹窗错误 / 气泡）。
- **I3** 卸载后 DOM 与样式零残留（`[data-adg-follow-group]`、`[data-adg-follow-tip]`、右键菜单 `[data-adg-follow-menu]`、复制气泡 `[data-adg-follow-toast]`、重命名弹窗 `[data-adg-follow-modal]` 与自己的 `<style>` 都必须消失）。
- **I4** 一个会话最多出现一行；出现即代表它**此刻**在 `pinnedSessionIds` 里，或它此刻的状态不是 idle（在跑 / 子代理在跑 / 待处理 / 未读完成任一），或它刚被点开、仍是主视图里正在看的那个会话（点开暂留，切走即收）。
- **I5** 浮窗的左边缘**永不小于**行的右边缘（不遮挡侧边栏任何一个会话标题），且卸载后节点与样式一起消失。
- **I6** 图钉只在悬停 / 键盘聚焦时可见，点它**只**做置顶或取消置顶（不打开会话）；权限不允许时它不存在，而不是存在但点不动 —— 连带地，那一行悬停时右侧整条静止带（标签 / 时间 / 常显钉）都**不换**掉（`:has` 守卫）；触屏上只藏时间、保留待处理标签。
- **I7** 重建不许把键盘用户甩到 `body`：焦点在哪一行就还回哪一行（在按钮上的还回按钮），那一行没了就落到原位置那一行，再不行回组头。
- **I8** 行的**去留**由「置顶集合 + 状态表 + 会话目录（含 `projectionsBySession` 的子代理目录）」三份宿主数据决定，没有持久的本地副本：状态一变、置顶一变，下一次通知就重画。**唯一的本地叠加**是「手动标记未读」——它只往行首加一颗蓝点、不改变行的去留；另有一处**瞬时**记忆「点开暂留」（`retained`）：它只延长刚被点开那一行的离场，主视图换成别的会话就清掉，不落盘、不影响置顶与写操作。插件对宿主写操作（置顶 / 重命名）不做缓存、不乐观更新。
- **I9** 自己的节点**不写 `data-row-key`**（行键在 `data-adg-key` 上）：dsh 的 `AnimatedRows` 用那个属性建 FLIP 位置表并克隆「不在本次集合里」的键，同键还会与原生行相撞。
- **I10** 行首蓝点只表示「手动标记未读」：它来自 `adg.following.unread` ∪ `dsm-manual-unread-v1` 的并集，与 dsh 的「完成未读」（绿点 `completionUnread`）是两回事；标记 / 取消都不改会话真实已读态，取消时优先点原生 `[data-dsm-dot]` 让 dsm 自己更新（缓存 / 存储 / 重绘一起），点不到才退回删存储。
- **I11** 关注列表的**显示顺序**只来自本地一键 `adg.following.order`（纯界面偏好）：拖动与上移下移都只写这一键、随后重画；不落盘文件、不改宿主、不改任何会话的去留。默认顺序（`followMembers` 的置顶段 + 活跃段）之上用 `applyOrder` 叠一层稀疏重排 —— 未列入的行锚定到默认前驱之后，绝不因为「没手动排过」被甩到最末。
