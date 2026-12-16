---
kind: finding
status: confirmed
updated: 2026-12-16
sources:
  - install.sh 的 4a 段（pnpm add link:…）
  - 实测装置 _tmp/install-smoke（一次性，已清理）：git-bash 下全跑 exit 0，但 4a 生成的链接目标不存在
topic: install
---

# install.sh 在 Windows/git-bash 下会生成坏链接

结论：`install.sh` 的 4a 段用 `pnpm add link:/d/…` 时，pnpm 把 `/d/…` 当**相对路径**，生成指向不存在目标的链接；而 `dsh` 记下的路径口味与 sh 自己算的也不一致。

影响面：Windows 上跑 `install.sh` 装 preset bundle 会得到坏链接；插件那半（2b / 4c 段）不受影响，实测 18/18 拷装正常、读回断言三格齐。

边界：文档口径本来就是「Windows 用 `install.ps1`、Linux 用 `install.sh`」，所以这不是本次改动引入的缺陷。真要修，得让 sh 侧把 MSYS 路径转成 Windows 形式（`cygpath -w`）再交给 pnpm。