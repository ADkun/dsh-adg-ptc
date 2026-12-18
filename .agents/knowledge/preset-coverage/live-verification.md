---
kind: knowledge
status: confirmed
topic: preset-coverage
sources:
  - "2026-12-18 实测（重装 install.ps1 后重启 dsh，本机 web profile = plain 味道的新会话）：`time-context` 在 turn 10 step 1 注入 `source.kind=time-context`、`form: snapshot` 的持久 user 消息 `2026-12-18T03:27:25+08:00[Asia/Shanghai]`，同会话 turn 12 step 27 再注入 `03:37:31+08:00`（相隔约 10m6s）；来源 `~/.dsh/sessions/--D-dsh-plugins-dsh-adg-ptc--/session-503dea08-*/session.v4.jsonl.zstd`"
  - "2026-12-18 实测：未加载 `office` 时会话工具面没有 `document_*`；调用 `skill({name: office})` 后 `document_render`/`document_convert`/`document_recalculate` 三件同时出现在工具面并带完整 schema（同会话）"
  - "2026-12-18 实测：会话技能目录有 `dsh-doc`、无 `dsh-upgrade-plugin`；`$DSH_HOME/skills/` 46 份用户技能照旧且不含这两个名字 —— 故 `dsh-doc` 只能来自 customSkillDirs 指向的包内 skills 目录"
  - "`node tools/check-skill-root.mjs` 退出 0：真实解析到 `<npm 全局>/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-agent-preset/skills`（内含 dsh-doc 与 dsh-upgrade-plugin）；`dsh --profile web --dump-config` 退出 0，preset 块含 time-context / tool-document / customSkillDirs / excludedSkills 四行，未报 broken"
updated: 2026-12-18
---

**结论**：补进来的三项能力（时间上下文、文档三工具、随包 `dsh-doc` 技能）在 2026-12-18 重装并重启 dsh 后**全部真机生效**，且没有任何一项把 preset 弄成 broken。

## 三样各自的观测点

| 能力 | 观测到的事实 | 反证（能力缺失时的样子） |
|---|---|---|
| `time-context` | 一条 `user/message`（`source.kind = "time-context"`），正文首行是 `Time sampled while preparing turn N, step M: <ISO 带偏移>[<IANA 区>]`，时区取浏览器（Asia/Shanghai）；相隔约 10 分钟再来一条 | 不挂则这类消息一条也没有，模型不知道当前时间 |
| `tool-document` | 加载 `office` 前工具面里没有三个 `document_*`；调用 `skill({name:"office"})` 后它们同时出现并可按 schema 调用 | 不挂则即便加载 office 技能，`document_*` 也永不出现 |
| `dsh-doc` 技能 | 技能目录有 `dsh-doc`、无 `dsh-upgrade-plugin`；用户技能 46 份照旧 | 锚点写错（`baseUrl`）会让整份 preset broken；不挂 `excludedSkills` 则 `dsh-upgrade-plugin` 也会冒出 |

## 为什么这条值得记

这三项都属于「删了也不报错、只是能力静默消失」的一类：没有运行期错误，只有现场对比才看得见。所以判据不是「脚本绿了就行」，而是「重启后新会话里能不能真看到它」——本次已把这条判据落到 `preset/testing-guide.md` 的 NV 段（三条 `**未观测**` 已改写成带日期的 `**已观测**`）。