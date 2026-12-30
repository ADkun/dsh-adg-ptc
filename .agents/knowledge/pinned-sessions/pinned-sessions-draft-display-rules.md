---
kind: decision
status: confirmed
topic: pinned-sessions
sources: "用户逐条确认 2026-12-30（Q1–Q13）；subplugins/pinned-sessions/client.js（DRAFT_KEY_PREFIX/readDrafts/followMembers/read/buildRow/makeDraftIcon）；subplugins/pinned-sessions/design.md「草稿与空白会话标题」「状态指示」；subplugins/pinned-sessions/testing-guide.md（92 例）；@deepseek-ai/dsh@0.4.1-alpha.1 安装树 node_modules/@deepseek-ai/dsh-client-ui-conversation/lib/client.js（CONVERSATION_STORE_KEY/readConversationDraft/snapshotSchema/snapshotDraft/clearCommittedDraft）"
updated: 2026-12-30
---

**结论**：关注目录把宿主只读草稿作为准入、排序、行首单图标与空白会话标题的唯一草稿事实：带草稿的空白会话可进关注，草稿排在真实状态之后、点开暂留之前，图标优先级高于手动未读，且插件绝不写回草稿或宿主标题。

## 草稿判定与只读边界

- 来源是宿主 `localStorage["dsh.conversation.<sessionId>"]` 记录的 `JSON.draft`，兼容旧版字符串与快照 `{text, quotes}`。
- 判定：`text.trim()` 非空，或 `quotes` 是非空数组；纯空白文本、仅附件 / references 不算。展示文本把连续空白（含换行）折叠为单空格并 trim；仅引用时为 `""`。
- 插件只 `getItem`，无 `setItem` / `removeItem` / 改写；缺失键、坏 JSON、存储不可用一律当无草稿且不抛错。
- 每次 `read()` 从置顶 ∪ `list.ids`（缺省 `Object.keys(byId)`）∪ 暂留汇总一份 `Map<id, draftText>` 交给 `followMembers`；同一轮图标与标题共用它。同标签靠既有 DOM 观察 / tick 刷新，跨标签 `storage` 认旧四键、`null` 与 `dsh.conversation.` 前缀；不新增逐键 input 监听或轮询。

## 成员与排序

- 空白带草稿可进关注：置顶则留在置顶段，非置顶按草稿档；空白无草稿即使置顶或在跑也剔除；归档与 `origin==='subagent'` 仍优先剔除。
- 活跃段档位：待处理 0 > 运行中 1 > 子代理运行中 2 > 完成未读 3 > 只有草稿 4（`DRAFT_RANK`） > 点开暂留 5（`RETAINED_RANK`）。同档 `updatedAt` 倒序、id 升序。置顶段顺序不变。
- 发送首条消息后会话不再空白，按真实状态继续留场；清空未发送草稿后，仅靠草稿的空白行下一轮离场。

## 行首单图标与标题

- 所有关注行（含置顶）行首 16px 槽至多一颗：待处理黄点 > 运行转环 > 子代理转环 > 完成未读绿点 > 草稿铅笔 > 手动未读蓝点 > 空。`row.unread` 仍驱动右键已读 / 未读与读屏补充，但不决定成员与排序。
- 草稿铅笔是 14px 自绘内联 SVG（非 sprite），颜色 `--dsw-alias-label-tertiary`；八语言词表新增 `draft` 与 `newPrefix`。
- 仅 `blank && draft` 合成显示标题：可见标题为完整折叠草稿文本（仅引用则 `newPrefix + 工作区名`，无工作区用本地化 `group.ungrouped`），由既有 CSS 单行省略，不按固定字数或 JS 宽度截断。
- tooltip / 读屏标题用前 80 个 Unicode 码点，超长才补 `…`；`rawTitle` 保持宿主原值（空白为空串），重命名预填不被污染。非空白会话保留宿主标题，即使带草稿；合成标题只呈现在关注行，不写回宿主。

## 宿主草稿存储事实（读已装 DSH）

- 会话 store 键前缀是 `dsh.conversation`，每条会话一条 `localStorage` 记录；`readConversationDraft(sessionId)` 读取 `dsh.conversation.<sessionId>` 的 JSON。
- 记录的 `draft` 兼容旧版字符串，或经 `snapshotSchema` 校验的快照 `{text, references, quotes?, command?}`；快照由 `snapshotDraft` 生成，quotes 可选，**不含附件字段**（附件只活在当前输入框，不能作为跨会话草稿判据）。
- 宿主在草稿快照变化时通过 `persistDraft` 写入，提交时 `clearCommittedDraft` 清空；所以第三方只能只读该记录，写或清会与输入框持久化竞争。
