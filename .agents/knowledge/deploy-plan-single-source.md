---
kind: knowledge
status: confirmed
updated: 2026-12-16
sources:
  - tools/deploy-plan.mjs（四路并集推导 + --list / --verify）
  - tools/check-subplugin-deploy.mjs（三判据）
  - install.ps1 与 install.sh 的 2b 段（注释头 `── 2b. 18 枚子插件：稳定副本（表驱动…）`）只消费 --list
  - tools/AGENTS.md 红线 7
topic: deploy
---

# 部署文件的唯一推导处是 tools/deploy-plan.mjs

结论：一个子插件装进 profile 要带哪些文件，只在 `tools/deploy-plan.mjs` 算一次（18 枚、153 个文件）；`install.ps1` 与 `install.sh` 的 2b 段（拷稳定副本）与 4c 段（逐 profile `dsh plugin add` + 读回断言三格）都只消费它的输出，脚本里不再有任何手写清单。

四路并集（全部来自模块自己的声明，不来自任何脚本）：`package.json` 的 `files`（目录递归展开）、入口声明 `main` / `bin` / `exports` / `dsh.bundle.patch`、这些 js 的相对 import 闭包、`package.json` 自身 + `dsh.deploy.extra`。

派生后果：

- 加文件＝改 `package.json` 的 `files`（或让它被 import），两份脚本一行不改。
- `notify` 的 `cli.mjs` 只在 `scripts.toast` 里被调用、刻意不进 `files`，走 `dsh.deploy.extra`。
- 判据拆两处：计划自身完整（`--verify`）、两份脚本只消费计划（`check-subplugin-deploy.mjs`）。三个负例（sh 回填清单 / ps1 回填清单 / 脚本不消费计划）都拦得住。

边界：裸 import（`@deepseek-ai/*`、`node:*`）一律不跟 —— 那些由 dsh 自己的解析拦截层满足，跟进去只会把 `node_modules` 拖进来。