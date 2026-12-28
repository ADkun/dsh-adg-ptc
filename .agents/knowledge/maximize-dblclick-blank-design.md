---
kind: decision
status: confirmed
topic: maximize
sources: 用户 2026-12-28 对 /grill-me 第 1 轮七问全答 A；subplugins/maximize/client.js；knowledge/conversation-region-contract.md
updated: 2026-12-28
---

**结论**：dsh-maximize 加「正文区空白处双击 → 进/退全屏」：只认 `[data-conversation-region="chat"]` 里的空白（排除控件、消息行、文字媒体、选区、滚动条、`.mz-dock`、空会话），双向生效；可见入口只有现有右缘按钮，title 补「也可双击空白处」。

## 七条定案

1. 痛点是速度、不是看不见入口：保留右缘细线按钮当唯一可见入口，双击只当快捷键。
2. 命中范围只认最近一层 `[data-conversation-region]` 值为 `chat` 的落点；不含输入框区（composer）、左右侧栏、顶栏、轨迹页。
3. 空白用排除法判：落点在可交互元素（button / a / input / textarea / select / summary / label / contenteditable / role=button|link|textbox|menuitem|tab）、文字与媒体（pre / code / table / img / video / canvas / svg / iframe / `[data-message-bubble]` / `[data-chat-flow-key]` / `[data-chat-flow-kind]`）里都不算；双击后有非折叠文字选区也不算。**不要用 `[tabindex]` 判**（ChatView 的 .scroll 带 `tabIndex:-1`，会把整块正文排掉）。
4. 双击滚动条（目标是 `[data-conversation-scroll]` 自身且坐标越过 clientWidth / clientHeight）与 `.mz-dock` 内的任何落点都不算空白。
5. 空会话不触发：region 里没有 `[data-chat-flow]` 就忽略。
6. 全屏内同样双击空白退出（双向，与 ESC、按钮共用 enter() / exit()）。
7. 可发现性只改 title：`enterHint` = 全屏（也可双击空白处）、`exitHint` = 退出全屏（也可双击空白处）；aria-label 仍用短的。

实现注记（2026-12-28 真机修两次）：选区守卫不是「有没有文字选区」，而是「选区矩形有没有盖住这次双击的点」（`getRangeAt(0).getClientRects()` 含 clientX/clientY 才排除）—— Chrome 真双击空白会把选区拉到 `"\n"`，也会拉到旁边的整词（见 `findings/selection-guard-must-trim.md`）。

## 不做的

不动 `HIDE_CSS`、ESC 退出、`surfaceState` 跨会话保持全屏、dock 样式与 z-index；不加常驻控件或设置项。

## 位置

代码在 `subplugins/maximize/client.js`（`isBlankDblClick` + 一个 `document` 上的 dblclick 监听）；DOM 依据见 `knowledge/conversation-region-contract.md`。