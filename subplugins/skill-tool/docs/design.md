---
title: skill-tool 模块设计
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-25
---

# design.md — skill-tool（`adg-skill-tool` 技能工具插件）

设计、核心数据模型与不变量。路由与红线见 [AGENTS.md](../AGENTS.md)，用例与真机验收见 [testing-guide.md](testing-guide.md)。

## 职责与边界

负责：在 **adg-ptc 调度者**的 agent scope 上注册 `skill` 与 `list_all_skills` 两个工具 —— `skill` 按精确名加载任意已安装技能（含 `disable-model-invocation: true` 的仅用户调用技能），也能按 `<技能名>/<相对路径>`（`.md` 可省，自动补上）读技能目录内的 `.md` 文件；`list_all_skills` 列出全部可加载技能。

不负责：

- 不改官方 `@deepseek-ai/dsh-tool-skill` 的行为，也不改官方 `<available_skills>` 目录（模型可调用技能清单仍是平台自己的事）；
- 不给子代理注册任何工具 —— 子代理拿到的 `skill` 仍是官方那份（它照旧拦仅用户技能）；
- 不做技能发现/解析/索引（那是 `skills` 服务的事）；本模块只在调用那一刻按名字取回并渲染；
- 不做折叠后的技能重注入（那是 `dsh-adg-compact` 的事；本模块只保证工具名、参数与渲染形状它认）；
- 不进设置页（不导出 `Config`），不做用户可配的开关：`excludedSkills` 只来自插件 `config:`。

## 依赖关系

- 依赖（都在调用那一刻经 `ctx.get` 现取，服务缺席不拖垮挂载）：`tools`（唯一写进 `inject` 的）、`skills`（`list` / `get` / `snapshot`）、`workingDirectory`（`host` / `ensure`）、`execHostPolicy`（`canSwitchHosts` / `localAlias`）、`agentPresets`（`composedPreset`）、`agents`（`get(sessionId)`，`agent-preset/selected` 时找人对齐）。
- 技能来源范围不由本模块枚举：`list_all_skills` 与 `skill` 都直接问 `skills.snapshot(lookup)` / `list(lookup)` / `get(name, lookup)`，`lookup` 带 `cwd`（来自 `workingDirectory`）与 `host`。所以平台 `skill-filesystem` 认的根都算：项目根（从 `cwd` 向上找 `.git` 的那层，或找不到就 `cwd` 自己）的 `.dsh/skills` 与 `.agents/skills`、`customSkillDirs`、`~/.dsh/skills`、`~/.agents/skills` 与 bundled 根；同名按 rank 取高者（项目 > custom > 用户 > bundled）。
- 被依赖：平台工具注册表（`agent.ctx.tools.register` 收下两个 raw 定义）；`dsh-adg-compact` 的技能重注入按工具名 `skill` 与 `<skill_content name="…">` 消费结果文本；`install.*` 经 `tools/deploy-plan.mjs` 部署本包。
- 跨模块改动路由：动渲染或查找判据先读官方 `@deepseek-ai/dsh-tool-skill` / `@deepseek-ai/dsh-skill` 的源码；动重注入消费方读 `dsh-adg-compact` 的 `skill-reinject.mjs`；动装法读根 `AGENTS.md` 的「子插件的装法」。

## 核心数据模型

### LoadTarget（不可变值对象）—— `parseLoadTarget(raw)` 的产物

| kind | 字段 | 含义 |
|---|---|---|
| `skill` | `skill` | 加载技能本体（渲染成技能的 `content`） |
| `file` | `skill`、`rel` | 读 `skill` 目录下 `rel` 指向的 `.md` 文件，输出 `name` 为 `` `${skill}/${rel}` `` |
| `invalid` | `reason` | 英文原因；`execute` 直接以它抛错 |

判定：非字符串 / 空串 → invalid。不含 `/` → 必须过 `isSkillName`（`/^[a-z0-9]+(?:-[a-z0-9]+)*$/`）。含 `/` → 第一段必须是合法技能名；其余段非空、不是 `.` / `..`、不含反斜杠 / 冒号 / NUL；相对路径省略 `.md` 后缀时自动补上（`playbooks/prototype` 等于 `playbooks/prototype.md`，因此只能读 `.md` 文件）；补齐后的路径大小写不敏感等于 `SKILL.md` → 归为 `skill` 本体（`SKILL.md` 是技能，不暴露成文件加载）。

