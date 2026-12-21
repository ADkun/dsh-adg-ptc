# AGENTS.md — turn-bookmarks（`adg-turn-bookmarks` 轮次书签插件）

本模块 = 一个 dsh 插件包 **`adg-turn-bookmarks`**，两半各干一件事：

- **浏览器半边**（`client.js`）：在每轮回答末尾的尾部槽（`conversation.chat.turnTail`）放一颗星标按钮；点一下把这一轮收藏，再点一下取消。已收藏的轮次在**右侧目录栏（TurnNavigator）的轨道条**上染成粉色，正文里那一轮的**提问行左侧**也加一道粉线。轨道条本身就是按钮，**左键**由 dsh 原生跳转 —— 本插件不另造跳转，也绝不拦左键；在刻度条上**右键**即收藏/取消这一轮（与星标同一个开关）。另外在**侧边栏脚（设置上方一行，槽 `sidebar.footer.action`）**放一颗**「书签管理」按钮**：点一下**只弹一个能拖、能关的浮窗**（`createPortal` 到 `document.body` + `position:fixed`，层号 1199），**当前会话页留在下面不动**；开合与位置存本机 `localStorage`（键 `adg-turn-bookmarks:window`），会话切换、侧栏重挂、重启都还在；窗口顶部是拖动把手 + 标题 + **搜索框**（标题 / 短 id / 注释 / 工作区名 / 轮次号）+ ×，Esc 关闭（注释输入框先吃 Esc）。**「更多 → 设置」**里是同一个页面（`settings.section`，同 id 同组件，仍走整页形态）。浮窗里按会话列出**跨会话**的书签总览，书签**按所属工作区分组**（组名可折叠/展开，工具栏一键折叠全部），卡上只留会话标题；**悬停/聚焦某轮的轮次 chip 弹出该轮问答预览（仿 TurnNavigator：提问一行强 + 回答三行 caption，`createPortal` 到 body 的 viewport-fixed 气泡，空提问退「第 N 轮」）**；**轮次注释**：有注释时轮次 chip 主文是注释 + 淡字「第 N 轮」，无注释照旧，右键 chip（含「编辑」态）原地单行编辑（≤40 字，Enter 保存 / Esc 取消 / 失焦保存，清空保存删注释），注释存同一个 sidecar 的 `notes`、跟书签同生共死；顶部按**「活跃 / 已归档」**分页（被归档的会话归「已归档」页，已删除会话的书签点**「维护」**一键清理，并按 `status` 标出 `active`/`archived`/`deleted`）；**一个「编辑」按钮统一切换全页可删态**（防误触），点会话标题或轮次 chip 走 `ctx.uiWorkspace.openSession(sessionId)` 打开会话，**并自动定位到该书签轮次**（先确认 `openSession` 真发起，再借 dsh 原生轨道按钮；目标刻度被虚拟化时按公开 DOM 契约探测 `scrollTop` 让它进窗口后点一次，不另造跳转、不接管 `click`；已归档卡不可跳）；进页面用模块级缓存**秒开**（入口只有 `sidebar.footer.action` + `settings.section`（图标两处复用同一个组件），数据走 `GET` 聚合路由并按磁盘日志+归档集标注 `status`；标题取 `ctx.sessions.list`、工作区取 `ctx.workspaces`）。
- **宿主半边**（`index.mjs`）：把某个会话的书签（turns）和可选轮次注释（notes）存成**该会话目录里的一个 sidecar 文件** `adg-turn-bookmarks.json`，并用一条同源栅栏保护的路由读写它。

不注册任何工具。设计与不变量见 [design.md](design.md)，验证见 [testing-guide.md](testing-guide.md)。

**为什么本模块有独立文档**（三样信号都在）：有独立命令（`cd subplugins/turn-bookmarks && node --test test`）；有模块特有红线（只准靠公开 DOM 属性契约上色、书签只落会话目录）；有跨模块路由（`install.ps1` 部署它）。

## 三个名字（不同名也不同物，别串）

