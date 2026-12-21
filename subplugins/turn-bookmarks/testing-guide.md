---
title: turn-bookmarks 模块测试指南
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-21
---

# testing-guide.md — turn-bookmarks 验证

## 命令

```sh
node --test test                        # cwd = subplugins/turn-bookmarks/；零依赖、零副作用
node --test --test-isolation=none test  # dsh 沙箱里加这个 flag
```

期望：`tests 63 / pass 63 / fail 0`（用例增删时读数会变，别把读数当锚）。

## 用例总表

### `test/bookmarks.test.mjs`（纯规则）

| 用例 | 钉住什么 |
|---|---|
| 文件契约：sidecar 名字与上限只有一处 | `STORE_FILE === 'adg-turn-bookmarks.json'`、`MAX_TURNS === 1000` |
| isSafeSessionId：两种合法形态放行，路径穿越与怪字符拒绝 | 裸 uuid / `session-` 前缀放行；`../x`、含 `/`、空、超长、非串拒绝 |
| normalizeTurns：只留非负整数、去重、升序、不猜不四舍五入 | `[3,"3",2.7,-1,3]` → `[2,3]`（等等价断言） |
| parseStore 容错：坏 JSON、错形状、缺 turns 一律当空列表 | 任何一种坏输入都不抛错 |
| serializeStore 与 parseStore 往返一致，且带 version 与结尾换行 | 往返相等 + 文本以换行结尾 |
| normalizeNotes：只留 turns 内的 string，trim 后空/超 40 字丢弃，不抛 | `MAX_NOTE_LENGTH === 40`；trim；只留 turns 内；string；≤40 码点（emoji 算 1）；坏输入回 `{}` |
| serializeStore 的 notes 是可选项：有才写，回读稳定，孤儿键不落盘 | 无 notes 时 JSON 无该字段；有 notes 才写；parseStore 丢弃孤儿；bad notes 回空 |
| sessionDirCandidates：两种目录形态都给，且不含非法候选 | 含裸 id 与 `session-` 形态；坏 id 被过滤 |

### `test/outline.test.mjs`（纯规则：轮次问答预览折叠）

| 用例 | 钉住什么 |
|---|---|
| 预算常量与 dsh turnOutline 一致 | `PROMPT_PREVIEW_LIMIT === 50`、`RESPONSE_PREVIEW_LIMIT === 120` |
| previewText：拼接/忽略非文本/压缩空白/非数组空 | 文本块空格拼接、非文本块与非法输入一律空；超预算截到 `limit-1` 再补 `…`、长度恰为 `limit` |
| foldTurnPreviews：起轮/首问/提交回答 | `turn/start` 起轮、首条 `source.kind==='user'` 作 prompt、`turn/end` 提交最新 assistant 文本作 response |
| foldTurnPreviews：被顶替的中间轮（无 turn/end）保留 prompt、response 留空 | 对齐 turnOutline：条目保留不整轮丢弃，草稿不提交 |
| foldTurnPreviews：steering 不覆盖、reasoning 不冒充回答、顺序护栏、进行中只给 prompt | 同轮后续 user 不覆盖首问；assistant 只有 reasoning → response 空；倒序 start 被丢弃；无 turn/end 时 response 留空 |
| parseEventLines：半行/坏行/非对象跳过 | 只吃 `{` 开头的行，坏 JSON 不抛 |

### `test/routing.test.mjs`（假 ctx / 假 req-res）

