# AGENTS.md — pinned-sessions（`adg-pinned-sessions` 侧边栏「关注」目录插件）

本模块 = 一个 dsh 插件包 **`adg-pinned-sessions`**，两半各干一件事：

- **浏览器半边**（`client.js`）：在侧边栏**会话树的最上方**插一个**「关注」目录**，里面是两批会话的并集 —— **所有工作区**里被**置顶**的，加上没置顶但**此刻有事**的（正在跑 / 子代理在跑 / 等你答复 / 输出结束了你还没看 / 空白会话里有未发送的草稿）。带草稿的空白会话即使置顶也留在置顶段；无草稿的空白会话照旧不进。组头像工作区分组一样**可折叠**（折叠状态记在浏览器本地），行点一下就打开那个会话，**不能删除**；点开后它会**暂留**在最上面，直到你切到别的会话（置顶的那批一直留着）。行首 16px 槽只画**一颗**图标，优先级是待处理黄点 > 运行中转环 > 子代理运行中转环 > 未读完成绿点 > **草稿铅笔**（14px 自绘内联 SVG，tertiary 主题色） > 手动标记未读蓝点 > 留空；手动未读不再压过真实状态或草稿。空白会话带草稿时行标题临时显示折叠后的草稿全文（仅引用则显示「新-工作区名 / 新-未分组」），只改呈现、不改宿主标题，tooltip 与读屏标题封顶前 80 个 Unicode 码点 + 「…」，行上不写工作区，**悬停给一张浮窗**告诉你它属于哪个工作区（工作区名 + 路径）；同一时刻行右侧露出**一颗与原生行同款的图钉：置顶行上是取消置顶，只因状态进来的行上是置顶**（钉住就不再随状态消失）。行可**拖动排序**（顺序只记本地）；**行上右键**弹一张自建菜单：标记已读 / 标记未读、上移、下移、定位、重命名、复制 Session ID。除此之外只读：不新增路由、不落盘文件；草稿只从宿主的 `localStorage["dsh.conversation.<id>"]` 的 `JSON.draft` 只读（旧字符串或 `{text, quotes}` 快照；文本 trim 非空或 quotes 非空数组才算，空白文本 / 仅附件不算；绝不写 / 清该键），本地只写三个界面偏好键（折叠、手动未读、顺序），取消未读时可能回删 dsm 的那份键，重命名走宿主 `sessions.using`。
- **宿主半边**（`index.mjs`）：**空的**。置顶集合本来就在宿主的工作区注册表里（`workspaces.list` 的 `pinnedSessionIds`）、状态本来就在 `uiSession` 里，客户端直接读，所以这里不需要路由、不需要 sidecar。

**不注册任何工具。** 设计与不变量见 [design.md](design.md)，验证与真机读数见 [testing-guide.md](testing-guide.md)。

**为什么本模块有独立文档**（三样信号都在）：有独立命令（`cd subplugins/pinned-sessions && node --test test`）；有模块特有红线（只准靠公开 DOM 契约、写入口只有置顶那一对加上重命名 / 标记未读这两条宿主既有入口、不注册工具）；有跨模块路由（`install.ps1` 部署它）。

## 名字表（不同名也不同物，别串）

