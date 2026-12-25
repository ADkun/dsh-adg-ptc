# AGENTS.md — skill-tool（`adg-skill-tool` 技能工具插件）

本模块是仓库的第一方子插件：包名 `adg-skill-tool`，在 **adg-ptc 调度者**的 agent scope（`agent.ctx` 的 own layer）上注册两个工具，替代官方 `@deepseek-ai/dsh-tool-skill` 注册的 `skill`：

- **`skill`** —— 按精确技能名加载任意已安装技能全文，**包括** `disable-model-invocation: true` 的仅用户调用技能（官方工具对它们抛 `SKILL_NOT_MODEL_INVOCABLE`）；也支持 `<技能名>/<相对路径>` 加载技能目录内的 .md 文件（例 `poteto-mode/playbooks/prototype`，`.md` 可省略，省略时自动补上）。`SKILL.md` 归技能本体，不当文件加载。
- **`list_all_skills`** —— 无参，列出 `skill` 能加载的全部技能（name + 单行 description，含仅用户调用技能）；发现不全（`snapshot.complete` 非真）时输出带 `incomplete: true`，渲染末尾多一句提示。

为什么必须做**近层遮蔽**而不是另起名字：`dsh-adg-compact` 的技能重注入只认事件里的工具名 `skill`、参数 `name`、以及结果文本里的 `<skill_content name="…">`；换个工具名或渲染形状，折叠后正文就不回来。

**只给 adg-ptc 调度者，绝不给子代理**：`@deepseek-ai/dsh-tools` 的 `restrict()` 只裁 scope 继承的层、不动 own layer 的注册，给子代理注册就等于绕过根 `AGENTS.md` 对子代理工具面的红线。门控在 `lib/preset-gate.mjs`：非子代理且 preset 身份 === `adg-ptc`；身份缺失 / 非字符串 / 空串一律不注册。

设计细节在 [design.md](docs/design.md)，验证判据在 [testing-guide.md](docs/testing-guide.md)。

## 命令

零依赖；只要 Node（`subplugins/skill-tool/package.json` 声明 `>= 22`）。本模块不 import `@deepseek-ai/*` 运行时模块：工具定义是 raw JSON Schema 对象。

```sh
cd subplugins/skill-tool && node --test test                        # U1–U17，零副作用（mkdtemp 临时目录 + 假 skills 服务）
cd subplugins/skill-tool && node --test --test-isolation=none test  # DSH 沙箱（workspace-write）里必须加这个 flag
```

## 红线

每条只写结论、理由与载体（违反即返工）。根 `AGENTS.md` 的关键红线同样适用。

| # | 红线 | 理由 | 载体 |
|---|---|---|---|
| R1 | **只给 adg-ptc 调度者，绝不给子代理，也不给其他 preset。** 门控只认 `shouldShadowFor(header, composedPresetId)`：子代理一律 false（即使身份就是 `adg-ptc`），身份缺失 / 非字符串 / 空串 fail-closed 零注册。注册只落 `agent.ctx.tools`（own layer）。`agent/created` 与 `agent-preset/selected` 两处都按门控对齐：该有才注册、切走用 `dispose` 拆掉、重复事件幂等。 | own layer 的注册不受 `restrict()` 过滤 —— 给子代理注册就是绕过子代理工具面的红线；子代理的 `skill` 仍是官方那份（带 user-only 拦截）。 | U13 / U15 / U16；`lib/preset-gate.mjs` |
| R2 | 工具名必须是 `skill`、入参必须是 `name`、渲染必须与官方 `renderSkillContent` 逐字同形（含 `<skill_content name="…">`、`<skill_resources>` 提示、转义规则：`name` 用属性转义 `& " <`，提示文本用文本转义 `& < >`，**正文原样不转义**）。`host` 固定 `independent`。 | 重注入只认这三个形状；转义规则照官方 dsh-skill 源码，正文是 Markdown，转义 `>` 会把引用块与表格写坏。 | U6 / U10 / U11 |
| R3 | **不得检查 `invocation.modelInvocable`**，也不得把仅用户调用技能写进官方 `<available_skills>` 目录。 | 仅用户技能能按精确名加载是本插件存在的理由；官方目录是平台自己的机制，本插件只另开入口、不改它。 | U11 / U12；[testing-guide.md](docs/testing-guide.md) 的 M5 |
| R4 | 文件加载必须留在技能目录内：`parseLoadTarget` 拒绝空段 / `.` / `..` / 反斜杠 / 冒号 / NUL 段（相对路径省略 `.md` 后缀时自动补上，因此只能读 `.md` 文件）；`resolveContainedPath` 再做 `path.relative` 守卫与 `realpath` 复核（防 symlink 越界）；`SKILL.md` 归技能本体；`resourceBase` 不是 `directory` 时明确报错。 | 路径来自模型，越界读文件就是把任意文件当技能正文喂回上下文。 | U3 / U4 / U11 |
| R5 | 跨主机查找判据（`createLookup` / `usable` / `located`）逐字复刻官方 `lookupFor` / `usable` / `located`，不许自创过滤；`exec.agent` 缺失时回退 `{ signal, switchable: false }`。 | 官方 `skills.list/get` 只认这套 lookup 形状；自创过滤会让「只本机」模式下他机技能悄悄变成可加载。 | U7 / U8 / U9 / U11 |
| R6 | `excludedSkills` 缺省 `["dsh-upgrade-plugin"]`（与官方 tool-skill 在 preset 里的配置一致）；给了就必须是数组、每项过 `isSkillName`，非法在挂载时抛 `RangeError` 让插件挂载失败，不静默降级。 | 两处各写一份是因为读不到官方那份 preset 配置；默认值漂移会让被排除的技能突然可见。 | U14 / U16；`cordis.patch.yml` |
| R7 | `agent.ctx.tools.get` / `register` 缺一或不是函数时 **抛错**（fail-closed）；同 scope 重复注册（消息命中 `already registered in this scope`）当幂等吞掉、仍计入已注册，**别的错误照抛**；`agent/created` 与 `agent-preset/selected` 两个 handler 里的一切失败只记 warn、不外泄；第二个工具注册失败时先拆掉已注册的第一个再抛。 | 静默跳过等于把「没注册上」当成功；单个 agent 失败不许拖垮其它 agent。 | U15 / U16 |
| R8 | `export const name = 'adg-skill-tool'` 必须等于 `cordis.patch.yml` insert 行的 `id`；`inject` 只写 `["tools"]`，`skills` / `workingDirectory` / `execHostPolicy` / `agentPresets` / `agents` 一律调用时 `ctx.get` 现取。 | 不一致＝加载失败或落错行；服务挂载顺序不该由 apply 时机决定。 | U16；`index.mjs`；`node tools/check-preset.mjs` |
| R9 | 零 `@deepseek-ai/*` 运行时 import；不写本机绝对路径或用户根；不导出 `Config`（不进设置页）。 | 装成 bundle 时 profile 不装这些包解析不到；本机路径换台机器就坏。 | [评] 读 `index.mjs` 与 `lib/*.mjs`；U10 的 raw schema 校验 |
| R10 | `list_all_skills` 的排序口径固定为 **name 码点升序**（`<` / `>` 直接比较，不用 `localeCompare`）；描述经 `catalogDescription`（空白归一 + trim + 500 截断，截时 `slice(0, 497) + "..."`）；渲染每行 ``- `${name}`: ${description}`` **不转义**，空数组输出 `No skills are available.`；发现不全时值带 `incomplete: true`（schema 里可选 boolean）并在渲染末尾追加固定提示句。 | 排序不随运行环境区域设置变；渲染口径一次定死，改它就是改模型看到的东西。 | U12 |

