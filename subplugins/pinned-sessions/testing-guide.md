---
title: pinned-sessions 模块测试指南
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-09
---

# testing-guide.md — pinned-sessions（用例与未观测项）

## 机检怎么跑

```sh
cd subplugins/pinned-sessions && node --test test                        # 76 个用例（含一组真跑 apply 的执行层用例）
cd subplugins/pinned-sessions && node --test --test-isolation=none test  # dsh 沙箱里必须加这个 flag
```

两个测试文件都靠 `test/load-client.mjs` 载入 `client.js`：摆一个假 `window.__ModuleLoader__` 把 `{ id, factory }` 接住，再跑 `factory()` 拿导出。结果缓存在 `globalThis` 上 —— 沙箱里加 `--test-isolation=none` 时两个文件共用一个进程，而 ES 模块只求值一次，不缓存第二个文件会拿到空数组。

## 用例总表：聚合规则与相对时间（`test/members.test.mjs`）

| 用例 | 判据 |
|---|---|
| 置顶段顺序 | 输出前一段 === `pinnedSessionIds` 顺序（最近置顶在最上面），重复 id 只留第一次 |
| 活跃段 | 只因状态进来的会话排在**所有置顶行之后**；`idle` 的会话一个都不进来 |
| 点开暂留 | 传 `retainedId` 时，即使该会话已 idle 也留在活跃段**最末**（排在任何真状态之后），且仍标为非置顶；暂留行不在 `ids` 里（列表快照没跟上）也能留下；归档的暂留行仍不出现 |
| 活跃段排序 | 等待答复 → 运行中 → 子代理运行中 → 未读完成；同档按 `updatedAt` 倒序，再同按 id 升序 |
| 活跃行也过筛 | 归档 / `blank` / `origin==='subagent'` / 摘要缺失的会话即使有状态也不出现 |
| 置顶且在跑的只出现一次 | 算置顶那一档，不在活跃段重复 |
| 无状态表 | 只剩置顶段，不凭空补状态 |
| `statusRank` | 待处理 0 / 运行中 1 / 子代理运行中 2 / 未读完成 3 / 其余 `null`（含 `undefined`、全 false、待处理压过未读、子代理压过未读） |
| 子代理运行 | `runningChildCount` 只数父会话直接子代理里在跑的（状态缺省回落 `byId.running`）；父会话停下、子代理还在跑的会话照样进活跃段，且排在 运行中 之后、未读完成 之前 |
| 剔除五种 | 已归档 / `blank` / `origin==='subagent'` / 摘要缺失 / 重复 id 都不出现；归档那一条专门用**有摘要的**归档会话钉（否则会先被「摘要缺失」拦掉，归档判据等于没测）：置顶的归档会话不进、归档且正在跑的也不进活跃段 |
| 成员只看 `ids` | 只存在于 `byId`、不在 `ids` 里的行（原生不画它们）即使有状态也不进活跃段 |
| 标题口径 | 只取**持久标题**并去首尾空白；缺失时留空串，由 `apply` 的 `read()` 换成 `t('session.untitled')`（未命名）—— 与原生 `sessionTitle` + `Rows.tsx` 的 `title \|\| t('session.untitled')` 一致。**不用 `displayTitle`**：它会退到目录名、再退到 uuid，都不是原生行显示的东西 |
| 坏输入 | `undefined` / 缺字段 → 空数组，不抛错 |
| 状态档位 | `statusOf` 的排序（待处理 > 运行中 > 子代理运行中 > 已完成）、三种 `kind` 各自的 label、子代理运行的 `status.subagentsRunning.one/other`（带 `{n}`）、`running` / `subagentRunning` 与 `completionUnread` 同时为真的取舍、idle 返回 `null` |
| 工作区归属 | 行的 `workspace` = 该会话所属工作区的 `{title, path}`；不在任何工作区的会话是 `null`；置顶段顺序仍只由 `pinnedSessionIds` 决定 |
| 坏工作区条目 | `items` 为 `undefined` / 空 / 含 `null` / 缺 `sessionIds` / `sessionIds` 不是数组 → 一律当没有，`workspace=null`，不抛错 |
| 双认领 | 同一个会话同时在两个工作区的 `sessionIds` 里 → 用第一个（与 dsh `owningGroupKey` 的「先找到就算」一致） |
| 时间刻度 | 59s→刚刚、60s→1分钟、3599s→59分钟、1h→1小时、23h59m→23小时、1d→1天、29d→29天、30d→1个月、364d→12个月、365d→1年（与 dsh 自己的刻度同值） |
| 时钟回拨 | 时间戳在未来 → 刚刚（不给负数） |

## 用例总表：形状与来源契约（`test/contract.test.mjs`）