| 名字 | 值 | 用在哪 |
|---|---|---|
| 包名 | `adg-turn-bookmarks` | profile 的 `dependencies` 与 `dsh.profile.bundles`、`cordis.patch.yml` 的 `name:`、`package.json` 的 `name` |
| 行 id（= 插件模块的 `export const name` = 浏览器工厂 id） | `adg-turn-bookmarks` | `cordis.patch.yml` 的 `id:`；`client.js` 的 `__ModuleLoader__.load({ id })` |
| HTTP 路由前缀 | `/api/adg-turn-bookmarks` | `index.mjs` 的 `ROUTE_PATH` 与 `client.js` 的 `ROUTE`（两份必须逐字一致，测试钉住） |
| 槽 / 条目 | 槽 `conversation.chat.turnTail`；条目 id `adg-turn-bookmarks-star`；侧栏脚动作 id / 设置页 section id 均为 `turn-bookmarks`（`client.js` 的 `SECTION_ID`）；浮窗 DOM id `atb-mgr-win`、偏好键 `adg-turn-bookmarks:window` | `client.js` 的 `slots.register`（`sidebar.footer.action` 与 `settings.section` 用同一个 `SECTION_ID`；图标两处复用同一组件，不注册 `sidebar.panel.icon` 工厂） |
| 工具名 | **无**（不注册工具） | 不进 preset 的任何 `allow`，也不进 `delegate` 的 `tools` |

## 命令

下列命令的 cwd 都是仓库的 `subplugins/turn-bookmarks/` 目录：

```sh
node --test test                        # 单元测试：纯规则 + 路由（假 ctx / 假 req-res），零依赖、零副作用
node --test --test-isolation=none test  # dsh 沙箱（workspace-write）里必须加这个 flag
```

零第三方依赖：只用 Node 内建能力（含 `node:zlib` 的 zstd 解压）与本模块的 `lib/bookmarks.mjs`（存储规则）与 `lib/outline.mjs`（轮次问答预览折叠，镜像 dsh `turnOutline`）；没有构建步骤，`main` 直接指 `./index.mjs`。

## 红线

每条一行结论 + 就地理由 + 载体（`[机检]` 给命令与期望判据，`[评]` 给评审判据）。**违反即返工。**

