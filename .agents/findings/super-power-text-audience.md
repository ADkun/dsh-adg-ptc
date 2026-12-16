---
kind: finding
status: open
updated: 2026-12-16
sources:
  - subplugins/super-power/index.mjs 的 agent/created 钩子：两个 section 对每个 agent 都挂，不筛 origin；lib/state.mjs 的 effectiveFor 让子代理实时继承父会话的「开」
  - subplugins/skill-inject/lib/section.mjs：改前 agsi-elegance 在 DEFAULT_MAIN_ONLY_SKILLS（仅调度者组），子代理读不到
  - subplugins/delegate/lib/delegate.mjs 的 BUILTIN_DENY 含 delegate / agent / workflow / ralph：子代理没有 delegate
topic: prompt-audience
---

**结论**：2026-12-16 把 执行框架 / 验证子代理 / 用户暗号 从 skills/agsi-elegance/SKILL.md 挪进超能正文（order 99）后，这三节的受众从「仅调度者组」扩成了「每个 agent 含子代理」——子代理拿着整段写给定调度者的验收指令，而「（必须）子代理独立对抗检查」是它没有 delegate 就办不到的事。

路径：改前 agsi-elegance 只在 `adg-skill-inject` 的仅调度者组里，子代理收不到；改后正文在 order 99（`adg:super-power:budget`），super-power 的 `agent/created` 钩子对每个 agent 都挂，子代理又实时继承父会话的开关 —— 于是子代理的 system prompt 里也有这三节。

怎么办（待用户定夺，本次只记不改）：① 把 执行框架 / 用户暗号 放回只给调度者的家（agsi-elegance 或 skill-inject 仅调度者组）；② 给 order 99 按 origin 分流（要动 super-power 的 section 装配，与 R1 的两段契约相碰）；③ 接受现状。在定之前，至少知道这是「文本位置调整」带来的受众外溢，不是原样照搬。