| 用例 | 判据 |
|---|---|
| 工厂 id 与导出面 | `id` / `export const name` 都是 `adg-pinned-sessions`；导出 `apply` / `mount` / `followMembers` / `runningChildCount` / `statusRank` / `relativeTime`；`inject` 恰为那六个服务 |
| 宿主半边 | 只有 `export const name` 与空 `apply()`；没有 `registerTool` / `tools.register` / `inject = [` |
| 三个名字一致 | `package.json.name` = patch 的 `id` = patch 的 `name` = 工厂 `id` |
| 包形状 | `type: module`、`main: ./index.mjs`、`exports['./client']`、`dsh.bundle.patch`、`dsh.client = {platform:'web', immediately:true, inject:[]}`、`files` 里含前后两半 |
| 只靠公开契约 | 源码里没有盘符路径、没有 `require(`、没有 `[class*=`、没有 `!important`；且确实用 `[data-sidebar-list-area]` / `[data-row-key^="workspace:"]` / `[role="tree"]` 定位 |
| 颜色只走变量 | 样式里没有 `#rrggbb` 常量色；用了 `--dsw-alias-interactive-bg-hover` / `--dsw-radius-md` / `--dsw-alias-hovercard-bg` |
| 只碰自己的节点 | `data-adg-follow-group` / `data-adg-follow-row` / `data-adg-follow-tip` / `data-adg-follow-menu` / `data-adg-follow-toast` / `data-adg-follow-modal` 都在；类名一律 `adg-ps-` 前缀 |
| 未读蓝点 | `makeDot(doc,'unread')` 取 `data-state="unread"`、颜色 `--dsw-alias-state-business-primary`；`readUnreadIds` = `adg.following.unread` ∪ `dsm-manual-unread-v1` 并集；行首命中未读时画蓝点、不画状态指示 |
| 右键菜单（标记 / 重命名 / 复制；上移下移与材质另两条用例覆盖） | `openContextMenu` 建 `role=menu` 浮层：第一项文案随 `row.unread` 在 `markRead/markUnread` 间切换（调 `setUnread(id,!row.unread)`），第二项 `rename` → `openRename` / `renameSession`，第三项 `copyId` → `copySessionId`（剪贴板 + `showToast`）；菜单用 `data-adg-follow-menu`、气泡 `data-adg-follow-toast`、弹窗 `data-adg-follow-modal` |
| 自己的行键 | 行键写在 `data-adg-key` 上，源码里**没有** `setAttribute('data-row-key'`；`data-row-key` 只出现在 `anchorHeader` 找原生行的那条选择器里（否则会被 `AnimatedRows` 当离场行克隆） |
| 浮窗延迟同拍 | `TIP_DELAY_MS = 800`，与原生 `openDelayMs={800}` 同值 |
| 折叠兜底 | `readCollapsed` / `writeCollapsed` 走 `storage()`（无 `window` 或 `localStorage` 抛错都退到模块级内存），存储不可用时点折叠仍然有效；`.adg-ps-rows` 有 `margin-top:2px`（原生 `.groupSection > * + *` 那 2px） |
| 不注册槽 | 源码里没有 `ctx.slots` |
| 行首状态指示 | 待处理只认 `approval` / `plan-review` / `question` 三种 kind（白名单之外当没发生）；转环用 `viewBox="0 0 24 24"`、`stroke-dasharray:12 150`、`animation:adg-ps-spin 1.5s linear infinite`；圆点 10×10、`::after` `inset:20%`；颜色只走 `--dsw-alias-state-success-primary` / `--dsw-alias-state-warn-primary`；两处 `aria-hidden`；有 `prefers-reduced-motion` 分支 |
| 图钉：两个方向 | `.adg-ps-pin` 静止 `display:none`、行 `:hover` / `:focus-visible` 时出现；让位的是整条 `.adg-ps-resting`（标签 / 时间 / 常显钉），带 `:has(.adg-ps-pin)` 守卫；触屏分支只藏 `.adg-ps-time` 与 `.adg-ps-pinned`、**保留** `.adg-ps-badge`；按钮是 `<button>` 且 `click` 里 `stopPropagation`、**不挂 `keydown`**；`data-action` 由 `row.pinned ? ACTION_UNPIN : ACTION_PIN` 决定、字形随方向（`ACTION_UNPIN ? ICON_PIN_FILL : ICON_PIN_OUTLINE`）；两个方法各只出现一处并带 `Promise.resolve(call).catch(`，失败时 `markFailed(hostElement)` 打 `data-adg-pin-failed`；权限走 `face.whenAccess(sessionId, action, () =>` **按方向问**，源码里没有 `remoteAccess.source(` / `source('workspace'`；拿不到 `whenAccess` 时放开，报的不是 remoteAccess 就按拒绝 |
| 关注：组名走自己的词表 | `LOCALE_NS` + `DICT`（八语言：zh 关注 / en Following / ja フォロー中 / es Siguiendo / fr Suivi / de Gefolgt / ru Отслеживаемые / pt Seguindo）注册在自己那个命名空间、且 `group: ownGroup()`；注册被重复求值时退到 `() => t('row.pinned')` 而不是整块挂掉；不再直接借 dsh 的 `t('row.pinned')` 当组名；`GROUP_ROW_KEY` 是 `workspace:adg-following`、折叠键是 `adg.following.collapsed`；`read()` 走 `followMembers(list, snapshot, statuses)` |
| 悬停浮窗 | `.adg-ps-tip` 是 `position:fixed` + `pointer-events:none` + `z-index:100`；挂在 `document.body` 上；左边缘取 `rect.right + TIP_GAP`；放不下时 `Math.min(244, room)` 收窄；出场只 `opacity` 淡入 100ms；源码里**没有** `setAttribute('title'`；`dispose` 里摘掉浮窗 |
| 浮窗文字令牌 | 标题 / 工作区名 / 路径分别用 `--dsw-alias-hovercard-label-primary` / `-secondary` / `-tertiary`（卡片底色两种主题都是深色，正文标签族在浅色主题下对比度只有 1.4:1） |
| 样式与回收细目 | hover 底色门控在 `@media (hover:hover)` 里、`[aria-selected]` 留在外面；`.adg-ps-time` 带 `margin-inline-end:-1px`；实例记号走 `randomUUID`（源码里没有 `mountSeq`）；`refresh` 里调 `styles.ensure()` |

## 已在真机 DOM 上验证（2026-12-08，页面 `http://127.0.0.1:3080`，深色主题）

做法：在浏览器里用 `new Function(源码)` 触发 `window.__ModuleLoader__.load`，取出 `factory()` 的导出，然后**用假数据**调 `mount({doc, read, openSession, onToggle})` —— 完全不碰 cordis，也不碰真实置顶集合，只验"这一层呈现"在真机样式下成立。验完 `dispose()`，页面零残留。

