---
kind: decision
status: confirmed
topic: sediment
sources: 用户 2026-12-21 五问「按推荐来」；skills/agent-sediment/scripts/sediment.mjs（2026-12-21）；skills/agent-sediment/scripts/sediment.test.mjs 夹具30
updated: 2026-12-21
---

**结论**：`sediment.mjs` 的 help 补成一份自足的 CLI 契约：`help [<命令>]`、`-h` / `--help`、无参数都打总览（exit 0）；总览 ≤30 行、`help <命令>` ≤8 行；只读 help 就能走完 dedupe → 写 → index → check，不重读 SKILL。

## 口径
- 入口：新增 `help [<命令>]` 子命令；`-h` / `--help` 同义；无参数由 exit 1 改为打总览 exit 0。未知命令打 `未知命令：<x>。 sediment.mjs help 看全部`，exit 1；缺参保留一行 `用法：…` 再追加 `→ sediment.mjs help <命令>`。
- 内容：命令表＋退出码（0 成功 / 1 发现问题或用法错 / 2 check 无 .agents / 3 dedupe 有近似候选）＋关键规则（topic 受控枚举、永远两层、结论行 / frontmatter、index 搬文件、check 只判结构）。阈值与 BM25 不写。
- 不动 SKILL.md 正文（每轮固定成本）；只随夹具数把「24 个用例」改「25 个用例」。
- 单源：`HELP` / `HELP_BY_CMD` 在 sediment.mjs；夹具30 锁总览 ≤30 行、单命令 ≤8 行。
