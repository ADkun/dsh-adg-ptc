---
kind: finding
status: confirmed
topic: skill-reinject
updated: 2026-12-25
sources:
  - "2026-12-23 落地：`skills/poteto-mode/SKILL.md` L11 增一句折后重读指示；sidecar `tools/pstack-adaptation/poteto-mode.patch` 与 `tools/pstack-upstream.lock.json` 的 dshFiles 已同步；`node tools/pstack-upstream.mjs verify` 与 `node --test tools/pstack-upstream.test.mjs` 全绿"
  - "dsh-adg-compact `plugin/lib/skill-reinject.mjs` 的 `loadsOfEvent`（L93–143）只认三种 skill 加载：user/message source.kind=skill-invocation、经典 tool/call(name=skill)+tool/result 含 `<skill_content>`、PTC tool/ptc-dispatch name=skill；普通 `read` 不匹配"
  - "`skills/poteto-mode/SKILL.md` L11「Read another skill by its absolute path ${DSH_HOME:-~/.dsh}/skills/<name>/SKILL.md」；`skills/poteto-help/SKILL.md` L39/L47 同口径"
  - "`README.md` L52：60 个 pstack 技能全部 `disable-model-invocation: true`；`tools/pstack-upstream.mjs` L120 的 verify 硬要求该行存在"
  - "`.agents/knowledge/preset-coverage/skill-root-anchor.md`：子代理手上没有 skill 工具，自己加载不了技能"
  - "dsh-adg-compact `plugin/lib/fold.mjs` `toolResultPathLabels`（L391）已从 read 结果的 `<path>…</path>` 解析文件路径"
  - "`@deepseek-ai/dsh-tool-registry-ptc/lib/index.js` L686：run_code 的每次内层工具调用都 append 一条融合的 `tool/ptc-dispatch`（含 name / arguments / content）；L427 shapeDispatchLog 默认返回完整 settled content；L308 jsonNormalizeArgs 的 logged 参数保留 file_path —— 即 PTC 下 read SKILL.md 的事件是 name='read' 的 ptc-dispatch。`session-log.mjs` shadowedEvents 用数值 hull 扫区间内全部事件，nested ptc-dispatch 已被带上"
  - "dsh-adg-compact `plugin/cordis.patch.yml` L40–51：挂载时把 `compaction-basic` / `tool-result-pruner` 整个 disabled、自己挂 `ctx.compaction`（每 context 只一个引擎）；`dsh-compaction-basic` 与 `dsh-compaction-tool-result-pruner` 源码 grep `skill|reinject` = 0 命中 → 换到别的引擎根本没有 skill 重注入可依赖"
---

**结论**：poteto 子技能用「绝对路径 `read` `${DSH_HOME}/skills/<name>/SKILL.md`」加载，而 dsh-adg-compact 的 skill 重注入只识别三种 skill 加载事件形态（skill-invocation / skill 工具 / PTC skill dispatch），一次普通 read 不匹配 → 折叠后这些子技能正文不会被补回，只有 `/poteto-mode` 本体（skill-invocation）会被重注入。因此「把 poteto 技能改成模型可调用」既非充分条件（还得把 poteto-mode 路由从 read 改成 skill 工具），又撞本仓库既有 verify 门（`tools/pstack-upstream.mjs` L120 要求 60 个 pstack 技能全部 `disable-model-invocation: true`）。**PTC 并非障碍**：PTC 下 read 记在融合的 `tool/ptc-dispatch`（name='read'）事件里，加一个 name='read' 分支即可覆盖。

## 2026-12-25 更新：已由产侧替换解决（12-23 的自愈决定被取代）

用户第二轮拍板：不做「自愈」这条路，改为新子插件 `adg-skill-tool`（`subplugins/skill-tool/`）在 adg-ptc 调度者的 agent scope 遮蔽官方 `skill` 工具，poteto-mode / poteto-help 文本改调 `skill` 工具（含 `<技能名>/<相对路径>` 读技能目录内 .md），于是 poteto 的子技能加载变成 dsh-adg-compact 认得的事件形状 → fold 后会被重注入。**根因分析（官方 skill 工具拒 user-only、read 不进重注入）仍然成立**；决定详情见 `knowledge/skill-tool-replacement-feasibility.md`。真机 fold 验证待重启 dsh 后完成。
## 决定（2026-12-23，用户拍板；**已于 2026-12-25 被产侧替换取代**）

