---
kind: finding
status: open
updated: 2026-12-16
sources:
  - dk_check 2026-12-16：受管 319 文件 / 卡 319 / 过期 24（本会话已回写自己动过的 8 张 + 新卡的 1 张，其余 24 张原样留着）
  - git show --stat a441ada（2026-12-13「统一文档名小写」）：改 23 个文件、.dk/map.txt 46 行，提交说明写「dk 卡片全部刷新（含 wait-what）」，但 skills/tdd、skills/teach、skills/domain-modeling 等卡的哈希与现文不符
  - git log -- skills/agent-sediment/scripts/sediment.mjs：最后改动 5102885（2026-12-16），该卡没跟着回写
topic: dk-index
---

**结论**：`dk_check` 的「不一致」是 24 张存量过期卡造成的（23 张 `skills/` + `subplugins/super-power/design.md`），不是某次改动弄坏的 —— 但也确实没人清过。

证据：过期卡集中在 `skills/` 下（`tdd` / `teach` / `domain-modeling` / `codebase-design` / `writing-for-agents` / `diagnosing-bugs` / `retro` / `code-review` / `wait-what` 及其附属文档），加上 `skills/agent-sediment/scripts/sediment.{mjs,test.mjs}` 与 `subplugins/super-power/design.md`。前一批的起因是 a441ada 的批量改名：那张提交的说明声称「dk 卡片全部刷新」，实际漏了这批文件的哈希（卡内容多半改过，记录的内容指纹没对上）；后一批是最近两次提交改了文件没回写卡。

影响与边界：`dk_check` 的判据是「受管数 = 卡数且无过期」，所以它一直红；`dk_map` / `dk_get` 仍能给出卡片内容并标 `state: stale`，导航不断，只是「新鲜度」这个信号永久为假 —— 久了就没人再读它。

怎么清（一次扫完，别逐次补）：逐张 `dk_get` 取 F/R/A/S，对着现文核三件事（引用的文件名还在不在、正文结构是否仍是 F 说的那几节、R 指向的文件是否还存在），核完 `dk_put` 原字段刷哈希；确实不成立的才改字段。禁止只传 `path` 刷哈希 —— 那是把「没核过」伪装成「核过」。