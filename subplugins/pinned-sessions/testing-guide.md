---
title: pinned-sessions 模块测试指南
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-08
---

# testing-guide.md — pinned-sessions（用例与未观测项）

## 机检怎么跑

```sh
cd subplugins/pinned-sessions && node --test test                        # 19 个用例
cd subplugins/pinned-sessions && node --test --test-isolation=none test  # dsh 沙箱里必须加这个 flag
```

两个测试文件都靠 `test/load-client.mjs` 载入 `client.js`：摆一个假 `window.__ModuleLoader__` 把 `{ id, factory }` 接住，再跑 `factory()` 拿导出。结果缓存在 `globalThis` 上 —— 沙箱里加 `--test-isolation=none` 时两个文件共用一个进程，而 ES 模块只求值一次，不缓存第二个文件会拿到空数组。

## 用例总表：聚合规则与相对时间（`test/members.test.mjs`）

| 用例 | 判据 |
|---|---|
| 顺序 | 输出顺序 === `pinnedSessionIds` 顺序（最近置顶在最上面） |
| 只收置顶 | 不在 `pinnedSessionIds` 里的会话一个都不出现 |
| 剔除四种 | 已归档 / `blank` / `origin==='subagent'` / 摘要缺失 / 重复 id 都不出现 |
| 标题链 | `displayTitle` → `title` → `id`（空串按没有算） |
| 坏输入 | `undefined` / 缺字段 → 空数组，不抛错 |
| 工作区归属 | 行的 `workspace` = 该会话所属工作区的 `{title, path}`；不在任何工作区的会话是 `null`；顺序仍只由 `pinnedSessionIds` 决定 |
| 坏工作区条目 | `items` 为 `undefined` / 空 / 含 `null` / 缺 `sessionIds` / `sessionIds` 不是数组 → 一律当没有，`workspace=null`，不抛错 |
| 双认领 | 同一个会话同时在两个工作区的 `sessionIds` 里 → 用第一个（与 dsh `owningGroupKey` 的「先找到就算」一致） |
| 时间刻度 | 59s→刚刚、60s→1分钟、3599s→59分钟、1h→1小时、23h59m→23小时、1d→1天、29d→29天、30d→1个月、364d→12个月、365d→1年（与 dsh 自己的刻度同值） |
| 时钟回拨 | 时间戳在未来 → 刚刚（不给负数） |

## 用例总表：形状与来源契约（`test/contract.test.mjs`）

| 用例 | 判据 |
|---|---|
| 工厂 id 与导出面 | `id` / `export const name` 都是 `adg-pinned-sessions`；导出 `apply` / `mount` / `pinnedMembers` / `relativeTime`；`inject` 恰为那六个服务 |
| 宿主半边 | 只有 `export const name` 与空 `apply()`；没有 `registerTool` / `tools.register` / `inject = [` |
| 三个名字一致 | `package.json.name` = patch 的 `id` = patch 的 `name` = 工厂 `id` |
| 包形状 | `type: module`、`main: ./index.mjs`、`exports['./client']`、`dsh.bundle.patch`、`dsh.client = {platform:'web', immediately:true, inject:[]}`、`files` 里含前后两半 |
| 只靠公开契约 | 源码里没有盘符路径、没有 `require(`、没有 `[class*=`、没有 `!important`；且确实用 `[data-sidebar-list-area]` / `[data-row-key^="workspace:"]` / `[role="tree"]` 定位 |
| 颜色只走变量 | 样式里没有 `#rrggbb` 常量色；用了 `--dsw-alias-interactive-bg-hover` / `--dsw-radius-md` / `--dsw-alias-hovercard-bg` |
| 只碰自己的节点 | `data-adg-pinned-group` / `data-adg-pinned-row` / `data-adg-pinned-tip` 都在；类名一律 `adg-ps-` 前缀 |
| 不注册槽 | 源码里没有 `ctx.slots` |
| 悬停浮窗 | `.adg-ps-tip` 是 `position:fixed` + `pointer-events:none` + `z-index:100`；挂在 `document.body` 上；左边缘取 `rect.right + TIP_GAP`；放不下时 `Math.min(244, room)` 收窄；出场只 `opacity` 淡入 100ms；源码里**没有** `setAttribute('title'`；`dispose` 里摘掉浮窗 |

## 已在真机 DOM 上验证（2026-12-08，页面 `http://127.0.0.1:3080`，深色主题）

做法：在浏览器里用 `new Function(源码)` 触发 `window.__ModuleLoader__.load`，取出 `factory()` 的导出，然后**用假数据**调 `mount({doc, read, openSession, onToggle})` —— 完全不碰 cordis，也不碰真实置顶集合，只验"这一层呈现"在真机样式下成立。验完 `dispose()`，页面零残留。

