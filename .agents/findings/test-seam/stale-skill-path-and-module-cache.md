---
kind: finding
status: confirmed
topic: test-seam
sources:
  - "subplugins/maximize/test/locale-lifecycle.test.mjs:55（--test-isolation=none 下与 dblclick.test.mjs 共享模块缓存）"
  - "subplugins/skill-inject/test/section.test.mjs:423（读 skills/adg-doc-criterion/SKILL.md，已随 42f14cd 移到 legacy/adg-doc-criterion/）"
updated: 2026-12-30
---

**结论**：两条存量单测在 0.4.1 升级的基线上就红、与升级无关：`maximize/test/locale-lifecycle.test.mjs` 在 `--test-isolation=none` 时被同进程的 dblclick 测试先 import 了裸 `../client.js`，ES 模块缓存让它的 `__ModuleLoader__.load` 不再触发（spec undefined）——改带查询串的 `import('../client.js?locale-lifecycle')` 另起实例；`skill-inject/test/section.test.mjs` 的 `bodyOf('adg-doc-criterion')` 还读 `skills/` 下的旧路径，但该技能已在 42f14cd 移进 `legacy/`——改用仍在 `skills/` 的 `unslop` 夹时正文。
