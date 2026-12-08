---
title: pinned-sessions 模块设计
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-08
---

# design.md — pinned-sessions（设计与不变量）

## 它是什么

一句话：**侧边栏会话树最上方多一个「已置顶」目录，里面是所有工作区里被置顶的会话。** 组头像工作区分组一样能折叠，行点一下就打开那个会话；行**悬停时右侧露出一颗与原生会话行同款的图钉**，点它就是**取消置顶**（本插件唯一的写操作）。**不能删除** —— 它不是真工作区，只是置顶集合的一份视图。

**目标**：不用逐个展开工作区分组去找"我刚置顶的那个会话"。置顶本来就是一个跨工作区的概念（宿主的工作区注册表里只有一份 `pinnedSessionIds`），但 dsh 的侧边栏把置顶行画在**各自所属的工作区里**，于是"我置顶了三个，分散在三个工作区"就还得挨个找。

**非目标**：不提供「置顶」（置顶得先有一个真会话行）、不做批量取消置顶、不做删除、不做多选 / 拖拽 / 右键菜单 / 排序自定义；不新增设置项；不写任何文件（唯一的写操作是那一条 `unpinSession` 调用）。

## 为什么是 DOM 注入

左侧边栏只有一个 `sidebar.workspaces`（**single**）槽，由 dsh 自己的 `WorkspaceBrowser` 独占，槽契约里**没有**"再插一个分组"的位置（`ui-sidebar` 的 `contract/slots.ts` 里就是这一个 seat，`SidebarRoot` 只 `renderSlot` 它一次）。要做"工作区最上方的目录"，只有一条路：往它渲染出来的会话树里插一个自建节点。

于是本插件的全部耦合只有四个公开契约：

| 契约 | 用途 |
|---|---|
| `[data-sidebar-list-area]` | 限定只在侧边栏列表区里找，别处的 `data-row-key` 一概不认 |
| `[data-row-key^="workspace:"]` | 找第一个**原生**工作区分组，判断"现在有工作区目录可依" |
| `[role="tree"]` | 插入点：把整组插成这棵树的**第一个子节点** |
| 主题变量（`--dsh-sidebar-*` / `--dsw-*`） | 尺寸、间距、颜色，跟主题一起变 |

类名（`YDXeBa_sessionRow` 之类）是构建期哈希，**一个都不碰**；dsh 自己的 `key` 语义也不碰 —— 我们的头部用 `workspace:adg-pinned` 这个**不存在的 uuid 形状**，不会与真工作区撞名。

## 数据来源（全部现成，不新造一份）

| 需要什么 | 从哪来 | 用法 |
|---|---|---|
| 谁被置顶、顺序 | `ctx.get('workspaces').list` 的 `pinnedSessionIds` | **最近置顶在前**，直接按它的顺序渲染 |
| 谁被归档 | 同上 `archivedSessionIds` | 归档行在 dsh 的默认过滤下本来就不可见，这里同样剔除 |
| 会话标题 / 时间 / 是否占位 / 来源 | `ctx.get('sessions').list` 的 `byId[id]` | `displayTitle` → `title` → id；`blank`、`origin==='subagent'` 剔除 |
| 运行中 / 待处理 / 未读完成 | `ctx.get('uiSession').sessionStatus`（`getSnapshot()` 是 `Map<sessionId, {running, pendingInteraction, completionUnread}>`） | 与原生行左侧那颗状态点**同源**，也照它画在行首（见「状态指示」） |
| 当前显示在主视图的会话 | `ctx.get('layout').panelInfo` 的 `activePanelId` + `retainedBy.mainView > 0` | `activePanelId === null` 时才有选中态（与原生一致：面板打开时侧边栏不点亮） |
| 打开会话 | `ctx.get('uiWorkspace').openSession(id)` | 与原生行同一个入口 |
| 取消置顶 | `ctx.get('uiWorkspace').unpinSession(id)`；权限 `ctx.get('uiSession').whenAccess(sessionId, 'workspace/unpinSession', …)` | 与原生 `useSessionAccess` **同一个入口**；这条动作挂在 **session** 资源上（`source('workspace', …)` 永远是 false） |
| 文案 | `ctx.locale.bind('workspace')` | 复用 dsh 的 8 种语言：`row.pinned` / `status.compact.*` / `time.*`；**不自建字典** |