| 名字 | 值 | 用在哪 |
|---|---|---|
| 包名 | `adg-pinned-sessions` | profile 的 `dependencies` 与 `dsh.profile.bundles`、`cordis.patch.yml` 的 `name:`、`package.json` 的 `name`（**显示名叫「关注」，标识沿用旧名** —— 改标识要每个 profile 先卸后装，装漏一步就是两套插件抢树首） |
| 行 id（= 插件模块的 `export const name` = 浏览器工厂 id） | `adg-pinned-sessions` | `cordis.patch.yml` 的 `id:`；`client.js` 的 `__ModuleLoader__.load({ id })` |
| 组的行键 | `workspace:adg-following` | `client.js` 的 `GROUP_ROW_KEY`；写在 `data-adg-key` 上（不写 `data-row-key`，见 R11），保留的假 id，不与真工作区撞名 |
| 折叠状态的本地键 | `adg.following.collapsed` | `client.js` 的 `COLLAPSED_KEY`；`'1'` = 收起，没有该键 = 展开（旧键 `adg.pinnedSessions.collapsed` 不迁移） |
| 顺序的本地键 | `adg.following.order` | `client.js` 的 `ORDER_KEY`；一串原始会话 id（与 `row.id` 同形）；拖动排序 / 上移下移写这一键，空 / 缺省 = 默认顺序（置顶段 + 活跃段） |
| 草稿来源的宿主键（只读） | `dsh.conversation.<sessionId>` | `client.js` 的 `DRAFT_KEY_PREFIX`；`readDrafts` 只读记录的 `JSON.draft`（旧字符串或 `{text, quotes}` 快照），插件从不写 / 清 / 改它；`storage` 事件见该前缀刷新 |
| DOM 标记 | `data-adg-follow-group` / `data-adg-follow-row` / `data-adg-follow-tip` / `data-adg-follow-menu`（右键菜单）/ `data-adg-follow-toast`（复制气泡）/ `data-adg-follow-modal`（重命名弹窗）/ 实例记号 `data-adg-follow-owner` / 行键 `data-adg-key` / 失败态 `data-adg-pin-failed` / 定位高亮 `data-adg-reveal`（加在宿主行上、1.3s 后摘）/ 类前缀 `adg-ps-` | `client.js`；也是卸载时回收的判据 |
| 工具名 | **无**（不注册工具） | 不进 preset 的任何 `allow`，也不进 `delegate` 的 `tools` |

## 命令

下列命令的 cwd 都是仓库的 `subplugins/pinned-sessions/` 目录：

```sh
node --test test                        # 92 个用例：纯规则 + 文本契约 + 真跑 apply 的执行层用例（含拖动排序 / 上移下移 / 点行打开与点开暂留 / 定位含展开分组·越水位线·展开祖先 / 草稿只读解析与实时来去 / 空白草稿标题与 80 码点短标题 / 行首单图标优先级）
node --test --test-isolation=none test  # dsh 沙箱（workspace-write）里必须加这个 flag
```

零第三方依赖：只用 Node 内建能力；`client.js` 不 `require` 任何模块。没有构建步骤，`main` 直接指 `./index.mjs`。

## 红线

每条一行结论 + 就地理由 + 载体（`[机检]` 给命令与期望判据，`[评]` 给评审判据）。**违反即返工。**

