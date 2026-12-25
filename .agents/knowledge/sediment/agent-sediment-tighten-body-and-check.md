---
kind: decision
status: confirmed
topic: sediment
sources: 用户 2026-12-25 审阅六条建议回「都同意」，并给两条正文措辞；skills/agent-sediment/SKILL.md、scripts/sediment.mjs、scripts/sediment.test.mjs（2026-12-25）；夹具 1–6、29、31–34
updated: 2026-12-25
---

**结论**：agent-sediment 按 poteto-mode 过了一遍落定六处：正文删掉与 `help` 重复的口径并修两处事实错；`check` 把五字段在场与 `kind` 归属变成 ERROR；索引生成处转义竖线；`migrate --dry-run` 只列缺 topic 的文件；夹具 1–6 改走 `dedupe` 出口，并把「只共享一个词」真的压回弱重合。

## 落定
- 正文：首屏「沉淀物只有两类」＋「其余按去处办」；「一主题一文件」改「一篇一条」；`kind` 归属写进括号；退出码与逐命令描述只住 `help`（正文留指针）；「25 个用例」那句删掉。
- 用户两条措辞：过程件「自行判断清理」；成品「业务代码、日报、PPT、正式文档等成品不因此自动入账」。
- `check`：`kind` / `status` / `sources` / `updated` 缺一即 ERROR（`sources` 块列表算在场）；`kind` 不在四值里，或 `finding` 住 `knowledge/`、其余住 `findings/`，也 ERROR。`topic` 维持原闸（全缺 ERROR、部分缺 WARN）。
- 索引：`renderTopic` 的状态与结论单元格把 `|` 转义成 `\|`；`renderTop` 的格子只有 slug 与路径，本来也不带竖线。
- `migrate --dry-run` 只列还没有 topic 的文件，不再猜「建议 topic」。
- 夹具 1–6 改成 `dedupe` 的出口判定；新增 31（竖线）、32（kind 归属）、33（缺字段）、34（migrate 列表）；夹具 29 加「正文写的字段表 == `FIELDS`」。
- 顺手拉回的判据：`dedupe` 的内容路强命中要求「覆盖率 ≥0.30 且至少两个词命中」——小账本里单共享一个通用词（`install-plan` 对 `deploy-plan`）也会凑到 0.301，与「只共享一个词只打弱重合」打架。
- verif 子代理挑出三处低度毛病，已补：`dedupe` 的弱重合文案改成「未达强命中」（多词但覆盖不够也落这里，旧括号自相矛盾）；夹具 32 补 `kind: question` 的两侧（knowledge 合法、findings 报错），夹具 31 补状态列转义；`help check` 写明缺 topic 是「全缺 ERROR、个别缺 WARN」。

## 边界
- 改完要重跑 `install.*`（本次按 install 第 1 节同法整目录拷到 `$DSH_HOME/skills/`，`diff -rq` 无差异）。
- 六个工作区里只有 dsh-adg-compact 一条会因新 `check` 变红（`knowledge/skill-reinject/kernel-state-slot-closed.md` 写着 `kind: finding`），已改成 `knowledge`。