| 用例 | 钉住什么 |
|---|---|
| 插件名与路由前缀是契约 | `name === 'adg-turn-bookmarks'`、`ROUTE_PATH === '/api/adg-turn-bookmarks'` |
| GET：会话目录不存在也给空列表 | 新会话不该 404 |
| PUT 落盘到该会话目录的 sidecar，读回一致且经过归一 | 真实路径 `<root>/<slug>/<sessionDir>/adg-turn-bookmarks.json`、内容已归一 |
| PUT 接收 notes：同一份整份体，落 sidecar 并 GET 原样回读 | PUT `{turns, notes}` 回显并写入；不带 notes 的下一份 PUT 整份替换把注释清掉 |
| PUT notes 宽容归一：坏项/越界丢弃，不整次 400 | 只留 turns 内 string；trim 空/超 40 码点/非 string/孤儿键丢弃；notes 不是对象也 200 |
| PUT：会话目录不在 -> 409 | R2：不许凭空造目录（并断言没建出目录） |
| PUT：请求体不是 `{turns:number[]}` -> 400 | 三种坏 body |
| PUT：超过上限是 400，不静默截断 | R10：并断言没写盘 |
| DELETE 清空 sidecar；再 GET 回空列表 | 删文件后 GET 仍是空 |
| GET 聚合：列出有书签的会话，跳过空书签与无 sidecar | 前缀根空路径 GET 返回 `{ok,sessions,counts}`；只列有 sidecar 且 turns 非空的会话，字段 sessionId/project/updatedAt/turns/status 齐全，counts 三态合计正确 |
| GET 聚合：按磁盘真值标注 active / archived / deleted 三种状态 | R15：造 sidecar+写 `session.v4.jsonl.zstd`=active；无日志=deleted；`ctx.get('workspaceRegistry')` 返回 `archivedSessionIds:['session-archived']`→archived；断言 `status` 与 `counts {active:1,archived:1,deleted:1}` |
| 侧栏脚按钮开浮窗、当前会话页留在下面 | R13：源码有 `SECTION_ID = 'turn-bookmarks'`、注册 `sidebar.footer.action`（`id: SECTION_ID`）与 `settings.section` + `settings.section.icon`（同 id，组件 `BookmarkManagerPanel`），**不含** `name: 'main'` / `name: 'sidebar.panellist'` / `name: 'sidebar.panel.icon'`；有 `WIN_ID`、`WIN_KEY = 'adg-turn-bookmarks:window'`、`portalToBody(h(BookmarkWindow`、`createPortal(node, document.body)`、`aria-expanded` 暴露开合态；浮窗是**半透明 + `backdrop-filter:blur(16px)`**、带 `@supports` 退回不透明、且**不含** `isolation`（自建 backdrop root 会采不到背后内容）；侧栏脚按钮用宿主席位几何（`margin:4px 2px`、`--dsh-sidebar-paint-inset`）并有 `atb_foot_icon` 图标态、无 `atb_foot_rail` |
| 页脚席位（行为级） | 从 `@adg-foot-helpers` 抽 `footRequiredWidth` / `footFormFor`：一个带字占位要 128px、两个要 244px；258px 放得下两个标签行、234px 放不下（双双退图标靶）；三个占位者一律图标靶；量不到行宽也退图标靶 |
| 浮窗几何（行为级） | 从 `@adg-win-helpers` 抽 `clampRect`：默认居中 398×566、越界位置拉回（距边 8px）、宽高不小于 320×420、小视口先缩进视口再夹边 |
| 浮窗偏好（行为级） | `readWinPref`：坏 JSON / 数组 / 空串当没存过；数值只留有限数（字符串 `y` 丢掉）；无 `open` 字段就是关、位置照留 |
| 浮窗搜索（行为级） | `matchesQuery`：空词全过、全空白也算空；标题 / 注释 / 短 id / 工作区名（不区分大小写）命中；纯数字按轮次号相等（有第 12 轮命中、没有第 5 轮不命中）；坏记录不抛 |
| 点标题定位到书签 | R14/R16：源码 `inject` 含 `'workspaces'`、`'editingId'` 不存在、有 `setEditing`、`atb_mgr_tabs`、`maintain`、`groupByWorkspace`，且卡片不再有 `className: 'atb_mgr_ws'`；标题 `onClick` 传 `record.turns[0]`；`props.close` 只在 `typeof` 检查后调用（浮窗入口给的是收窗、设置页入口给的是 DSH 的 close）；DICT `tabActive:`/`tabArchived:`/`maintain:`/`workspace:`/`deletedNotice:`/`archivedBadge:` zh+en 各≥2 |
| 点书签打开会话后自动定位：只借 dsh 原生按钮/滚动，不接管 click | R14/I17：源码有 `notePendingJump` / `consumePendingJump` / `performJumpStep` / `probeScrollTops` / `jumpMatchesSession(view.sessionId, pendingJump)` / `PENDING_JUMP_MS = 10000` / `button.click()` / `scrollIntoView({ block: 'center' })`，确认 `openSession` 真发起后才登记（返回 false 立即 return），且无 `addEventListener('click'`；源码无 aria-label 语言过滤，`buttonTurn` 按 `aria-label` 第一个数字优先、读不到按 `data-index` + `railTurns` 回退；刻度只从 `railNav(document)` 认出的轨道 nav 里取，nav 外 `data-index` 按钮不碰；150ms 节流早退用 `wakePendingJump` 的 `setTimeout` 自唤醒，waiting/scrolled 都排下一次唤醒，唤醒延迟由 `nextWakeDelay` 纯函数给出，清理时 `cancelPendingWake()`；`waitingForRail(document)` 在轨道未渲染时拦住正文行回退，不许提前清空 pending |
| 书签管理页：按稳定键分组、折叠/展开、一键不跨页 | R16：源码有 `workspaceKey` / `groupByWorkspace(records, infoOf)` / `setStateCollapsed` / `toggleGroup(key)` / `aria-controls` / `hidden: isCollapsed` / `allCollapsed`，折叠键带 `tab:` 前缀、toggleGroup 函数体内无 fetch、折叠偏好模块级回写；DICT `collapseAll:` / `expandAll:` / `sessions:` / `ungrouped:` zh+en 各≥2 |
| 方法与路径栅栏 | POST 405、缺 session id 404、坏 id 400（空路径 GET 归聚合，不在此钉） |
| `addStyles`：两份副本共用一条 `<style>` | 两个 `addStyles()` 后 `document.querySelectorAll('style[data-adg-tb-style]').length === 1`（接管而不是各建一条） |
| `addStyles`：还有人用时不删 | 一份 remove、另一份仍在挂载 → `<style>` 还在（引用计数没归零）；延一帧后仍不删 |
| `addStyles`：`ensure` 把丢掉的补回来 | 手动把 `<style>` 从 DOM 摘掉 → 下一次 `ensure()` 补挂，且不新建第二条 |
| `addStyles`：句柄住在模块作用域 | `paint()` 里调的是 `styles.ensure()`（不是每次新建），`ctx.effect` 返回的清理只 `remove()` 一次 |
| 同源栅栏 | 跨站来源 403、回环同源放行 |
| connection 服务在场时以它的判定为准 | R9：401 直接生效，绕过本地栅栏 |
| 跨半边漂移 | `client.js` 里的 factory id / `ROUTE` / DICT 的 zh-en 键与宿主一致 |
| 轨道右键是收藏入口，且绝不接管左键跳转 | R12：源码有 `contextmenu` 监听 + `preventDefault`（含卸载时摘除），且没有 `addEventListener('click'` |
| 自动定位（行为级）：目标刻度在 DOM 时只点一次原生按钮 | 从 `@adg-jump-helpers` 标记原样抽出纯函数；目标按钮 clicks=1、其它刻度 clicks=0、`scrollTop` 不变 |
| 自动定位（行为级）：虚拟轨道缺目标时先滚进窗口，绝不空等超时 | 先返回 `scrolled` 并记录探测位置；第二次换位置；模拟刻度进入 DOM 后返回 `clicked`，证明不靠 10 秒超时空等 |
| 自动定位（行为级）：只取轨道 nav 内的刻度，fr/ja 文案按数字识别 | fr `Aller au tour 4` / ja `ターン 4 へ移動` 按第一个数字认轮次；nav 外 `data-index` 按钮不点击 |
| 自动定位（行为级）：aria-label 无数字时按 data-index + railTurns 回退轮次 | `aria-label` 为 `tours`（无 turn/轮/数字）仍能按 `data-index` 找到目标刻度并只点一次 |
| 自动定位（行为级）：轨道存在时先探测轨道，探测耗尽才退到正文行 | 有轨道时先返回 `scrolled`、不滚正文；候选全试过才返回 `row` |
| 自动定位（行为级）：轨道未渲染时只等待，不拿正文行回退冒充定位 | `waitingForRail(noRailDoc) === true`、`waitingForRail(railDoc) === false`；证明此刻 `performJumpStep` 确会返回 `row`，所以 `consumePendingJump` 必须先用 guard 拦住 |
| 自动定位（行为级）：唤醒延迟由纯函数给出，假时钟可钉住 | `nextWakeDelay(1000,1070,'throttled',150)===70`、waiting/scrolled 均为 150，删掉调用会让行为用例红 |
| performJumpStep（纯步骤）：无轨道时退到正文提问行；过期/错会话不消费 | `row.scrollIntoView({block:'center'})`；错 `sessionId` 不消费、过期消费（这是纯步骤兜底，不是 `consumePendingJump` 的路径） |
| 星标进操作栏行、交付卡不挤占 | 源码里有 `[data-turn-tail]{…column…position:relative…}`；星标绝对定位被 `[data-actions-reveal]` 门控（无操作栏的 `closing === null` 轮次不浮起），末子项 `margin-inline-start:calc(36px + var(--dsh-content-font-delta,0px))` 同样门控；星标尺寸是 `calc(28px + var(--dsh-content-font-delta,0px))`；正则挡住 `flex-direction:row` 与 `flex-flow:…row`（回归根因护栏） |
| 星标默认隐藏、悬停/聚焦/已收藏才淡入 | 源码里 `.atb_star` 带 `cursor:pointer;opacity:0;transition:opacity 120ms ease,…`；`[data-turn-tail]:hover .atb_star,[data-chat-turn]:hover .atb_star,.atb_star:hover,.atb_star:focus-visible,.atb_star[data-on="1"]{opacity:1}`；`@media (hover:none){.atb_star{opacity:1}}`；正则挡住 `visibility:hidden`（不得把星标移出键盘焦点） |
| DS Bot 皮肤解禁原生轮次导航 + 用户气泡让位（重叠需真机量） | 源码里 `@media (min-width:900px){body[data-bt-layout] div:has(> nav [class*="_marks"]){display:block!important}…>nav{display:block!important}… .bt-umsg [class*="_bubble"]{margin-right:60px!important}}`；断言命中用户消息层 `.bt-umsg [class*="_bubble"]`、不再给 `[data-chat-flow]` 加 padding、无 `padding-right:40px`；正则挡住 `eGxaPq_`/`pI_x6G_` 哈希；`startBotRail()` 派发一次 `resize` 并随 effect 卸载。实际气泡右缘/轨道左缘必须在 3080 真机量（源码测不出压字） |
| GET 聚合：附带每个书签轮的问答预览 | 造 plain `session.v4.jsonl`（3 轮事件）、sidecar `[1,3]`；断言 `record.previews` 只含 turn 1/3（不补未收藏的 2）、prompt/response 与事件一致；并在状态用例里断言坏 zstd → `previews:[]` 不抛 |
| 书签管理页：hover 轮次 chip 弹出仿原生问答预览 | R17：源码有 `cleanPreviews`、`record.previews instanceof Map`、`onMouseEnter/onMouseLeave/onFocus/onBlur`、`role:'tooltip'`、`position:'fixed'`、`atb_mgr_tip_prompt`/`atb_mgr_tip_response`（`-webkit-line-clamp` 1/3）、滚动捕获收起、`createPortal(tipNode, document.body)`、`id:'atb-mgr-tip'` + chip `aria-describedby` |
| hover 预览定位（行为级） | 从 `@adg-tip-helpers` 抽 `placeTooltip`：贴右缘左移、上方不够翻下方、宽度夹 160..320、极窄视口不越右缘 |
| 轮次注释（行为级） | 从 `@adg-note-helpers` 抽 `noteLength` / `cleanNotes`：码点计数、turns 内 string、trim、≤40 |
| 书签管理页：轮次注释——同形 chip 显示、右键原地编辑、40 字上限、失败留草稿 | 源码断言：`MAX_NOTE_LENGTH=40`、chipnote/chipturn 省略号、两态 onContextMenu + preventDefault、autoFocus + select、Enter/Esc/onBlur、超限提示 role=alert、noteFailed 回滚留草稿、整份 PUT 带 notes、四组新文案 zh/en 各一份、页顶说明、IME 组字中的 Enter 不提交 |
| 轮次注释：星标 toggle / 删书签也带 notes，取消书签即删注释 | 星标 toggle 的 PUT 带 notes；取消收藏删同轮 notes 并回滚；管理页删书签保留其余 notes；会话页读取 notes |