| 项 | 读数 | 对照 |
|---|---|---|
| 位置 | `tree.firstElementChild === section` | 在最上方 |
| 头部文字 | 「已置顶」 | — |
| 行数 / 标题 | 3 行，标题与传入一致 | — |
| 头部几何 | `left 8 / w 264 / h 32 / radius 12px / padding-left 9px / border-left 3px / gap 6px / 14px / rgb(249,250,251)` | 原生分组头**逐项相同** |
| 标题对齐 | 组头标题 `x=42`、行标题 `x=42`、原生组头 `x=42` | 同一条竖线 |
| 选中底色 | 选中行 `rgba(255,255,255,0.08)` | 深色主题下 `--dsw-alias-interactive-bg-hover` 的计算值 |
| hover 头部 | folder `display:none` / chevron `display:flex` / 箭头 `matrix(0,1,-1,0,0,0)`（90°）/ 背景 = hover 色 | 与原生分组头行为一致（真指针移入，非合成事件） |
| 点击头部 | `aria-expanded` 变 `false`、行数 0；再点恢复 `true` / 3 行 | — |
| 收起后箭头 | `transform: none`（回正） | 150ms 过渡结束后 |
| Enter 键 | `aria-expanded` 取反 | 同点击 |
| 点行 | `openSession` 回调收到该行 id | — |
| 点击是否波及 dsh | 点头部 / 点行前后，主视图会话标题不变 | 冒泡被截住，dsh 没被误触 |
| dispose | 组 0 / 行 0 / `style[data-plugin]` 0，`role=tree` 的第一个子节点回到原生 `workspace:<uuid>` | 零残留 |
| 图标 sprite | `dsw-icon-pin-fill-regular` 与 `dsw-icon-triangle-right-fill-regular` 都在页面上；`<svg>` 实测 16×16 | — |

**这段证明的是 `mount` 那一层**：结构、几何、折叠、hover、点击回调、卸载回收。它**不**证明 `apply` 那一层（服务订阅、真实置顶集合、真实会话状态），也不证明插件真的被 profile 装上 —— 那要重启 dsh 之后才看得到。

## 已在真机 DOM 上验证（apply 层：假服务驱动真 `apply`）

同一页面、同一取巧方式，但这次调的是 `client.apply(ctx)`，`ctx` 是一个**假 cordis**：`get(name)` 返回五个假服务（`workspaces.list` / `sessions.list` / `uiSession.sessionStatus` / `layout.panelInfo` / `uiWorkspace.openSession`，前四个是 `{getSnapshot, subscribe}` 的假 observable），`locale.bind` 返回一份 zh 字典，`effect(cb)` 直接执行 cb 并把返回的清理函数存起来。三条假会话：a 运行中、b 待审批且是主视图会话、c 空闲（34 分钟前）。

| 项 | 读数 |
|---|---|
| 初次渲染 | 组名「已置顶」；3 行；标题取 `displayTitle`；右侧文案依次 `进行中` / `待审批` / `34分钟`；主视图那行 `aria-selected=true`；是本组树的首个子节点 |
| 订阅 | `workspaces.list` / `sessions.list` / `uiSession.sessionStatus` / `layout.panelInfo` 各注册了 1 个回调 |
| 取消置顶（置顶集合 3→2） | 推一次 `workspaces.list` 的回调后立刻变 2 行，顺序跟着 `pinnedSessionIds` |
| 归档 | 再推一次，被归档那行消失（剩 1 行） |
| 面板打开（`panelInfo.activePanelId` 非 null） | 选中态变 `false`（与原生"面板打开时侧边栏不点亮"一致） |
| 折叠 | 点组头：行数 0、`aria-expanded=false`、`localStorage['adg.pinnedSessions.collapsed']='1'`；再点：行回来、该键被移除 |
| 折叠状态恢复 | 先写 `'1'` 再重新 `apply`：一开始就是收起态（行 0、`aria-expanded=false`） |
| 卸载 | 跑 `effect` 存下的清理函数：组 0 / 行 0 / `style[data-plugin]` 0 |

**仍未观测的是"真装配"那一层**：真实的 `workspaces` / `sessions` / `uiSession` / `layout` 服务在这里被替身顶掉了，所以"服务什么时候通知、通知几次"没被验证；真实 `uiWorkspace.openSession` 也只验到"回调收到了 id"。这两件要装进 profile 才看得到。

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
| 延迟 | `mouseenter` 后 40ms 还没出现，160ms 后出现 | 原生也有 `--dsh-hover-preview-fade: 100ms` |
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
| 行上的数据 | `data-adg-workspace` / `data-adg-path` 与传入一致；未分组那行没有 `data-adg-path`；`aria-label` = 「标题 · 工作区 · 状态」；**没有** `title` 属性 | 原生行没有这一层（卡片由 React 生成） |
| dispose | 组 0 / 行 0 / 浮窗 0 / `style[data-plugin]` 0 | — |

