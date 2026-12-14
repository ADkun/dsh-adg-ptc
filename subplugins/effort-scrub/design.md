---
title: effort-scrub 模块设计
owner: adg-ptc 维护者
status: current
last_reviewed: 2026-12-14
---

# effort-scrub（`adg-effort-scrub`）设计

把 composer 模型位上的「按住左键左右拖」接到已有的模型选择服务上：拖动中连续预览档位，松手提交一次。省掉官方三步（点模型位 → 点推理等级 → 点档位）。

## 职责与边界

负责：在浏览器里识别模型位上的指针手势、画出浮层滑块、把选中的档位提交给当前会话的模型选择服务。

不负责：渲染或替换官方模型位（按钮的点击、aria、档位文案都仍归官方）；档位的定义与合法性（那是模型元数据与适配器的）；持久化（提交走官方 `ModelDirectory.select`，会话事件与全局默认由宿主写）；`/model` 弹窗（保持原生下拉）。

## 依赖关系

- 依赖：`@deepseek-aidsh-client-ui-model-selection` 注册的客户端服务 `ctx.modelDirectories`（经 `directoryFor(sessionId)` 拿会话目录，`store` 读快照，`select()` 提交）。这是**运行时服务依赖**，不是包依赖：本包 `peerDependencies` 为空、`client.js` 不 import 任何模块。
- 依赖：DSH Web 客户端的公开 DOM 契约 —— 模型位按钮内的 `[data-provider-id]` / `[data-model-id]`（模型名 span）、按钮的 `aria-haspopup="menu"`、会话号 `[data-conversation-session]`。
- 被依赖：无（没有模块 import 本包；它不注册工具、不开路由）。
- 跨模块改动路由：改档位口径先读官方 `dsh-client-ui-model-selection` 的 `ModelSelect.tsx`（`effortChoices` / `chooseEffort`）；改装载形状读 `install.ps1` 的 2b-14 / 4c-28 / 4c-29。

## 核心数据模型

### AnchoredTrigger（句柄型）

一次「按下 → 提交/放弃」的短生命周期现场。对外不可见，必须自带超时回收：任何分支都不得把它留在内存里或把浮层留在屏幕上。

- 属性：`trigger`（模型位按钮）、`target`（按下时的事件目标，提交时用它反查会话号）、`levels`（按下那一刻的档位快照）、`index`（预览中的档位）、`startX` / `startPos`（手势起点）、`innerWidth`（轨道内宽，拖动开始时量一次）、`position`（0..1 的连续位置）、`pointerId`。
- 状态机：

```mermaid
stateDiagram-v2
    [*] --> Armed: pointerdown（档位 ≥ 2）
    [*] --> Idle: pointerdown（档位 < 2 或找不到模型位）
    Armed --> Dragging: |dx| ≥ 6px
    Armed --> Idle: pointerup（未达阈值 → 放行原生点击）
    Dragging --> Committing: pointerup
    Dragging --> Aborted: Esc / pointercancel
    Committing --> Linger: 提交成功
    Committing --> Error: 提交失败
    Linger --> Idle: 620ms 定时
    Error --> Idle: 2600ms 定时
    Aborted --> Idle: 立即
```

  - Armed 不是「按住就改档」：它在等 6px 位移判据，什么都没画。
  - Linger 只做两件事：把填充条在 190ms 内平滑吸到档位坐标，再在屏上停一会儿；**这 620ms 只是「没人再动」才作数** —— 新一次拖动接上时立刻取消待收起的定时器，且 `close()` 在拖动中一律不生效（不是取消一次、是随时可以被接管），所以松手后再拖是无缝续上的，浮层不会在拖动中途自己消失；不写任何文字（标题行已删，档位看标签行），也不是可交互状态（浮层 `pointer-events:none`）。
  - Error 是**自己会走完**的状态：失败必须由定时器收回，不允许停在屏幕上等下一次手势。
