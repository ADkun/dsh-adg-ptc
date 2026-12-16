---
kind: finding
status: confirmed
sources: 实测 2026-12-16（工作区 dsh-adg-ptc / DS-Bot / dsh-adg-compact / ~/.dsh/skills/agent-sediment）；本会话 system-reminder（.agents/AGENTS.md 被按需注入）
updated: 2026-12-16
topic: sediment
---

**结论**（2026-12-16 实测时点）：两本账当时是「平铺 + 一张手工索引」，规模远未失控，但漂移已有三条；同会话测到的「嵌套 AGENTS.md 逐层全部注入」直接支撑了两级账本落地——形状与判据见 `knowledge/agent-sediment-two-level-ledger.md`。

## 依据（实测）
1. 规模：本仓库 11 文件（knowledge 4 / findings 6 / 索引 1），索引 2589 字符；dsh-adg-compact 10 文件；DS-Bot 6 文件（全在 `.agents/skills/`）；default-workspace 3 文件。
2. 索引读取成本线性：本仓库每条约 200–250 字符（摘要是长句），推算 100 条约 20–25k 字符、300 条约 60–75k 字符。
3. 格式漂移：索引实际是表格（`状态 | 摘要 | 文件`），技能正文写的是「一行一条：状态＋摘要 → 相对路径」；同一主题的摘要被写两遍（文件首句结论 + 索引行）。
4. 可达性漂移：本仓库根 `AGENTS.md` 里 `grep -n '\.agents' AGENTS.md` 无输出 —— 索引对「只读根 AGENTS.md 的人」不可达；技能说「缺指针才追加」，现实中没追加。
5. 技能包只有 `SKILL.md`（4797 B），无 `scripts/`、无 `references/`：所有判定（是否需要合并、是否算孤儿、是否重复）都落在模型身上，没有可复现的判据。
6. 机制：本会话读 `.agents/` 下文件后，平台把 `.agents/AGENTS.md` 作为目录级指令注入（system-reminder「These instructions apply to work under `.agents`」）⇒ 子目录 AGENTS.md 会被按子树自动送达。

## 边界
- 只量了 4 个工作区；持有更多历史的工作区未采样。
- 「注入」只在本机 dsh 会话实测；其它 harness 的嵌套指令文件行为未核。
- `.agents/skills/`（资产那一侧）已经是「一技能一目录」的分层，未计入账本规模，也不在「平铺」的问题范围内。