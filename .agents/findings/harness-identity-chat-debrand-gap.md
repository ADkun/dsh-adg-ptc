---
kind: finding
status: tentative
topic: harness-identity
sources:
  - "D:/dsh/plugins/dsh-adg-ptc/subplugins/harness-identity/lib/brand-scrub.mjs:19-35（E1-E7/C1-C4 规则，审计锚点指向上游 6380eea）"
  - "D:/dsh/plugins/dsh-adg-ptc/subplugins/harness-identity/index.mjs:39-48（scoped assemble waterfall 抹词）"
  - "D:/dsh/plugins/dsh-adg-ptc/subplugins/harness-identity/AGENTS.md:43（R11 complete 段绝不遮蔽）"
  - "上游 yexi-by/dsh-unrestricted v0.2.19 commit 6380eea：chat complete persona 需要 complete:true shadow 才能脱敏"
updated: 2026-12-19
---

**结论**：harness-identity 已含上游 v0.2.19 的 E1–E7 / C1–C4 抹词规则；本轮 v0.2.20 没有新的去指纹规则，暂无必须合入项。但若将来要对 chat/minimal 这类 complete-persona 预设做中文品牌去指纹，当前 scoped waterfall 会被宿主在 waterfall 后还原，R11 又禁止遮蔽 complete 段，需按上游 6380eea 的思路在 harness-identity 中设计“保留 complete 标志的 sanitized shadow”，而不是简单扩展抹词词表。

本轮判断：无直接合入。上游 v0.2.20 只移除强制执行块里的长思考条款，与 harness-identity 职责无关。