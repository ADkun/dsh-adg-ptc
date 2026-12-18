---
kind: knowledge
status: confirmed
topic: preset-coverage
sources:
  - "2026-12-18 实测：`createRequire('<profile 根>/package.json').resolve('@deepseek-ai/dsh-agent-preset/package.json')` ⇒ `MODULE_NOT_FOUND`；preset 的 `baseUrl` 是 profile 根（`~/.dsh/profiles/web/`）"
  - "2026-12-18 实测：`createRequire(profileContext.installAnchor).resolve('@deepseek-ai/dsh-agent-preset/package.json')` ⇒ `<dsh>/node_modules/@deepseek-ai/dsh-agent-preset/package.json`，同级 `skills/` 只有 `dsh-doc` 与 `dsh-upgrade-plugin`"
  - "`@deepseek-ai/dsh-tool-document/lib/index.js` 的 `apply()`：`tools/result`（成功的 `skill` 调用）+ `session/event`（`skill-invocation`）+ `agent/created` 三处 **按 agent** 注册 `document_render` / `document_convert` / `document_recalculate`"
  - "`@deepseek-ai/dsh-skill-filesystem/lib/index.js`：`customSkillDirs: z.array(z.string()).default([])`，逐条 `resolve()` 成绝对路径后 append 到根表；缺目录按「缺失」跳过（ENOENT / ENOTDIR），不抛"
updated: 2026-12-18
---

**结论**：preset 里要指向 dsh 随包技能目录，锚点只能用 `profileContext.installAnchor`，而且必须 try/catch 软降级；照抄 standard 的 `baseUrl` 写法必抛 `MODULE_NOT_FOUND`，而 `!!js` 抛错在机制上会让**整份 preset 变 broken**（registry 的处置，未造坏样本复现）。

## 为什么不能照抄 standard

standard 的写法是 `!!js "...createRequire(baseUrl)..."` —— 那里的 `baseUrl` 指 dsh 的安装树，解析得到 `@deepseek-ai/*`。**同一个表达式搬到 preset 里就换了意思**：preset 的 `baseUrl` 是 profile 根（`~/.dsh/profiles/<名字>/`），那里没有 `node_modules/@deepseek-ai`，`resolve()` 抛 `MODULE_NOT_FOUND`。

丢人的地方在于**失败形状**：`!!js` 求值抛错不是「这一行不挂」，而是 registry 判**整份 preset broken**（`… never started`），模式在新会话里直接不可用 —— 这一句是机制结论，本次实测到的是 `baseUrl` 必抛 `MODULE_NOT_FOUND`，没有造坏样本去复现 broken 本身。所以这条表达式属于「写错一次就全掉」的一类，必须有机检兜住（`tools/check-preset.mjs` 验形状，`tools/check-skill-root.mjs` 用真实安装位置求值）。

## 正确的形状

`profileContext.installAnchor` 是 dsh 启动时给出的安装锚点（`<dsh>/package.json`）：`createRequire(installAnchor)` 解析 `@deepseek-ai/dsh-agent-preset/package.json`，取 `dirname` 再拼 `skills`，dsh 升级后自动跟新版。拿不到 `profileContext` 时回一个**绝不存在的目录**（软降级）—— 新会话里少一条技能，好过整个模式不可用。

## 两个附带的平台事实

- **`document_*` 是按 agent 注册的**：只有那个 agent 自己成功调过 `skill`（名字在 `activationSkills` 里）或被用户 `/office` 调用过，后才拿得到这三件工具。子代理手上没有 `skill` 工具 ⇒ 它自己加载不了 ⇒ **别把 `document_*` 写进某次委派的 `tools`**（那次委派会抛 `names unknown global tool`）。
- **`customSkillDirs` 是追加式、缺目录不抛**：它 append 到根表（不动默认根），目录不存在时按「缺失」跳过 —— 所以软降级的代价确实只是「少一条技能」，不会有额外报错。也正因为不报错，漏挂是静默的，只能靠机检。

## 怎么复核

1. `node tools/check-preset.mjs` ⇒ exit 0（只验形状：有 `installAnchor`、没有 `baseUrl`、有 `catch`）。
2. `node tools/check-skill-root.mjs` ⇒ exit 0（**真求值**：目录在、里面有 `dsh-doc`、假 ctx 下不抛且指不到真实目录）。
3. 新会话里让调度者加载 `office` 技能后 `document_*` 出现；技能目录里只有 `dsh-doc`。