### SkillLookup（句柄型，每次工具调用现造）—— `createLookup(deps)(agent, signal)`

复刻官方 `lookupFor`：`switchable = canSwitchHosts(agent.session) === true`；`hostIsOnlyMachine = canSwitchHosts(agent.session) === false`。取 `workingDirectory.host(agent.session)`：拿不到 host 时回 `{ cwd: await workingDirectory.ensure(agent, signal), switchable, signal, scope: agent }`；拿到时回 `{ cwd: host.cwd, host: host.id, hostIsOnlyMachine, switchable, signal, scope: agent }`。`exec.agent` 缺失时工具直接回退 `{ signal, switchable: false }`，不调 lookup。

`usable(lookup, s)`：lookup 没有 `host` 或 `hostIsOnlyMachine !== true` → 任何技能都能用；否则只有无 `resourceBase`、`url`、或 `directory` 且 `resourceBase.host === lookup.host` 的技能可用（`opaque` 不可用）。

`located(base, lookup, execHostPolicy)`：无 base → `{}`；非 `directory` → 原样复制；`directory` 且 `lookup.switchable` 且策略在位 → `{ kind: "directory", path, host: base.host ?? execHostPolicy.localAlias }`；否则只留 `{ kind: "directory", path }`。

### SkillPayload（不可变值对象）—— `skill` 工具的输出与渲染

字段：`name`、`provider`、`content`（必填）与可选 `resourceBase`（`directory` / `url` / `opaque` 三分支 `oneOf`）。`name` 是技能名，或文件加载时的 `` `${skill}/${rel}` ``（`rel` 是补齐 `.md` 后的相对路径）。

渲染 `renderSkillContent(payload)` 与官方逐字同形：`<skill_content name="…">` → `<skill_resources>`（按 resourceBase 的两行提示）→ `</skill_resources>` → 空行 → `<skill_instructions>` → `content` → `</skill_instructions>` → `</skill_content>`，行间 `\n`。转义：`name` 用属性转义（`&` `"` `<`），provider / 路径 / host（` on host "x"`，host 取 `JSON.stringify`）/ url / description 用文本转义（`&` `<` `>`），**`content` 原样不转义**（官方注释明说正文 verbatim；正文是 Markdown，转义 `>` 会写坏引用块与表格）。

`presentCall(args)` 同官方：`args` 是对象且 `args.name` 是字符串时回 `{ card: "generic", title: "Load skill <name>", kind: "read", rawInput: <name> }`，否则 `undefined`（不抛）。

### SkillSummary 行（`list_all_skills` 的输出元素）

`{ name, description }`。来源是 `skills.snapshot(lookup)` 的 `skills`，过滤 `!excludedSkills.has(name) && usable(lookup, s)`，按 `name` **码点升序**（`<` / `>` 直接比较；不用 `localeCompare`，排序不随运行环境的区域设置变），`description` 经 `catalogDescription` 压成单行（空白归一、trim、上限 500，超长时 `slice(0, 497) + "..."`）。渲染每行 ``- `${name}`: ${description}`` 不转义；空数组输出 `No skills are available.`。

发现不全（`snapshot.complete` 非真）时输出带 `incomplete: true`，渲染末尾多空一行加一句 `Some skills could not be checked. Only confirmed skills are listed; discovery will be retried on the next call.`（空数组时同理接在 `No skills are available.` 后）；完整时输出不含 `incomplete` 字段。

### RegistrationOutcome（值对象）—— `registerShadowTools` 的返回

`{ status: "skipped", registered: [], dispose }`：门控未通过、零注册（`dispose` 为空操作）。`{ status: "registered", registered: ["skill", "list_all_skills"], dispose }`：两个定义都已交给 `agent.ctx.tools.register`（重复注册按幂等吞掉的名字也计入）；`dispose()` 拆掉本次注册的两个工具（供 preset 切换时撤离）；第二个工具注册失败抛错前会先拆掉已注册的第一个。

`buildSkillTool` / `buildListTool` 的工具定义是平台原样收下的对象：`name`、英文 `description`、`parameters`（raw JSON Schema）、`output: { schema, render }`（raw JSON Schema + 渲染函数）、`host: "independent"`、`isConcurrencySafe: () => true`（纯读）、`execute(args, exec)`；`skill` 另有 `presentCall`。

