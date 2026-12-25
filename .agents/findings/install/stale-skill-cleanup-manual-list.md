---
kind: finding
status: open
topic: install
sources:
  - install.ps1:~259 与 install.sh:~358 的 stale 清理表（2026-12-25 加了 retro 之后仍只有 4 个名字）
  - ~/.dsh/skills/execute-framework 目录仍在（对应技能 2026-12-22 已改名 verif）
  - ~/.dsh/profiles/web/cordis.patch.yml 的 reinjectSkillsBlocklist 里仍留着 retro
updated: 2026-12-25
---

**结论**：删掉或改名的技能不会自动从 `~/.dsh/skills` 消失：两份安装脚本的旧技能清理表是手写名单，`execute-framework`（已改名 `verif`）没进名单，装好的旧目录还在，新会话仍可敲 `/execute-framework`。

- 2026-12-25 合并 retro→reflect 时把 `retro` 加进了两份脚本；`execute-framework` 属同一机制的历史漏项，未顺手处理。
- `~/.dsh/profiles/web/cordis.patch.yml` 的 `reinjectSkillsBlocklist` 里还有 `retro`，名单保留不存在的名字无害但不会自清；本仓库无法写 profile，记待处理。