## 成员规则（`pinnedMembers`，纯函数）

1. 顺序 = `pinnedSessionIds` 的顺序（最近置顶在最上面）；重复 id 只留第一次。
2. 剔除：已归档、`blank`（占位会话）、`origin === 'subagent'`（子代理会话本来就不进侧边栏）、摘要里找不到的 id。
3. 标题：`displayTitle` → `title` → `id`（空串按没有算）。

这三条剔除规则不是新发明的，是 dsh 侧边栏自己的过滤口径；照抄它，聚合里出现的行才与原生分组里出现的那几行**一一对应**。

## 视图结构（不设 `role="group"`，模仿原生 `groupSection`）

```text
div.adg-ps-group[data-adg-pinned-group]
├─ div.adg-ps-head[role=treeitem][data-row-key="workspace:adg-pinned"][aria-expanded][tabindex=0]
│  ├─ span.adg-ps-slot.adg-ps-folder   → <svg data-icon="dsw-icon-pin-fill-regular">
│  ├─ span.adg-ps-slot.adg-ps-chevron  → <svg data-icon="dsw-icon-triangle-right-fill-regular" class="adg-ps-arrow">
│  └─ span.adg-ps-label                → 「已置顶」
└─ div.adg-ps-rows
   └─ div.adg-ps-row[role=treeitem][data-row-key="session:<id>"][aria-selected][tabindex=0][data-adg-pinned-row]
      ├─ span.adg-ps-slot（16px 的行首格：空闲时留空，只为让标题与原生会话标题对齐；有状态时画圆点 / 转环）
      ├─ span.adg-ps-title
      ├─ span.adg-ps-meta                          → 状态 / 相对时间（静止时可见）
      └─ button.adg-ps-pin → <svg data-icon="dsw-icon-pin-fill-regular" 14×14>（悬停 / 键盘聚焦才出现；没有权限时这颗按钮根本不建）
```

行上还挂三份给浮窗用的事实（`data-adg-session` / `data-adg-workspace` / `data-adg-path`），以及一句合成给读屏器的 `aria-label`（「标题 · 工作区 · 状态或时间」）。这三份事实挂在行上而不是浮窗里，是因为行会被整批重建 —— 重建之后不必再喂浮窗一次。

- 图标取 dsh 自己的 sprite（`<use href="#dsw-icon-...">`）：folder 位用**实心图钉**（这就是"已置顶"的含义，与原生行右侧那颗图钉同一个 symbol），hover 时换成三角箭头并旋转 90° —— 与原生分组头的行为、尺寸（16 / 14）完全一致。
- 头部与行的 `data-row-key` 都按原生形状写（`workspace:` / `session:`），所以无障碍树读起来与原生行同形（`treeitem "已置顶" [expanded]`、`treeitem "标题 4分钟"`）。
- 点击 / Enter / Space 都在本节点处理，并 `stopPropagation()`（见 AGENTS.md R6）。
- 没有 `draggable`，也没有右键菜单：既不能拖走，也不能删。

## 折叠

- 默认展开；`localStorage` 的 `adg.pinnedSessions.collapsed = '1'` 表示收起（读写都包 `try/catch`：隐私模式禁用存储时退化为"本次打开有效"）。
- 收起时 `rows` 容器**清空**（不是 `hidden`）：无障碍树里不留幽灵行，也不用处理"隐藏元素的焦点"。
- 头部 `aria-expanded` 是唯一真相，箭头方向由 CSS 从它派生（`.adg-ps-head[aria-expanded="true"] .adg-ps-arrow`），不另存一份状态。
- 键盘：头部 Enter / Space 切换；行 Enter / Space 打开会话。

