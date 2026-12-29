# findings / install

4 条 · 2026-12-30 · 由 `sediment.mjs index` 生成，别手改。

| 状态 | 结论 | 文件 |
|---|---|---|
| confirmed | 仓库惯用的 `node "${DSH_HOME:-~/.dsh}/…"` 在 `DSH_HOME` 未设时必失败 —— 双引号内 `~` 不展开，得到字面目录 `~/.dsh`；可跑命令要写 `"${DSH_HOME:-$HOME/.dsh}/…"`（那 5 处已改）。 | `home-tilde-not-expanded.md` |
| confirmed | `install.sh` 的 4a 段用 `pnpm add link:/d/…` 时，pnpm 把 `/d/…` 当**相对路径**，生成指向不存在目标的链接；而 `dsh` 记下的路径口味与 sh 自己算的也不一致。 | `install-sh-windows-pnpm-link.md` |
| confirmed | `install.ps1` 要跑在 Windows PowerShell 5.1。若它由 pwsh（PS7）派生的终端启动，`PSModulePath` 指向 PS7 的模块目录，5.1 加载 `Microsoft.PowerShell.Utility` 失败却不报错，`Get-FileHash` 直接不存在 —— 脚本第一次哈希比对就崩。 | `powershell-module-path-get-filehash.md` |
| open | 删掉或改名的技能不会自动从 `~/.dsh/skills` 消失：两份安装脚本的旧技能清理表是手写名单，`execute-framework`（已改名 `verif`）和 2026-12-30 复核时已移入 `legacy/` 的 `adg-browser-use` / `adg-computer-use` / `adg-doc-criterion` 都不在名单。装好的旧目录还在，新会话仍可敲 `/execute-framework`；本机 `~/.dsh/skills/adg-doc-criterion` 也还在（另两个不在）。 | `stale-skill-cleanup-manual-list.md` |
