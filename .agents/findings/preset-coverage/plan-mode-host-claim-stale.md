---
kind: finding
status: open
updated: 2026-12-18
sources:
  - "`@deepseek-ai/dsh@0.3.0-rc.4` 的 `dsh-web-app/cordis.patch.yml` L661-L662：`- id: plan-mode` / `disabled: true`（web 剖面把 host 的 plan-mode 关掉，改由 preset 自己挂）"
  - "2026-12-18 `dsh --profile web --dump-config`：该行标注 `# == @deepseek-ai/dsh-base, patched by @deepseek-ai/dsh-web-app`、其后 `disabled: true`"
  - "`dsh-web-app/presets/standard.patch.yml` L48-L54 与 `ptc.patch.yml` 同行：standard / ptc 都在自己的 `planning` 组里挂 `plan-mode`"
  - "相反说法：`preset/design.md` R27（L157）、`preset/testing-guide.md` SV13（L48）、`preset/agent.cordis.yml` L180-L183 的注释"
  - "2026-12-18 本会话（adg-ptc）的 run_code SDK 绑定里没有 `exit_plan_mode`"
topic: preset-coverage
---

**结论**：`preset/design.md` 的 R27（以及 `preset/testing-guide.md` 的 SV13、`preset/agent.cordis.yml` L180-L183 的注释）称「摘掉不等于会话里没有 plan mode —— host 组合自己挂着一行 `- id: plan-mode`，`/plan` 与 `exit_plan_mode` 由那一份提供」，但**在本机的 web 剖面这不成立**：`@deepseek-ai/dsh-web-app` 的补丁把 host 那一行 `disabled` 了，plan mode 归 preset 所有，而 adg-ptc 没挂 → 会话里既没有 `/plan` 也没有 `exit_plan_mode`。

## 证据链

1. `dsh-base/cordis.patch.yml` L357 挂着 `- id: plan-mode` —— R27 引用的就是这一行。
2. `dsh-web-app/cordis.patch.yml` L661 把它关掉（该文件「the agent plane moves behind agent presets」一节：host 平面这些行一律 disabled，改由 preset 挂）。
3. `dsh --profile web --dump-config` 的合成结果里那一行带着 web-app 的补丁标记且 `disabled: true` —— R27 说的「host 提供」在本剖面被覆盖掉了。
4. 于是 standard / ptc 各自在 `planning` 组里挂一份 `plan-mode`；adg-ptc 摘掉后没人补位，本会话的工具面里确实没有 `exit_plan_mode`。

## 影响与可选去向

- 影响：adg-ptc 会话完全没有「先出方案、批准后再动手」这一机制；`/plan` 也打不出来。
- 去向 A（改文档）：承认 adg-ptc 没有 plan mode，把 R27 / SV13 / L180-L183 注释里那句「host 提供」删掉，并写明「若要 plan mode 须在本 preset 挂回」。
- 去向 B（改 preset）：挂回 `plan-mode` 行，同时处理 PTC 下那条不可满足的约束（section 末段要求 `exit_plan_mode` 是该轮唯一且最后一个工具调用），例如给 section 换一份 PTC 版本。
- 未观测：TUI 剖面（不套 web 补丁）里 host 的 plan-mode 是否仍然生效；量法：`dsh --profile <tui 剖面> --dump-config` 看那一行有没有 `disabled`。
