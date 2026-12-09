---
title: scroll-memory 模块设计
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-09
---

# design.md — scroll-memory（设计与不变量）

## 它是什么

一句话：**每个会话记住你上次读到哪，下次打开这个会话时自动回到那里**，而不是每次都落到底部（最新一条）。

dsh 的聊天气泡滚动位置只活在内存里：客户端 ui-chat 的 `apply.ts` 有一张 `chatScrollPositions: Map<会话id, ChatScrollPosition>`，会话间来回切时靠它把位置对回去；但这张 Map 关掉 dsh 就没了，重开每个会话都从底部开始。本插件把同一份「阅读位置」持久化到浏览器 `localStorage`，在会话再次激活、且 dsh 已经把它拉到底之后，把视图对回保存的锚点。

**目标**：跨「关掉 dsh 再打开」「切走再切回」都保留阅读位置。用户读长会话读到中间，关掉去干别的，回来能接着读，不用重新翻。

**非目标**：不做跨设备 / 跨浏览器同步（位置是这台机器这个浏览器的界面偏好）；不记忆「贴底」这种无意义状态；不接管、不改写 dsh 自己的内存记忆（只补它缺的那份持久化）；不新增设置项、不新增路由、不落会话目录、不注册工具。

## 为什么只用 DOM + localStorage，不碰 dsh 内部

dsh 把 `chatScroll.save / read` 只注入给 ChatView 组件（`ChatViewInjected` 的一项），第三方插件拿不到那份 Map，也没法在它的读取里塞初值。但 dsh 还原位置用的**锚点本身是公开 DOM 契约**：

| 契约 | 含义 | 谁在用 |
|---|---|---|
| `[data-conversation-scroll]` | 会话的滚动容器（`scrollBody`，它的 `scrollTop` 就是阅读位置） | dsh 的 view-binding、use-chat-viewport 都用它当 scroller |
| `[data-conversation-session]` | 这个滚动容器属于哪个会话（属性值就是会话 id） | ConversationContent 渲染时写在滚动容器的祖先上 |
| `[data-chat-anchor-key]` | 每条消息行 / 组行上的稳定锚点键 | dsh 的 `capturePosition` / `anchor` / `restore` 正是靠它 |
| `[data-chat-following-tail]` | dsh 自己此刻是否正在贴尾（吸附到底） | 本插件据它判断还原是否已可收手（要等它消失） |
| `[data-composer-seat]` | 输入框 / 编辑器座位；落在它里面的按键属于「打字」不是「翻页」 | dsh 的 use-chat-viewport 同用它做按键归属豁免；本插件据此不在输入时误判为用户要中断还原 |

只要照这几条公开契约读 `scrollTop` 与行的 `getBoundingClientRect`，本插件就能得到与 dsh 同构的 `{ anchorKey, anchorTop, scrollTop }` 三元组，不需要 import 任何 dsh 模块。位置又天然属于浏览器本地（pinned-sessions 的折叠状态也放 `localStorage`，同一口径），所以不需要宿主路由、不需要 sidecar 文件。`index.mjs` 因此是空的。

## 数据模型

一条存储 = 一个 `localStorage` 键 `STORE_KEY`（值是一段随机串，避免与别的插件撞键），形状：

```
{ "v": 1, "s": { "<会话id>": { "a": "锚点键", "o": 行距视口顶的偏移, "t": 原始 scrollTop, "u": 更新时间 } } }
```

- **锚点优先于像素**：还原时先按 `a` 找到那一行，把它的顶对到 `o`；只有找不到该行（虚拟列表没渲染它、或历史窗口没加载到）才退回原始 `t`。这样即使会话期间消息重排、高度变化，也能回到「同一行、同一位置」，而不是「同一个像素」。
- **上限与淘汰**：最多 `MAX_ENTRIES` 个会话；写入超限时按 `u` 淘汰最旧的若干个（`putEntry`）。`u` 取**墙钟** `Date.now()`（不是 `performance.now()` —— 后者相对本次页面加载、跨重启归零就不可比），淘汰顺序因此跨重启仍然正确。避免 `localStorage` 无限增长。
- **贴底不记**：`capture` 若判 `nearBottom`（离地 `BOTTOM_THRESHOLD` 像素内，与 dsh 的跟随阈值同量级），返回 `{ bottom: true }`，落盘时**删除**该会话条目（`removeEntry`）。底部即 dsh 默认行为，记它冗余，还会让「想回到底」被陈旧锚点劫持。
- **容错**：`parseStore` 对坏 JSON / 缺字段 / 类型不对的条目一律丢弃、绝不抛；`serializeStore` 对空表返回空串（调用方据此删键，不留空对象）。

## 为什么能盖住 dsh 的自动到底

dsh 客户端 ui-chat 的 use-chat-viewport / use-chat-reading 里，会话打开时走 `restore()`：`store.read()` 为 `null`（重开时 Map 空空）就 `followTail()` —— 把 `scrollTop` 设到最底。之后它有三种可能再抢回底部：初始布局 / 图片撑高触发的 `onResize`（只要它还以为自己在贴尾）、以及它自己约 `500ms` 一次的滚动采样（`SCROLL_SAMPLE_INTERVAL_MS`，采样后才把「贴尾」改成「不在贴尾」）。

所以本插件不指望「设一次就完事」，而是：