| 项 | 读数 | 对照 |
|---|---|---|
| 位置 | `tree.firstElementChild === section` | 在最上方 |
| 头部文字 | 「已置顶」（那一次的假数据值；现在 `read()` 给的是 `own('group')` = 「关注」） | — |
| 行数 / 标题 | 3 行，标题与传入一致 | — |
| 头部几何 | `left 8 / w 264 / h 32 / radius 12px / padding-left 9px / border-left 3px / gap 6px / 14px / rgb(249,250,251)` | 原生分组头**逐项相同** |
| 标题对齐 | 组头标题 `x=42`、行标题 `x=42`、原生组头 `x=42` | 同一条竖线 |
| 选中底色 | 选中行 `rgba(255,255,255,0.08)` | 深色主题下 `--dsw-alias-interactive-bg-hover` 的计算值 |
| hover 头部 | folder `display:none` / chevron `display:flex` / 箭头 `matrix(0,1,-1,0,0,0)`（90°）/ 背景 = hover 色 | 与原生分组头行为一致（真指针移入，非合成事件） |
| 点击头部 | `aria-expanded` 变 `false`、行数 0；再点恢复 `true` / 3 行 | — |
| 收起后箭头 | `transform: none`（回正） | 150ms 过渡结束后 |
| Enter 键 | `aria-expanded` 取反 | 同点击 |
| 点行 | `openSession` 回调收到该行 id（第二个参数是是否置顶，供点开暂留判定） | — |
| 点击是否波及 dsh | 点头部 / 点行前后，主视图会话标题不变 | 冒泡被截住，dsh 没被误触 |
| dispose | 组 0 / 行 0 / `style[data-plugin]` 0，`role=tree` 的第一个子节点回到原生 `workspace:<uuid>` | 零残留 |
| 图标 sprite | `dsw-icon-triangle-right-fill-regular` 在页面上；`<svg>` 实测 16×16（组头那种图标此后从图钉换成眼睛，见下方关注组读数） | — |

**这段证明的是 `mount` 那一层**：结构、几何、折叠、hover、点击回调、卸载回收。它**不**证明 `apply` 那一层（服务订阅、真实置顶集合、真实会话状态），也不证明插件真的被 profile 装上 —— 那要重启 dsh 之后才看得到。

## 已在真机 DOM 上验证（关注组：真 `apply` + 假服务，`mount` 层一并读数）

同一页面、同一种取巧方式，但这次调的是 `client.apply(ctx)`，`ctx` 是一个**假 cordis**：`get(name)` 返回假服务（`workspaces.list` / `sessions.list` / `uiSession.sessionStatus` / `uiSession.whenAccess` / `layout.panelInfo` / `uiWorkspace.openSession` / `uiWorkspace.pinSession` / `uiWorkspace.unpinSession`，前四个数据源是 `{getSnapshot, subscribe}` 的假 observable），`locale` 是「`bind` 返回一份字典 + `register` 把字典存起来」的假实现，`effect(cb)` 直接执行 cb 并把清理函数存起来。假数据：`p` 置顶在 `plugins`、`a` 运行中、`b` 待审批、`c` 未读完成，另有一个 idle 的 `i` 与一个已归档的 `z`。

| 项 | 读数 |
|---|---|
| 位置与外形 | 组是 `role=tree` 的首个子节点；组头 `data-row-key` = `workspace:adg-following`、文字「关注」、图标 `#dsw-icon-eye-outline-regular` |
| 行序（两段） | `session:p`（置顶，图钉 `data-action=workspace/unpinSession`）→ `session:b`（待处理）→ `session:a`（运行中）→ `session:c`（未读完成）；idle 的 `i` 与归档的 `z` 都不在 |
| 图钉方向 | 置顶行走 `workspace/unpinSession`、只因状态进来的三行走 `workspace/pinSession`；静止时 `display:none` |
| 点图钉 | 点活动行图钉 → 假 `pin` 收到 `('a','workspace/pinSession')`；点置顶行图钉 → `('p','workspace/unpinSession')`；两次 `openSession` 都没被调用 |
| 点行 | 点活动行 → `openSession('a')`（与图钉不串） |
| 状态消失即离场 | 把 `a` 的状态清成 idle 并推一次 `sessionStatus` → 行变 `p / b / c`（置顶行不受影响） |
| 置顶清空即降级 | 把 `pinnedSessionIds` 清空再推 → `p` 若仍有状态就落进活跃段、按 rank 重排为 `b / p / c`，且它的 `data-adg-workspace` 变成未分组、没有路径 |
| 权限按方向问 | 假 `whenAccess` 记到的询问依次是 `p\|workspace/unpinSession`、`b\|workspace/pinSession`、`a\|…`、`c\|…` —— 置顶行问的是 unpin，其余问的是 pin |
| 组名文案 | `register` 收到的字典是 `{en:{group:'Following'}, zh:{group:'关注'}}`，组头取的是 `own('group')` |
| 折叠 | 点组头：行数 0、`aria-expanded=false`、`localStorage['adg.following.collapsed']='1'`；再点：行回来、该键被移除 |
| 折叠状态恢复 | 先写 `'1'` 再重新 `apply`：一开始就是收起态 |
| 面板打开 | `panelInfo.activePanelId` 非 null 时主视图那行的 `aria-selected` 变 `false`（与原生「面板打开时侧边栏不点亮」一致） |
| 卸载 | 跑 `effect` 存下的清理函数：组 0 / 行 0 / 浮窗 0 / 右键菜单 0 / 复制气泡 0 / 重命名弹窗 0 / `style[data-plugin]` 0 |

**这一段证明的是 `apply` 那一层**：两段合并与排序、状态驱动的进与出、图钉两个方向与按方向问权限、折叠与 `localStorage` 往返、卸载回收。它**不**证明真实的 `workspaces` / `sessions` / `uiSession` / `layout` 服务什么时候通知、通知几次，也不证明真实宿主接受那次 `pinSession` / `unpinSession` —— 那要装进 profile 才看得到（见「未观测项」）。
## 已在真机 DOM 上验证（悬停浮窗）

同一页面、同一种取巧方式：`mount()` 用三行假数据（工作区 `plugins` + 一条路径、工作区 `work` + 另一条路径、`未分组` 无路径），对行派发 `mouseenter` 再读浮窗；对照卡片来自**同一页面上悬停一个真工作区分组头**（`plugins`）后读到的 `[role=button][aria-label^="复制: "]` 节点。

