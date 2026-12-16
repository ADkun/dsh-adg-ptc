---
kind: knowledge
status: confirmed
updated: 2026-12-16
sources:
  - subplugins/settings/AGENTS.md（R3：消费方不许 import adg-settings，理由＝profile 可能只装其中一个）
  - tools/design.md 的「部署计划与部署一致性」（文件集只由 tools/deploy-plan.mjs 推导）
  - tools/vendored.mjs（路线 ② 的现行实现：作者版 + 逐字副本 + 字节哈希门）
  - preset/design.md（装载形状：稳定副本 + file: 依赖 + dsh.profile.bundles）
topic: subplugin-boundary
---

# 子插件包互相独立，是这类重复的许可来源

结论：本仓库每个 `subplugins/<dir>` 都是一个**独立安装单元**（拷到 `$DSH_HOME/plugins/<包名>`，再由 `dsh plugin add file:` 进 profile）。因此包之间**不能互相 import** —— 解析不到就会在挂载期炸掉整个插件。凡是被多个包共用的东西（读设置文件、同源栅栏、HTTP 判据），现实形态只能是「每包各写一份 + 漂移用例钉住」。

这条约束的派生后果（都可实测）：

- 共享 > 3 处的逻辑一律以复制实现：设置读取 6 份、同源栅栏 3 份、`readJson` 3 份、`load-client.mjs` 4 份。
- 「唯一真相」只能落在**数据契约**上（设置文件的键名与默认值在 `subplugins/settings/lib/schema.mjs`），读它的代码不共享。
- 想真正合并，只有两条路：① 再造一个被所有消费方依赖的共享包（每个 profile 都要多装一枚，`file:` 相对解析要处理）；② 由 `tools/` 生成同一份文件到各包并做内容哈希机检。**② 已被采用**（2026-12-16）：设置读法收敛成一份作者版 `tools/vendored/settings-file.mjs` + 六份副本 + `tools/vendored.mjs` 的字节门，见 `vendored-single-author-version.md`。① 仍未被采用。

边界：本结论不覆盖 `browser/` 与 `desktop/`（它们不是插件包，是用户根下的普通文件树）。
