---
kind: finding
status: confirmed
topic: preset-coverage
updated: 2026-12-19
sources:
  - "本机 `@deepseek-ai/dsh@0.3.0-rc.4` 的 `dsh-web-app/presets/standard.patch.yml` L108-L113：delegation 组只有 `workflow-ptc` + `tool-workflow` 两行，没有 `tool-ralph`"
  - "同版 `dsh-agent-preset/skills/dsh-doc/references/packages.md` L296：`dsh-tool-ralph` 列在 experimental 组；`dsh-experimental-ralph-bundle/README.md` L30/L40：默认禁用、不在任何内置 preset、须显式启用 bundle 才注册"
  - "`preset/agent.cordis.yml` L363 注释：'编排引擎三行（workflow-ptc 引擎 + tool-workflow / tool-ralph）已摘掉'"
  - "2026-12-19 grep `dsh-web-app/presets/*.yml`：ralph 零命中"
---

**结论**：`preset/agent.cordis.yml` L363 说摘掉的是「三行（workflow-ptc + tool-workflow + tool-ralph）」，但当前安装的 standard preset 里从来没有 `tool-ralph` 那一行 —— 它是 experimental 工具、出厂默认禁用、不在任何内置 preset（standard / ptc / cordis / minimal / chat 都没有）；「加回 ralph」不是恢复一行注释那么简单，得先启用 `dsh-experimental-ralph-bundle` 并满足它的硬约束（provider 支持结构化输出且 `inheritsParentContext: false`）。

## 影响

- 用户按注释字面理解会以为 ralph 是 standard 的既有能力、只需恢复一行；实际它是另一类实验能力，恢复到 preset 不会让它出现。
- `tool-ralph` 的官方用法是「仅当直接用户明确要求 Ralph 式全新 agent 迭代时使用」；普通长期目标用 goal 工具、有界委派用 subagent / workflow。把它与 workflow 编排混为一谈会选错工具。
- 加回 workflow-ptc / tool-workflow 也要连引擎一起挂（delegation 组 isolate 的 `workflowEngine` realm 已保留），单挂工具行没有执行引擎。

## 边界

- 只核对了当前安装版本；旧版 dsh 的 standard preset 是否曾挂过 ralph 未查。
- 未实测 ralph 在 adg-ptc 的 spawn provider 上能否跑通（provider 的 `inheritsParentContext` 值需运行期确认）。