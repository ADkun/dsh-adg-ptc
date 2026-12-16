---
kind: finding
status: confirmed
topic: doc-gate
sources: 2026-12-16 实测：把 default-workspace 的 .agents 备份进 _tmp/sediment-migrate/backup-default-ws 后，check-docs.mjs 的 ERROR 从 38 涨到 46（+5 LINENO、+2 LINKGITIGNORE、+1 ABSPATH），8 条全部指向该备份目录；移走备份后回到 38
updated: 2026-12-16
---

**结论**：`check-docs.mjs` 会扫描 `_tmp/`（.gitignore 里的过程件目录）里的 `.md`，把临时备份当版本区文档判——「过程件隔离」在文档门上没有落实，只靠「别在 _tmp 里放 .md」这条口头约定。

## 依据
- 备份前基线：ERROR 38（35 LAYOUT + 3 LINENO，与本目录 `doc-gate-layout-drift.md` 记载一致）。
- 放入 `_tmp/sediment-migrate/backup-default-ws/`（3 个 .md）后：ERROR 46；新增的 8 条无一指向仓库源码，全指向该目录。
- 把备份移出仓库（到系统临时目录）后 ERROR 回到 38。

## 边界与下一步
- 影响面：任何在 `_tmp/` 下产生 .md 的流程（迁移备份、工作稿、证据快照）都会污染文档门的读数，逼人把过程件搬出工作区。
- 两条出路，需对比后择一：① `check-docs.mjs` 跳过 `.gitignore` 里声明的过程件目录（与 `.dkignore` 的处理对齐）；② 保留现状，改为「过程件不写 .md」的明文规则。
- 未观测：check-docs 是否同样扫 `docs-work/`（另一条 gitignore 排除的过程件目录）。