- **R1 书签只落会话目录的 sidecar，禁止写进 `adg-settings.json` 或用户根。** 理由：书签是**每个会话**的数据，放进单个设置文件会越滚越大，删会话后还留下孤儿；放进会话目录，删会话即一起删。载体：[机检] `test/routing.test.mjs` 的「PUT 落盘到该会话目录的 sidecar」。
- **R2 宿主不造会话目录：目录不在就 409，禁止 mkdir 一个假会话。** 理由：凭空的目录会在会话根下留垃圾，且用户打开时会看到一个不存在的会话。载体：[机检] 「PUT：会话目录不在 -> 409」。
- **R3 存储形状只在 `lib/bookmarks.mjs` 的 `parseStore` / `serializeStore` 一处，且写入必须 0600 + `.tmp` + rename。** 理由：两处形状就是漂移源；直接覆写会读到半个文件。载体：[机检] `test/bookmarks.test.mjs` 的「serializeStore 与 parseStore 往返」「parseStore 容错」+ `node --check`。
- **R4 禁止依赖 dsh 的类名（构建期哈希）或读别的插件的 DOM 来估位置；只准用公开 `data-*` 属性契约。** 理由：类名每版都会变，`data-chat-turn` / `data-chat-flow-kind` / `data-index` 这些属性才是稳定契约（且本插件只是给既有元素加/去属性，不估布局）。载体：[评] 读 `client.js` 的 `STYLE` 与 `paint()`，不得出现 `eGxaPq` 之类哈希类名。
- **R5 轨道刻度的 `data-index` 不等于轮次号；轮次号优先读刻度自己的 `aria-label` 里第一个数字（各 locale 措辞不同但都含数字），读不到才用 `turnOutline` 的升序轮次列表按下标对齐；刻度只从 `railNav` 认出的轨道 nav 里取，nav 外 `data-index` 按钮不认。** 理由：刻度是 `merge(navigation.items(), turnOutline)` 之后的**合并下标**，两者数量与顺序都可能不同；拿 index 当轮次会标错，而 `aria-label` 直接就是那一格自己的轮次号，不依赖对齐。载体：[评] 读 `client.js` 的 `turnFromLabel` / `computeRailTurns` / `paint`。
- **R6 禁止在本插件里注册任何工具，也禁止把本插件行写进 `preset/agent.cordis.yml`。** 理由：它只是界面增强，不是能力面；写进 preset 会在子代理 scope 重复挂载、同层重名直接拖垮整个 profile 的插件加载。载体：[机检] `node tools/check-preset.mjs`（preset 里没有它就是对的）+ 读 `index.mjs` 的 `inject`（只有 `webServer`）。
- **R7 禁止只装包、不写 `dsh.profile.bundles`（或反过来）。** 理由：bundle 装载只遍历该列表；只写列表而包装不上会让该 profile 启动报错。载体：[机检] `install.*` 的 4c 段的读回断言三格（`node_modules` 真目录 + `dependencies` + `dsh.profile.bundles`）；**清单本身漏文件**（`lib\outline.mjs` 那次：装完启动即 `ERR_MODULE_NOT_FOUND`、插件不激活）由 `node tools/check-subplugin-deploy.mjs` 抓。
- **R8 禁止写死本机绝对路径。** 理由：落点由安装脚本按环境变量解析，源码出现盘符路径就换了机器跑不了。载体：[机检] 在 `subplugins/turn-bookmarks/` 下搜盘符路径（`Select-String -Path index.mjs,client.js,lib/bookmarks.mjs -Pattern '[A-Za-z]:[^ ]'`）期望无输出。
- **R9 路由必须保留同源栅栏，且 `connection` 服务在场时以它的判定为准。** 理由：这条路由能让任意网页改写本地文件，栅栏是唯一防线；平台若有统一的连接判定（401），要以它为准而不是自己再判一遍。载体：[机检] 「同源栅栏：跨站来源 403，回环同源放行」「connection 服务在场时以它的判定为准」。
- **R10 上限 `MAX_TURNS=1000`：超限是 400，禁止静默截断。** 理由：静默截断会让用户点了收藏却什么都没存，且没有任何提示。载体：[机检] 「PUT：超过上限是 400，不静默截断」（并断言没写盘）。
- **R11 卸载必须回收自己打上的 DOM 标记（断开观察器/监听器 + 移除全部 `data-adg-tb`）。** 理由：不回收会在宿主 DOM 上留孤儿属性，插件卸了粉色还留着。`<style>` 按同一口径回收（引用计数 + DOM 探针 + 每轮自愈，见 design.md 的「样式生命周期」）。载体：[评] 读 `client.js` 的 `startPainter` 返回的清理函数与 `addStyles` 的 `ensure` / `remove`；[机检] `node tools/check-overlay-layers.mjs` 钉住 `.atb_mgr_tip` 的置顶号。
- **R12 收藏只有一个写入口 `toggle(turn)`，触发点只有星标单击与轨道刻度右键；轨道上的 `click` 一律不监听、不 `preventDefault`。** 理由：左键是 dsh 原生跳转的唯一入口，接管它要么丢掉跳转、要么为分辨单击/双击把跳转拖慢半拍；右键不跟它抢，且不需要动 dsh 任何代码。载体：[机检] `test/routing.test.mjs` 的「轨道右键是收藏入口，且绝不接管左键跳转」（必须有 `contextmenu` 监听 + `preventDefault`，且源码不得出现 `addEventListener('click'`）。
- **R13 书签管理页的入口只准是 `sidebar.footer.action`（侧栏脚动作席位）与 `settings.section`（两处 id 同为 `SECTION_ID`；图标复用同一组件，禁止重注册 DSH 的 `sidebar.panel.icon` 工厂）；**禁止注册 `main` 面板、也禁止往 `sidebar.panellist` 塞面板行** —— 那两处一点就换主列 / 换页，用户要的是「当前页留在下面」的浮窗；浮窗只准 `createPortal` 到 `document.body` + `position:fixed`（与悬停气泡同源）**且必须半透明 + `backdrop-filter` 模糊**（只降 alpha 不能把背景正文变不可读，实测见 design.md §4b），不支持模糊时退回不透明；**席位几何与形态照抄宿主 + dsh-mobile 的 capacity contract v1**（`footFormFor(同排人数, 行宽)`、`margin:4px 2px`、paint-inset 边框），不许自己定宽高或只看 `wide` 定形；开合与几何只存本机 `localStorage`（不进 settings schema）。数据只走既有路由（`GET /` 聚合 + 会话 `PUT`/`DELETE`）；禁止新增配置项、禁止改 `subplugins/settings` 的 `lib/schema.mjs`、禁止 import 其它插件。** 理由：`sidebar.panellist` 只是图标清单（`main` 面板才是那行的真来源），面板行区没有公开槽或 `data-*` 契约 —— 硬注只能靠构建期哈希类名，违反 R4；`sidebar.footer.action` 是侧栏唯一为动作按钮开放的公开席位；同一 id 与同一个 `BookmarkManagerPage` 才不会两处漂移；设置页只放用户拍板项（settings 的 R1/R2/R3），跨插件耦合会让键名漂移。载体：[机检] `test/routing.test.mjs` 的「书签管理页：侧栏脚按钮开浮窗、当前会话页留在下面」+ 读 `client.js` 的 `apply` / `SidebarFootAction`。
- **R14 书签管理页的标题取客户端会话目录（`ctx.sessions.list` 的 `SessionSummary.displayTitle`）、工作区取 `ctx.workspaces`（分组键用 id/路径、显示名用 `WorkspaceView.title`）但只作分组头（卡片不得重复显示工作区、反查不到统一归「未分组工作区」）；点标题（或轮次 chip）只在 `status==='active'` 且有 summary 时经 `ctx.uiWorkspace.openSession(sessionId)` 打开会话，只有 `openSession` 真发起后才登记 pending jump（10 秒过期、带探测位置），画家在目标会话按 DSH 轨道的 10px/轮契约探测 `scrollTop`、等刻度进虚拟窗口后对 dsh 原生轨道按钮补一次 `.click()`（轨道未渲染时先等它出现，不拿正文行回退提前消费；轨道已出现但候选耗尽才退而 `scrollIntoView` 到用户提问行；`aria-label` 读不到数字时按 `data-index` + `railTurns` 回退轮次；waiting 也按 150ms 节流，唤醒延迟由 `nextWakeDelay` 纯函数给出，早退由 `wakePendingJump` 的 `setTimeout` 自唤醒、清理时取消）；浮窗入口给的 `close` 是收窗、设置页入口给的是 DSH 给的 `close`，都在登记 pending 之后调用 —— 否则会话会在浮窗 / 设置弹层后面打开，定位等于没做；删除必须是「一个全局编辑按钮」统一切换全页可删态，禁止逐卡编辑按钮。** 理由：标题是 dsh 会话日志投影出来的、工作区是会话所属目录的唯一可信来源，自造会与真实值漂移；跳转与定位都借 dsh 自己的机制（不改 dsh 代码、不新增 `click` 监听）；全局单编辑是为了防误触并省下每卡按钮的占位。载体：[机检] `test/routing.test.mjs` 的「点标题定位到书签」「点书签打开会话后自动定位：只借 dsh 原生按钮/滚动，不接管 click」+ 读 `client.js` 的 `jumpTo` / `consumePendingJump` / `@adg-jump-helpers` 纯函数 / `BookmarkManagerPage`。
- **R15 书签管理页的「活跃 / 已归档 / 已删除」三态必须以磁盘真值为准：会话日志文件（`session*.jsonl(.zstd)?`）还在才算活跃或已归档（再看 id 是否在归档集 `ctx.get('workspaceRegistry').archivedSessionIds`，兜底读 `<DSH_HOME>/storages/workspace.json` 的 `global.archivedSessionIds`），没有日志文件就是已删除；「维护」只逐条 `DELETE` `status==='deleted'` 的 sidecar。禁止让 `GET /` 再调 `sessionPersistence.list()`。** 理由：被归档的会话仍在 `sessions.list` 里、被删除的会话已从 `sessions.list` 消失但 sidecar 还留着，只有磁盘日志能区分二者；`sessionPersistence.list()` 要读全库 header，进页面会慢。载体：[机检] `test/routing.test.mjs` 的「GET 聚合：按磁盘真值标注 active / archived / deleted 三种状态」。
- **R16 书签管理页必须「一个全局编辑按钮」而非逐卡编辑、工作区只作分组头（卡片不得再显示工作区）、分组用稳定键（同名不串组、同组不拆组）、组名可折叠/展开且工具栏有一个「折叠全部/展开全部」按钮（折叠键按 tab 隔离、不跨页、面板重开保留）、进页面秒开（模块级缓存 stale-while-revalidate，不每次全量重扫）。** 理由：逐卡编辑按钮多、易误点且占位；工作区提升为分组后一屏能看更多会话，重复画在每张卡上是冗余；用显示名当键会串组/拆组、短 id 当组名不可读；分组多了需要一键收拢；每次进页面都全量重扫会卡。载体：[机检] `test/routing.test.mjs` 的「书签管理页：…按工作区分组」与「书签管理页：按稳定键分组、组可折叠/展开、一键折叠不跨页」+ 读 `client.js` 的 `BookmarkManagerPage`（`editing` 布尔、`collapsed` 集合、`groupKeyOf`、`toggleGroup`、`allCollapsed`、`collapsedGroups`、`aggregateCache`、`useMemo` 分组映射）。
- **R17 书签管理页的轮次问答预览必须与 dsh 的 `turnOutline` 同口径折叠会话日志、且只读不写：prompt/response 预算 50/120 字、只认 `source.kind==='user'` 首问、response 在 `turn/end` 提交最新 assistant 文本，镜像实现只在 `lib/outline.mjs`（不 import 任何 dsh 包）；`GET /` 只读日志、按日志签名缓存、坏帧/无 zstd 支持一律退化为空不抛；hover 气泡 `createPortal` 到 `document.body` 做 viewport-fixed，避开 `.atb_mgr_page` 的 overflow 裁切与弹层 transform 祖先错位。** 理由：自造预览格式会与"会话页轨道"显示不一致（同一轮两套字）；直接 import dsh 包会因包名随版本改名而脆断；预览是只读装饰，读日志绝不能引入写盘或 500。载体：[机检] `test/outline.test.mjs` 全表 + `test/routing.test.mjs` 的「GET 聚合：附带每个书签轮的问答预览」「书签管理页：hover 轮次 chip 弹出仿原生问答预览」「hover 预览定位（行为级）」+ 读 `index.mjs` 的 `sessionTurnPreviews` / `client.js` 的 `placeTooltip`。
- **R18 轮次注释只准存在同一 sidecar 的可选 `notes` 里（键=轮次号、值≤40 码点、`normalizeNotes` 丢弃坏项不 400），唯一入口只准是书签管理页轮次 chip 的右键（含「编辑」态）：注释跟书签同生共死；>40 字不保存并就地提示、不静默截断；写失败乐观回滚 + `console.warn` 且草稿留输入框；不改外观不加按钮，只在 chip 的 title / aria-label 补「右键写注释」、页顶说明补一句；轨道刻度右键仍是收藏开关，悬停预览不放注释。** 理由：另开存储会与书签漂移；别处右键已被收藏开关占用；多一个按钮或占位会破坏 chip 的简洁。载体：[机检] `test/bookmarks.test.mjs` 的 normalizeNotes / serializeStore 可选 notes 两侧 + `test/routing.test.mjs` 的 notes 路由两条与「书签管理页：轮次注释——同形 chip 显示、右键原地编辑、40 字上限、失败留草稿」「轮次注释：星标 toggle / 删书签也带 notes，取消书签即删注释」。

