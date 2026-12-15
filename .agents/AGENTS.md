# .agents — 工作记录索引

本目录是架构勘察与施工的工作记录（认知 / 发现 / 开放问题），不是交付物，也不参与 `.dk` 索引（已在 `.dkignore` 排除）。正文只写结论 + 证据 + 边界，不写推理过程。

## knowledge

| 状态 | 摘要 | 文件 |
|---|---|---|
| confirmed | 子插件互不 import ⇒ 包间共享只能是「逐包各写一份 + 机检」；两条出路里 ②（作者版 + 副本 + 字节门）已采用 | `knowledge/subplugin-independence-constraint.md` |
| confirmed | 装一个子插件要带哪些文件只在 `tools/deploy-plan.mjs` 算一次（18 枚 153 文件），两份安装脚本只消费它；判据拆成「计划自身完整」与「脚本只消费计划」 | `knowledge/deploy-plan-single-source.md` |
| confirmed | 提示词段次序（99<100<101 夹心、810）与覆盖层层号（四带 30/100/1199/2147483000）是两套跨包契约，各有契约表 + 机检 | `knowledge/section-order-and-overlay-contracts.md` |
| confirmed | `lib/settings-file.mjs` 是 vendored 副本：作者版 + 六份逐字副本 + 字节哈希门；刻意分叉住各自的 `lib/user-settings.mjs` | `knowledge/vendored-single-author-version.md` |

## findings

| 状态 | 摘要 | 文件 |
|---|---|---|
| confirmed | 同源栅栏 + `readJson` + `authorityOf` 在 settings / super-power / turn-bookmarks 三处各写一份、已文本分叉；不在本轮 A–E 内，未实施 | `findings/http-fence-triplicated.md` |
| confirmed | 浏览器半边的挂载层没有测试缝（turn-bookmarks / settings 的用例大量是源码字符串断言），三次真机故障都落在那儿；本轮补了两处增量缝（纯函数用例、样式生命周期 4 条行为用例） | `findings/browser-half-no-mount-seam.md` |
| confirmed | `install.sh` 在 Windows/git-bash 下 `pnpm add link:/d/…` 生成坏链接（插件那半不受影响）；文档口径本就是 Windows 用 `install.ps1` | `findings/install-sh-windows-pnpm-link.md` |
| confirmed | pwsh 派生终端里 PS 5.1 会静默没有 `Get-FileHash`；`install.ps1` 顶部有 PSModulePath 兜底，改这段别拆 | `findings/powershell-module-path-get-filehash.md` |
| confirmed | `read` 工具对长文件 / 长行会省略内容，不能拿它拼整份文件再 `write`（会把文件截断） | `findings/read-tool-elides-long-lines.md` |
| confirmed | `check-docs.mjs` 始终不是 exit 0（35 条 LAYOUT：模块根布局 vs 技能的 `docs/` 规则）；Quality Gates 的判据已改成「不新增 ERROR」 | `findings/doc-gate-layout-drift.md` |