- 不变量：
  - I1 未进入 Dragging 的那次点击必须原样抵达官方按钮（本插件不改写 pointerdown，也不在那个分支上吞 click）。
  - I2 一次 Dragging 到多提交一次 `select`。
  - I3 任何分支都必须在 Linger / Error 的时限内回到 Idle，且回到 Idle 时浮层透明、按钮上的拖动痕迹属性被移除。时限从**最后一次松手**起算：拖动中到点的计时器不生效（`close()` 判 `drag`），新一次手势一开始就把旧的收起作废。
  - I4 档位候选与当前值只来自 `ctx.modelDirectories` 的快照（`directory.store.getSnapshot()`）；禁止解析 `title` / `aria-label`（模型名本身含「 · 」）。快照是**实时同一对象**，只读，绝不调 `set` / `update`。
  - I5 锚点 / 服务 / 档位三者任一不满足 → 一条监听都不挂、一个像素都不画（静默失效，官方行为 100% 原样）。
  - I6 `dispose()` 之后：document 上的 8 个监听全解绑、3 个定时器全清、浮层/提示/样式三个节点全摘。
  - I7 只认公开 DOM 契约（`data-*` 属性）；禁止类名选择器（构建期哈希，每版都变）。

### Level（不可变值对象）

- 属性：`id`（稳定标识，合成档位是 `provider-default`）、`name`（显示名）、`value`（提交给适配器的值；`undefined` 表示**不发 effort 字段**）。
- 不变量：
  - I8 顺序与官方菜单同口径：没声明 `defaultEffort` 时最前面补一行 `Default`（value 为 `undefined`）；声明了 `defaultEffort` 就只列 `reasoning.efforts`。
  - I9 提交体里不得出现 `reasoningEffort: undefined`（`choiceFor` 对 `undefined` 返回空对象）。
  - I10 浮层唯一的文字是失败原因，由 `errorText(outcome)` 产生、经 `textOf()` 落到字符串；`outcome` 是提交结果对象、**不是文本**，非字符串一律落回兜底句（曾经因此把 `[object Object]` 印在档位名上）。
  - I12 几何只有一条映射：`NUB + p*(100% - NUB)`。填充条右缘、每个标签的 `left`（`tickLeft` + `translateX(-50%)`）、手指的拖动行程（`travelOf = 轨道宽 - NUB`）三者同源 —— 滑条停在任一档位时，右缘与标签中心必然重合（实测 2/3/4/5/8 档全为 0.0px），手指走 30px 边缘也走 30px。禁止用 `space-between` 摊标签（那按文字宽度摊，`Low`/`Off`/`Minimal` 会歪 7–11px），也禁止给标签行或轨道加 padding/border（两个 `100%` 就不再参照同一盒子）。中间档位永远严格居中；首末标签居中会超出面板时退回贴边（宁可让位中心，也不许画到面板外）。
  - I11 配色只有一个来源 `colorAt(t)`（一条 HSL 锚点色带）：拖动中用**连续位置**取色、档位用**坐标** `i/(n-1)` 取色。禁止再写第二套「档位 → 固定颜色」映射表 —— 那样档位一多（例如 8 档）就会挤成 4 种颜色、且每到阈值跳一次色。

## 对外接口

无公共 API：不注册工具、不开路由、不导出给别的插件。

唯一对外耦合是两张契约，变更时两边一起改：

| 契约 | 形状 | 谁负责 |
|---|---|---|
| 模型位 DOM 锚点 | 按钮内含 `[data-provider-id]`/`[data-model-id]`，按钮带 `aria-haspopup="menu"`；会话号在祖先 `[data-conversation-session]` 上 | DSH Web 客户端 |
| 模型选择服务 | `ctx.modelDirectories.directoryFor(sessionId)` → `.store.getSnapshot()`（同步、无参、返回同一对象，**没有 `get`/`peek`**）读 `ModelDirectoryState`；`.select({provider, model, reasoningEffort?})` 提交 | `dsh-client-ui-model-selection` |

## 非功能红线

