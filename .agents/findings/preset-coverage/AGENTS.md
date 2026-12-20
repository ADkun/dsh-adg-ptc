# findings / preset-coverage

4 条 · 2026-12-20 · 由 `sediment.mjs index` 生成，别手改。

| 状态 | 结论 | 文件 |
|---|---|---|
| open | `preset/design.md` 的 R27（以及 `preset/testing-guide.md` 的 SV13、`preset/agent.cordis.yml` L180-L183 的注释）称「摘掉不等于会话里没有 plan mode —— host 组合自己挂着一行 `- id: plan-mode`，`/plan` 与 `exit_plan_mode` 由那一份提供」，但**在本机的 web 剖面这不成立**：`@deepseek-ai/dsh-web-app` 的补丁把 host 那一行 `disabled` 了，plan mode 归 preset 所有，而 adg-ptc 没挂 → 会话里既没有 `/plan` 也没有 `exit_plan_mode`。 | `plan-mode-host-claim-stale.md` |
| confirmed | `preset/agent.cordis.yml` L363 说摘掉的是「三行（workflow-ptc + tool-workflow + tool-ralph）」，但当前安装的 standard preset 里从来没有 `tool-ralph` 那一行 —— 它是 experimental 工具、出厂默认禁用、不在任何内置 preset（standard / ptc / cordis / minimal / chat 都没有）；「加回 ralph」不是恢复一行注释那么简单，得先启用 `dsh-experimental-ralph-bundle` 并满足它的硬约束（provider 支持结构化输出且 `inheritsParentContext: false`）。 | `ralph-not-in-standard-preset.md` |
| open | adg-ptc 相对 standard 的「少挂」清单 2026-12-18 已逐项处置：`tool-document` / 随包技能目录两项**补上**（技能只留 `dsh-doc`），`time-context` 于 2026-12-20 按用户决定再次摘除（见 `knowledge/preset-coverage/time-context-config-surface.md`），`tool-plugin-manager` 与 `tool-cordis` 是**主动不挂**（前者与 `dsh-upgrade-plugin` 一起放弃，后者仍缺书面理由 —— 这是本条唯一未决项），其余四项维持有意摘除。 | `standard-rows-gap.md` |
| confirmed | `preset/agent.cordis.yml` L290 注释说这行注册「三个控制工具」，但当前安装版本实际注册**四个**：`send_message` / `interrupt_agent` / `list_agents` / `wait_agent`。少写的是 `wait_agent`（`lib/index.js` L176/L240 注册）—— 它是调度者等后台子代理结算通知的通道，漏记会让人以为接续子代理只能靠 `send_message`。 | `subagent-control-four-tools-doc-stale.md` |
