# knowledge / sediment

6 条 · 2026-12-25 · 由 `sediment.mjs index` 生成，别手改。

| 状态 | 结论 | 文件 |
|---|---|---|
| confirmed | agent-sediment 按 poteto-mode 过了一遍落定六处：正文删掉与 `help` 重复的口径并修两处事实错；`check` 把五字段在场与 `kind` 归属变成 ERROR；索引生成处转义竖线；`migrate --dry-run` 只列缺 topic 的文件；夹具 1–6 改走 `dedupe` 出口，并把「只共享一个词」真的压回弱重合。 | `agent-sediment-tighten-body-and-check.md` |
| confirmed | 账本改成「永远两层 + 写前必查重」，判据从模型自觉搬进 `scripts/sediment.mjs`；分桶只在同一 topic 出现第二条时自动发生，不设任何数量上限。 | `agent-sediment-two-level-ledger.md` |
| confirmed | 注入式技能的正文必须自带一条脚本锚点 `node "${DSH_HOME:-$HOME/.dsh}/skills/agent-sediment/scripts/sediment.mjs"`，下文命令接在它后面；这条前缀只对按 DSH 约定装在 `$DSH_HOME/skills` 的人成立，换 harness 或换技能根要人手动改。 | `injected-body-script-anchor.md` |
| confirmed | 沉淀库补上读时检索：`sediment.mjs search <词…> [--limit N]` 走两路——排序只信 slug＋结论（`contentHit`），字面扫正文与 sources 负责召回符号词、文件名与「命中行」；正文不并进 BM25。常驻规矩放 agent-sediment 正文「机器判定」那一节一行，不动根 AGENTS.md。 | `read-time-search-command.md` |
| confirmed | `sediment.mjs` 的 help 补成一份自足的 CLI 契约：`help [<命令>]`、`-h` / `--help`、无参数都打总览（exit 0）；总览 ≤30 行、`help <命令>` ≤8 行；只读 help 就能走完 dedupe → 写 → index → check，不重读 SKILL。 | `sediment-cli-help-contract.md` |
| tentative | 不给 `index` 加 `--check`（一次写记录只省约 100ms）；把「`index && check` 连写成一条命令」写进常驻正文与 help，并用夹具 35 钉住，让第一次用的模型也看得到。 | `write-chain-fuse-flag.md` |