## 注册门控

`index.mjs` 在 `agent/created` 与 `agent-preset/selected` 两处对 agent 做同一个对齐：门控通过且未注册就调 `registerShadowTools`（记下 `dispose`），不通过但已注册就调 `dispose` 拆掉；重复事件幂等。为什么不止 `agent/created`：`agentPresets.select` 在空白会话里切 preset 只 `recompose` 并追加会话事件，不重发 `agent/created` —— 只听 `agent/created` 会让切进 adg-ptc 的会话拿不到两个工具、切走的会话留着它们。`agent-preset/selected` 由 registry 从 `session/event` 转出，参数是 `sessionId`，经 `agents.get(sessionId)` 找回 agent。门控（`shouldShadowFor`）只看两件事：

1. **不是子代理**：`isSubagentHeader(header)` ＝ `header?.origin === "subagent"` → 立即 false（即使 preset 身份就是 `adg-ptc`）；
2. **preset 身份 === `adg-ptc`**：先取 `ctx.get("agentPresets")?.composedPreset?.(agent.ctx)`（读错吞成 `undefined`），拿不到回落 durable 会话头的 `agentPreset`；非字符串或空串 → false（fail-closed）。

通过后才碰 `agent.ctx.tools`：`get` / `register` 不是函数 → **抛错**（由 `index.mjs` 的 handler 吞掉记 `ctx.logger.warn`，不拖垮其它 agent）；注册只落 `agent.ctx.tools.register`，那是该 agent 自己的 own layer —— 近层遮蔽官方同名 `skill`，且不受 `restrict()` 只裁继承层的过滤。

**为什么落全局层（`cordis.patch.yml` 顶层 insert）而不是 preset composition**：preset 组合里的 scoped 行会经 `composeFrom` 一并落到子代理，而 own layer 的注册不受 `restrict()` 过滤 —— 等于把两个名字漏给子代理。放全局层、由插件在 `agent/created` 与 `agent-preset/selected` 逐 agent 判定并注册/撤离，才能只给调度者。

## 服务与失败口径

- 挂载时只跑 `resolveExcludedSkills(config)`：`excludedSkills` 缺省用 `DEFAULT_EXCLUDED_SKILLS`（`["dsh-upgrade-plugin"]`，与官方 tool-skill 在 preset 里的配置一致；官方那份配置读不到，所以两处各写一份）；非数组 / 非法名 / 空串抛 `RangeError`，插件挂载失败（与官方同口径）。
- `skills` 服务在 `execute` 里现取，拿不到抛 `skills service is unavailable`；`skills.list` / `skills.get` / `skills.snapshot` 拿到什么就用什么。
- 加载判据（按顺序）：入参是字符串 → `parseLoadTarget` 合法 → `skills.list(lookup)` 找 `name === skill && usable` → 名字不在 `excludedSkills` 且摘要在 → `skills.get(skill, lookup)` 存在且 `usable`。任何一步不过都抛同一句 `skill "<name>" is unknown or no longer available`。**全程不查 `invocation.modelInvocable`**。
- 文件加载：`resourceBase.kind` 必须是 `directory`，否则抛 `skill "<name>" has no directory resource base to load files from`；读失败（不存在 / 越界 / 不可读）统一抛 `skill file "<skill>/<rel>" not found or unreadable`（原因挂在 `cause`）。

## 对外接口

平台契约：`agent.ctx.tools.register(definition)` 收 `{ name, description, parameters(raw JSON Schema), output: { schema, render }, host, isConcurrencySafe, execute, presentCall? }`；`assertSupportedJsonSchema` 认的 raw 子集只含 `type` / `oneOf` / `properties` / `required` / `additionalProperties` / `items` / `enum` / `const` 与注解，`required` 是字符串数组。本模块两份 schema 都过它（U10）。