| 项 | 读数 | 对照（同页悬停真·工作区分组头得到的原生卡片） |
|---|---|---|
| 挂在哪 | `parentElement === document.body`、`role="tooltip"` | 原生也在 `body` 下的 portal 里 |
| 定位 / 层级 | `position: fixed`、`z-index: 100` | `z-index: 100` |
| 几何 | 244 × 92、`padding: 12px 16px`、`border-radius: 16px`、`gap: 8px` | 244 × 92、`12px 16px`、`16px`、`8px` |
| 底色 / 阴影 | `rgb(44,44,46)` / lv3 三级阴影 | `rgb(44,44,46)` / 同一条 lv3 |
| 字号 | 标题 14/20 `rgb(249,250,251)`；副行 12/16 `rgb(207,211,214)`；路径 12/16 `rgb(129,133,140)` | 标题 14/20；副行 12/16 `rgb(207,211,214)` |
| 位置 | `left 280` / `top 396`，而行的 `right 272` / `top 396` → 左边缘 = 行右 + 8、上边缘贴行顶 | 原生 `left: 280`（同一个数） |
| 是否压到侧边栏 | `tip.left(280) >= row.right(272)` = `true` | — |
| 是否出屏 | 四边都在视口内 | — |
| 指针 | `pointer-events: none` | 原生卡片可点（`role=button`，点一下复制） |
| 延迟 | `mouseenter` 后 40ms 还没出现，160ms 后出现（**那一次是 160ms；现已改成 800ms，与原生 `openDelayMs={800}` 同拍，读数见下方「修复后复测」**） | 原生 `openDelayMs={800}`，出场淡入 `--dsh-hover-preview-fade: 100ms` |
| 重建不闪 | 连做三次「改文案 + `refresh()`」整批重建：`data-show` 始终 `true`，内容不丢（重建后按记录的指针位置做 `elementFromPoint` 命中测试，命中同一行就立刻接回） | — |
| 重建时指针在另一行 | 把指针位置改到第二行再重建：卡片换成第二行的内容（命中哪行接回哪行，而不是收起） | — |
| 键盘优先 | 键盘驱动（先 `keydown` 再 `focus` 到第二行）后重建：即使指针坐标还停在第一行，卡片仍跟着焦点留在第二行 | — |
| 滚动跟随 | 侧边栏滚 10px 再触发 `scroll`：`data-show` 仍 `true`、卡片 `top` 由 32 变 22（跟着行走），**不是收起** | — |
| 滚出视口 | 滚到行离开视口（240px）：`data-show` 变 `false` | — |
| 点行不弹卡 | `pointerdown` 之后 `focus()`（点行时浏览器的真实顺序）：`data-show` 仍是 `false` | — |
| 键盘弹卡 | 先 `keydown` 再 `focus()`：立刻出现 | — |
| 切行 | 对第二行 `mouseenter`：内容换成第二行；未分组那行没有路径 → 路径行 `hidden` | — |
| 窄容器 | 行右已到容器右边缘（900px 容器、行宽占满）时卡片收窄到 160 宽、`left` 仍是 908（= 行右 + 8），**不往左翻**（宁可出屏也不压侧边栏，见 design.md 的「退化情形」） | — |
| 收起 | `mouseleave` 后 `data-show="false"` | — |
| 行上的数据 | `data-adg-workspace` / `data-adg-path` 与传入一致；未分组那行没有 `data-adg-path`；`aria-label` = 「标题 · [已置顶] · 工作区 · 状态 · 时间」；**没有** `title` 属性 | 原生行没有这一层（卡片由 React 生成） |
| dispose | 组 0 / 行 0 / 浮窗 0 / `style[data-plugin]` 0 | — |

**这段证明的是 `mount` 层的浮窗**：内容、几何、位置契约、延迟与收起、重建不闪、切行、窄容器收窄、卸载回收。它**不**证明「装进 profile 之后，悬停真实置顶行会出一张写着真实工作区名的卡片」—— 那要重启 dsh 之后才看得到（见「未观测项」）。

「重建不闪 / 重建时指针在另一行 / 键盘优先 / 切行 / 窄容器 / 滚动跟随 / 滚出视口 / 点行不弹卡 / 键盘弹卡」这几行是在页面里**内嵌一个隔离 iframe**（把 `body` 上那批主题变量原样搬进去）驱动同一份 `client.js` 得到的：已安装的那份插件也在跑，两个实例会互抢树首、DOM 每秒重建好几次，量不出稳定的延迟与接回行为（那条 `<style>` 已按引用计数回收、不再互删，但抢首位这件事照旧）。iframe 里的坐标与事件语义与真页一致（`elementFromPoint` / `getBoundingClientRect` / `mouseenter` 都按 iframe 自己的视口算）。
## 已在真机 DOM 上验证（那颗图钉：两个方向）

同一页面、同一种取巧方式：`mount()` 三行假数据（第三行不给按钮），悬停用**真指针**（不是合成 `mouseenter`：`:hover` 只认真实指针位置），点击用 DOM 的 `.click()`（与真点击走同一条处理器链）。这一节量的是**外观、出现时机、焦点**，取值时那颗按钮只有「取消置顶」一个方向（`mount` 的选项那时叫 `unpin`、apply 的写入口只有 `uiWorkspace.unpinSession`）；现在选项叫 `pin(id, action)`、权限按方向问两条动作，两个方向的链路在下方「关注组」那节重新量过。

| 项 | 读数 |
|---|---|
| 结构 | 3 行、**2 颗**按钮（第三行没有取消置顶权限 → 按钮根本不建） |
| 静止 | 按钮 `display:none`；时间格 `display:block`；图标 `dsw-icon-pin-fill-regular` 14×14（那一版两个方向都用实心钉，现在分方向，见「修复后复测」）；`border-radius:4px`（`--dsw-radius-xs`）；颜色 `rgb(173,178,184)`（= `--dsw-alias-label-tertiary`） |
| 悬停（真指针落在行上） | 按钮 `display:flex`、24×24 点击框（`x 330..354`，行右 361 —— `margin:-4px` 把视觉收到 16）；同一时刻时间格 `display:none` |
| 点它 | `unpin` 收到该行 id、`open` 仍为空（没顺带打开会话）；浮窗 `data-show` 变 `false` |
| apply 层：权限给 | 假 `uiSession.whenAccess(id, 'workspace/unpinSession', cb)` 立刻执行 `cb`（登记 `a\|workspace/unpinSession`、`b\|workspace/unpinSession`）→ 2 行 **2 颗**按钮 |
| apply 层：权限不给 | 同上的 `whenAccess` 只登记、从不回调 `cb` → 2 行、**0 颗**按钮（不造死按钮） |
| apply 层：没有 `uiSession` | 服务缺席 → 2 行、**2 颗**按钮（本机按放开处理） |
| apply 层：点图钉 | `uiWorkspace.unpinSession('a')` 被调用，`openSession` 一次都没被调用 |
| apply 层：之后 | 把假快照的 `pinnedSessionIds` 从 3 个改成 2 个并推一次通知 → 那一行消失（不做乐观更新，等宿主这一跳） |
| mount 层：行首状态 | 4 行假数据（running / warning / done / idle）：行首格都是 16×20、标题起点都在同一处；running 那格是 `svg` 14×14，`g` 的 `animation-name` 是 `adg-ps-spin`、1.5s，弧的 `stroke-dasharray` 是 `12px, 150px`；warning 是 `span` 10×10、`color: rgb(245, 158, 11)`（= `--dsw-alias-state-warn-primary`）、`::after` 的 `inset` 为 `2px`；done 是 10×10、`rgb(34, 197, 94)`；idle 那格 `childElementCount` 为 0；四行的 `aria-label` 依次带上「运行中 / 等待审批 / 已完成」 |
| mount 层：重建后的焦点 | 聚焦第一行的图钉 → 改一个标题让签名变、`refresh()` 重建 → `document.activeElement` 仍是**那一行那颗按钮**（`adg-ps-pin` / `session:a`） |
| mount 层：行被拿走后 | 同上聚焦，再把那一行从 `rows` 里去掉并 `refresh()` → 焦点落到**原位置那一行**（`adg-ps-row` / `session:b`） |

