---
kind: knowledge
status: confirmed
topic: install
sources:
  - "install.ps1:55-59,71,241-266（$skillsRoot = $root\skills；Get-ChildItem -Directory → Remove-Item -Recurse -Force → Copy-Item -Recurse -Force；七名 stale 清理）"
  - "install.sh:28-29,341-369（for skill_dir in \"$here\"/skills/*/ → rm -rf → mkdir -p → cp -R \"$skill_dir.\"）"
  - "AGENTS.md「生效方式」：skills/ 任何文件——重跑一次 install.* 即生效（整目录拷到 $DSH_HOME/skills/，先删后拷，不是链接）"
updated: 2026-12-30
---

**结论**：`install.ps1` 与 `install.sh` 处理仓库 `skills/` 时**按顶层子目录逐个先删后拷**，不是把 `$DSH_HOME/skills` 整个目录替掉：每个 `<repo>/skills/<name>/` 先删 `$DSH_HOME/skills/<name>` 再整目录复制（含 scripts/ 等附属文件），只把含 `SKILL.md` 的计入技能数；不含 `SKILL.md` 的资源目录也照拷。`$DSH_HOME/skills` 下其它不在仓库的目录不动；循环后只按固定 7 个旧名（elegant-framework、adg-session-handoff、adg-grill-me、retro、adg-browser-use、adg-computer-use、adg-doc-criterion）清残留。只遍历顶层目录，`skills/` 根下的散文件不拷。
