---
kind: decision
status: confirmed
topic: skill-set
sources:
  - 用户确认 2026-12-25（Q1 合、Q2 留旧会话复盘、Q3 用 arena、Q4 一次性脚本、Q5 装到 ~/.dsh/skills 并在新会话跑 /reflect）
  - skills/reflect/SKILL.md（合并后正文）
  - tools/pstack-upstream.lock.json (dshFiles["skills/reflect/SKILL.md"] = ce8bfdaf…)
  - tools/pstack-adaptation/reflect.patch（按 snapshot 6e5454d 重生成）
  - README.md / AGENTS.md（82 份、Matt 13 份）/ skills/adg-doc-criterion/SKILL.md 第 238 行
  - install.ps1 与 install.sh 的旧技能清理表都加了 retro
  - _tmp/reflect-merge/arena/judge.md（裁判打分）、_tmp/reflect-merge/rehash.mjs（一次性重算脚本）
  - 2026-12-25 复核：verify / pstack-upstream.test / check-subplugin-deploy / check-preset / check-skill-root 全 exit 0；check-docs 改前改后均 ERROR 35 / WARN 84（存量 LAYOUT，无新增，退出码 1）；dk_check 一致
updated: 2026-12-25
---

**结论**：/retro 已并进 /reflect：`skills/reflect/SKILL.md` 是唯一一份，`skills/retro/` 已删，两个安装脚本的旧技能清理表都加了 `retro`。

## 合并后的正文

- 四步：读素材（默认本次对话；点名往期会话读 `${DSH_HOME:-~/.dsh}/sessions/<编码 cwd>/<会话 id>/session.v4.jsonl.zstd`，目录名非 ASCII 转义成 `~XXXX~`，`zlib.zstdDecompressSync` 可读）→ 按线索挖候选（原 retro 七类齐：导航指针、机器检查、评审反复说的规则、AGENTS.md 空转行、AGENTS.md 大到读不动、昂贵工具调用、取不到的事实；先读仓库自己的检查命令，已存在却没接线或悄悄坏掉的检查本身就是发现）→ 每条候选只落一处（`skills/<name>/SKILL.md`、`AGENTS.md` 或所指文档、`tools/` 检查、`.agents/` 账本；仓库外的工作区用它的对应物；只装在用户根的技能落在 `${DSH_HOME}/skills/<name>/` 并在那里调 description）→ 按严重度报 Accepted / Rejected / Backlog，每条只出现一次，批准后才改。
- 护栏：改源副本不改安装副本（安装先删后拷）；pstack 技能还要同步补丁与 lock；不碰插件缓存下的技能；不 commit / push。
- 原 retro 的 Reference 段（Implementation vs Review、Files）删掉：本仓库没有 docs/ 与 coding-standards.md，1000 行阈值不成立。

## Arena 选稿（Q3）

- 三份提案：candidate-0（我自己）、candidate-1、candidate-2（两个独立子代理），在 `_tmp/reflect-merge/arena/`。
- 零上下文只读裁判按 rubric 打分：candidate-0 5/5、c1 3/5、c2 3/5，同意选 candidate-0 为底稿（记录在 `_tmp/reflect-merge/arena/judge.md`）。
- 并进底稿的移植：c1 的「先读仓库自己的检查命令 + 没接线/悄悄坏掉的检查本身就是发现」、c1 的 sessions 文件格式（已核盘为真）、c1/c2 的「改仓库副本不改安装副本」、c2 的「每条只出现一次」。
- c2 把安装副本也列成落点，不诚实（安装先删后拷会覆盖）；c1 缺 pstack 门禁说明且 em dash 满篇。

## 对抗验证后的修正

- `install.sh` 的 stale 表补上 retro（ps1 与 sh 是对称的，之前只改了一边）。
- 正文补回第七类（AGENTS.md 大到读不动）与「该触发的技能调 description」，七类说法现在成立。
- 落点按工作区措辞（仓库外的工作区用对应物，用户根技能写 `${DSH_HOME}/skills/<name>/SKILL.md`），step 4 改成「改源副本、不改由仓库拷出的安装副本」。
- 三张 principle 卡里过时的「自建 8 + Matt 14」计数句删掉，改成「计数口径以 AGENTS.md / README 为准」。
- `tools/check-subplugin-deploy.mjs` 加了第四条判据：两份安装脚本的旧技能清理表（`$staleName` / `stale_name`）逐项相同且都在；负例实测见 `tools/testing-guide.md` 的 D-9 / D-10。

## 代价

- reflect 从此永久偏离上游：改正文要重算 `lock.dshFiles["skills/reflect/SKILL.md"]` 的 sha 并按 snapshot 重生成 `tools/pstack-adaptation/reflect.patch`；没有 CLI 子命令，本次用 `_tmp/reflect-merge/rehash.mjs` 一次性脚本。
- 每次 pstack 升级，reflect 的正文会在冲突里再选一次。
- 删技能要同时把名字加进两份安装脚本的旧技能清理表，否则老安装上旧目录永远残留（`execute-framework` 就是漏过的一例，见 findings）。

## 已观测

- 2026-12-25：用户在本会话直接敲 `/reflect`，注入的正文就是合并版，技能目录指向已安装的 `${DSH_HOME:-~/.dsh}/skills/reflect`，不需要另开会话；`~/.dsh/skills` 下已无 `retro` 目录。
