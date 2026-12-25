---
kind: decision
status: tentative
topic: sediment
sources: 2026-12-25 本会话实测（Windows / node v26.15.0 / 本仓库 46 条账本）；用户 2026-12-25「一行连写没有提示，模型第一次用不知道」；skills/agent-sediment/SKILL.md、scripts/sediment.mjs、scripts/sediment.test.mjs（夹具 35）；另见 knowledge/sediment/sediment-cli-help-contract.md
updated: 2026-12-25
---

**结论**：不给 `index` 加 `--check`（一次写记录只省约 100ms）；把「`index && check` 连写成一条命令」写进常驻正文与 help，并用夹具 35 钉住，让第一次用的模型也看得到。

## 落定

- 正文落盘链改成 `dedupe` → 写 → `index && check`（后两步连写成一条命令，别分两次调）。
- `help` 总览那一行同改；`help index` 加一句「写完接着 check；两条连写成一条命令：index && check」。
- 夹具 35 断言三处都在（正文 / help 总览 / help index）—— 2026-12-25 的正文精简刚删过重复口径，光写字不钉会被删回去。
- 已把 `skills/agent-sediment` 整目录拷到 `$DSH_HOME/skills/`（install 第 1 节同法），`diff -rq` 无差异。

## 实测（交替 7 轮中位）

- 子进程：`node -e ""` 66ms（进程启动本身）· `check` 98ms · `index --dry-run` 101ms · 同一进程内跑 `index` + `check` 103ms。
- 走 `tools.bash` 的一次完整调用（各 3 轮）：`echo hi` 445ms（bash 壳的固定开销）· `index && check` 668ms · 单进程合并 567ms。
- 两个数不同量级：少一次 bash 调用省 445ms，少一个 node 进程省 96ms。连写拿到前者，flag 只多拿后者。

## 为什么不做 --check

- flag 不自带可发现性：模型不读 help 就不会知道有 `--check`，正文同样要改成 `index --check` —— 那半句提示两条路都得写，所以 flag 只剩 96ms 的好处。
- 代价却是实的：同一个判断从此有 `check` 与 `index --check` 两条路；`index` 的退出码要分「撞同名冲突」与「check 报错」两义；`help` 总览与 `help index` 要改（夹具 30 锁着总览 ≤30 行、单命令 ≤8 行）；正文要改；技能要重装才传播。
- 偏要做时的改动面：`sediment.mjs` 的 `--check` 解析与 `index` 分支末尾调 `cmdCheck`、HELP 两处、夹具一篇、正文一行、重装技能。

## 边界

- 数字只在本机量过：Windows、node v26.15.0、46 条账本。条目涨到几百条时 `check` 自身耗时会长（`load` 是逐文件读），但仍按毫秒级增长。
- **未观测**：模型一个回合的耗时；量法：同一会话里记 `run_code` 的墙钟时间减去其中 `tools.bash` 的往返时间，与本条实测相对照。
- 用户尚未对措辞拍板，status 留 tentative。
