---
kind: decision
status: confirmed
topic: sediment
sources:
  - "2026-12-20 实测：`subplugins/skill-inject/lib/section.mjs` 的 `sectionTextFor()` = readFileSync → stripFrontmatter → trim，原样返回，不带来源路径"
  - "2026-12-20 实测：`skills/agent-sediment/SKILL.md` 带 `disable-model-invocation: true`，`skill` 工具按名调抛错，拿不到 `resourceBase` 的目录"
  - "2026-12-20 实测：`node \"${DSH_HOME:-$HOME/.dsh}/skills/agent-sediment/scripts/sediment.mjs\"` 在 `DSH_HOME` 未设时解析到 `/c/Users/<user>/.dsh/…`（写成 `~` 则得到字面目录）"
  - "用户 2026-12-20 确认：正文自带锚点，并把「只对 DSH 落点成立」这条局限写进正文"
updated: 2026-12-20
---

**结论**：注入式技能的正文必须自带一条脚本锚点 `node "${DSH_HOME:-$HOME/.dsh}/skills/agent-sediment/scripts/sediment.mjs"`，下文命令接在它后面；这条前缀只对按 DSH 约定装在 `$DSH_HOME/skills` 的人成立，换 harness 或换技能根要人手动改。

## 为什么相对名不行

正文由 `adg-skill-inject` 原样贴进系统提示词（只剥 frontmatter），**来源路径在注入那一刻就丢了**；而这份技能带 `disable-model-invocation: true`，`skill` 工具按名调会抛错，那条唯一会带 `resourceBase` 目录的通道也用不上。于是模型手里只剩 `scripts/sediment.mjs` 这种相对名，装到 `$DSH_HOME/skills/agent-sediment/` 的事实无处可查 —— 只能靠猜或搜。

## 取舍

- **正文一行锚点（现行）**：只改 SKILL.md，重跑 `install.*` 即传播，不用重启；斜杠手动调用那条通道也照样成立。代价是模型要认一次 `DSH_HOME` 未设的兜底（`$HOME/.dsh`）。
- **注入器加来源头**：`section.mjs` 本来就知道 `skillPathFor(skill)`，一行就能把绝对路径写进提示词、正文彻底无路径；但改插件要重装 + 重启，且只修注入通道，通类收益目前只有这一份技能在用。
- **install 时把绝对路径写进已装副本**：已装副本会与仓库源分叉，`diff -rq` 那条复核前提失效。
- **做成插件工具 / PATH shim**：为一个确定性 CLI 铺整套工具面或改用户环境变量，都不划算。

## 局限（必须知道）

锚点的前缀写死为 DSH 的落点。**换 harness**（Claude Code、Cursor 等把技能装到自己的 `skills/`）或**换自定义技能根**时，这一行是错的，得有人手动把前缀换成实际安装位置。

**这句不写进正文**（用户 2026-12-20 拍板）：对装进 DSH 的模型它是每轮请求的常驻成本；对别的 harness 的模型它只降低「不找脚本直接写文档」的概率，免不了每个会话去找一次。所以移植说明住在本条与 `README.md` 的「怎么加一份能力」，正文只留工具定义；夹具 29 另加反向断言（正文不许出现 `harness`），防这段说明长回去。

## 怎么复核

1. `node --test skills/agent-sediment/scripts/sediment.test.mjs`：夹具 29 正反三条：正文含锚点、不再出现无前缀的 `scripts/sediment.mjs`、也不含 `harness` 那段移植说明。
2. `diff -rq skills/agent-sediment "$HOME/.dsh/skills/agent-sediment"` 无差异（技能是整目录拷，改完不重跑安装就仍是旧正文）。
3. 新会话里让调度者报一次脚本路径：它应当照抄那一条，而不再去搜。