## 测试测不到的（必须真机量）

单元测试只覆盖规则与路由，**碰不到浏览器**。下面这些只能在重启后的 dsh 里观测。

## 已在真机 DOM 上验证（2026-11-06）

前 5 行是未装插件时、用 `~/.dsh/browser/cli.mjs`（默认无头）打开 `http://127.0.0.1:3080` 切到 26 轮会话后把等价 CSS 注入页面的读数；最后一行是插件已装、刷新页面后的实测：

| 验证点 | 读数 |
|---|---|
| 刻度选择器与轮次号 | `querySelectorAll('button[data-index]')` = 26；`data-index` 0..25；`aria-label` =「加载并跳转到第 N 轮」/「跳转到第 N 轮」——与 `turnFromLabel` 的取数一致 |
| 粉色压得住原生样式 | 第 1 格 `::before`：注入前 `background rgba(255,255,255,0.2)`、`scaleX(0.4)`、`opacity .6` → 加 `data-adg-tb="1"` 后 `rgb(255,92,157)`、`scaleX(1)`、`opacity 1` |
| 提问行竖线 | 第 19 轮用户行：`box-shadow none` → `rgb(255,92,157) 3px 0px 0px 0px inset` |
| 右键入口的选择器与拦截 | 同一 26 轮会话上按本插件逻辑派发一次 `contextmenu`：`marks:26`；命中 `aria-label="加载并跳转到第 2 轮"` → 轮次 2；`defaultPrevented:true` |
| 单轮会话没有目录栏 | 单轮会话 `button[data-index]` = 0；源码 `items.length < 2 → return null`（`dsh-client-ui-chat/lib/client.js` 的 `TurnNavigatorRail`）解释之 |
| 星标与原生操作栏同行、交付卡独立整行（插件已装、刷新后） | `[data-turn-tail]` computed `flex-direction:column`；无卡 root 740×32，星标 28×28 @ (485,724)、操作栏 704×28 @ x=521，同 y，**水平间隙 8px**；给根节点设 `--dsh-content-font-delta:8px` 后星标 36×36、操作栏左缘移到 x=529，**间隙仍 8px**、中心 y 对齐（验证尺寸与让位同时跟随）。`data-turn-tail` 是 dsh `TurnTailNodeView` 根节点的属性（见 `dsh-client-ui-chat/lib/client.js`） |
| 无操作栏的轮次（`closing === null`）不浮起（2026-11-06 合成 DOM） | 合成 `[data-turn-tail].TS9iAW_root`（无 `[data-actions-reveal]`、内含 150px 卡）：`display:flex` / `row-gap:16px`，root 740×194，卡 740×150 占首行且 `margin-inline-start:0`；星标 computed `position:static`，落在卡下方 y=1062（与卡间隙 16px），与卡无重叠。核心 `dsh-client-ui-chat/lib/client.js` 的 `closing === null` 支路只渲染 tail、不渲染操作栏 |

