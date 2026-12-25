---
kind: decision
status: confirmed
topic: sediment
sources: 用户 2026-12-25「都按你推荐」；skills/agent-sediment/scripts/sediment.mjs（2026-12-25 版：search 命令 + literalHits + sourceLines + load 带 body）；skills/agent-sediment/scripts/sediment.test.mjs 夹具 36–38；skills/agent-sediment/SKILL.md 机器判定那一条；verif 子代理 2026-12-25 报告（P1–P4 已修）
updated: 2026-12-25
---

**结论**：沉淀库补上读时检索：`sediment.mjs search <词…> [--limit N]` 走两路——排序只信 slug＋结论（`contentHit`），字面扫正文与 sources 负责召回符号词、文件名与「命中行」；正文不并进 BM25。常驻规矩放 agent-sediment 正文「机器判定」那一节一行，不动根 AGENTS.md。

## 口径
- 输出：路径 / `[状态]` / 结论 / `↳ 命中行`（字面命中的第一条非空行，截 140 字）；A 路没排到、只靠字面进来的行标「（只在字面命中）」。
- 两路：A 路 `contentHit(words, entries, limit)` 决定排序（自然问题实测榜首 7/7）；B 路 `literalHits` 在 load 的 `body` 与 frontmatter 的 sources 行上按空格分词做字面匹配（slug 也算），补 `BOM` / `backdrop-filter` 这类只在正文出现的符号词，也补「按文件名找」（sources 里常写着路径）。
- 出现在过半条目里的词不计数（同 `contentHit` 的 WEAK_DF 口径）：`search 见下` 不会把整本账都算命中。
- `--limit` 默认 10、须正整数；超出时表头写「只列前 N 条，--limit 调大」。退出码：0 跑完（有无命中都是 0）；1 没给词或 `--limit` 非法（都指向 `→ sediment.mjs help search`）。
- help：总览 27 行（上限 30）；`help search` 5 行（上限 8）；夹具 30 的命令清单含 search。
- 规矩（夹具 37 锁）：「`search <词…>`：找已有认知、发现或做法之前先跑它——只报候选，读哪条、信不信仍是判断。」机制细节只住 `help search`，正文不复写。

## 取舍
- 不拿 `dedupe` 当读时入口：不给 `--topic` 它确实能跑，但出口是写时判定（「→ 无近似：可以落盘」），强弱阈值答的是「该不该合并」。
- 正文不并进 BM25：实测 7 个自然问题的榜首从 7/7 掉到 6/7（「摘要里图片要不要带上」从 `image-in-context` 变 `image-fix-scope-decisions`），正文噪声会摊薄结论。
- 规矩不进根 AGENTS.md：那行指针由 `ensureRootPointer` 只在缺指针时追加（判据 `includes('.agents/AGENTS.md')`），存量工作区不会自动改；根 AGENTS.md 是每个 agent 每轮都付的常驻成本，而子代理拿不到沉淀准则正文、工具面也是委派现给的。放正文随技能整目录装（diff -rq 无差异）。

## 验证（2026-12-25）
- 机检：`node --test skills/agent-sediment/scripts/sediment.test.mjs` 33/33（夹具 36 两路＋sources、37 正文规矩、38 边界）；help 总览 27 行 / 最长 85 字符。
- 真账：两个工作区 10 个自然问题与符号词查询，首条命中 9/9（第 10 个是另一本账里根本没有的条目）；search 不建锁、不改文件。
- 对抗：零上下文子代理自出 22 问，22/22 进前 10、19/22 居首；它报的 P1（sources 搜不到）、P2（常见词撑大命中数）、P3（空词静默 1）、P4（`--limit 0` 静默变 10）已修并落夹具。
- 观测（2026-12-25 本会话）：装好副本后，adg:skill-inject 的 system-reminder 重发了正文，机器判定那一节按 dedupe → search → index → check 列出新那条——注入通道读的是 `$DSH_HOME/skills` 里装好的副本，不是仓库源；先看到带缩进的旧措辞、改成无缩进后又刷一次，说明它按文件改动现读。
- **未观测**：重启 dsh 后的全新会话是否同样注入（同一通道同一文件，未另测）；量法：重启后开新会话读系统提示词。规模：只在 41 / 48 条的账本上量过，没测 >200 条与跨账本。

## 边界
- 不跨账本：一次 `--root` 一个工作区（全机 5 个 `.agents`）；要跨账本得先有「工作区清单」这个真相源，现在没有。