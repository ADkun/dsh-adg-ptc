---
kind: decision
status: confirmed
updated: 2026-12-17
sources:
  - 用户 2026-12-17 三轮 grill-me 后确认的改造设计（不裁剪整份正文、状态机、压缩与改文口径）
  - dsh 0.3.0-rc.2 的 dsh-agent-loop src/agent.ts（agent/pre-step waterfall）与 src/runtime-context.ts（RuntimeContextProjection）
  - subplugins/super-power/index.mjs / lib/projection.mjs / lib/text.mjs / test/projection.test.mjs
topic: prompt-order
---

**结论**：超能注入已从 systemPrompt 的两段 section 改成 agent/pre-step 追加一条 `source.kind='super-power'` 的 user 提醒；每 agent 一份内存投影决定发全文、停用句还是重新激活句。

- 注入源只有 `$DSH_HOME/adg-super-power.md` 整份原样；`<SUPER-POWER INSTRUCTION BEGIN/END>` 与尾句都发，空文件不发。`thinking-framework` 不再作为第二来源被读取。
- 消息外壳是 `<system-reminder>\n…\n</system-reminder>`，`source.form` 为 `full` / `follow` / `stop`。`form` 不在 UI 的 known forms 里，所以聊天区只显示「上下文注入 · super-power」这一行；不要改成 `snapshot` 等已知 form。
- 状态投影照 `RuntimeContextProjection`：agent 创建时从 session 事件按 `source.kind` 找 surface 内最新一条（并向前找最近一份全文），之后只听 `session/event`；自己发的消息更新 retained，replacement 的 `sourceEventSeqs` 含其 seq 时置 null。pre-step 只读内存，禁止扫上下文文案，禁止每步落盘。
- 状态机：无提醒 + 开→发全文；无提醒 + 关→不发；全文/follow + 开→不动；全文/follow + 关→发停用句；stop + 关→不动；stop + 开→发重新激活句（只一句）。
- 压缩只认「replacement 把 retained 遮掉」：丢了且开→补全文，丢了且关→不发、之后再开按无提醒发全文。每压必发会在同屏留两份全文。
- retained 多记 `fullSeq`（最近一份仍在 surface 的全文）：replacement 只遮掉 fullSeq、没遮住其后的 follow/stop 时，保留 form 但清空 text/fullSeq；下次开回来重发整份全文（没有可比对的版本，按首份发、不带取代声明）。
- 改正文：mtime + size 缓存；文本变了→再发一整份全文，并带 `A newer SUPER-POWER INSTRUCTION follows. It replaces earlier versions.`，保住“改正文下一步即生效”。
- 开关点完在下一个 step 生效，不主动唤醒 agent；子代理仍按 `effectiveFor(header, off)` 实时跟父会话，开关表仍只记「关」。
- 安装脚本每次安装都用仓库种子无条件覆盖用户文件；要保留手改就先备份。旧「只种一次、文件归用户改」契约已废除。