**边界**：这只证明「选择器、染色 CSS 与右键 `preventDefault` 在真机上成立」（探针用的是注入的等价逻辑，插件本身还没装），**不**证明「槽注册、书签读写、随滚动重染、右键真的切换收藏」——那几项仍要装插件后看。

## 未观测项

- **未观测**：侧栏脚（设置上方一行）是否出现「书签管理」按钮、**点它是否只弹浮窗而当前会话页留在下面**（`main` 面板不再被换掉）；量法：重启 dsh → 看侧栏脚设置上方那颗按钮（宽态 icon + 文字、收窄成 rail 时是 36×36 圆按钮）→ 点它，确认当前会话正文仍在、浮窗压在其上。
- **未观测**：浮窗能否拖动、拖到视口边缘是否被夹回、松手是否记住位置，点 × 与按 Esc 是否关掉，切会话 / 刷新 / 重启后开合与位置是否还在；量法：重启 dsh → 开浮窗 → 按住标题栏左侧把手拖动 130/−40 后松手 → 拖到屏幕右下角外确认被夹在距边 8px 内 → 刷新页面看是否原位重开 → 点 × 关掉、再开、按 Esc 关掉（先在某个轮次 chip 上右键进编辑态，按 Esc 应只取消编辑、窗口不关）。
- **未观测**：浮窗顶部搜索框是否即时过滤（标题 / 短 id / 注释 / 工作区名 / 轮次号）、无命中是否显示空态、清空是否复原；量法：开浮窗 → 输入某会话标题里的两个字，看列表收窄、两个分页读数同步变小 → 输入 `zzz` 看空态文案 → 清空看复原 → 输入某个轮次号看只留含该轮的会话。
- **未观测**：侧栏脚那条横排里三颗按钮是否同形同高（我方 42px 标签行 / 36×36 图标靶与 dsh-mobile「移动访问」、宿主「更多」对齐）；量法：重启 dsh → 看侧栏脚：默认 236px 宽 + 三个占位时三颗应当**全是 36×36 图标靶、同一 y、间距 4px**，若宽到 258px 且只有两颗则一起变 42px 标签行；收起成 rail 时只剩图标靶；再在 DevTools 里量三颗的 `getBoundingClientRect()` 的 `top`/`height` 是否相等。
- **未观测**：浮窗的半透明 + 背景模糊在真实 DSH 里是否成立（`backdrop-filter` 是否被祖先的 `transform` / `filter` 吃掉、主题变量的 `color-mix` 是否解析、流式输出时模糊重绘是否卡）；量法：重启 dsh → 开浮窗盖在一段正在流式输出的正文上，看后面文字是否被磨成色块而不是可辨的字、拖动时是否掉帧、切浅色主题看窗底色是否跟着变；再在 DevTools 里读 `.atb_win` 的 computed `backdrop-filter` 与 `background-color`。
- **未观测**：重启后「更多 → 设置」里的「书签管理」是否与浮窗是同一页（整页形态：页内标题 + [刷新][维护][折叠全部][编辑]），以及从设置页点会话标题能否关掉弹层并定位到该轮；量法：重启 → 打开「更多 → 设置」→ 点「书签管理」→ 点一条活跃书签的标题，看设置弹层关闭且视口定位到该轮。

