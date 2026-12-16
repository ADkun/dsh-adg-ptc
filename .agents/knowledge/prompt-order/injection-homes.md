---
kind: knowledge
status: confirmed
updated: 2026-12-16
sources:
  - subplugins/super-power/design.md 的「注入装配」（99 / 100 / 101 三段的正文来源）与 AGENTS.md 红线 R2
  - 用户 2026-12-16 调整：执行框架 / 验证子代理 / 用户暗号 从 skills/agsi-elegance/SKILL.md 移入超能正文，三份技能加 disable-model-invocation
  - 装配仿真 2026-12-16：三段拼起来的 7470 字符里，每个小节标题与收束句各出现 1 次
topic: prompt-order
---

**结论**：系统提示词里三段注入正文各有唯一家；动文本前先确认它落在哪个 order、别让同一节同时出现在两处。

| order | 段 | 正文的家 | 注意 |
|---|---|---|---|
| 99 | `adg:super-power:budget` | `$DSH_HOME/adg-super-power.md`；种子 `subplugins/super-power/defaults/adg-super-power.txt`（现行：预算 / 执行框架（含验证子代理）/ 用户暗号） | 种子**只种一次**：改种子只影响新装机器，已装机要手改那个用户文件 |
| 100 | `adg:skill-inject` | `skills/agsi-elegance/SKILL.md`、`skills/agent-sediment/SKILL.md`（出厂仅调度者组） | 关掉超能也照发 |
| 101 | `adg:super-power:framework` | `skills/thinking-framework/SKILL.md` | 关掉超能不发 |

- 2026-12 的这次搬动把「执行框架 / 验证子代理 / 用户暗号」从 `agsi-elegance` 挪进了 order 99。超能默认是开的，所以默认行为不变；代价是**关掉超能时这三节跟着没了**（这是取舍，不是缺陷）。
- 一个家只放一份：某一节的正文再复制进别处，同一条提示词里就会发两遍，而且两处的收束句会各自漂移。`subplugins/super-power/test/seed.test.mjs` 钉住种子的一级标题清单，别处正文被复制进来即变红。
- 三份技能 2026-12 起都带 `disable-model-invocation: true`（用户主动执行）：不进模型侧技能目录，`skill` 工具按名调会抛 `is not available for model invocation`。**注入不受影响** —— `adg-skill-inject` 与 `adg-super-power` 都是直接读文件，不经过模型侧目录。