## 浮窗：这一行属于哪个工作区

一列只有 264px，标题与相对时间已经占满，行上放不下第三个信息；而「已置顶」恰恰是把几个工作区混在一起的视图 —— 光看标题，用户不知道该去左边哪个分组里找它。所以悬停给一张卡片：

| 行 | 内容 | 字号 / 颜色 | 为什么是它 |
|---|---|---|---|
| 1 | 会话标题（完整，不受省略号截断） | 14/20 `--dsw-alias-label-primary` | 行上那份可能被截断，这里给全的 |
| 2 | 工作区名（`WorkspaceView.title`） | 12/16 `--dsw-alias-label-secondary` | 用户唯一见过的名字 —— 就是分组头上那个 |
| 3 | 工作区路径（`WorkspaceView.path`） | 12/16 `--dsw-alias-label-caption` | 同名工作区靠它分开；未分组行没有这一行 |

**为什么不直接用 dsh 自己那张**：dsh 的会话行确实有悬停卡片（标题 / 路径 / 时间 / 状态），但那张卡片是 React 组件的产物，挂在我们碰不到的 HoverCard 上；本插件的行是注入的纯 DOM 节点，没有 fiber 可挂。于是照它的**外观**自己造一张：同一批令牌（`--dsw-alias-hovercard-bg` / `--dsw-shadow-lv3` / `--dsw-radius-lg`）+ 同一套字号（14/20 + 12/16）+ 同一条位置规则（卡片左边缘落在行的右边缘之外 8px）。

**位置契约**（硬规则，见 AGENTS.md R9）：整张卡必须落在行的**右边缘之外** —— 侧边栏里的会话标题一个都不许压住。

- 左边缘 = 行的 `rect.right + 8`；右边放不下就**收窄换行**（`max-width = min(244, 可用宽度)`，下限 160），**绝不往左翻**。
- 上边缘 = 行的 top，越界时夹进 `[8, innerHeight - 8 - 高度]`。
- `position: fixed` 且挂在 `document.body` 上：放进会话树会被侧边栏的滚动容器裁掉（`overflow` 在祖先上）。
- `z-index: 100`（与原生卡片同层）；`pointer-events: none` —— 它只是「看」，不抢行上的点击与拖拽。
- 退化情形：窗口窄到「行右 + 160」已经出了屏幕时（侧边栏本身就占了近整个窗口），宁可卡片被裁在屏幕外，也不往左翻去压侧边栏 —— 这条与「不挡会话标题」是同一个取舍，不是遗漏。

**时机与输入模态**：`mouseenter` 后 160ms 出现（防扫过时乱闪），`mouseleave` 立刻收起；键盘 Tab 到行上立刻出现、失焦收起。`focus` 要按输入模态判一次 —— **点行**时浏览器也会把焦点给行，那时不该弹卡（用户要的是打开会话，不是看卡片），所以只在最近一次输入是键盘时才在 `focus` 里弹。出场只淡入 100ms，与原生卡片的 `--dsh-hover-preview-fade` 同拍。

**滚动不是收起而是重锚**：正文流式输出时页面一直在滚，一滚就收会让卡片在用户还没看完时消失；而侧边栏自己滚动时卡片本来就该跟着行走。所以滚动 / 缩放后按 `data-row-key` 找回那一行、重算 left/top 贴回去；只有行滚出视口、或指针已不在这一行上时才收起。