放弃「认引擎」的识别补丁（改 `dsh-adg-compact` 的 `loadsOfEvent` 加 read 分支）。改用 poteto 自愈：`skills/poteto-mode/SKILL.md` L11 明确一句 —— 压缩或折叠把某份技能或 playbook 的正文挤出上下文后，应用或引用它之前从绝对路径重读；摘要不带步骤。这条随技能副本走，任何压缩引擎下都成立，零耦合、不碰引擎、不破 verify。交付三件已同步：交付文件 `SKILL.md`、sidecar `tools/pstack-adaptation/poteto-mode.patch`、`tools/pstack-upstream.lock.json` 的 `dshFiles`。`node tools/pstack-upstream.mjs verify` 与 `node --test tools/pstack-upstream.test.mjs` 全绿；`SKILL.md` 已拷入 `~/.dsh/skills/poteto-mode/`。

残留：引擎层仍不会重注入「绝对路径 read 加载」的技能正文，能否生效取决于模型读到指示后主动重读；抄进 `todo_write` 的 playbook 步骤是第二道兜底。

## 影响

- 长的 poteto 运行（多阶段、多子代理）一旦折叠，子技能正文（原则 / playbook 的「procedure」）就丢；模型只剩摘要，poteto-mode 那条「只引用本会话读过正文的原则」就落空。
- poteto-mode 本体是 `/poteto-mode`（skill-invocation），折叠后本来就会被重注入；丢的是它读过的子技能，不是入口。

## 备选分析（记录用，未采纳）

- 原首选（认引擎 = adg-compact，未采纳）：改它的识别口 —— 在 `loadsOfEvent` 的 **tool/ptc-dispatch 分支**（现在只认 name='skill'）加 name='read'：名字取 `arguments.file_path`（锚定 `…/skills/<name>/SKILL.md`），正文取 content（PTC 下 call+result 已融合，比经典模式更简单）；经典模式可选加 tool/result 分支兜底。一处改动通吃、不碰技能策略、不破 verify、目录不膨胀、子代理会话也覆盖。
- 备选（要全在本仓库、且要任何引擎）：翻部分子技能为模型可调用 + 把 poteto-mode 路由改成 skill 工具按名加载 —— 让加载变 canonical；代价是 60 补丁 / lock / verify 门、目录膨胀、子代理仍只能读路径，且**只有在引擎会重注入时才有意义**。

## 可移植性（换压缩插件）

- **skill 重注入是 dsh-adg-compact 独有功能**：它挂载时 disabled 掉 compaction-basic / pruner 并独占 `ctx.compaction`；这两个官方引擎源码里没有任何 skill / reinject 处理。换到别的引擎（含 compaction-weave，除非它自己实现了读 canonical 加载的重注入）就没有重注入可谈。
- 所以「让读 SKILL.md 的事在任意压缩插件下都能被重注入」在当前生态里不可达——不是哪条补丁的局限，是功能本身的局限。可移植只剩两条：① 认一个引擎（adg-compact）并把识别补丁做进去；② 不依赖重注入，让 poteto 自己 fold 后按需重读（todos 是持久脊柱，poteto 本就「copy steps into todo_write」；把「应用原则时现读 leaf、不靠记忆」写死）。

## 边界

- 机制结论已读源码核实（loadsOfEvent / fold.mjs / dsh-skill renderSkillContent / dsh-tool-registry-ptc 的 ptc-dispatch 发射 / compaction-basic 无 skill 处理）；**未在真实 poteto 会话日志快照上核对** read 的 content 是否被截断、是否带 `<path>`/行号（据此决定剥包装与整篇读护栏），也需顺手让 presentSkillNames 认这种 surface 免重复补。