## 跨模块路由

| 你要做什么 | 先读 | 再读 |
|---|---|---|
| 改轨道上色 / 正文标记的选择器 | [design.md](design.md) 的「DOM 契约」 | [testing-guide.md](testing-guide.md) 的「未观测项」 |
| 改存储形状 / 上限 / 路径 | `lib/bookmarks.mjs`（唯一规则源） | [design.md](design.md) 的「核心数据模型」 |
| 改路由或同源栅栏 | `index.mjs`（栅栏写法与 `subplugins/settings/index.js` 同源） | [testing-guide.md](testing-guide.md) 的「用例总表」 |
| 加/改书签管理入口（侧栏脚按钮 / 浮窗 / 设置页） | `client.js` 的 `SidebarFootAction` / `BookmarkWindow` / `winPatch` / `SECTION_ID` / `jumpTo` | [design.md](design.md) §4b「书签管理页与浮窗」 |
| 改书签管理页的状态分类 / 维护 / 分页 | `index.mjs` 的 `listBookmarkedSessions` / `archivedIdSet` / `dirHasSessionLog` | [design.md](design.md) §3 的「聚合列表」与 §4b |
| 改轮次问答预览（hover 气泡 / 折叠口径） | `lib/outline.mjs`（唯一折叠源）+ `index.mjs` 的 `sessionTurnPreviews` | [design.md](design.md) §3 的「轮次问答预览」与 §4b |
| 改轮次注释（notes 存储 / chip 右键编辑） | [design.md](design.md) §4b 的「轮次注释」+ I19–I20 | [testing-guide.md](testing-guide.md) 的「未观测项」 |
| 改装载形状 | `install.*` 的 2b / 4c 段 | （同一种装法：稳定副本 + `dsh plugin add` + 读回断言三格） |

