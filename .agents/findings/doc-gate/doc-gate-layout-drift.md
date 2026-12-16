---
kind: finding
status: confirmed
updated: 2026-12-16
sources:
  - node skills/adg-doc-criterion/scripts/check-docs.mjs . 的汇总行（35 条 LAYOUT + 3 条 LINENO）
  - 同一命令在 HEAD 的干净 worktree 上跑：35 条 LAYOUT（其余为 untracked 的 .agents/）
topic: doc-gate
---

# 文档合规门与仓库现行布局有历史偏差

结论：`check-docs.mjs` 对本仓库始终不是 exit 0 —— 35 条 `LAYOUT` 来自「技能要求版本区文档放 `<单元>/docs/`」与本仓库「`design.md` / `testing-guide.md` 放模块根」的既定布局冲突，另有 3 条 `LINENO` 在 `.agents/findings/http-fence-triplicated.md`（旧记录里的行号引用）。

影响：根 `AGENTS.md` 的 Quality Gates 曾写「exit 0」，与事实不符 —— 那条判据已改成「**不新增 ERROR**」。落地时按「改完记下当前条数，改动前后不增加」复核。

边界：不主张现在去搬 35 份文档（一次跨模块大搬迁，与本轮 A–E 无关）；真要统一，得先定哪一边让步（改技能规则，或把文档移进 `docs/` 并改所有相对链接）。