- **R1 不注册任何工具，也不把本插件行写进 `preset/agent.cordis.yml`。** 理由：它只是界面增强，不是能力面；写进 preset 会在子代理 scope 重复挂载，同层重名直接拖垮整个 profile 的插件加载。载体：[机检] `test/contract.test.mjs` 的「宿主半边：只有一行空 apply，不注册任何工具」+ 仓库根 `node tools/check-preset.mjs`（里面没有它就是对的）。
- **R2 只准用公开 DOM 契约定位：`[data-sidebar-list-area]` / `[data-row-key]` / `[role="tree"]` 与主题变量（`data-row-key` 只用来**找原生行**，自己的节点用 `data-adg-key` —— 见 R11）；禁止按类名（构建期哈希，如 `YDXeBa_sessionRow`）或 `[class*=]` 选元素。** 理由：类名每版都会变，属性名不会；本插件只是往会话树里插自己的节点，不读 dsh 的布局。载体：[机检] 「只靠公开 DOM 契约：不写盘符路径、不 require、不按类名哈希、不用 !important」。
- **R3 颜色只走主题变量、尺寸只走 `--dsh-sidebar-*` / `--dsw-radius-*`，一个常量色值都不许有。** 理由：深/浅/自定义主题要一起变；写死色值在换主题时就是一块脏斑。载体：[机检] 「颜色只走主题变量，样式里没有常量色值」+ [testing-guide.md](testing-guide.md) 的真机几何读数（与原生行逐项相同）。
- **R4 图钉的写入口只有一对 `pinSession` / `unpinSession`（本插件全部写操作见 R12），各自只有一处；判据必须与原生行走**同一个入口**`uiSession.whenAccess(sessionId, action, cb)` 且**照原生分方向问**（已置顶问 `workspace/unpinSession`、未置顶问 `workspace/pinSession`）—— 资源是 session，不是 workspace（自己去 `remoteAccess.source('workspace', …)` 永远 false，拿不到 `whenAccess` 才按本机放开）。不提供删除、不落盘、不新增路由。** 理由：聚合把会话从各自的工作区里搬了出来，「取消置顶」和「钉住」就得在这里能做，否则要留住一个刚跑完的会话得回原生分组找它；权限说不行时按钮**根本不建**，不造点不动的死按钮；`whenAccess` 只有在报「没有 remoteAccess 服务」时才按本机放开，其它异常一律按不行处理。被宿主拒掉时那一行要出现可见的失败态（`data-adg-pin-failed`，1.2 秒），不许只留一条 console。删除之所以不做：「不能删除」是本模块的要求本身 —— 它不是真工作区。载体：[机检] `test/contract.test.mjs` 的「图钉：悬停才露出，置顶行上是取消置顶、只因状态进来的行上是置顶」+ [评] 读 `client.js` 的 `pin`（两个方法各一处）与 `apply` 的 `trackPin`。
- **R5 折叠状态只进 `localStorage`，不写 `adg-settings.json`、不 import 其它插件；自有文案（组名、草稿 `draft`、新会话前缀 `newPrefix` 等）只注册在自己那个 locale 命名空间里（`register('adg-pinned-sessions', DICT)`，DICT 覆盖八语言、重复注册要兜底），别去改 dsh 的 `workspace` 词表。** 理由：这是每个用户的界面偏好与私有文案，不是项目配置；跨插件耦合会让键名漂移。载体：[机检] `test/contract.test.mjs` 的「关注：组名走自己的词表…」（源码里没有 `fetch` / 别的包名）+ 读 `client.js` 的 `readCollapsed` / `writeCollapsed`。
- **R6 承载动作的那几个键必须 `stopPropagation()`：`click` / `contextmenu` 一律截，`keydown` 只截 Enter / Space（行上真正做事的两个键）。其余键照常冒泡；行上的 `contextmenu` 截下后打开**自建菜单**（`role=menu`、`data-adg-follow-menu`），组头的 `contextmenu` 只截默认、不弹菜单（组没有菜单项）。** 理由：注入的节点没有 React fiber，事件冒泡到 React 的根代理后会被归到**最近的祖先 fiber**（工作区分组 / 树根）上，可能触发它自己的处理；但把 `keydown` 全截会把 Ctrl+K 这类全局快捷键在行获得焦点时掐死。行上的处理器靠 `event.target !== element` 放行按钮上的键，所以**按钮自己不许再挂 `keydown`**。载体：[机检] `test/contract.test.mjs` 的「按钮不自己截 keydown」+ [评] 读 `client.js` 的 `buildRow` / `buildSection`。
- **R7 卸载必须回收：断开观察器 / 定时器 / `scroll` 与 `resize` 监听、移除 `storage` 监听、摘掉自己的浮窗节点、删掉自己插的 `<style>`（删之前按 DOM 判据：树上还有 `[data-adg-follow-group]` 或 `[data-adg-follow-tip]` 就说明别的模块副本还在用），并且**只回收自己那一份**（每个 mount 实例在组上写 `data-adg-follow-owner`，卸载只清带自己记号的节点；记号必须**全局唯一** —— 两份模块副本各有自己的自增计数器，撞号就等于把幸存者的组一起摘掉）。** 理由：不回收会在宿主 DOM 上留孤儿节点与孤儿样式；而**多收**同样是缺陷 —— 页面上同时活着两个模块副本（HMR / 重装 / 探针）时，先卸载的那个会把幸存者的组和共享样式一起带走，幸存者当场变回无样式方块（`refresh` 每轮会把自己的 `<style>` 补回来，所以样式只是闪一下，组丢了就真的丢了）。载体：[机检] `test/runtime.test.mjs` 的「两份模块副本并存时…」与「…下一轮 refresh 会补回来」+ [评] 读 `client.js` 的 `dispose()`。
- **R8 不写死本机绝对路径。** 理由：源码出现盘符路径就换了机器跑不了（落点由安装脚本按环境变量解析）。载体：[机检] 「不写盘符路径」用例。
- **R9 悬停浮窗只准往行的右边长：左边缘 = 行的右边缘 + 8，右边不够就收窄换行，绝不往左翻；且必须 `position:fixed` 挂在 `document.body` 上、`pointer-events:none`、不用原生 `title` 属性。** 理由：往左翻就会盖住侧边栏里的会话标题（用户点名要求不许挡）；放进会话树会被侧边栏的滚动容器裁掉；原生 `title` 与本浮窗同时存在会叠出两个提示。文字只准用 `--dsw-alias-hovercard-label-*` 那一族：卡片底色两种主题都是深色，而正文标签族在浅色主题里近黑（对比度 1.4:1，整句话读不出来）。载体：[机检] `test/contract.test.mjs` 的「浮窗文字只用悬停卡片那一族令牌」+「悬停浮窗：挂在 body 上、只往行的右边长、不抢指针事件、不用原生 title」+ [testing-guide.md](testing-guide.md) 的浮窗真机读数（`left 280 = 行右 272 + 8`）。
- **R10 一个会话最多出现一行，且只在「在 `pinnedSessionIds` 里」或「状态不是 idle（在跑 / 子代理在跑 / 待处理 / 未读完成）」或「只有未发送草稿」时出现（点开暂留另有临时例外）；「子代理在跑」由 `runningChildCount` 按原生 `runningChildCount` 同源从 `sessions.list.projectionsBySession` 现算；剔除规则照抄原生（归档 / 无草稿的 `blank` / `origin==='subagent'` / 摘要缺失），但空白会话带草稿是确认过的例外：`followMembers(list, snapshot, statuses, retainedId, drafts = new Map())` 只把草稿 Map 的 presence 当准入票，空白带草稿可进（置顶则留置顶段，非置顶按草稿档），空白无草稿即便置顶或在跑也剔除；归档 / 子代理仍优先剔除。草稿只读自 `localStorage["dsh.conversation.<id>"]` 的 `JSON.draft`（旧字符串或 `{text, quotes}` 快照），手输文本 trim 非空或 quotes 非空数组才算，仅附件 / 纯空白不算，绝不写清该键。活跃段只在 `sessions.list.ids` 里挑（`byId` 里还有只作保留用的行，原生不画它们），唯一的例外是归档 —— 原生按 `archivedFilter` 三档显示，而那个状态在侧边栏的组件内 store 里、插件读不到，所以**归档一律不进关注**（有意不同，写在 design 的「成员规则」里）。活跃段档位仍是待处理 0 > 运行中 1 > 子代理运行中 2 > 未读完成 3，之后是只有草稿 4（`DRAFT_RANK=4`），最后是点开暂留 5（`RETAINED_RANK=5`），同档 updatedAt 倒序、id 升序；置顶段顺序不变。手动未读不参与成员资格与排序。另有一处**点开暂留**：刚被点开、仍是主视图里那个会话的行也出现（`retained`，切走即收，见 design 的「成员规则」里那段「点开暂留」）。待处理只认 `approval` / `plan-review` / `question` 三种 kind（开放字符串的白名单）。无状态表时 running 仍按摘要自身 running 回落（原生同链），但不凭空补待处理 / 未读完成。** 理由：关注里出现的行必须与各自工作区分组里出现的行一一对应，多一行、少一行都会让用户以为会话丢了；拿不到状态时凭空补一个「已完成」是编造。载体：[机检] `test/members.test.mjs` 的「关注成员：」全组用例（含「无状态表只剩置顶」「只有草稿的行排在未读完成之后」「空白占位有草稿才准入」）+ `test/runtime.test.mjs` 的草稿只读解析与清空 / 首条消息流转用例。

