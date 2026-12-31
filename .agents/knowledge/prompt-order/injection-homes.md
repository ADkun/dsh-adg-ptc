---
kind: knowledge
status: confirmed
updated: 2026-12-31
sources:
  - subplugins/super-power/design.md 的「注入装配」与 AGENTS.md 红线 R2
  - 用户 2026-12-17 确认：注入源改为整份 $DSH_HOME/adg-super-power.md，不再读 thinking-framework
  - subplugins/super-power/index.mjs（pre-step 接线）与 lib/projection.mjs（source kind / form）
  - 用户 2026-12-31 定稿：超能种子改为一句超能提醒，thinking-framework 不再进种子（各归各的家）；subplugins/super-power/defaults/adg-super-power.txt 与 test/seed.test.mjs
topic: prompt-order
---

**结论**：超能正文只有一份家（`$DSH_HOME/adg-super-power.md`），由 pre-step 追加一条 user 消息送达；系统提示词的 order 100 是另一条独立的技能注入家。动文本前先确认它落在哪一个家，别让同一节同时出现在两处。

| 位置 | 段 | 正文的家 | 注意 |
|---|---|---|---|
| `agent/pre-step` 追加 user 消息 | `source.kind = 'super-power'` | `$DSH_HOME/adg-super-power.md`；种子 `subplugins/super-power/defaults/adg-super-power.txt`（现行：一句超能提醒，首尾有围栏与尾句） | 整份原样发；空文件不发；安装脚本每次安装都无条件覆盖种子 |
| 系统提示词 order 100 | `adg:skill-inject` | `skills/agsi-elegance/SKILL.md`、`skills/agent-sediment/SKILL.md`（出厂仅调度者组） | 关掉超能也照发 |

- 超能不再挂 order 99 / 101：原先「预算段 + 思维框架段」的两段结构已退场，现由整份 `adg-super-power.md` 承担（2026-12-31 起围栏内是一句超能提醒）。关掉超能时整份提醒都不再追加，子代理也同步停收。
- 一个家只放一份：同一节再复制进别处，同一条提示词里就会发两遍。`subplugins/super-power/test/seed.test.mjs` 钉住种子的首尾围栏、尾句与「围栏内正文非空」。
- `thinking-framework` 与 `verif` 都不在任何出厂注入清单。前者是独立的手动技能（2026-12-31 起不再进超能种子），技能文件保留供手动调用；后者由用户手动 `/verif`。三份技能 2026-12 起都带 `disable-model-invocation: true`，直接读文件的注入不受影响。