---
kind: question
status: open
topic: pinned-sessions
sources: "subplugins/pinned-sessions/client.js（apply 的 storage 监听与既有 MutationObserver/tick；readDrafts）；subplugins/pinned-sessions/design.md「草稿与空白会话标题」；subplugins/pinned-sessions/testing-guide.md「未观测」；代码评审 2026-12-30"
updated: 2026-12-30
---

**结论**：同标签页键入草稿时关注行是否即时刷新尚未在真实 DSH 观测；当前同标签只靠既有 DOM `MutationObserver` 与 60 秒 tick 重读，跨标签才由 `storage` 事件触发。

## 已知

- `read()` 每轮现读草稿，`storage` 监听认 `dsh.conversation.` 前缀与 `null`（clear），跨标签变化可即时刷新。
- 同标签没有专门的 `input` 监听；`MutationObserver` 的配置是 `{childList:true, subtree:true}`，只观察节点增删，不观察 `characterData`。
- 若 DSH 的 Lexical 输入框只在既有文本节点里改字，不增删子节点，则观察到下次 tick 前不会刷新，最坏约 60 秒。

## 为什么没直接加 input 监听

- 已确认范围是复用既有 DOM 观察与 tick，不新增轮询；`readDrafts` 每轮会 JSON.parse 候选会话的整条 localStorage 记录，逐键同步刷新有性能代价。
- 是否真的需要补救取决于真实 Lexical composer 的 DOM 行为；未观测前不把推断写成缺陷。

## 量法

- 重启后的新会话里在原输入框键入一个非空字符，不切标签不刷新，观察侧边栏关注行是否出现铅笔 / 标题；分别在刚键入、停止 2 秒、等待 60 秒后读一次，并检查控制台是否报错。
- 同时清空到纯空白、发送首条消息各观察一次，确认草稿行去留与状态接管。
