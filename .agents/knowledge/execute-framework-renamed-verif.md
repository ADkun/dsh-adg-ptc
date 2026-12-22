---
kind: decision
status: confirmed
topic: verif
sources:
  - "用户指令 · 2026-12-22：把 execute-framework 改名为 verif，并把其中一部分内容搬到 agsi-elegance 的《任务原则》"
  - "skills/verif/SKILL.md（name verif；验证方式 + 验证子代理；不进出厂注入清单）"
  - "skills/agsi-elegance/SKILL.md（## 任务原则：目标 / 为谁服务 / 范围 / 验证、验收标准）"
  - "git 1778b2a：撤销此前的 verify-frame 改名，本次定名 verif"
updated: 2026-12-22
---

**结论**：execute-framework 用户技能更名为 verif，只保留验证准则；任务四问并入 agsi-elegance 的「任务原则」。

分工与边界：
- `verif`：主代理的任务验证准则，含四类验证方式（三项必须 + 用户验收说明）与「验证子代理」，保留 `disable-model-invocation: true`，用户手动 `/verif` 调用，不进任何出厂注入清单。
- `agsi-elegance`：新增「## 任务原则」，承载目标 / 为谁服务 / 范围 / 验证与验收标准四问；仍由 `adg-skill-inject` 仅调度者组出厂注入调度者。
- 超能正文、种子与 super-power 插件都不读取这两份技能；本次只改仓库，需重跑 `install.*` 才把新技能目录装到用户根。
