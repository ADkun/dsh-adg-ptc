---
name: pstack-upgrade
description: Maintain the dsh-adg-ptc pstack mirror: check upstream, plan an upgrade, walk conflicts, continue or abort.
disable-model-invocation: true
---

# pstack-upgrade

把 `skills/` 的 60 个 pstack 技能升到 `cursor/plugins` 的新 pstack 提交，同时守住 `tools/pstack-adaptation/*.patch` 的 DSH 适配与 `tools/pstack-upstream.lock.json` 的身份记录。

这是 dsh-adg-ptc 仓库自己的维护技能（走 project-agents 根，不装入 `$DSH_HOME`）。**所有命令在仓库根跑。绝不调用 `install.*`，不写 `$DSH_HOME`，不 `git add` / `commit` / `push`。** 只改 `skills/`、`tools/pstack-adaptation/`、lock 和 `_tmp/`，落盘前把 diff 留给用户看。

## 先看用户说了哪条

| 请求 | 动作 |
|---|---|
| `/pstack-upgrade` 或 `/pstack-upgrade check` | 跑 `check`，只报告 |
| `/pstack-upgrade plan <sha>` | 跑 `plan <sha>`，报告冲突 |
| `/pstack-upgrade apply <sha>` | **用户点了名才跑** `apply <sha>` |
| `/pstack-upgrade` 在冲突中 | 读 `status <sha>`，逐条走冲突 |
| `/pstack-upgrade continue <sha>` | 全部答完后跑 `continue <sha>` |
| `/pstack-upgrade abort <sha>` | **用户点了名才跑** `abort <sha>` |

## 1. check（只读）

`node tools/pstack-upstream.mjs check`（或显式 `check <sha>`）。

- 输出 `up to date: pstack <version> @ <sha>`：到顶了，停。
- 输出 `update available: pstack <version> @ <sha>` 与 `new N, changed N, deleted N`：把 version、commit、三数原样报给用户，并把下一句给他：`/pstack-upgrade plan <sha>`。**只报告，不自动 plan / apply。**
- `git ls-remote` 失败就报原话并停，别重试循环。

## 2. plan <sha>（只读仓库）

`node tools/pstack-upstream.mjs plan <sha>`

- exit 0：`auto N, conflicts 0`。把 report 路径 `_tmp/pstack-upgrade/<sha>/conflicts.md` 告诉用户，等他说 `apply`。
- exit 3：`auto N, conflicts C` —— 不是报错。读 `conflicts.md` 的标题行与 `## 1. <file>:<line>` 列出哪些文件冲突，逐条展示「原句 / 上游改成 / 我们改成 / 建议改法 / 为什么」。然后等用户说 `apply`。
- exit 1 / 2：打印原文，停（lock 自身不干净，先修）。

这一步只写 `_tmp/pstack-upgrade/<sha>/{plan.json,conflicts.md,stage}`；`skills/` 与 lock 都没动。

## 3. apply <sha>（用户确认后才跑）

`node tools/pstack-upstream.mjs apply <sha>` —— 先把 `skills/` 备份到 `_tmp/pstack-upgrade/<sha>/backup/skills`，再落无冲突文件。

- exit 0：`complete: lock advanced to <sha> (pstack <version>)`。跳到「收尾」。
- exit 2：`applied N auto files; C conflict files left untouched. Status: in-progress.` —— 冲突文件**原样**、lock **没动**。别重跑 apply；读 report，进入下一节。
- exit 1：门没过，照输出的 `FAIL <name>` 行修，再 `continue <sha>`；别手改 lock。

## 4. 逐条走冲突（state = in-progress）

`node tools/pstack-upstream.mjs status <sha>` 列出 `[open]` 的文件。对每个 `[open]` 的文件，**先读** `_tmp/pstack-upgrade/<sha>/conflicts.md` 该段，再向用户展示五格：

1. **原句**（base）；2. **上游改成**（theirs）；3. **我们改成**（ours）；4. **建议改法**（suggested）；5. **为什么**。

让用户四选一，收到答案后立即落：

| 用户选 | 跑的命令 | 含义 |
|---|---|---|
| 建议（推荐先看） | `node tools/pstack-upstream.mjs resolve <sha> <file> --take suggested` | 写建议合并文本 |
| 保留我们的 | `... --take ours` | 当前 DSH 文不动 |
| 照上游 | `... --take theirs` | 用上游新文 |
| 自己改 | 先编辑 `skills/<...>` 去掉冲突标记，再 `... --take custom` | 命令会拒「还等于原 DSH 文」或仍有 marker |
| 跳过 | `... --take skip` | 不改并标记已看 |

每答完一条 `resolve` 的 stdout 是 `recorded <file> -> <take>; unresolved N`。继续下一条，直到 `status` 没有 `[open]`。**不要提前** `continue`。

## 5. continue <sha> 与收尾

全部 `[open]` 清零后跑 `node tools/pstack-upstream.mjs continue <sha>`。

- exit 0：`complete: lock advanced to <sha> (pstack <version>)`。再跑 `node tools/pstack-upstream.mjs verify` 与 `node --test tools/pstack-upstream.test.mjs`，都绿后向用户报新 version、commit、`git diff --stat` 摘要。**到此为止**：用户自己看 diff、照旧 install、在新 DSH 会话验收。
- exit 2：还有未决冲突，或文件里还有 `<<<<<<<` marker。回到上一节。
- exit 1：`FAIL <gate>`。照输出修门，再 `continue <sha>`（重验通过才写新 lock）。

`node tools/pstack-upstream.mjs abort <sha>` 只在用户明确说 abort 时、只在 in-progress 时跑：它用 `_tmp/pstack-upgrade/<sha>/backup/skills` 还原 `skills/`、删本 sha 的 `_tmp` 目录；lock 不动。

## 红线

- 不跳过 plan、不绕过用户直接 apply；不自动建定时任务。
- 不改 `tools/pstack-upstream.lock.json` 的 `sourceFiles`（它只由升级收尾的 continue / 无冲突 apply 写）；不手改 hash。
- 不改 patch sidecar 来「绕过」replay 门；改 DSH 适配要同时改交付文件与 `tools/pstack-adaptation/<slug>.patch`。`continue` 会用新原文重算全部 sidecar（旧改动变成修改块、没差异的删掉）——这是升级契约的一部分，别把重算当成越界。
- 不碰 `$DSH_HOME`，不跑 `install.ps1` / `install.sh`，不 git add / commit / push。