## 文档（真相与判据）

本模块三份文档：`subplugins/turn-bookmarks/AGENTS.md`（本文件，路由）→ [design.md](design.md)（设计与不变量）→ [testing-guide.md](testing-guide.md)（用例全表与未观测项）。三份都进 git、改了就原地更新，不建「最新稿」；过程件住 `.gitignore` 排除的 `docs-work/`，交付前清空。**文件在哪、各文件讲什么由 `dk` 代码索引覆盖（`.dk/map.txt` 每个文件一张卡），本模块不再另抄清单**；给人看的说明在根 `README.md`。

## 生效方式

**本模块是 dsh 插件，装进 profile 之后必须重启 dsh**（loader 按解析路径缓存 ES 模块），再在**新建对话**里验收；`client.js` 那半随 web 客户端加载，同样要重启。

判据分三层，缺一层就不算生效：

1. **包在不在**：`<DSH_HOME>/plugins/adg-turn-bookmarks/`（稳定副本）与 `<profile>/node_modules/adg-turn-bookmarks/package.json`（真目录）。
2. **被选没被选**：该 profile 的 `dependencies` 与 `dsh.profile.bundles` 里都有 `adg-turn-bookmarks` —— **装了 ≠ 被选中**。
3. **运行期生效没生效**：重启 dsh 之后，侧栏脚（设置上方）出现「书签管理」按钮、点它弹出浮窗而当前会话页不换；「更多 → 设置」里同一页也能列出书签；只有这一步能证明槽注册成功。

