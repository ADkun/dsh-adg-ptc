---
title: skill-tool 模块测试指南
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-25
---

# testing-guide.md — skill-tool（`adg-skill-tool` 技能工具插件）

用例总表、安装后真机验收与未观测项。路由与红线见 [AGENTS.md](../AGENTS.md)，设计见 [design.md](design.md)。

## 命令

```sh
cd subplugins/skill-tool && node --test test
# DSH 沙箱（workspace-write）里：cd subplugins/skill-tool && node --test --test-isolation=none test
```

单元测试零依赖、零副作用：技能夹具与「技能目录」都建在 `os.tmpdir()` 下的 `mkdtemp` 目录里，`skills` 服务是假对象（`list` / `get` / `snapshot` 都记调用），不读写用户技能根、不起进程、不碰网络；U10 的可选平台校验在解析不到 `@deepseek-ai/dsh-tools` 时跳过。安装与重启后的真实验收另走 M 系列（本轮仓库改动不包含执行安装）。

## 用例总表

`U-*` = `test/skill-tool.test.mjs`（内核、两个工具定义、门控与 `index.mjs` 接线）；`M-*` = 安装后的真机验收（[人]）。

| ID | 对象 | 断言内容（测试用例） | 对应不变量 / 红线 | 载体 |
|---|---|---|---|---|
| U1 | `isSkillName` / `SKILL_NAME_RE` | 正则逐字等于官方那条；合法名（含 `poteto-mode`、`dsh-upgrade-plugin`）为真；大写 / 首尾连字符 / 双连字符 / 下划线 / 空格 / 斜杠 / 空串 / 非字符串 / 超尾空白全为假 | I2、R2 | [机检] |
| U2 | `parseLoadTarget` | 纯技能名 → `skill`；`a/b.md`、`a/b.MD`、`poteto-mode/playbooks/prototype.md` → `file`；省略 `.md` 的 `poteto-mode/playbooks/prototype` → `file` 且 `rel: playbooks/prototype.md`；`poteto-mode/SKILL.md`、`poteto-mode/skill.MD` 与 `poteto-mode/SKILL` → 归技能本体 | I4、R4 | [机检] |
| U3 | `parseLoadTarget` | 18 种非法输入逐个 `kind: invalid` 且有非空英文 `reason`：`../x.md`、`a/./b.md`、`a/../b.md`、`a//b.md`、`a/`、反斜杠、`C:/x.md`、绝对路径、大写名、冒号段、空串、`..`、非字符串与数组；`a/x.txt` 不是非法而是补 `.md` 后的 `file`（`rel: x.txt.md`，因此读不到非 `.md` 文件）；原因文案按类匹配 | I4、R4 | [机检] |
| U4 | `resolveContainedPath` | 正常读两个夹具文件；文件不存在（`does not exist in the skill directory`）与目录不可达分开报；`..` 越界、绝对路径、盘符、反斜杠、空相对路径全被拒；真 symlink 越界被 `realpath` 守卫拦下（Windows 无权限建 symlink 时打印原因并改用注入 io 模拟）；注入 io 的越界用例断言 `readFile` 没被调用；正常注入 io 断言 `readFile` 只收到目录内解析后的路径与 `utf8` | I4、R4 | [机检] |
| U5 | `catalogDescription` | 空白与换行归一为单空格并 trim；非字符串 → 空串；恰好 500 保留且长度 500；501 截成 497 个字符 + `...`（总长 500）；自定义 `maxLength` 同样截法 | I9、R10 | [机检] |
| U6 | `renderSkillContent` | `directory` / `url` / `opaque` / 无 `resourceBase` 四种的**整段期望文本**逐字断言（含 `<skill_content name="…">`、`<skill_resources>` 两行提示、空行、`<skill_instructions>`）；`directory` 带 `host` 出现 ` on host "other machine"`；name 用 `&quot;` / `&amp;` / `&lt;`，provider / 路径 / url / description 用 `&amp;` / `&lt;` / `&gt;`；正文里的 `& < > "` 原样不转义 | I2、R2 | [机检] |
| U7 | `createLookup` | 可切换主机 → `{cwd, host, hostIsOnlyMachine:false, switchable:true, signal, scope}`；`canSwitchHosts` 为 false → `hostIsOnlyMachine:true, switchable:false`；无 host → 调 `ensure` 且结果无 `host` / `hostIsOnlyMachine` 键；依赖缺席不抛；`getExecHostPolicy` 每次调用现取（改返回即变） | I5、R5 | [机检] |
| U8 | `usable` | 无 host 或非 host-only 的 lookup 对所有 base 为真；host-only 下 `directory` 同 host 真、他机与无 host 假，`url` 与无 base 真，`opaque` 假 | I5、R5 | [机检] |
| U9 | `located` | 无 base → `{}`；`url` / `opaque` 原样复制；switchable 且策略在位时 `directory` 补 `host`（`base.host` 优先于 `localAlias`）；switchable 但策略缺席 → 不补；非 switchable → 不补（即使 base 带 host） | I5、R5 | [机检] |
| U10 | `buildSkillTool` 定义形状 | 常量 `skill` / `list_all_skills`；`name: skill`、`host: independent`、`isConcurrencySafe()` 为真、raw `parameters`（`required: [name]`）；`output.schema` 的 `required: [name, provider, content]` 与 `resourceBase.oneOf` 三分支（`directory` / `url` / `opaque`，各自 `required` 与 `additionalProperties: false`，`oneOf` 旁无 `required`）；`output.render` 恰为 `[{ type: text, text: renderSkillContent(value) }]` 且以 `<skill_content name="…">` 开头；`presentCall` 正常回官方四字段，`undefined` / `null` / 空对象 / 非串 `name` / 字符串入参都回 `undefined` 且不抛；两份 raw schema 过平台 `assertSupportedJsonSchema`（解析不到 `@deepseek-ai/dsh-tools` 时跳过） | I2、I8、R2、R9 | [机检] |
| U11 | `buildSkillTool().execute` | **`modelInvocable:false` 的仅用户调用技能按精确名加载成功**（name / provider / content / resourceBase 与查找 lookup 形状逐项断言）；未知技能、排除名单内技能、定义缺失、定义不可用、host-only 下他机目录技能都抛同一句 `skill "<name>" is unknown or no longer available`；`poteto-mode/playbooks/prototype.md` 与省略后缀的 `poteto-mode/playbooks/prototype` 都读出夹具正文、`name` 为 `poteto-mode/playbooks/prototype.md`、渲染以 `<skill_content name="poteto-mode/playbooks/prototype.md">` 开头；不存在的文件抛 `skill file "…" not found or unreadable`；`poteto-mode/../outside.md` 抛含 `must not contain`；`poteto-mode/SKILL.md` 返回 `name: poteto-mode` 与技能正文；`url` 基底的技能做文件加载抛 `has no directory resource base`；无 agent（`{}` 与缺 `exec`）回退 lookup `{ signal, switchable: false }` 且 `url` 技能能加载；可切换主机时技能与文件结果的 `resourceBase` 都带 `host: "local"`；空入参 / 非对象入参 / 非串 `name` 抛 `argument "name" must be a string`；省略后缀的路径自动补 `.md`（`poteto-mode/nope` 抛 `skill file "poteto-mode/nope.md" not found or unreadable`）；`skills` 服务缺席抛 `skills service is unavailable` | I3、I4、I5、R3、R4、R5 | [机检] |
| U12 | `buildListTool` | 定义形状（`host: independent`、无参空 `properties`、无 `required`、输出 `skills` 数组的条目 `required: [name, description]`）；结果恰含 `poteto-mode`（描述空白已归一）、`user-only`（仅用户调用）、`web-skill`，不含排除名单的 `dsh-upgrade-plugin`；渲染为三行 ``- `name`: description``；空结果 `{ skills: [] }` 与渲染 `No skills are available.`；`snapshot.complete: false` → 值带 `incomplete: true`、渲染末尾多一句发现不全提示（schema 里 `incomplete` 为可选 boolean）；码点升序 `a-10` 在 `a-2` 前；描述 600 字符截成 497 + `...`；host-only 下他机目录技能被排除；`excludedSkills` 透传；描述里的 `<` `>` `&` `"` 渲染时原样不转义；`skills` 服务缺席抛 `skills service is unavailable` | I3、I6、I9、R10 | [机检] |
| U13 | 门控纯函数 | `isSubagentHeader` 只认 `origin === "subagent"`（缺 origin / 非对象为假）；`composedPresetId` 取 standing mount、`composedPreset` 抛错 / 服务缺席 / 非字符串返回 `undefined`；`shouldShadowFor`：`adg-ptc`（来自 composed 或头内后备）为真，其他 preset / `adg-ptc-extra` / 空串 / `undefined` / 非字符串 / 头缺失为假，子代理（即使 `agentPreset: adg-ptc`）一律假 | I1、R1 | [机检] |
| U14 | `resolveExcludedSkills` | `DEFAULT_EXCLUDED_SKILLS` 等于 `["dsh-upgrade-plugin"]` 且冻结；`undefined` / `{}` / 只有别的键 → 默认值；空数组 → 空集合；合法数组保留；返回新 Set，改它不污染默认；非数组（字符串 / 数字 / `null`）与非法项（数字 / 空串 / 大写名）抛 `RangeError`，非法名消息含 `invalid excluded skill name` | I6、R6 | [机检] |
| U15 | `registerShadowTools` | 子代理 / 其他 preset / 身份缺失 / 服务缺席 / 非字符串身份 / 空入参 → `{ status: "skipped", registered: [] }` 且零注册（`dispose` 是函数）；adg-ptc 调度者 → 恰调两次 `register`，名字依次为 `skill`、`list_all_skills`，返回的 `registered` 同序、`dispose()` 拆掉两个，注册出的 `skill` 能加载仅用户技能；第二个工具注册失败时已注册的第一个被拆掉；无 `agentPresets` 服务时靠头内 `agentPreset` 放行；`excludedSkills` 透传到两个工具（`poteto-mode` 加载被拒、列表里也没有）；假 `register` 对两个名字都抛 `already registered in this scope` → 不抛且返回 `registered` 两名；假 `register` 抛别的错 → 原样抛出；`agent.ctx.tools` 形状不符六种（`ctx` 缺失 / 空对象 / 无 `tools` / 只有 `get` / 只有 `register` / `register` 非函数）全抛 `tools.get / register 不是函数` | I1、I6、I7、I10、R1、R6、R7 | [机检] |
| U16 | `index.mjs` 的 `apply` | `name === adg-skill-tool`、`inject` 恰为 `["tools"]`；`apply` 注册的 effect 标签是 `adg-skill-tool.shadow()`；`agent/created` 收到 adg-ptc 调度者 → 注册恰好两个工具，注册出的工具能用宿主现取的 `skills` 加载仅用户技能；子代理 → 零新增注册；`undefined` / `{}` payload 不抛不注册；其他 preset → 零注册；`register` 抛别的错时 handler 不向外抛、只记一条含 `adg-skill-tool: shadow registration failed:` 的 warn；`agent-preset/selected` 按 `agents.get(sessionId)` 找回 agent 对齐：标准 → adg-ptc 补注册、重复事件幂等不重注册、切回标准拆掉、未知 session 不抛；disposer 拆掉两个监听器；`excludedSkills` 非法（大写名 / 非数组）在 `apply` 当场抛 `RangeError` | I1、I6、I7、R1、R6、R7、R8 | [机检] |
| U17 | 契约自洽 | `package.json` 的 `name` = `export const name` = `cordis.patch.yml` 的 insert 行 `id`（逐字正则）；patch 的 `name` 行与 `config.excludedSkills`（`dsh-upgrade-plugin`）在位；`type: module`、`license: MIT`、`main`、`scripts.test`、`engines.node`、`engines.dsh`、`dsh.bundle.patch` 逐字；无 `dependencies` / `peerDependencies`；`files` 与 `exports` 的每项都真实存在，`test/` 不在 `files` 里；三个运行期源文件除注释外不出现 `@deepseek-ai/` | I8、R8、R9 | [机检] |

