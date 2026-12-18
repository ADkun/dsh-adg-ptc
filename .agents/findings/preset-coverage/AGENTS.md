# findings / preset-coverage

2 条 · 2026-12-18 · 由 `sediment.mjs index` 生成，别手改。

| 状态 | 结论 | 文件 |
|---|---|---|
| open | `preset/design.md` 的 R27（以及 `preset/testing-guide.md` 的 SV13、`preset/agent.cordis.yml` L180-L183 的注释）称「摘掉不等于会话里没有 plan mode —— host 组合自己挂着一行 `- id: plan-mode`，`/plan` 与 `exit_plan_mode` 由那一份提供」，但**在本机的 web 剖面这不成立**：`@deepseek-ai/dsh-web-app` 的补丁把 host 那一行 `disabled` 了，plan mode 归 preset 所有，而 adg-ptc 没挂 → 会话里既没有 `/plan` 也没有 `exit_plan_mode`。 | `plan-mode-host-claim-stale.md` |
| open | adg-ptc 相对 standard 少挂 9 行与 1 项配置这件事，2026-12-18 已处置完：`time-context` / `tool-document` / 随包技能目录三项**补上**（技能只留 `dsh-doc`），`tool-plugin-manager` 与 `tool-cordis` 是**主动不挂**（前者与 `dsh-upgrade-plugin` 一起放弃，后者仍缺书面理由 —— 这是本条唯一未决项），其余四项维持有意摘除。 | `standard-rows-gap.md` |