**这段证明的是 `mount` + `apply` 两层的按钮**：出现时机、尺寸与颜色、点击只走置顶那一个动作、权限闸门与行消失链路。它**不**证明真实宿主接受那次写操作、也不证明真机触屏（没有 hover）时这颗按钮怎么可达 —— 见「未观测项」。

## 已在真机 DOM 上验证（修复后复测：行键 / 常显钉 / 静止带 / 字形 / 延迟）

评审挖出「置顶行与活动行分不开」「图钉两个方向都画实心」「注入节点占用 `data-row-key`」等问题后重测的一轮。做法同上：页面内嵌隔离 iframe + 假数据驱动同一份 `client.js`（真装的那份插件还在跑，两者会互抢树首）。

| 项 | 读数 |
|---|---|
| 自己的行键 | 组头 `data-adg-key = workspace:adg-following`、`data-row-key = null`；四行 `data-adg-key` 依次 `session:p / b / a / c`，`data-row-key` 全 `null` |
| 置顶行常显钉 | 置顶行有 `span.adg-ps-pinned`（`#dsw-icon-pin-fill-regular`、16×20）；非置顶行没有这个节点 |
| 图钉字形 | 置顶行 `#dsw-icon-pin-fill-regular`（取消置顶）、活动行 `#dsw-icon-pin-outline-regular`（置顶） |
| 静止带 | `resting` 的 `gap` 为 `6px`；待处理行 `badge='Approval'`、`badgeHidden=false`、`time='3 minutes'` 但 `timeHidden=true`（带宽 48）；置顶行 `badgeHidden=true`、`time='34 minutes'`、`timeHidden=false`（带宽 82） |
| 读屏串 | `pinned row · pinned · plugins · 34 minutes` / `approval row · work · waiting · Approval`（时间不再与标签重复念） |
| 点图钉 | 点活动行图钉 → `pin` 收到 `b:workspace/pinSession:adg-ps-row`（第三个参数是行节点，供失败态染色），`openSession` 一次都没被调用 |
| 浮窗延迟 | `mouseenter` 后 400ms 无节点、1000ms 时 `data-show="true"`（800ms 成立） |
| 组头到第一行 | `.adg-ps-rows` 的 `margin-top = 2px` |
| 卸载 | `dispose` 后 组 0 / 浮窗 0 / `style[data-plugin]` 0 |

**仍未观测**：失败态在**真宿主**上被拒时的表现（执行层用例已用假 `pinSession` 返回 reject 证过「行上会出现 `data-adg-pin-failed`」；没证的是真 `workspace/unpinSession` 在受限 peer 上返回什么、要等多久）；量法：两个窗口一个 owner 一个受限 peer，在受限那边点图钉，看那一行是否红一下再复原。
## 用例总表：执行层（`test/runtime.test.mjs`，真跑 `apply()`）

这一组存在的理由很具体：契约用例全是对源码做文本匹配，抓不到「函数定义在 `mount` 里、却在 `apply` 里调用」这类**跨作用域**缺陷 —— 写失败路径就死在过一次（`markFailed` 曾在 `mount` 体内，`apply` 的 `catch` 一跑就 `ReferenceError`，失败态等于没有，而当时 34 个文本用例全绿）。做法：`node:vm` 把 `client.js` 放进独立上下文，配一套约 200 行的极简 DOM 替身（元素树、属性、`querySelector(All)` 的几种选择器、`isConnected`、`elementFromPoint`、`localStorage`、假定时器），再用假 ctx 调 `apply`。

| 用例 | 判据 |
|---|---|
| 组与行建出来 | `role=tree` 的首个子节点就是我们的组；两行的 `data-adg-key` 是 `session:p` / `session:b`；行上**没有** `data-row-key` |
| 写失败有回应 | 假 `pinSession` 返回 rejected → 点那颗图钉后，行上出现 `data-adg-pin-failed`；同时 `unpinSession` 一次都没被调用（方向没串） |
| 卸载回收 | `dispose` 后 组 0 / 浮窗 0 / 右键菜单 0 / 复制气泡 0 / 重命名弹窗 0 / 自己那条 `style` 0；**两份独立的模块副本**并存时（各有一份自增计数器与引用计数），先卸载的那个不许把幸存者的组与样式一起带走，都走了才删 |
| 样式自愈 | 自己那条 `<style>` 被别的副本的卸载带走后，下一轮 `refresh` 把它补回来（不必等重新 mount） |
| 空组不出现 | 没有置顶也没有有状态的会话 → 树上什么都不插 |
| 子代理在跑 | 父会话停下、`sessions.list.projectionsBySession` 里有一个 `running` 的子代理 → 关注里照样建出这一行，`aria-label` 含 `subagentsRunning`（转环）；子代理会话自己不做成行 |
| dsm 未读 → 蓝点 | `localStorage['dsm-manual-unread-v1']` 里放某会话 id → 关注行首画蓝点（`data-state="unread"`、占状态槽、不画运行转环） |
| 右键 → 标记已读 | 右键该未读行 → 菜单点「标记已读」→ `dsm-manual-unread-v1` 里该 id 被清、蓝点消失、菜单收起 |
| 右键 → 标记未读 | 右键一个非未读行 → 菜单点「标记未读」→ `adg.following.unread` 里出现该 id、行首出现蓝点 |
| 点开暂留 | 只因「未读完成」进来的一行被点开后（假宿主把它切进主视图并清掉 `completionUnread`）仍在关注里；把主视图换成另一个会话后才离开，置顶行一直在 |
| 暂留残留 | 点开暂留之后、主视图还没切过去那一拍里紧接着点置顶行：旧暂留当场作废，不残留到「点别的行才走」 |

