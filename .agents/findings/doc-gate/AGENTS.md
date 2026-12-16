# findings / doc-gate

2 条 · 2026-12-16 · 由 `sediment.mjs index` 生成，别手改。

| 状态 | 结论 | 文件 |
|---|---|---|
| confirmed | `check-docs.mjs` 会扫描 `_tmp/`（.gitignore 里的过程件目录）里的 `.md`，把临时备份当版本区文档判——「过程件隔离」在文档门上没有落实，只靠「别在 _tmp 里放 .md」这条口头约定。 | `check-docs-scans-tmp.md` |
| confirmed | `check-docs.mjs` 对本仓库始终不是 exit 0 —— 35 条 `LAYOUT` 来自「技能要求版本区文档放 `<单元>/docs/`」与本仓库「`design.md` / `testing-guide.md` 放模块根」的既定布局冲突，另有 3 条 `LINENO` 在 `.agents/findings/http-fence-triplicated.md`（旧记录里的行号引用）。 | `doc-gate-layout-drift.md` |