- **R11 自己的节点不写 `data-row-key`，行键只写在 `data-adg-key` 上。** 理由：dsh 的 `AnimatedRows.readPositions()` 用 `querySelectorAll('[data-row-key]')` 建 FLIP 位置表，凡不在它这次渲染集合里的键都会被 `cloneNode(true)` 成「离场覆盖层」淡出；我们的组永远不在那个集合里（`session:<id>` 还会与原生行同键相撞）。载体：[机检] `test/contract.test.mjs` 的「自己的行键不叫 data-row-key」。

- **R12 行右键菜单只做六件事，各走一条既有入口，成不成功都回给用户：标记已读 / 未读（本地 `adg.following.unread` ∪ 镜像读取 `dsh-sessions-manager` 的 `dsm-manual-unread-v1`——显示只读、取消未读点不到原生点时回删它；`row.unread` 布尔只驱动菜单已读 / 未读与读屏补充，不再抢占行首高于它的指示，蓝点只是没有真实状态或草稿时的最低档可见指示）、上移 / 下移（改本地顺序键 `adg.following.order`，边界行用 `aria-disabled` 置灰、点了不动）、定位（只读：按 `revealGroupPath` 逐层展开会话所属分组、必要时点该组的「显示更多」，再滚到那一行并 1.3s 高亮；不打开会话、不写宿主，见 `client.js` 的 `locateSession` / `revealGroupPath`）、重命名（宿主 `sessions.using(id,{source:'workspaceOperation'},ref=>ref.binding.session.rename(title))`，退回 `sessions.rename`）、复制 Session ID（`navigator.clipboard.writeText`）。不提供删除 / 批量已读 / 跨工作区移动；不做乐观更新（成败由存储 / 宿主 / 剪贴板回报，失败在行上、弹窗或气泡里可见，不许只剩 console）。对 dsm 的 `[data-dsm-dot]` 与 `[data-row-key="session:…"]` 是**受 try/catch 保护的可选互操作**（用的是 R2 允许的公开属性），dsm 不在或结构对不上就退回删存储，绝不影响面板自身。** 理由：注入行没有 React fiber，原生 portal 菜单挂不上，只能自建 `role=menu` 浮层；这些事都是用户在原生行上做惯了的，聚合视图里做不了就得回去找。载体：[机检] `test/runtime.test.mjs` 的「dsm 未读 → 蓝点 / 标记已读 / 标记未读 / 上移 / 置灰」执行层用例 + [评] 读 `client.js` 的 `openContextMenu` / `menuItem` / `setUnread` / `clearDsmUnread` / `renameSession` / `copySessionId` / `reorderVisible` / `locateSession` / `revealGroupPath`。