**这一段证明的是「代码能跑通、跨作用域没错」**：它仍用假服务与假 DOM，不证明真机布局与真宿主响应。
## 本次新增用例（拖动排序 / 上移下移 / 菜单材质）

| 用例 | 判据 | 层 |
|---|---|---|
| applyOrder 重排 | 空 / 坏注入原样返回；显式顺序整体重排（忽略不存在 id、重复认第一次）；未列出的行锚定到默认前驱之后（无则最前），不被甩到末尾 | 单元（members） |
| 拖动排序契约 | `ORDER_KEY = adg.following.order`、`applyOrder` 导出并在 `read()` 叠加、行 `draggable`、`dragover` / `dragend`、菜单有 `moveUp` / `moveDown` 且禁用项走 `aria-disabled` | 文本契约（contract） |
| 菜单材质契约 | `.adg-ps-menu` 底色 `--dsw-menu-surface-fill`、`backdrop-filter:var(--dsw-menu-backdrop-filter)`、`box-shadow:var(--dsw-elevation-panel)`、`opacity:.8` | 文本契约（contract） |
| 上移改序 | 右键 b 行 → 点上移 → `adg.following.order` 变 `['b','p']`，DOM 行序随之交换 | 执行层（runtime） |
| 首末置灰 | 首行「上移」、末行「下移」`aria-disabled="true"`；点置灰项不写本地 | 执行层（runtime） |
| 拖动改序 | `dragstart → dragover（clientY 落在首行中点之上）→ dragend` → 顺序落本地、DOM 行序交换 | 执行层（runtime） |
| 点行打开 | 点行调用 `openSession`；点图钉（置顶）不打开会话 | 执行层（runtime） |

## 本次新增用例（右键「定位」）

| 用例 | 判据 | 层 |
|---|---|---|
| revealGroupPath | 会话所属工作区（含工作区树祖先按注册路径取最近前缀）从根到叶给出；未分组落到 `['']`；坏输入返回 `[]`；Windows 反斜杠路径认父子、POSIX 路径里的字面反斜杠不当分隔符 | 单元（members） |
| 定位契约 | 菜单有 `labels.locate()`、八语言 `locate`/`locateFailed` 各 8 条；纯函数 `revealGroupPath` 导出；`locateSession` 接到 mount 的 `locate`；高亮用 `data-adg-reveal`、不写 `data-row-key`；`locateSession` 体内不调 `openSession` | 文本契约（contract） |
| 定位高亮 | 原生行已在树上时右键→定位：那一行加上 `data-adg-reveal`，且 `openSession` 一次都没被调用（定位不打开会话） | 执行层（runtime） |
| 定位失败 | 所属分组已展开却找不到行、也没有「显示更多」：右键→定位后弹出 `data-adg-follow-toast`（文案 `locateFailed`），不静默 | 执行层（runtime） |
| 定位·展开分组 | 组头初始 `aria-expanded=false`（点它挂出行的替身）：右键→定位后组头被点开、那一行加上 `data-adg-reveal` | 执行层（runtime） |
| 定位·越水位线 | 组已展开、行被行数水位线挡着、有 `overflow` 且 `aria-expanded=false`：右键→定位后点开「显示更多」、行出现并高亮 | 执行层（runtime） |
| 定位·展开祖先 | 工作区树里 A 折着（挂着 C 的替身）、C 折着（挂着行的替身）：右键→定位逐层展开 A→C 直到行出现并高亮 | 执行层（runtime） |

## 装插件后的验收顺序

1. `cd subplugins/pinned-sessions && node --test --test-isolation=none test` 全绿（76 个用例，含执行层那一组）。
2. 跑一次安装脚本（它会把本模块拷成 `<DSH_HOME>/plugins/adg-pinned-sessions/`，并逐 profile `dsh plugin add`），确认输出里 `pinned-sessions` 与每个 profile 的三格断言都是"三格齐"。
3. 重启 dsh，新建对话。
4. 侧边栏会话树最上方应出现「关注」：前一段是所有工作区里被置顶的会话（最近置顶在前），后一段是没置顶但此刻有事的会话（等你答复 → 运行中 → 子代理运行中 → 输出结束未读）；两者都没有时整组不出现。
5. 让一个没置顶的会话跑起来 / 给它一个答复 / 让它输出结束后别打开 —— 它应出现在「关注」的活跃段；**点开它**之后它应仍留在最上面（状态点没了），直到你切到另一个会话才离开；答复它 / 它自己跑完同理（状态没了仍然留着，切走即走）。
6. 点组头折叠 / 展开；点某一行应切到那个会话（并定位到它所属的工作区高亮）；刷新页面后折叠状态应保持。
7. 鼠标停在一行上约 0.8 秒，行右侧应浮出一张卡片：会话标题 / 工作区名 / 工作区路径；**卡片不得盖住左侧任何一个会话标题**；移开鼠标即收起。
8. 鼠标停在某一行上，行右侧那组「标签 / 时间 / 常显钉」应整条换成**一颗图钉**（置顶行是实心钉、活动行是空心钉）：置顶行点它是取消置顶（那一行立刻从置顶段消失，若此刻还有状态就落到活跃段），只因状态进来的行点它是置顶（它挪进置顶段，此后状态消失也不走）；两种情况下原生工作区分组里的置顶块都应同步变化，主视图该是哪个会话还是哪个。