**重建不闪**：相对时间那格每分钟会改一次签名，签名一变整批行就重建 —— 此时鼠标还停在同一行上，但不会再有 `mouseleave`。所以重建前记下「浮窗说的是哪一行」，重建后拿**最近一次组内 `mousemove` 的位置**做一次 `document.elementFromPoint` 命中测试（不用 `:hover`：刚 `replaceChildren` 出来的节点要等下一次 hit-test 才认 hover），命中**哪一行**就接回哪一行（行集合可能刚变过：取消置顶、归档，指针底下已经是另一行）；键盘驱动时焦点优先，指针驱动时命中优先；命中不在本组里才收起。

**已知边界**：读屏器读不到浮窗（`role="tooltip"`，不做 `aria-describedby` 关联）；补偿是行的 `aria-label` 本身已写成「标题 · 工作区 · 状态/时间」。

| 项 | 本插件实测 | 原生工作区卡片实测 |
|---|---|---|
| 尺寸 | 244 × 92 | 244 × 92 |
| 底色 | `rgb(44,44,46)`（= `--dsw-alias-hovercard-bg`） | `rgb(44,44,46)` |
| 圆角 | 16px（`--dsw-radius-lg`） | 16px |
| 阴影 | `--dsw-shadow-lv3` | 同一条 lv3 |
| 内边距 | 12px 16px | 12px 16px |
| 行距 | 8px | 8px |
| 层级 | `z-index: 100` | 100 |
| 左边缘 | 280（行右 272 + 8） | 280 |
| 指针 | `pointer-events: none` | 卡片可点（点一下复制） |
## 状态指示：行首那一格

原生会话行把「这个会话现在怎么样」画在标题左边那一格里，我们照同一套画 —— 聚合行离开它自己的工作区分组之后，这是唯一还能看出「谁在跑、谁在等我」的地方。

| 状态 | 画什么 | 颜色 | 原生对照 |
|---|---|---|---|
| 待处理（`pendingInteraction` 有值） | 10px 的实心圆点 | `--dsw-alias-state-warn-primary`（黄） | `StateDot` 的 `warning` |
| 运行中 | 14px 的转环（24 视框、两条 r=9.5 的弧、stroke 2：轨道 opacity .25 + 12/150 的弧） | `--dsw-alias-label-tertiary` | `StateDot` 的 `ongoing` |
| 输出结束、还没打开过（`completionUnread`） | 10px 的实心圆点 | `--dsw-alias-state-success-primary`（绿） | `StateDot` 的 `done` |
| 其余（idle） | 什么都不画，留空 | — | 原生也是 `state !== 'idle'` 才画 |

排序是 `pendingInteraction` > `running` > `completionUnread`：等你答复的时候，转环要让位给黄点（正在跑但卡在问你，状态就是「等你」）。三种待处理的 `kind`（`approval` / `plan-review` / `question`）共用黄点，读屏念的是各自的完整说法（`status.waitingApproval` / `status.planReview` / `status.waitingAnswer`）。

**右侧那格因此不再用字重复状态**：只剩「待处理给紧凑标签（`status.compact.*`，原生也这么写）、其余给相对时间」。原先「进行中 / 已完成」那两行文字撤掉了 —— 转环和绿点已经说了同一件事，再写一遍就是同一信息占两格。

几何与节奏都照原生抄（1.5s 一圈、`stroke-dasharray` 12→24→12 的呼吸），并带 `prefers-reduced-motion` 分支（不转、弧停在 18/150）。指示器本身 `aria-hidden`，状态由行的 `aria-label` 念出来（`标题 · 工作区 · 状态 · 时间`），读屏不会听到两遍。

## 取消置顶：行右侧那颗图钉

聚合把会话从各自的工作区里搬了出来，取消置顶也就得在这里能做 —— 否则用户得先想起它属于哪个工作区、展开、再去找那颗按钮。