部署由 `install.*` 的 2b 段（把 `subplugins/turn-bookmarks/` 拷到用户根的稳定副本）与 4c 段（逐 profile `dsh plugin --profile <n> add file:<稳定副本>` + 读回断言）完成；文件集由 `tools/deploy-plan.mjs` 从该模块的 `package.json` 推导，两份脚本都没有手写清单。**注意 `install.sh` 覆盖同一批包**—— Windows 上装本模块走 `install.ps1`。

**未观测**：重启 dsh 后，收藏一轮是否真的让右侧轨道条变粉、点它是否跳到该轮、正文提问行左侧是否出现粉线；以及**侧栏脚（设置上方）那颗「书签管理」按钮**点一下是否只弹出浮窗、**当前会话页留在下面不动**，浮窗能否拖动（松手才记位置）、拖到视口边缘是否被夹回、点 × 与按 Esc 是否关掉、切会话 / 刷新 / 重启后开合与位置是否还在、顶部搜索框是否即时过滤（标题 / 短 id / 注释 / 轮次号）、浮窗里是否按**工作区分组**（组名可折叠/展开，刷新 / 维护 / 折叠全部在 ⋯ 菜单里）、卡上只留会话标题、按**活跃/已归档**分页、用**一个编辑按钮**统一删除、「维护」清掉已删除会话的书签、点标题/轮次是否打开会话并**自动定位到该书签轮次**且浮窗随即收起、**悬停轮次 chip 是否弹出与会话页轨道同字的问答预览**、**轮次 chip 的注释显示与右键编辑闭环**；「更多 → 设置」里同一页是否照旧可用。其中**「选择器 + 染色 CSS + 右键 preventDefault 在真机上成立」已用无头浏览器在真实 3080 页面上验证**（读数见 [testing-guide.md](testing-guide.md) 的「已在真机 DOM 上验证」），仍待装插件后验的是槽注册、书签读写、状态分类与随滚动的重染。量法见同文件「未观测项」。