9. 把某一关注行拖到另一个位置（或右键它点上移 / 下移），行应即时停到新位置；刷新页面后这个顺序应保持；右键菜单底色应与原生右键菜单一致（半透明玻璃感、整体 80% 不透明）。
10. 右键关注里某一行 → 「定位」：侧边栏应切到该会话所属的工作区分组（折着就展开；工作区树模式下连折叠的祖先一起展开；行被行数水位线挡着就点该组「显示更多」越过），那一行滚入视野并短暂描一圈高亮；**主视图不变、会话不打开**。切到 rail / 搜索态再点定位应弹「无法定位到原工作区」。

## 未观测项

- **未观测**：装进 profile 重启 dsh 后，「关注」目录是否真的出现在会话树最上方、内容是否等于「全局置顶集合 ∪ 此刻有状态的会话」，且没有任何置顶也没有活口时整组不出现；量法：按上面「验收顺序」第 3–5 步，在新建对话里看侧边栏。
- **未观测**：在任意工作区的原生会话行上点"置顶 / 取消置顶"之后，**真实的** `workspaces.list` 是否按预期发出通知、聚合目录是否即时增删该行（假服务只证明了"回调一到就刷新"这条链）；量法：置顶一个会话，看聚合里立刻多一行；取消置顶，看它立刻消失。
- **未观测**：点聚合里的行时真实 `uiWorkspace.openSession` 是否切到那个会话并给它所属的工作区打上选中态（假服务只证明了回调收到 id）；量法：点三行不同工作区的会话，看主视图标题与原生选中态是否跟着变。
- **未观测**：切 rail（收起侧边栏）/ 在侧边栏搜索框里输入 / 切分组与扁平视图时，聚合目录是否整组消失且回来时复原；量法：逐个切换再看会话树。
- **未观测**：语言切到 en 之后组名是否变「Following」、行里的状态文案是否跟着变（词表与 dsh 的键名都取自源码，但「在真实 locale 服务下渲染」没验过）；量法：设置里换语言，看聚合里那一格。
- **未观测**：真实宿主接受 `pinSession` 之后，那个会话是否真的挪进置顶段、并从此不随状态消失（假宿主只证了「回调一到就重画」这条链）；量法：重启后让一个没置顶的会话跑一下，它出现在活跃段后点它右侧那颗图钉，看它是否留在置顶段、以及它原生工作区分组里是否也变成置顶。
- **未观测**：真实点开一个未读完成的会话之后，它是否如新规则**暂留**（而不是立刻消失），切到另一个会话后才离开；量法：等一个会话输出结束不要打开它（绿点），点它，看那一行是否仍在最上面（只是不再有绿点），再点另一个会话，看它是否随即离开。这一条同时依赖 `retainedBy.mainView` 的真实时序，假宿主只证了判据本身。同一处还有一条**未观测**：点开暂留后立刻改点别的行（连点两下）时，两次点击之间的真实通知时序是否让旧暂留当场作废；量法：快速连点一条绿点行与一条置顶行，看前者是否随即离开而不是赖到下次点行。
- **未观测**：刷新整个页面后折叠状态是否保持（`localStorage` 读路径已用假 `apply` 验过，"真刷新"没验过）；量法：收起 → F5 → 看它是不是还收着。
- **未观测**：装进 profile 之后，悬停真实置顶行是否真的出卡片、卡片里的工作区名与路径是否就是这个会话所在工作区的真值（假数据只证明了「给什么画什么」）；量法：悬停三行不同工作区的会话，把卡片里的名字 / 路径与左侧对应分组头、以及该分组头自己的悬停卡片逐一对上。
- **未观测**：真实窗口拖窄到「侧边栏 + 244」放不下时卡片的行为（收窄逻辑已在 320px 宽的隔离 iframe 里验到「收窄到 160 且 `left` 仍是行右 + 8」，但真窗口变窄时侧边栏自己也会收窄，两者叠加没量过）；量法：把窗口宽度调到约 600px 再悬停一行，看 `tip.left` 是否仍 ≥ 行右、路径是否换行。
- **未观测**：切语言之后组名与行内文案是不是当场换（`watch(locale)` 只在源码与契约用例里成立）；量法：设置里换成 English，不刷新，看组名是否当场变 `Following`。
- **未观测**：正文正在流式输出（页面持续滚动）时悬停一行，卡片是否稳稳跟着行走而不是闪掉；量法：让一个会话持续输出，同时把鼠标停在一行上观察 10 秒。
- **未观测**：会话被归档 / 被删除后是否从聚合里消失（`archivedSessionIds` 已用假数据验过，"删会话"那条路径没验过）；量法：归档一个置顶会话，再删一个置顶会话。
- **未观测**：点聚合行上那颗图钉之后，真实宿主的 `workspace/unpinSession` 是否接受、`pinnedSessionIds` 是否真的少一项、原生工作区分组里那颗图钉是否同步消失（假宿主只证明了「回调一到就删行」这条链）；量法：重启后点一下图钉，看聚合里那行是否消失、展开它所属的工作区分组看它是否还在置顶块里、再看那个分组里的行右侧图钉图标是否变回空心。
- **未观测**：真装配下状态的实时切换（`running` 转环 → 输出结束变绿点、等你答复变黄点）没在真实会话上跟过一轮；假数据只证了三种状态的画法与排序。量法：重启后让一个置顶会话跑起来再停下，盯聚合行首：跑着是转环、停下且没打开过是绿点、被提问时是黄点。
- **未观测**：真装配下「父会话停下、子代理还在跑」是否照样把聚合行画成转环并留在活跃段（`runningChildCount` 的逻辑已用假 `projectionsBySession` 在单元 / 执行层验过；真宿主里 `sessions.list.projectionsBySession` 在子代理起停时是否按预期发出通知、以及子代理状态从哪条源（`uiSession.sessionStatus` 还是 `byId.running`）先到达，没在真会话上跟过一轮）。量法：重启后让一个活动会话派一个耗时较长的子代理，父会话这一轮结束、子代理仍在跑时盯聚合行首：应仍是转环、行不消失；子代理跑完后按父会话自身状态落定（打开过则离开，否则绿点）。
- **未观测**：真机上「标记未读」的蓝点是否与原生侧栏那颗 dsm 蓝点**同时、同色、同位置**（假 DOM 只证了画法与并集逻辑）；量法：重启后手动标记一行未读，看本面板行首与原生行首是否各出现一颗同色蓝点。
- **未观测**：点右键「标记已读」时，优先点原生 `[data-dsm-dot]` 是否真的把 dsm 的那份存储与它自己的内存缓存一起清掉（真机上 dsm 的 React 重绘没跟过）；量法：先让 dsm 标一个未读，再在本面板右键标记已读，然后刷新，看原生那颗蓝点是否也没了、`dsm-manual-unread-v1` 是否已清空该 id。
- **未观测**：右键「重命名」经 `sessions.using` 是否被真实宿主接受、标题是否即时改（假宿主只证了回调链）；量法：重启后右键一行改名，看本面板与原生分组里的标题是否同时变。
- **未观测**：右键「复制 Session ID」在真实浏览器（非安全上下文 / 权限被拒）下的剪贴板行为与失败气泡；量法：点一次复制，粘贴到别处核对，再在权限被拒的窗口看是否弹「复制失败」。
- **未观测**：右键菜单在真机上的键盘操作（↑ / ↓ 循环、Esc 关闭、点外关闭）与多语言文案（八语言 markRead / markUnread）；量法：重启后换到 en，右键看文案与键盘导航。
- **未观测**：`prefers-reduced-motion` 下停转这一支只在样式表里，没在真实系统设置下看过。量法：Windows「设置 → 辅助功能 → 视觉效果 → 动画效果」关掉后刷新页面，看转环是否静止。
- **未观测**：触屏（没有 hover）那一支是否真的按预期常显 —— 源码里有 `@media (hover:none){…图钉常显、时间常隐}`，但只在样式表里，没在真机触屏上量过；量法：DevTools 设备模拟切到触摸模式（或真机平板）打开 3080，看聚合里每行右侧是否直接是图钉、点它能否取消置顶。
- **未观测**：真实 `uiSession.whenAccess` 的两个方向都没在真装配里量过 —— 非 owner peer 上按钮**不出现**（该拒的拒），以及被授权的 peer 上按钮**必须出现**（该给的给；假服务只证了回调进出这两条分支）；量法：两个浏览器窗口分别以 owner 与受限 peer 打开 3080，对着同一行看右侧有没有图钉、点了是否真的从置顶里掉出去。
- **未观测**：切分组模式 / 扁平视图时，`AnimatedRows` 是否还会把我们的组当成「离场行」克隆一份淡出（行键已从 `data-row-key` 挪到 `data-adg-key`，理论上不会再进它的位置表）；量法：连续切几次分组与扁平视图，看有没有第二个「关注」组短暂出现又消失。
- **未观测**：浅色主题下浮窗三层文字的实测对比度（代码现在用的是 `--dsw-alias-hovercard-label-*` 那一族，逐档取值由评审脚本算出 13.94 / 9.25 / 6.53；本机当前是深色主题，浅色下的实际观感没看过）；量法：设置里切浅色主题后悬停一行，取 `getComputedStyle` 的 `color` 与卡片背景色算 WCAG，并肉眼确认三行都读得出。
- **未观测**：`MutationObserver` 挂在 `body` 子树 + 每帧全量读的开销（流式输出时 DOM 每秒变几十次）；量法：一个会话持续输出时录 10 秒 Performance，看 `refresh` 与回调的占用；若明显，先收到的优化是把观察范围收窄到会话树所在的容器。
- **未观测**：为「关注」组新加的**整组外框**（`1px solid --dsw-alias-border-l2`、16px 圆角、4px 内边距、`box-sizing:border-box`）在**真实侧边栏**里的观感、对比度与几何（组内容因此比原生分组右移约 5px）都没在真机量过 —— 目前证据只到「离线复刻」：用 client.js 里真实的 `STYLE` + 深色/浅色两套真实主题令牌，在无头 Chrome 里分别渲染，确认边框淡而可见、16 圆角与 12 行圆角同心、悬停/选中底色不溢出圆角、折叠态成一张只含组头的卡片（离线渲染不是真侧边栏，不能当实测）。量法：装进 profile 重启后，用 DevTools 取 `.adg-ps-group` 的 `getComputedStyle`（`border-top-width/color`、`border-radius`、`padding`）与 `getBoundingClientRect`（组头标题 `x` 应 ≈ 原生组头 + 5px），并在深/浅两套主题下肉眼确认边框「淡而可见、不抢内容」。
- **未观测**：真机上拖动排序的手感与落点（HTML5 拖拽在不同 WebView / 触屏上的 ghost 与 auto-scroll 行为），以及拖完顺序是否真的重画成同一序；量法：重启后在侧边栏把一行从中间拖到最上 / 最下，看松手后行是否停在拖到的位置、刷新页面后仍在（`adg.following.order` 已写）。
- **未观测**：右键「上移 / 下移」在真机上把顺序写进 `adg.following.order` 并即时重排；首行「上移」、末行「下移」的 `aria-disabled` 置灰在真机上的视觉与键盘行为；量法：重启后对中间一行右键上移，看它上移一格；对首行右键看「上移」是否灰。
- **未观测**：新菜单材质（`--dsw-menu-surface-fill` 半透明 + `--dsw-menu-backdrop-filter` 背景模糊 + `--dsw-elevation-panel` 投影 + `opacity:.8`）在真实深 / 浅主题下与原生右键菜单并排时是否观感一致、文字对比度是否够；量法：把本面板右键菜单与原生行右键菜单并排截图，取 `getComputedStyle` 的 `background-color` / `backdrop-filter` / `opacity` 与原生菜单比对，并肉眼确认文字读得清。
- **未观测**：右键「定位」在**真实侧边栏**里三种分组模式（工作区 / 工作区树 / 扁平）下的表现 —— 展开所属分组、工作区树模式下逐层展开折叠祖先、行被行数水位线挡着时点「显示更多」越过、`scrollIntoView` 是否滚到正确位置、`data-adg-reveal` 高亮观感，以及 rail 收起 / 搜索态下是否如约弹「无法定位到原工作区」；量法：重启后在三种分组模式下各对一个跨工作区 / 本工作区的关注行右键「定位」，看侧边栏是否停在那一行并高亮、主视图是否没变；再把侧边栏收成 rail、在搜索框输入后再点定位，看是否弹 toast。
