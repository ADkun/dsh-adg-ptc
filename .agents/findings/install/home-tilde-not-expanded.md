---
kind: finding
status: confirmed
topic: install
sources:
  - "2026-12-20 实测（git-bash，`DSH_HOME` 未设）：`P=\"${DSH_HOME:-~/.dsh}/x\"` → `~/.dsh/x`（字面）；`P=\"${DSH_HOME:-$HOME/.dsh}/x\"` → `/c/Users/<user>/.dsh/x`；不带引号的赋值 `P=${DSH_HOME:-~/.dsh}/x` 才会展开 `~`"
  - "2026-12-20 实测：按旧写法跑 `node \"${DSH_HOME:-~/.dsh}/skills/agent-sediment/scripts/sediment.mjs\"` ⇒ `Cannot find module`（模块名被解析成当前目录下的 `~/.dsh/…`）"
  - "受影响的可跑命令 5 处（散文落点写法不受影响，读者看的就是 `~/.dsh`）：`AGENTS.md` 的「生效方式」表里 `browser/` 与 `desktop/` 两行、`browser/AGENTS.md` 的「生效方式」节那条 `profile` 命令、`desktop/AGENTS.md` 的「生效方式」节同一条、`desktop/design.md` 里那条 `uia --depth 6` 探针命令（量法一样：按前引号 grep `\"${DSH_HOME:-~/.dsh}`，一处不落地看）"
updated: 2026-12-20
---

**结论**：仓库惯用的 `node "${DSH_HOME:-~/.dsh}/…"` 在 `DSH_HOME` 未设时必失败 —— 双引号内 `~` 不展开，得到字面目录 `~/.dsh`；可跑命令要写 `"${DSH_HOME:-$HOME/.dsh}/…"`（那 5 处已改）。

## 为什么会这样

`~` 只在**未加引号**的词首展开；放进 `"…"` 里就是普通字符。`${VAR:-word}` 的 `word` 在双引号内同样不享受展开，于是整条路径变成相对当前目录的 `~/.dsh/...`，node 报 `MODULE_NOT_FOUND`。赋值时若整条不加引号（`P=${DSH_HOME:-~/.dsh}/x`）反而能展开 —— 这正是这个写法看起来「有时对」的原因。

## 口径

- **可跑命令**：一律 `${DSH_HOME:-$HOME/.dsh}`（`$HOME` 在 bash 与 PowerShell 里都有值）。
- **散文里的落点说明**：可以继续写 `${DSH_HOME:-~/.dsh}`，读者看的是路径形状，不拿去执行。
- 判据就是那个前引号：grep `"${DSH_HOME:-~/.dsh}`，别只 grep `DSH_HOME`。