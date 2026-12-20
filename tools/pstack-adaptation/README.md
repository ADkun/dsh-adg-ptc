# pstack adaptation sidecars

`<slug>.patch` 是某个 pstack 技能「上游原文 → 当前 DSH 交付版」的 unified diff，基准是 `tools/pstack-upstream.lock.json` 的 `upstream.commit`。可重放的定义、P1–P7 不变量与升级状态机住 [`../design.md`](../design.md) 的「pstack 上游镜像」一节；这里只给这份 directory 的读法与维护动作。

- 没有 DSH 改动的 slug 没有 patch；有改动的 slug 恰好一份（当前 20 份）。
- 改 pstack 技能**必须同时**改两样：交付文件 `skills/<slug>/…` 和它在本目录的 sidecar；然后 `node tools/pstack-upstream.mjs verify` + `node --test tools/pstack-upstream.test.mjs`。只改一边，hash 或 replay 用例会红。
- 新写法若只用 `${DSH_HOME:-~/.dsh}/skills/<name>/SKILL.md` 的 first-read 形式；同技能附件才用相对路径。禁止把 Cursor 原话直接搬回来（`validatePort` 的 Cursor-only 会报）。
- 看差异：在临时 git 树把 `_tmp/pstack-upstream-<commit>/pstack/skills/<slug>` 按 `skills/<slug>` 放好，`git apply` 本目录该 slug 的 patch；或直接 `git diff --no-index` 上游原文对当前文件。不要把 snapshot 提交进库。
- 生成器与升级命令都住 `../pstack-upstream.mjs`：`check`（只读拉新）→ `plan <sha>`（写 `_tmp/pstack-upgrade/<sha>/conflicts.md`）→ 用户确认后 `apply <sha>` → 冲突 `resolve <sha> <file> --take …` → `continue <sha>`。完整口令见 `../../.agents/skills/pstack-upgrade/SKILL.md`。