## 安装后真机验收（M 系列）

前提：重装子插件（`install.*`）+ 重启 dsh + **新建** Adg 会话。以下每条都是 [人]；单元测试只证明定义与判据，不证明真实挂载。

| ID | 场景 | 期望判据 | 对应不变量 | 载体 |
|---|---|---|---|---|
| M1 | 新 Adg 会话执行 `/find-skill`，调度者调 `list_all_skills` | 工具确实在调度者工具面里；输出每行 ``- `name`: description``，包含仅用户调用技能（如 `find-skill`）与其他全部已安装技能；`<available_skills>` 目录仍只有模型可调用技能，仅用户调用技能不在其中 | I3、I9、R3 | [人] |
| M2 | 新 Adg 会话 `/poteto-mode`，再让调度者用 `skill` 加载 `poteto-mode` 的某个 principle 与 `poteto-mode/playbooks/prototype` | 技能本体调用结果以 `<skill_content name="poteto-mode">` 开头、含 `<skill_resources>` 的 Base directory 提示；文件调用结果 `name` 为 `poteto-mode/playbooks/prototype.md`、正文是该文件内容；呈现卡片标题形如 `Load skill …`、类型为读 | I2、I4、R2、R4 | [人] |
| M3 | 在已用 `skill` 加载过某技能（或 principle）的会话里真 fold 一次 | 折叠后技能重注入把正文重新带回（重注入只认事件里的工具名 `skill` 与结果文本里的 `<skill_content`）；渲染文本与官方同形，故 `nameFromContent` 取到的技能名正确 | I2、R2 | [人] |
| M4 | 同一会话用 `delegate` 派一个子代理，看它拿到/自报的工具面 | 子代理的两个名字 `skill`（被遮蔽的那份）与 `list_all_skills` 都不出现在工具面；若它调 `skill`，行为仍是官方那份（仅用户调用技能抛 `SKILL_NOT_MODEL_INVOCABLE`） | I1、R1 | [人] |
| M5 | 新 Adg 会话读系统提示词的 `<available_skills>` 目录 | 目录行仍只有模型可调用技能；仅用户调用技能只出现在 `list_all_skills`，不进官方目录 | I3、R3 | [人] |
| M6 | 新建别的 preset（standard / ptc / cordis）会话 | 没有 `list_all_skills`；`skill` 仍是官方那份 | I1、R1 | [人] |
| M7 | 让调度者 `skill` 加载 `dsh-upgrade-plugin`，并查 `list_all_skills` 输出 | 抛 `skill "dsh-upgrade-plugin" is unknown or no longer available`；列表里也没有它 | I6、R6 | [人] |
| M8 | 让调度者 `skill` 加载 `poteto-mode/SKILL.md` 与 `poteto-mode/playbooks/prototype`（无 `.md`） | `SKILL.md` 与 `poteto-mode/SKILL` 都返回技能本体（`name: poteto-mode`）；省略 `.md` 的路径自动补 `.md` 后读文件（`name: poteto-mode/playbooks/prototype.md`）；非 `.md` 文件（如 `poteto-mode/scripts/bootstrap`）补 `.md` 后找不到、不读出内容 | I4、R4 | [人] |
| M9 | 空白会话里把 preset 从 standard 切成 Adg PTC，再切回 standard | 切进后调度者工具面出现 `list_all_skills`、`skill` 可用仅用户技能；切回后两个名字消失（`skill` 回到官方那份） | I1、R1 | [人] |