- **R13 拖动排序只改本地顺序，不碰宿主、不改会话去留；键盘用户有一条不依赖拖拽的路（右键上移 / 下移）。** 顺序键 `adg.following.order`（一串原始会话 id）是纯界面偏好；`applyOrder` 在默认顺序（置顶段 + 活跃段）之上叠一层**稀疏**重排：列入的行按列入次序排，未列入的行锚定到默认前驱之后（无则最前），所以新置顶 / 新起状态的会话仍落在默认位置附近、不被甩到最末。拖动走 HTML5 拖拽（`dragstart` → `dragover` 实时搬 DOM → `dragend` 落本地），行 `draggable="true"`、图钉按钮 `draggable="false"`。**理由：** 用户要把最关心的会话钉在自己顺手的位置；把顺序做成纯本地偏好，就不必为它新增设置项、路由或任何宿主写操作，也不改变「行的去留由置顶 + 真实状态 + 草稿决定」这条不变量。载体：[机检] `test/members.test.mjs` 的 `applyOrder` 三例 + `test/runtime.test.mjs` 的上移 / 拖动 / 置灰三例 + `test/contract.test.mjs` 的「拖动排序…」+ [评] 读 `client.js` 的 `applyOrder` / `readOrder` / `writeOrder` / `reorderVisible` 与行上的 drag 监听。

## 跨模块路由

