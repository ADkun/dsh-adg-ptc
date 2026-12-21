---
kind: decision
status: confirmed
topic: turn-bookmarks
sources:
  - "2026-12-22 用户拍板：形态选 A、入口用注入、开合与位置跨会话保留"
  - "`subplugins/turn-bookmarks/client.js` 的 `apply` / `SidebarFootAction` / `BookmarkWindow` / `winPatch`（实现已落地，62 例单测全绿）"
  - "`@deepseek-ai/dsh-client-ui-sidebar` 的 `contract/slots.d.ts`：`sidebar.footer.action` 为 kind `list`、scope `root`、owner props 只有 `{ wide }`，渲染在 `.footArea > .footerActions`、设置席上方"
updated: 2026-12-22
---

**结论**：书签管理入口定为**侧栏脚的 `sidebar.footer.action`**（设置上方一行，宽/窄两态都在），点它只 `createPortal` 一个自家浮窗、**当前会话页留在下面**；形态取 A 骨架 + 搜索框（398×566、可拖可关、⋯ 菜单收刷新/维护/折叠全部），开合与位置存 localStorage 跨会话保留。**注册 `main` 面板或往 `sidebar.panellist` 塞面板行都会把会话页换掉，两条都不能用。**

## 为什么是这个入口

- `sidebar.panellist` 只是**图标清单**：DSH 的 `sidebar.panel.icon` 按 id 渲染那颗图标，侧边栏那行真正的来源是 `main` 面板注册 —— 点行 = `selectPanel` 换主列。
- 面板行区**没有公开槽、也没有 `data-*` 契约**（导航行全是构建期哈希类名），只能靠 locale 文案的 `aria-label` 认；硬注违反插件 R4（禁用哈希类名、只用公开 `data-*`）。
- `sidebar.footer.action` 是侧栏唯一为**动作按钮**开放的公开席位（第一方 `dsh-client-ui-cordis` 的入口就在那儿）：自家按钮、自家 click、零 DOM 注入、零抢宿主事件。代价是位置在侧栏脚而不是面板行 —— 换来「点一下不丢当前页」。
- 要挪回面板行，得先等宿主开放公开槽或 `data-*` 契约。

## 形态取舍

- **A 分组小窗**（采用）：页面 IA 原样搬入（活跃/已归档、工作区分组、轮次 chips、编辑态），次要动作进 `⋯` 菜单；再补一条搜索框（取 C 的长处：标题 / 短 id / 注释 / 工作区名 / 轮次号即时过滤）。
- **B 右缘抽屉**（否）：钉在右缘时正好盖住右侧轨道条，而轨道条是书签的另一张脸。
- **C 搜索气泡**（否）：只有搜索，翻不了工作区、维护与编辑没有落点。

## 落地口径

- 浮层：`createPortal(node, document.body)` + `position:fixed` + `z-index:1199`（控件弹层带，登记在 `tools/check-overlay-layers.mjs`），`⋯` 菜单容器内 `z-index:1` 登记在 LOCALS。
- 几何：模块级 `{open,x,y,w,h}`，键 `adg-turn-bookmarks:window`；`clampRect` 夹进视口（最小 320×420、距边 8px），`readWinPref` 清洗形状，拖动只在 `pointerup` 落盘。
- Esc 走冒泡阶段 + `defaultPrevented` 放行，注释输入的 Esc 优先；「更多 → 设置」里仍是同一页（整页形态，`props.close` 关弹层）。

## 席位是共享横排：形态由「同排人数 + 行宽」定，不是自己定（2026-12-22 补）

`sidebar.footer.action` 那条横排里还坐着 dsh-mobile 的「移动访问」与宿主的「更多」，**它既没有 gap 也没有内边距**。所以：

- 几何必须照抄宿主那一行：`margin:4px 2px`（邻居靠这个对称留白）、`border-inline:3px 透明 + background-clip:padding-box` 的 paint-inset 写法、`14px/22px`、`gap 6px`、42px 标签行或 36×36 图标靶（12px 圆角）。自己定 `width:100%` + 无 margin 就是一眼看得出的错位。
- 形态由 `footFormFor(同排人数, 行宽)` 判：`count > 2` 一律图标靶；否则 `rowWidth ≥ count*112 + (count-1)*4 + 16` 才用标签行（一个占位 128px、两个 244px）；量不到行宽退图标靶。规则与 dsh-mobile 的 capacity contract v1 同值 —— **两套规则同输入同输出，才不会出现「一个带字、两个光秃」**。
- 读数（`_tmp/footer-seat-check/check.mjs`，直接从两个插件的真实 CSS + 真实判定函数生成对照页）：五档行宽 × 三档人数 = 15 例，每例比较「形态 / 高度 / y」，**15/15 对齐、0 不一致**。默认 236px 侧栏 + 三个占位 ⇒ 三颗全是 36×36 图标靶。
- 实现要点：按钮挂 ResizeObserver + MutationObserver（观察那条横排的 childList / style / class / hidden）重算形态，并带 `applying` 防自激；`display:contents` 的槽口要跳过再往上找真正的横排。

## 未观测

**未观测**：真机上点侧栏脚按钮是否只弹浮窗而会话页不动、拖动/夹边/记忆是否成立、搜索是否即时过滤、⋯ 菜单与注释 Esc 的先后是否符合预期。量法：`install.ps1` → 重启 dsh → 新会话，按 `subplugins/turn-bookmarks/testing-guide.md` 的「未观测项」逐条核；本次只保证 62 例单测与机检（`node --test test`、`check-overlay-layers`、`check-subplugin-deploy`）通过。