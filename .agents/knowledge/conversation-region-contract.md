---
kind: knowledge
status: confirmed
topic: dsh-dom
sources: "@deepseek-ai/dsh@0.4.0-rc.1 安装树 dsh-client-ui-conversation/lib/client.js（ConversationRoot）；dsh-client-ui-trajectory/lib/client.js 的 onDoubleClick；dsh-client-ui-workspace/lib/client.js 的 onDoubleClick；本机 dsh --version 2026-12-28"
updated: 2026-12-28
---

**结论**：会话正文区与输入框区靠 `[data-conversation-region="chat"|"composer"]` 区分；输入框座位（`[data-composer-seat]`）就在 `[data-conversation-scroll]` 内部，所以「只认正文区」不能用滚动容器当锚，得看最近一层 `[data-conversation-region]` 的值。

## 结构（读安装树 client.js，dsh 0.4.0-rc.1）

- 会话根：`[data-conversation-content][data-conversation-region="chat"][data-conversation-session]`
- 它的子级 `scrollBody` 就是 `[data-conversation-scroll]`，里面同时装着正文（Views）和 composerSeat
- 输入框座位：`[data-composer-seat][data-conversation-region="composer"]`
- 消息列：`[data-chat-flow]`；逐行 `[data-chat-flow-key]`、`[data-chat-flow-kind]`（user / steering / tool-call …）；用户气泡 `[data-message-bubble]`
- 空会话（hero 页）没有 `[data-chat-flow]`

## 用法

- 判「落点在会话正文区」：`e.target.closest('[data-conversation-region]')?.getAttribute('data-conversation-region') === 'chat'`
- 判「这一页有消息」：`document.querySelector('[data-chat-flow]')`
- 双击空白要避开的既有语义：轨迹页行（ui-trajectory 双击展开/收起）、工作区文件树行（ui-workspace 双击重命名）

## 已登记为契约

- 已装 dsh（0.4.0-rc.1）里 `data-conversation-region` 只有 `chat` / `composer` 两个值，轨迹页（`dsh-client-ui-trajectory`）不写这个属性。
- 它已是 `tools/check-dsh-dom.mjs` 的 CONTRACTS 第十条（2026-12-28 随 maximize 双击手势登记），被删或改名时那条预检会红；改总数的地方：根 `AGENTS.md` 命令节与 Quality Gates 表、`tools/AGENTS.md` 首段与命令节。
- 若以后 dsh 给别的页面也写上 `region=chat`，用它的地方要再加 `closest('[data-conversation-content]')` 守卫。
