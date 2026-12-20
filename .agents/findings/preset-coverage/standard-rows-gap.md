---
kind: finding
status: open
updated: 2026-12-20
sources:
  - "`@deepseek-ai/dsh@0.3.0-rc.4` 的 `dsh-web-app/presets/standard.patch.yml`：`time-context` L19、`command-goal`/`tool-goal` L44/L46、`planning` 组里的 `plan-mode` L48/L54、`tool-subagent-fork` L103、`workflow-ptc`/`tool-workflow` L108/L112、`tool-cordis` L125、`tool-document` L129、`tool-plugin-manager` L131、`tool-plugin-market` L134（`disabled: true`）、`skill-filesystem.customSkillDirs` L37-L41"
  - "`~/.dsh/bundles/dsh-adg-ptc/cordis.patch.yml`（生成物）与 `preset/agent.cordis.yml`（源）：以上各行一个都没有"
  - "2026-12-18 `dsh --profile web --dump-config`：web 剖面把 host 平面这些行全部 `disabled: true`，改由各 preset 自己挂 —— preset 不挂就是会话里没有"
  - "2026-12-18 本会话（adg-ptc）的 run_code SDK 绑定：无 `document_*` / `create_goal` / `exit_plan_mode` / `cordis_inspect` / `plugin_manager` / `workflow` / `subagent_fork`"
topic: preset-coverage
---

**结论**：adg-ptc 相对 standard 的「少挂」清单 2026-12-18 已逐项处置：`tool-document` / 随包技能目录两项**补上**（技能只留 `dsh-doc`），`time-context` 于 2026-12-20 按用户决定再次摘除（见 `knowledge/preset-coverage/time-context-config-surface.md`），`tool-plugin-manager` 与 `tool-cordis` 是**主动不挂**（前者与 `dsh-upgrade-plugin` 一起放弃，后者仍缺书面理由 —— 这是本条唯一未决项），其余四项维持有意摘除。

## 处置（2026-12-18，2026-12-20 修正）

| 能力 | 处置 | 落点 |
|---|---|---|
| 时间注入 | 2026-12-20 再次摘除（用户决定，见 `knowledge/preset-coverage/time-context-config-surface.md`） | `preset/agent.cordis.yml` 顶部的摘除注释（含怎么加回）；不设机检负门 |
| Office 三件套 | 补上，不写 config（`activationSkills` 默认 `['office']`、`maxImages` 20） | 同文件的 `- id: tool-document`；平台事实见 `knowledge/preset-coverage/skill-root-anchor.md` |
| 随包技能目录 | 只挂 `dsh-doc`；`dsh-upgrade-plugin` 用 `excludedSkills` 隐去（它要 `plugin_manager`） | 同文件的 `skill-filesystem.config.customSkillDirs` + `tool-skill.config.excludedSkills`；决策见 `knowledge/preset-coverage/skill-surface-scope.md`，判据 `tools/check-skill-root.mjs` |
| 插件管理工具 | 维持不挂（常驻一条 schema），因此连带不挂 `dsh-upgrade-plugin` | 同上；复核条件写在决策文件里 |
| 运行期 API 内省（`tool-cordis`） | 仍**未决策**，也没有书面理由 —— 要不要它取决于「写插件 / 改配置前查真实 API」在 PTC 下还缺不缺 | 无（本条未决项） |
| goals / plan mode / workflow / fork | 维持摘除，理由在源文件注释与 `preset/design.md` R27 等处 | 见下表 |

## 少挂的清单（standard 有、adg-ptc 没有）

| 能力 | standard 的行 | 会话里少了什么 | 有没有摘除记录 |
|---|---|---|---|
| 时间注入 | `time-context`（`@deepseek-ai/dsh-time-context`） | 每步一条 `<system-reminder>`：ISO 时间戳 + 浏览器时区 + 距上条消息的间隔（默认 10 分钟一次）→ 模型不知道今天几号、现在几点、上一轮过了多久 | 有（2026-12-20 摘除注释） |
| goals | `command-goal` + `tool-goal` | `/goal` 命令与 `create_goal` / `get_goal` / `update_goal`（host 的 `goal` 服务与 GoalBar 还在，但没有入口建目标） | 有（`preset/agent.cordis.yml` L155-L166） |
| plan mode | `planning` 组 → `plan-mode` | `/plan` 命令、`exit_plan_mode`、plan-mode section | 有（L168-L186；但理由有误，见 `plan-mode-host-claim-stale.md`） |
| fork 式子代理 | 第二个 `@deepseek-ai/dsh-tool-subagent`（`provider: fork`、`toolName: subagent_fork`） | `subagent_fork`：继承父对话上下文的子代理 | 有（L293-L296：通用委派行与一跳可达） |
| workflow 编排 | `workflow-ptc` + `tool-workflow` | `workflow`（JS 编排脚本、扇出多个子代理） | 有（L327-L339：省 ~4,110 字符工具目录） |
| 运行期 API 内省 | `tool-cordis` | `cordis_inspect`（写插件 / 改配置前查 Host 与 Client 真实 API） | 无 |
| Office 文档三件套 | `tool-document` | `document_render` / `document_convert` / `document_recalculate`（Office 技能加载后激活） | 无 |
| 插件管理工具 | `tool-plugin-manager`（`disabled: !!js "!ctx.get('profileContext')"`） | `plugin_manager`（装卸 bundle、启停插件条目） | 无 |
| 随包技能目录 | `skill-filesystem` 的 `customSkillDirs` → `@deepseek-ai/dsh-agent-preset/skills` | `dsh-doc`、`dsh-upgrade-plugin` 两个技能不在目录里 | 无 |
| 插件市场工具 | `tool-plugin-market`（`disabled: true`） | 无差别 —— standard 里也是关的 | — |

## 值得单独说的两处

- **Office 技能成了空壳**（2026-12-18 已补 `tool-document`，见上表）：`skill-office` 是 host 平面挂的（`dsh-web-app/cordis.patch.yml` 的 `skill-office` 行），所以 `office` 技能出现在 adg-ptc 会话的技能目录里，技能正文还写着「Load first to enable document_render / document_convert / document_recalculate」；但 `tool-document` 那一行根本没挂，三个工具永远不会出现（全仓 `document_render` 的注册者只有 `dsh-tool-document`，没有第二个提供方）。
- **随包技能缺失一致**（2026-12-18 已补 `customSkillDirs`，只挂 `dsh-doc`，见上表）：`~/.dsh/skills` 里也没有 `dsh-doc` / `dsh-upgrade-plugin`，所以这两个技能在 adg-ptc 会话里是彻底不可见的。

## 边界

- 只比了 preset 的 composition。host 平面（`dsh-base` + `dsh-web-app` + profile 的各个 bundle）对两种模式一视同仁，不构成差异。
- 「少挂」不等于「该挂」：`workflow` / `goals` / `plan` 是明确按「减少固定上下文」摘掉的；`tool-plugin-manager` 的取舍未见记录，属未决策；`time-context` 已于 2026-12-20 按用户决定摘除（见 `knowledge/preset-coverage/time-context-config-surface.md`）。
- adg-ptc 相对 standard **多**出来的：`run_code`（PTC 呈现）、`delegate` / `ask_user`、`interrupt_agent`（standard 的 `tool-subagent-control` 写了 `interrupt: false`），以及一堆 profile 级插件。