**这段证明的是 `mount` 层的浮窗**：内容、几何、位置契约、延迟与收起、重建不闪、切行、窄容器收窄、卸载回收。它**不**证明「装进 profile 之后，悬停真实置顶行会出一张写着真实工作区名的卡片」—— 那要重启 dsh 之后才看得到（见「未观测项」）。

「重建不闪 / 重建时指针在另一行 / 键盘优先 / 切行 / 窄容器 / 滚动跟随 / 滚出视口 / 点行不弹卡 / 键盘弹卡」这几行是在页面里**内嵌一个隔离 iframe**（把 `body` 上那批主题变量原样搬进去）驱动同一份 `client.js` 得到的：已安装的那份插件也在跑，两个实例会互抢树首、DOM 每秒重建好几次，量不出稳定的延迟与接回行为（那条 `<style>` 已按引用计数回收、不再互删，但抢首位这件事照旧）。iframe 里的坐标与事件语义与真页一致（`elementFromPoint` / `getBoundingClientRect` / `mouseenter` 都按 iframe 自己的视口算）。
## 装插件后的验收顺序

1. `cd subplugins/pinned-sessions && node --test --test-isolation=none test` 全绿。
2. 跑一次安装脚本（它会把本模块拷成 `<DSH_HOME>/plugins/adg-pinned-sessions/`，并逐 profile `dsh plugin add`），确认输出里 `pinned-sessions` 与每个 profile 的三格断言都是"三格齐"。
3. 重启 dsh，新建对话。
4. 侧边栏会话树最上方应出现「已置顶」，里面是全局所有工作区里被置顶的会话，顺序为最近置顶在前。
5. 点组头折叠 / 展开；点某一行应切到那个会话（并定位到它所属的工作区高亮）；刷新页面后折叠状态应保持。
6. 鼠标停在一行上约 0.2 秒，行右侧应浮出一张卡片：会话标题 / 工作区名 / 工作区路径；**卡片不得盖住左侧任何一个会话标题**；移开鼠标即收起。

## 未观测项

- **未观测**：装进 profile 重启 dsh 后，「已置顶」目录是否真的出现在会话树最上方、内容是否等于全局置顶集合；量法：按上面「验收顺序」第 3–4 步，在新建对话里看侧边栏。
- **未观测**：在任意工作区的原生会话行上点"置顶 / 取消置顶"之后，**真实的** `workspaces.list` 是否按预期发出通知、聚合目录是否即时增删该行（假服务只证明了"回调一到就刷新"这条链）；量法：置顶一个会话，看聚合里立刻多一行；取消置顶，看它立刻消失。
- **未观测**：点聚合里的行时真实 `uiWorkspace.openSession` 是否切到那个会话并给它所属的工作区打上选中态（假服务只证明了回调收到 id）；量法：点三行不同工作区的会话，看主视图标题与原生选中态是否跟着变。
- **未观测**：切 rail（收起侧边栏）/ 在侧边栏搜索框里输入 / 切分组与扁平视图时，聚合目录是否整组消失且回来时复原；量法：逐个切换再看会话树。
- **未观测**：语言切到 en 之后组名是否变「Pinned」、状态文案是否跟着变（键名是从 dsh 的 locale 源里取的，但"在真实 locale 服务下渲染"没验过）；量法：设置里换语言，看聚合里那一格。
- **未观测**：刷新整个页面后折叠状态是否保持（`localStorage` 读路径已用假 `apply` 验过，"真刷新"没验过）；量法：收起 → F5 → 看它是不是还收着。
- **未观测**：装进 profile 之后，悬停真实置顶行是否真的出卡片、卡片里的工作区名与路径是否就是这个会话所在工作区的真值（假数据只证明了「给什么画什么」）；量法：悬停三行不同工作区的会话，把卡片里的名字 / 路径与左侧对应分组头、以及该分组头自己的悬停卡片逐一对上。
- **未观测**：真实窗口拖窄到「侧边栏 + 244」放不下时卡片的行为（收窄逻辑已在 320px 宽的隔离 iframe 里验到「收窄到 160 且 `left` 仍是行右 + 8」，但真窗口变窄时侧边栏自己也会收窄，两者叠加没量过）；量法：把窗口宽度调到约 600px 再悬停一行，看 `tip.left` 是否仍 ≥ 行右、路径是否换行。
- **未观测**：切语言之后组名与行内文案是不是当场换（`watch(locale)` 只在源码与契约用例里成立）；量法：设置里换成 English，不刷新，看组名是否当场变 `Pinned`。
- **未观测**：正文正在流式输出（页面持续滚动）时悬停一行，卡片是否稳稳跟着行走而不是闪掉；量法：让一个会话持续输出，同时把鼠标停在一行上观察 10 秒。
- **未观测**：会话被归档 / 被删除后是否从聚合里消失（`archivedSessionIds` 已用假数据验过，"删会话"那条路径没验过）；量法：归档一个已置顶会话，再删一个已置顶会话。