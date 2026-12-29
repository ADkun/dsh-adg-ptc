---
kind: finding
status: open
topic: install
sources:
  - install.ps1:260-263 与 install.sh:363-365 的 stale 清理表（2026-12-30 复核仍只有 4 个名字：elegant-framework / adg-session-handoff / adg-grill-me / retro）
  - 2026-12-30 复核 skills/ 无 adg-browser-use、adg-computer-use、adg-doc-criterion；它们已在 commit 42f14cd 移入 legacy/
  - 2026-12-30 本机 ~/.dsh/skills/adg-doc-criterion 目录仍在；adg-browser-use、adg-computer-use 不在
  - ~/.dsh/skills/execute-framework 目录仍在（对应技能 2026-12-22 已改名 verif）
  - ~/.dsh/profiles/web/cordis.patch.yml 的 reinjectSkillsBlocklist 里仍留着 retro
updated: 2026-12-30
---

**结论**：删掉或改名的技能不会自动从 `~/.dsh/skills` 消失：两份安装脚本的旧技能清理表是手写名单，`execute-framework`（已改名 `verif`）和 2026-12-30 复核时已移入 `legacy/` 的 `adg-browser-use` / `adg-computer-use` / `adg-doc-criterion` 都不在名单。装好的旧目录还在，新会话仍可敲 `/execute-framework`；本机 `~/.dsh/skills/adg-doc-criterion` 也还在（另两个不在）。

- 2026-12-30：commit `42f14cd` 把三个技能移入 `legacy/`，但安装脚本只遍历 `skills/`，不会清 `~/.dsh/skills/adg-doc-criterion`；重跑 install 也清不掉它。
- 2026-12-25 合并 retro→reflect 时把 `retro` 加进了两份脚本；`execute-framework` 属同一机制的历史漏项，未顺手处理。
- `~/.dsh/profiles/web/cordis.patch.yml` 的 `reinjectSkillsBlocklist` 里还有 `retro`，名单保留不存在的名字无害但不会自清；本仓库无法写 profile，记待处理。