| 项 | 做法 | 为什么 |
|---|---|---|
| 形态 | `button.adg-ps-pin`：24×24 的点击框 + `margin:-4px` 把视觉缩到 16、`--dsw-radius-xs` 圆角、实心图钉 14px、`--dsw-alias-label-tertiary`（hover 转 primary） | 与原生会话行的 hover 按钮同一个控件规格（`.iconButton` + 14px 实心图钉）；用户看到的是同一颗图钉 |
| 时机 | 静止时 `display:none`；行 `:hover` / 行 `:focus-visible` / 图钉自己 `:focus-visible` 时才出现，同一时刻行右侧那格**时间让给按钮** —— 但只有这一行真有按钮时（`:has(.adg-ps-pin)`）才让，否则时间不许消失 | 原生那排 hover 按钮就是这个节奏（静止是时间，指针一进换按钮）。与原生的一处差别：原生置顶行静止时还常显一颗小图钉指示（`.pinIndicator`），本插件按用户要求只做「悬停才露」的这一颗，静止态不额外标记。用 `:focus-visible` 而不是 `:focus-within` —— 鼠标点完行不会把图钉留在那里；`:has()` 那条单独成规则，不被支持时只废掉它自己；`@media (hover:none)` 里按钮常显、时间让位，与原生行的退化同款 |
| 权限 | 与原生同一条资源权限，走**同一个入口** `uiSession.whenAccess(sessionId, 'workspace/unpinSession', …)`：授权期间回调生效（记「可以」），撤销时回调被拆掉（记「不行」），两个方向都会重画。没被授权 / 基线还没到 → 「不行」；拿不到 `uiSession.whenAccess`（本机、没有远程访问服务）→ 放开 | 不造死按钮：权限说不行时这颗按钮**不建**。资源是 **session** 不是 workspace（`workspace/unpinSession` 挂在 session 资源上，拿 workspace 的 id 去查永远 false）；入口必须是 `whenAccess`，`remoteAccess.source()` 是资源 kind 拥有者自己用的，第三方查会判错 kind |
| 行为 | `click` 里 `preventDefault` + `stopPropagation`，先收浮窗再 `uiWorkspace.unpinSession(id)`；行上的 `click` 仍是「打开会话」 | 两件事不能共用一个手势；`stopPropagation` 还挡住冒泡到 React 根代理（见 AGENTS.md R6） |
| 失败 | `.catch` 里一条 `console.warn`，行留在原地（**不做** toast —— 原生会弹一条 `unpinFailed`，这里只进控制台） | 被宿主拒掉时不该静默假装成功，也不该把异常抛到事件循环外；行还在＝用户看得见它没生效 |
| 之后 | 不做乐观更新：宿主把 id 从 `pinnedSessionIds` 里去掉 → `workspaces.list` 通知 → 那一行自己消失 | 与「在原生行上取消置顶」走的是同一条链路，不另造一份本地状态 |

键盘：Tab 到行 → 图钉跟着出现；再 Tab 到图钉 → Enter / Space 归这颗按钮（行上的 `keydown` 看到 `event.target !== element` 就放行，不再当成「打开会话」）。

## 几何与主题（与原生行逐项相同，真机实测）

| 项 | 值 | 来源 |
|---|---|---|
| 行高 | 32px | `height` |
| 行内边距 | `0 8px`，`padding-inline-start: calc(--dsh-sidebar-row-padding - --dsh-sidebar-paint-inset)` = 9px | 与原生同形（原生另有 `border-inline: 3px solid transparent` + `background-clip: padding-box`，本插件照抄，差值必须保留，否则整体左移 3px） |
| 圆角 | 12px（`--dsw-radius-md`） | 继承主题 |
| 字号 / 颜色 | 14px / `--dsw-alias-label-primary` | 继承侧边栏 |
| 组内间距 | `gap: 6px`（`--dsh-sidebar-label-gap`） | 原生分组头同值 |
| 组间距 | `margin-bottom: 4px` | 原生 `.groupSection + .groupSection{margin-top:4px}` 在本组之后不再命中，所以由本组自己补 |
| 行与行 | `margin-top: 2px` | 原生 `.groupSection > * + *{margin-top:2px}` 同值 |
| 时间 / 状态文案 | 10px / 16px / `--dsw-alias-label-tertiary` | 原生时间格同值 |
| hover / 选中 | `--dsw-alias-interactive-bg-hover` | 原生 `.sessionRow.selected` 同色 |