| 你要做什么 | 先读 | 再读 |
|---|---|---|
| 改「谁进关注」（排序、两段划分、剔除规则、标题取值、点开暂留） | `client.js` 的 `followMembers`（第 5 参 drafts）/ `runningChildCount` / `effectiveStatus` / `statusRank` / `statusFor` / `DRAFT_RANK` / `RETAINED_RANK`；`apply` 的 `retained` / `retainedSeen`、`readDrafts` 与 `read()` 里的候选并集 / 去留判定 | `test/members.test.mjs` 与 `test/runtime.test.mjs` 的「点开暂留」用例 + [design.md](design.md) 的「成员规则」（点开暂留段） |
| 改行首那颗状态指示（转环 / 圆点 / 排序 / 尺寸） | `client.js` 的 `statusOf` / `effectiveStatus` / `runningChildCount` / `makeDot` / `makeSpinner` / `STYLE` 的 `.adg-ps-dot` 与 `.adg-ps-spin-*` | [design.md](design.md) 的「状态指示」+ [testing-guide.md](testing-guide.md) 的状态读数（原生 `StateDot` 的 `data-state`） |
| 改草稿识别 / 空白会话草稿标题 / 行首单图标优先级 / 标题短版 | `client.js` 的 `DRAFT_KEY_PREFIX` / `readDrafts` / `followMembers`（草稿 Map、`DRAFT_RANK`、`RETAINED_RANK`）/ `read()` 的候选并集、最终 `indicator`、`title` / `shortTitle` / `rawTitle` / `makeDraftIcon` / `buildRow` / `onStorage` / `DICT` 的 `draft` 与 `newPrefix` | [design.md](design.md) 的「草稿与空白会话标题」「状态指示」+ [testing-guide.md](testing-guide.md) 的草稿用例与真机 **未观测** 项 |
| 改行右侧那格文案（待处理标签 / 相对时间） | `client.js` 的 `badgeText` / `timeText` / `relativeTime` | dsh 的 `workspace` 命名空间键表（`status.compact.*` / `time.*`） |
| 改外观（尺寸、间距、hover） | `client.js` 的 `STYLE` | [testing-guide.md](testing-guide.md) 的「真机读数」 |
| 改插入点 / 自愈 / 折叠 | `client.js` 的 `anchorHeader` / `refresh` / `toggle` | [design.md](design.md) 的「视图与自愈」 |
| 改卸载与回收（谁收、收什么） | `client.js` 的 `dispose` / `addStyles` 的 `ensure` / `ownerId` 与 `data-adg-follow-owner` | [design.md](design.md) 的「视图与自愈」 |
| 改那颗图钉（两个方向 / 字形 / 权限 / 失败处理） | `client.js` 的 `buildRow` 里那颗 `button.adg-ps-pin`、`apply` 的 `trackPin` / `pinAllowed` / `pinKey` / `pin` / `markFailed` | [design.md](design.md) 的「行右侧那颗图钉：两个方向」+ [testing-guide.md](testing-guide.md) 的图钉读数 |
| 改悬停浮窗的内容 / 摆位 / 时机（延迟与原生同为 800ms） | `client.js` 的 `showTip` / `placeTip` / `realignTip` / `armTip` / `TIP_DELAY_MS` / `STYLE` 的 `.adg-ps-tip` | [design.md](design.md) 的「浮窗：这一行属于哪个工作区」+ [testing-guide.md](testing-guide.md) 的浮窗读数 |
| 改右键菜单 / 未读标记 / 重命名 / 复制 / 定位（六项、文案、dsm 联动） | `client.js` 的 `openContextMenu` / `menuItem` / `showToast` / `openRename`，`apply` 的 `readUnreadIds` / `setUnread` / `clearDsmUnread` / `renameSession` / `copySessionId` / `locateSession` / `revealGroupPath` | [design.md](design.md) 的「行首那颗蓝点：手动标记未读」与「行右键菜单：标记已读 / 上移 / 下移 / 定位 / 重命名 / 复制 Session ID」+ [testing-guide.md](testing-guide.md) 的未读 / 右键读数 |
| 改拖动排序 / 上移下移 / 顺序持久化 | `client.js` 的 `applyOrder` / `readOrder` / `writeOrder` / `reorderVisible` 与行上的 `dragstart` / `dragend`、`rowsBox` 的 `dragover` | [design.md](design.md) 的「拖动排序与上移 / 下移」+ [testing-guide.md](testing-guide.md) 的拖动 / 上移用例 |
| 改装载方式 | `install.*` 的 2b / 4c 段 | `subplugins/turn-bookmarks/AGENTS.md` 的「生效方式」（同一种装法） |