## 跨模块路由

| 你要做什么 | 先读 | 再读 |
|---|---|---|
| 改加载判据 / 渲染 / 报错文案 | 官方 `@deepseek-ai/dsh-tool-skill` 与 `@deepseek-ai/dsh-skill` 的源码（`lookupFor` / `usable` / `located` / `renderSkillContent` / `catalogDescription`）＋本模块 `lib/skill-tool.mjs` | [design.md](docs/design.md) 的「核心数据模型」与 [testing-guide.md](docs/testing-guide.md) 的 U6–U11 |
| 改 preset 名门控 | `lib/preset-gate.mjs`（`TARGET_PRESET` / `shouldShadowFor` / `composedPresetId`） | U13 / U15 / U16 |
| 改排除名单默认 | `lib/preset-gate.mjs` 的 `DEFAULT_EXCLUDED_SKILLS` 与 `cordis.patch.yml` 的 `config.excludedSkills` | U14 |
| 改重注入消费方（工具名 / 渲染形状） | `dsh-adg-compact` 的技能重注入（`plugin/lib/skill-reinject.mjs` 的 `nameFromContent`） | [testing-guide.md](docs/testing-guide.md) 的 M3 |
| 改装法（文件集 / 稳定副本 / profile 注册） | 根 `AGENTS.md` 的「子插件的装法」 | `tools/deploy-plan.mjs`；`subplugins/notify/AGENTS.md` |

## 文档（真相与判据）

本模块三份文档：本文件（路由与红线）→ [design.md](docs/design.md)（设计、数据模型、不变量）→ [testing-guide.md](docs/testing-guide.md)（用例总表、安装后真机验收与未观测项）。三份都进 git、改了就原地更新；定位由仓库的 `dk` 索引负责，不另抄清单。

## 生效方式

| 改了什么 | 生效时机 | 怎么复核 |
|---|---|---|
| `subplugins/skill-tool/` 任何文件（含 `cordis.patch.yml` 的 `excludedSkills`） | 重装子插件 + **重启 dsh** + **新会话**（两个工具在 `agent/created` 那一刻逐 agent 注册，空白会话切 preset 时经 `agent-preset/selected` 对齐；运行中的旧会话不补挂） | `cd subplugins/skill-tool && node --test test`；再在重启后的新 Adg 会话里按 [testing-guide.md](docs/testing-guide.md) 的 M1–M9 核 |
| 本模块任何 `.md` | 立即生效（只是文件） | `node skills/adg-doc-criterion/scripts/check-docs.mjs subplugins/skill-tool` |

装法不由本模块维护：`install.*` 的 2b / 4c 段经 `tools/deploy-plan.mjs` 从 `package.json` 的 `files` / 入口声明 / 相对 import 闭包枚举文件，加文件只需进 `files` 或让人 import 到，不用改脚本。