结果：组头的标题起始 `x = 42`，与原生分组标题、原生会话标题**三者同一条竖线**（实测都是 42）。

## 自愈与性能

- `MutationObserver(document.body, {childList, subtree})` + `requestAnimationFrame` 节流：切 rail、切分组/扁平模式、打开面板导致整棵树重挂载时，下一次刷新把它插回去。探针已证明插进去的节点能跨 React 重渲染存活，但**整树替换**会带走它，所以自愈不能省。
- 每次刷新读一遍状态并算一份 `JSON.stringify` 签名，签名不变**不动 DOM**（重渲染的抖动与焦点丢失都由此避免）。
- 签名里含"那一格文案"，所以时间格子按分钟自己走；另有一个 60 秒定时器兜住"整页静止"的情况。
- 那条 `<style>` 带引用计数：页面里可能同时活着两个实例（HMR / 插件重挂 / 探针），谁先卸载都不许把共享样式带走 —— 否则幸存者会瞬间变成无样式方块，浮窗还会丢掉 `position:fixed`，变成 `body` 末尾一根常驻、可点的 div。
- 重建行时记住聚焦行的 `data-row-key` 再恢复焦点（防止 Tab 到某行时被一次刷新踢回文档开头）。

## 明知不做的事（都是取舍，不是遗漏）

1. **只做取消置顶、不做置顶**：置顶的对象必须是一个**真会话行**，在聚合里凭空造一个入口只会与原生那处两处漂移。取消置顶不一样 —— 聚合里的每一行都已经在置顶集合里，点它就是把这一行撤回去，语义闭合。
2. **不做删除**：需求就是"不能删除"，而且它本来不是一个实体。
3. **不在行上内联标注所属工作区**：会新造文案、挤占时间格子；「它是谁家的」改由悬停浮窗回答（见上一节）。
4. **不画状态圆点**：右侧那格已经用文字写「进行中 / 待审批 / 待回答 / 已完成」，再点一颗圆点是同一信息的第二份渲染。
5. **浮窗不可点**（原生卡片点一下可以复制标题/路径）：要可点就得先做「鼠标从行移到卡上不许收起」的桥接，否则移到卡上它就消失了；换来的只是「复制一个标题」，而它还要横在正文区上面多抢一次点击。不如让人直接读。

## 不变量

- **I1** 只能是侧边栏会话树的**第一个子节点**；没有原生工作区分组时不出现（不是为了省事，而是那时用户看不到任何工作区目录，凭空多一个"已置顶"会失去参照）。
- **I2** 唯一的写操作是「取消置顶」：只有 `uiWorkspace.unpinSession(id)` 这一条（没有路由、没有 `fetch`、没有 `pinSession`），且只在权限允许时那颗按钮才存在。
- **I3** 卸载后 DOM 与样式零残留（`[data-adg-pinned-group]` 与自己的 `<style>` 都必须消失）。
- **I4** 一个会话最多出现一次；出现即代表它此刻真的在 `pinnedSessionIds` 里。
- **I5** 浮窗的左边缘**永不小于**行的右边缘（不遮挡侧边栏任何一个会话标题），且卸载后节点与样式一起消失。
- **I6** 取消置顶那颗图钉只在悬停 / 键盘聚焦时可见，点它**只**取消置顶（不打开会话）；权限不允许时它不存在，而不是存在但点不动 —— 连带地，那一行悬停时**不换**时间（`:has` 守卫）。
- **I7** 重建不许把键盘用户甩到 `body`：焦点在哪一行就还回哪一行（在按钮上的还回按钮），那一行没了就落到原位置那一行，再不行回组头。