2026-12-25 重启后真机已核：M1（`list_all_skills` 91 项，含 `find-skill` / `poteto-mode`，不含 `dsh-upgrade-plugin`）、M2 主体（按精确名加载 `find-skill`、`poteto-mode` 与带 `.md` 的 playbook 成功）、M5（官方目录只列模型可调用技能）、M7（`dsh-upgrade-plugin` 被拒且列表无它）；M6（其他 preset 会话无 `list_all_skills`、`skill` 为官方）；M3 与 M8 于 2026-12-25 本会话补核：真 fold 后 `dsh-adg-compact` 面板列出 `poteto-mode` / `poteto-mode/playbooks/prototype.md` / `verif` 已在上下文，折叠后三份正文（其中两份经遮蔽 `skill` 加载）随 `Re-attached after a fold` 重新注入；`skill` 传 `poteto-mode/playbooks/prototype`（无 `.md`）成功返回 `name: poteto-mode/playbooks/prototype.md`；M4（`delegate` 只给 `skill` 的子代理：工具面无 `list_all_skills`，`skill("poteto-mode")` 返回官方原文 `skill "poteto-mode" is not available for model invocation`，即官方那份）；M9（web UI 空白会话 标准→Adg PTC：发消息后 `list_all_skills` 91 条、`skill` 加载 `poteto-mode` 成功；空白会话 Adg PTC→标准：`list_all_skills` 不存在，`skill` 回官方——加载 `dsh-doc` 成功、加载 `poteto-mode` 抛 official not available for model invocation）。

## 未观测项

**未观测**：真实 `skills` 服务在 `snapshot` 里出现 `complete: false` 时，`list_all_skills` 的提示与模型行为是否合适（单测只钉假服务）；量法：构造发现失败再看工具输出。

## 覆盖边界（不许越界宣称）

单元测试证明纯函数、两个工具定义与 `index.mjs` 的接线（假 ctx / 假 skills / 临时目录）；不证明 cordis 在真宿主上触发 `agent/created`、不证明真实 `skills` 服务形状、不证明 `dsh-adg-compact` 的重注入、也不证明安装脚本已把包放进 profile。这些都是 M1–M9 的抽样验收，不证明每个会话。