- **性能**：手势路径全是 O(1) 纯函数；拖动中只写 CSS 自定义属性（`--p` / `--c1` / `--c2`），不读写布局；星尘是一串预先算好的 `radial-gradient`（一次生成、34 颗），不做逐帧重算。来源：拖动是 60fps 路径，任何 per-frame 的 DOM 查询都会掉帧。
- **一致性**：档位映射的唯一真相是 `bandIndex()` 与 `positionFor()`；任何新样式/新交互都必须走这两个函数，禁止就地再写一套取整规则。载体：[机检] `test/pure.test.mjs`。
- **安全与隐私**：不读凭据、不发网络请求、不落任何持久化 —— 唯一写入是 `localStorage` 的一个提示标记（`adg-effort-scrub.hint`）。载体：[机检] `test/contract.test.mjs`（无 `fetch` / 无 `require`）。
- **可维护性**：与官方 UI 的耦合只有上面两张契约，失效形态是**静默退化**（手势没了，其余照旧）；契约一旦漂移由 `test/contract.test.mjs` 与真机闭环发现。载体：[机检] + [人]。
- **可发现性**：手势本身不可发现，所以有一次性悬停提示（0.8s，成功后永不再现）；不做开关、不做常驻控件（用户定稿）。
- **位置只由填充条的右缘表示，不画旋钮**（2026-12-14 用户要求去掉）：旋钮的 `left` 一旦有过渡，拖动中它就会比填充条慢半拍（填充条每帧直接跟手，过渡让它追在后面）；而一个每帧都在变的属性本来就不该有过渡。去掉之后位置信息没有损失 —— 填充条的右缘就是位置。
- **配色是一条连续色带**（冷灰 → 青绿 → 青 → 天蓝 → 靛 → 紫 → 品红，HSL 锚点线性插值）：拖动中每帧按位置取色，所以换色没有"到阈值一下变"的跳变；档位 i 取 `i/(n-1)` 处的颜色，所以**有几档就有几种颜色**（2 档就是两端、8 档各不相同）；档位标签也都用自己那种颜色（未选中压暗到 45%）。**每个标签的中心必须落在自己的刻度上**：绝对定位到 `tickLeft(i, n)` 再 `translateX(-50%)`，与填充条右缘共用 `NUB + p*(100% - NUB)` 这一条映射。曾经用 `space-between`（那是按文字宽度摊的），于是 `Low` / `Off` / `Minimal` 这些短标签的中心并不在刻度上，滑条停在档位时肉眼可见地歪（2026-12-14 用户报的）。代价是两端的标签会探进面板内边距：`Default`（约 38px 宽）在刻度 0 上左缘落在面板左边界内 3px，仍在面板之内、不会被裁（面板没有 `overflow:hidden`）；实测 2 / 3 / 4 / 8 档全部档位的「填充条右缘 − 标签中心」都是 0.0px。浮层背景是当前色的 0.2 透明度做中心光晕、到 72% 处淡成透明，露出下面的深色底 —— 光晕跟着档位一起走，不是固定配色。
- **每帧都在变的属性一律不加 CSS 过渡（唯一例外是松手后的宽度吸附，见下一条）**：这条是从两个真机 bug 上换来的（旋钮的 `left`、填充条的 `background` 都栽过）。开合动画只作用在 `opacity` / `transform` 上，且只在显示/隐藏时发生。
- **唯一允许的过渡是「松手之后」的宽度吸附**（`width .19s`），由 `data-snap` 开关控制：拖动开始必定置 0，松手提交时置 1。这样既平滑又不跟手打架 —— 由 R10 用例钉住两个方向。
- **浮层不写标题**（2026-12-14 用户要求）：没有「已切到 X」、没有「← 降 / 升 →」、没有「✓ 已切换」—— 位置看填充条、档位看标签行、结果看胶囊自身变化。腾出来的空间给滑条：轨道 14px → 21px（1.5 倍），整块面板 64px 高、300px 宽。**唯一的例外是失败原因**：那是用户唯一能知道「为什么没生效」的地方，照旧显示并自己在 2.6s 内收起。

## For Agents

- 动手前先读：本文件「核心数据模型」的两个对象与 I1–I9；再读 `client.js` 顶部的注释（为什么是 DOM 手势而不是官方槽位）。
- 绝不能做：改官方按钮的渲染/点击语义；在拖动中调用 `select`（一次拖动只能一次）；把档位从显示文本里解析出来；用类名选择器；给浮层留一个「常驻」分支。
- 停并升级人类：官方模型位的 DOM 契约变了（`contract.test.mjs` 或真机闭环报错）；`ctx.modelDirectories` 不再可用；需要改动官方包才能继续。

## 测试与验证

见 [testing-guide.md](testing-guide.md)：纯函数用例、手势状态机用例、源码契约、以及只能在真机上量的人工项。
