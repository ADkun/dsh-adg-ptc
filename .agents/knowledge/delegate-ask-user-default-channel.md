---
kind: decision
status: confirmed
topic: delegate
sources:
  - subplugins/delegate/lib/delegate.mjs（planToolFilter 的 ask_user 默认通道）
  - subplugins/delegate/test/delegate.test.mjs（D43）
  - subplugins/delegate/design.md（I12）
  - 2026-12-30 node --test --test-isolation=none test 73/73 通过
updated: 2026-12-30
---

**结论**：delegate 给了 tools（含空数组）时把 ask_user 作为默认保留的提问通道并入 allow，与 send_message 同口径，不算任务能力也不计入 autoAdded。

## 行为

- tools 省略：走纯 deny 分支，ask_user 不在 BUILTIN_DENY，子代理照旧继承。
- tools 给了：本机注册了 ask_user 且名单里没有时，在上下文工具之后、send_message 之前补入。顺序为点名工具、上下文工具、ask_user、send_message。
- namedTools / namedCount 只数点名工具，ASK_TOOL_NAME 与 CONTINUATION_TOOL 都不计；autoAdded 仍只记上下文工具。
- tools_note 追加一句说明，ask_user 是子代理向用户提问的通道，不是任务能力。

## 边界

- 没有显式关闭参数。给 tools 就带 ask_user；真要不带，需要另加开关。
- poteto-mode 的 worker.md 仍禁止子代理调用向人提问的工具。工具可用不代表子代理会用它提问。
- 改的是插件源文件。生效要重装子插件、重启 dsh、开新会话。

## 依据

- 通道口径与 send_message 一致，未新增布尔参数（Model the Domain、Laziness Protocol）。
- D43 通过 planToolFilter 与 tools_note 的公开结果断言行为（Test Behavior, Not Implementation）。
- 73/73 单测通过；未做真实挂载验证（Prove It Works）。