## 文档（真相与判据）

本模块三份文档：`subplugins/pinned-sessions/AGENTS.md`（本文件，路由）→ [design.md](design.md)（设计与不变量）→ [testing-guide.md](testing-guide.md)（用例与未观测项）。三份都进 git、改了就原地更新，不建「最新稿」；过程件住 `.gitignore` 排除的 `docs-work/`。**文件在哪、各文件讲什么由 `dk` 代码索引覆盖**；给人看的说明在根 `README.md`。

## 生效方式

**本模块是 dsh 插件，装进 profile 之后必须重启 dsh**（loader 按解析路径缓存 ES 模块），再在**新建对话**里验收；`client.js` 那半随 web 客户端加载，同样要重启。判据分三层，缺一层就不算生效：

1. **包在不在**：`<DSH_HOME>/plugins/adg-pinned-sessions/`（稳定副本）与 `<profile>/node_modules/adg-pinned-sessions/package.json`（真目录）。
2. **被选没被选**：该 profile 的 `dependencies` 与 `dsh.profile.bundles` 里都有 `adg-pinned-sessions` —— **装了 ≠ 被选中**。
3. **运行期生效没生效**：重启 dsh 之后，侧边栏会话树的最上方出现「关注」目录、里面是当前所有工作区里被置顶的会话加上此刻有状态的会话（没有置顶也没有活口时它不出现）—— 只有这一步能证明它真的挂上了。

部署由 `install.*` 的 2b 段（把 `subplugins/pinned-sessions/` 拷到用户根的稳定副本）与 4c 段（逐 profile `dsh plugin --profile <n> add "file:<稳定副本>"` + 读回断言三格）完成；文件集由 `tools/deploy-plan.mjs` 从该模块的 `package.json` 推导，两份脚本都没有手写清单。**`install.sh` 覆盖同一批包**（与 turn-bookmarks 等一致）—— Windows 上装本模块走 `install.ps1`。

**观测到哪一步**：三层在真机 3080 页面上验过 —— **浮窗那一层**（内容 / 摆位 / 800ms 延迟（早期读数在 160ms 那版） / 滚动跟随 / 点行不弹卡 / 键盘弹卡 / 重建接回 / 窄容器收窄 / 卸载回收，在页面内嵌的隔离 iframe 里驱动同一份源码量）、**`mount` 层**（结构 / 几何 / 折叠 / hover / 点击回调 / dispose，假数据驱动；行首状态四态；含悬停才露出的图钉两个方向：点它只回调 `pin` 不回调 `openSession`、焦点在按钮上重建后仍落在同一颗按钮、那一行被拿走时落到原位置那一行）与 **`apply` 层**（真 `apply` + 假服务：五个订阅、置顶集合变化即时增删、状态变化即时增删、归档剔除、面板打开时选中态消失、折叠与 `localStorage` 往返、图钉按方向问权限、卸载零残留），读数见 [testing-guide.md](testing-guide.md) 的「已在真机 DOM 上验证」各表。另有一层不必上真机：`test/runtime.test.mjs` 用 `node:vm` 真跑一遍 `apply()`（极简 DOM 替身 + 假服务），钉住跨作用域（`markFailed` 必须在 `apply` 够得着的地方）、写失败的可见回应、只回收自己那一份、空组不出现，以及 dsm 未读镜像 → 蓝点、右键标记已读清 dsm 存储、右键标记未读写自己那份三条入口。**仍未观测的是「真装配」那一层**：真实的 `workspaces` / `sessions` / `uiSession` / `layout` 服务（通知时机与次数）、真实的 `openSession` / `pinSession` / `unpinSession` 往返、rail 与搜索态下的整组消失与复原、语言切换、整页刷新后的折叠恢复、删会话，以及真机上宿主草稿的写入形态 / 实时通知与铅笔、省略标题、短版 tooltip 的视觉读数（执行层只证明假 DOM 行为）。逐条量法见同文件「未观测项」。
