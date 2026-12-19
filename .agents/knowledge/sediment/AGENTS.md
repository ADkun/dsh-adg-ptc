# knowledge / sediment

2 条 · 2026-12-20 · 由 `sediment.mjs index` 生成，别手改。

| 状态 | 结论 | 文件 |
|---|---|---|
| confirmed | 账本改成「永远两层 + 写前必查重」，判据从模型自觉搬进 `scripts/sediment.mjs`；分桶只在同一 topic 出现第二条时自动发生，不设任何数量上限。 | `agent-sediment-two-level-ledger.md` |
| confirmed | 注入式技能的正文必须自带一条脚本锚点 `node "${DSH_HOME:-$HOME/.dsh}/skills/agent-sediment/scripts/sediment.mjs"`，下文命令接在它后面；这条前缀只对按 DSH 约定装在 `$DSH_HOME/skills` 的人成立，换 harness 或换技能根要人手动改。 | `injected-body-script-anchor.md` |