- **未观测**：装插件后，paint 是否把属性打到该打的刻度上（染色 CSS 本身已在上表验证）；量法：重启 dsh → 新建会话 → 聊到 3 轮以上（目录栏出现）→ 点第 2 轮末尾星标 → 看右侧第 2 条刻度是否变粉（`#ff5c9d`），再点一次看是否恢复。
- **未观测**：右键刻度是否切换收藏、且不弹浏览器右键菜单；量法：重启 → 聊到 3 轮以上 → 右键第 2 条刻度，看它立刻变粉（再右键变回灰）且没有系统菜单弹出；随后**左键**点同一刻度，确认仍照常跳转。
- **未观测**：点变粉的刻度是否跳到该轮；量法：同上，滚到别处后点那条刻度，确认视口滚到第 2 轮。**这一步是原生行为**，插件只染色；跳错说明轮次号映射错了（R5）。
- **未观测**：装插件后，paint 是否把属性打到该提问行上（竖线 CSS 本身已在上表验证）；量法：收藏后看该轮用户提问气泡左侧边缘。
- **已观测布局、未观测交互**：星标位置与尺寸已在上表实测（同行、28px、不挤压、无操作栏轮次不浮起）；尚未观测「点一下是否变实心并带 `aria-pressed="true"`、并落到 sidecar」。量法：重启 dsh → 新建会话 → 点某轮末尾星标，看星变实心、`aria-pressed` 变 `true`，刷新后仍为实心。
- **未观测**：刷新页面 / 重启 dsh 后收藏是否还在；量法：收藏后刷新页面，看星标是否仍为实心、轨道是否仍为粉色（读的是 sidecar）。
- **未观测**：悬停刻度弹出的问题预览（dsh 自带）是否不受影响；量法：鼠标悬停任一**未收藏**与**已收藏**的刻度，确认气泡仍正常出现、文字颜色未被粉色污染。
- **未观测**：装插件后，书签管理页悬停轮次 chip 是否弹出与会话页右侧轨道**同字**的问答预览（提问一行 + 回答三行、空提问退「第 N 轮」）、气泡是否不被窄侧边栏横向裁切、滚动时是否收起；量法：重启 dsh → 打开书签管理（侧边栏与「更多 → 设置」两处都看）→ 悬停某个已收藏轮次的 chip，与该会话右侧轨道悬停同一轮的气泡逐字比较；在窄侧边栏里悬停看气泡是否完整可见；滚动页面看气泡是否随即消失。
- **未观测**：会话很多时上色是否可接受（虚拟化 + 节流够不够）；量法：开一个 100 轮以上的会话，快速滚动目录栏，看刻度染色是否跟得上、有无明显闪烁。
- **未观测**：浮窗里能否列出跨会话书签、**是否按工作区分组**（组名可折叠/展开，刷新 / 维护 / 折叠全部是否都在 ⋯ 菜单里）、**卡上是否只留会话标题而不再显示工作区**、**是否按「活跃 / 已归档」分页**（归档会话归「已归档」页）、**一个「编辑」按钮是否统一切换全页可删**、**「维护」是否清掉已删除会话的书签**、以及点会话标题/轮次 chip 是否打开该会话并**自动定位到该书签轮次且浮窗随即收起**；量法：重启 dsh → 点侧栏脚「书签管理」→ 看到按工作区分组的卡片（组名 + 会话标题 + 短 id + 更新时间 + 轮次 chip，卡内不再有工作区行）→ 点某组名确认该组卡片收起、再点展开 → 点 ⋯ 里的「折叠全部」确认所有组收起且菜单项变「展开全部」、点外面确认菜单收起 → 切「已归档」页确认归档会话在那儿、且不可点跳，切回「活跃」页确认折叠状态还在 → 切到别的会话再开浮窗，确认折叠偏好仍在；点「编辑」后各卡 chip 变可点删、点某轮 chip 取消看它消失且再进会话该轮星标变空心；制造一个已删除会话（把某会话日志移走）后点 ⋯ 里的「维护」，确认该卡消失；点某活跃会话标题或某轮 chip，确认切到该会话、浮窗收起、视口/目录栏定位到该轮（不是只打开会话顶部）。
- **未观测**：书签管理页轮次注释的真机闭环：有注释时 chip 主文变注释并跟淡字「第 N 轮」、无注释照旧、长注释省略号；右键（含「编辑」态）chip 是否原地变预填全选的单行输入框，Enter 保存 / Esc 取消 / 失焦保存，清空保存恢复「第 N 轮」，>40 字是否就地提示且不保存，写失败是否回滚并把草稿留在输入框，刷新后注释仍在，悬停预览不出现注释；量法：重启 dsh → 书签管理页右键某轮 chip 输入注释回车 → 看 chip 主文 → 刷新仍见 → 再右键清空保存看回「第 N 轮」→ 输入 41 字看提示 → 断网改注释看草稿与回滚。