`lib/preset-gate.mjs` 导出：`TARGET_PRESET`、`DEFAULT_EXCLUDED_SKILLS`、`SKILL_NAME_RE`、`isSkillName`、`isSubagentHeader`、`composedPresetId`、`shouldShadowFor`、`resolveExcludedSkills`。`lib/skill-tool.mjs` 另导出：`DESCRIPTION_MAX_LENGTH`、`SKILL_TOOL_NAME`、`LIST_TOOL_NAME`、`parseLoadTarget`、`resolveContainedPath`、`catalogDescription`、`renderSkillContent`、`createLookup`、`usable`、`located`、`buildSkillTool`、`buildListTool`、`registerShadowTools`，并 re-export `SKILL_NAME_RE` / `isSkillName`（单一定义在 `preset-gate.mjs`）。`index.mjs` 导出 `name`、`inject`、`apply`。

## 装载链

`install.*` 把 `subplugins/skill-tool/` 拷到用户根稳定副本 `$DSH_HOME/plugins/adg-skill-tool/`，再 `dsh plugin --profile <p> add file:<稳定副本>`；文件集由 `tools/deploy-plan.mjs` 从 `package.json` 的 `files` / `exports` / 相对 import 闭包推导。`package.json` 的 `dsh.bundle.patch = ./cordis.patch.yml` 在顶层 insert 一行，`id` 必须等于 `export const name`。

## 不变量

- **I1**：只有「非子代理且 preset 身份 === `adg-ptc`」的 agent 会在自己的 `agent.ctx.tools` 上拿到这两个工具；子代理、其他 preset、身份缺失/非串/空串一律零注册。空白会话里切换 preset 时两个工具随之进出（`agent-preset/selected` 对齐）；注册随 agent scope 自动拆除；插件只清理自己的两个监听器。
- **I2**：`skill` 的工具名、入参名、渲染文本与官方 `renderSkillContent` 逐字同形（含转义规则与「正文原样」）；`list_all_skills` 的渲染行与空态文案固定。
- **I3**：加载判据里没有 `invocation.modelInvocable`；官方 `<available_skills>` 目录不由本模块改动。
- **I4**：文件加载的每个字面路径都留在技能目录内（段校验 + `path.relative` + `realpath` 双守卫），越界或不存在的文件绝不读出内容；`SKILL.md` 归技能本体。
- **I5**：`createLookup` / `usable` / `located` 与官方同名判据逐字同形；`exec.agent` 缺失回退 `{ signal, switchable: false }`。
- **I6**：`excludedSkills` 默认值与官方配置同值，非法配置在挂载时抛 `RangeError`（不静默降级）；排除名单同时作用于 `skill` 与 `list_all_skills`。
- **I7**：注册失败**不被当成成功**：`tools` 形状不符与其它注册错误抛出（由 `index.mjs` 的 handler 捕获记日志），只有命中 `/already registered in this scope/` 才算幂等；handler 从不向外抛。
- **I8**：运行期零 `@deepseek-ai/*` import；raw JSON Schema 不依赖任何平台包；不写本机绝对路径；不导出 `Config`。
- **I9**：`list_all_skills` 的输出恒按 name 码点升序，描述恒单行且 ≤ 500 字符（含省略号）；发现不全必带 `incomplete: true` 与提示句。
- **I10**：两个工具始终一起注册、一起跳过；`registerShadowTools` 返回的 `status` 只有 `skipped` / `registered` 两种。

## 非功能红线

- [机检] 运行期代码零 `@deepseek-ai/*` import、无本机绝对路径：`grep` 扫 `index.mjs` 与 `lib/*.mjs`（R9）。
- [机检] 单测零副作用：只用 `mkdtemp` 临时目录与假 skills 服务，不读写用户技能根；沙箱里 `--test-isolation=none`。
- [评] 渲染文本或查找判据与官方分叉即返工 —— 先重读官方源码再改（R2 / R5）。
- [人] 安装后真机验收 M1–M9（[testing-guide.md](testing-guide.md)）：安装与重启不归单测覆盖。

## For Agents

动手前先读 [AGENTS.md](../AGENTS.md) 的红线与 [testing-guide.md](testing-guide.md) 的用例表；改判据先重读官方源码。绝不能做的事：给子代理注册（R1）、改名或改渲染（R2）、查 `modelInvocable`（R3）、放宽文件路径守卫（R4）、在运行期引 `@deepseek-ai/*`（R9）。发现「身份取不到」时不许猜、不许放开：fail-closed 不注册就是正确行为。

## 测试与验证

用例总表（U1–U17）、安装后真机验收（M1–M9）与未观测项都在 [testing-guide.md](testing-guide.md)；命令 `cd subplugins/skill-tool && node --test test`。