1. 检测到会话切换（或首次识别到滚动容器）→ 读该会话的存储条目；有才起还原循环，没有就把控制权完全交给 dsh（保持它落底）。
2. 还原循环跑在一个 `requestAnimationFrame` 帧循环里，窗口 `RESTORE_WINDOW_MS`：每帧重新量锚点行的当前位置、把 `scrollTop` 往「让锚点行对齐到 `o`」的目标推（`desiredTop`）。这样 dsh 这期间的任何一次重排 / 回底都会被下一帧盖回来。窗口在内容变高（图片撑高、历史行陆续进 DOM）时顺延一个 `RESTORE_WINDOW_MS`，总时长硬顶在 `MAX_RESTORE_MS`，慢加载的长会话因此不会被过早的时限误判为放弃。
3. **收手条件**：连续 `SETTLE_FRAMES` 帧「**真正找到锚点行**、目标与当前 `scrollTop` 差 <= 1、且容器上不再有 `[data-chat-following-tail]`」→ 判定落位、停（行还没渲染时的原始-`t` 回退不算落位）。或到（顺延后的）时限停。
4. **让位于用户**：还原期间只要收到 `wheel` / `touchstart` / `pointerdown` / 翻页键（`onIntent`）就立即 `stopRestore()`，把视图交还用户 —— 程序绝不和正在滚动的人对着抢。

程序化设置 `scrollTop` 会触发 dsh 的滚动采样（它视为「读者移动」），于是它自己也会把贴尾改成 false、并把当前位置 capture 回它内存里的 Map —— 和本插件保持了一致，不会互相打架。（依据 dsh 客户端 use-chat-viewport 按「位置差」判 `movedByReader`：`|top − min(observation.top, floor)| > 0.5` 即视为读者移动；这是行为耦合、不是 `data-*` 公开契约，dsh 若改判归属，还原会退化成只能靠时限收手。）

## 会话识别与自愈

滚动容器是单实例、随选中会话就地换内容：会话 id 写在容器的祖先 `[data-conversation-session]` 上，切换时改的是这个属性值。因此：

- `findScroller` 取第一个「能解析出会话 id」的 `[data-conversation-scroll]`（避开首页 / 无会话时那个空容器）。
- `refresh` 比对当前会话 id 与上次：变了就 `beginRestore`（先清掉欠着的保存，再按需还原）；容器换了就重挂监听。
- 触发 `refresh` 的三条路：`MutationObserver`（监听 body 子树 + `data-conversation-session` 属性变化，帧内合并）、每 `600ms` 一次的 `setInterval` 兜底、以及启动时一次。三者都廉价（`refresh` 只做几次 `querySelectorAll` 与字符串比较）。

## 状态机（每个已挂载实例）

| 状态 | 触发 | 动作 |
|---|---|---|
| 空闲（无容器 / 无会话） | 找不到容器 | 解绑滚动监听；清 `activeSession` |
| 识别到会话、无记忆 | `refresh` 发现新会话、存储无条目 | 不动 `scrollTop`，交给 dsh 落底 |
| 还原中 | `beginRestore` 读到条目 | 帧循环每帧对锚点；收手 / 让位 / 超时则停 |
| 保存中 | 用户或程序滚动后 `SAVE_DEBOUNCE_MS` 静止 | `flushSave`：校验会话号没变，捕获并落盘（贴底则删条目） |

## 不变量

- **I1** 只用 `localStorage` 一个键存位置；`index.mjs` 不注册路由、不落盘；`client.js` 不自带 import、不 `require`、不 import 别的插件。
- **I2** 位置表示为 `{ a 锚点键, o 行内偏移, t 原始 scrollTop }`；还原优先按锚点行对齐，找不到行才退回 `t`。
- **I3** 贴底（`nearBottom`）不记忆：落盘时删除该会话条目，而不是写一个底部位置。
- **I4** 还原有界：最长 `RESTORE_WINDOW_MS`；连续 `SETTLE_FRAMES` 帧落位且不再贴尾就停。
- **I5** 还原让位：收到滚轮 / 触摸 / 指针 / 翻页键立即停止还原。
- **I6** 落盘绑会话：`onScroll` 记下触发时的容器与会话号，`flushSave` 写前比对，容器已换会话就丢弃这条。
- **I7** 卸载回收：`dispose` 断开观察器与定时器、移除滚动 / 意图 / window 生命周期监听。
- **I8** 只认公开 `data-*` 契约与主题无关的行为，不按类名 hash、不读别的插件 DOM、不 `!important`、不写死本机绝对路径。

## 明知不做的事（取舍，不是遗漏）

- **不跨设备同步**：位置写进浏览器本地，换机器 / 换浏览器就是新的一份。要跨设备得落会话目录并加路由 + 权限，代价远大于收益（位置本就是个界面偏好）。
- **不加载历史去够旧锚点**：如果保存的锚点行在当前加载窗口之外（会话变得很长、用户很久以前读到很早的地方），本插件退回按原始 `t` 尽量靠近，不主动触发 dsh 的「加载更早」翻页 —— 加载更早要经 dsh 自己的 pager，强插会把 dsh 的滚动状态搞乱。dsh 自己的内存还原也是同样的「找不到行就退回原始 top」。
- **不管多标签页**：同源多标签各自 `localStorage` 读同一份，谁最后滚谁覆盖；这是浏览器本地存储的固有取舍，不做标签间同步（`storage` 事件广播）以免引入回声。
- **不记忆选择态 / 折叠态**：那是别的偏好，归各自的模块（如 pinned-sessions 只管折叠）。
