---
title: skill-inject 模块设计
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-15
---

# design.md — skill-inject（`adg-skill-inject` 注入插件）

设计、核心数据模型与不变量。路由与红线见 [AGENTS.md](AGENTS.md)，用例见 [testing-guide.md](testing-guide.md)。

## 为什么存在

早期靠 persona 要求调度者自觉 `read` 技能文件，实测会漏。本插件把技能文件正文直接注册成系统提示词 section：正文每次请求都在，不依赖模型调工具；设置页可配置注入哪些技能、给谁、是否追加自定义正文。系统提示词不参与会话历史压缩，所以注入正文天然不会被折叠。

## 核心数据模型

### InjectedSection（每个白名单 agent 一段）

| 字段 | 取值 | 事实源 |
|---|---|---|
| `name` | `'adg:skill-inject'` | `lib/section.mjs` 的 `SECTION_NAME` |
| `order` | `100`（调度 persona prefix 0 之后、PLAN_POLICY 500 之前） | `SECTION_ORDER` |
| `text` | 纯函数 `resolveConfiguredSection(settings, { subagent })` 当场算出的正文；可能为空串 | `lib/section.mjs`；`index.mjs` 的 `sectionTextNow()` 只做读取与转交 |

**正文规则（按优先级）**

1. `skillInjectEnabled !== true` ⇒ 整段为空：两组技能与自定义正文都不注入。
2. 调度者：先取统一组，按 `skillInjectSkillsShared` 列表顺序；再取仅调度者组，按 `skillInjectSkillsMainOnly` 列表顺序。同名技能同时出现在两组时，保留统一组那一次，仅调度者组的重复项忽略，所以调度者只收一次。最后接非空 `skillInjectText`。
3. 子代理：只取统一组，按列表顺序；**绝不取仅调度者组**。自定义正文当且仅当 `skillInjectTextSubagent === true` 时接在统一组之后。总开关与正文子代理开关是两回事。
4. 每个保留的技能名按 `skillsRoot()/<名字>/SKILL.md` 现读全文（`skillsRoot()` 已返回 `<DSH_HOME>/skills`，`skillPathFor(skill)` 直接拼 `<名字>/SKILL.md`）、剥 frontmatter、去首尾空白，按出现顺序用两个换行拼起来；缺文件 / 空正文 / 读失败对这一个技能注入 `fallbackText(skill)`，其余照常，`degraded` 标记为真。自定义正文非空白才追加，永远在所有技能之后，不读文件、不剥 frontmatter，内部保持原样、只去掉首尾空白。
5. 无任何正文时返回空串，空 section 渲染时被丢弃。

**示例**（`S` 为统一组、`M` 为仅调度者组、`T` 为自定义正文）：调度者 `S[0], S[1], M 中不在 S 的项…, T`；子代理 `S[0], S[1], (T 仅当开关 true)`。`M` 为空或全与 `S` 重名时，调度者也不会多收。

### 卫生化与上限（纯内核也执行，不只靠读取侧）

| 规则 | 值 | 说明 |
|---|---|---|
| 合法技能名 | `/^[a-z0-9]+(?:-[a-z0-9]+)*$/` | 与设置登记同一正则；不含路径分隔符、空白、大写 |
| 单项长度上限 `MAX_SKILL_LENGTH` | 100 | 超长项整项丢弃；100 整合法 |
| 每组条目上限 `MAX_SKILLS` | 50 | 组内按出现顺序保留前 50 个不同的合法项 |
| 卫生化 | 非法 / 非字符串 / 空串 / 超长 / 重复项丢弃；保序 | `sanitizeSkills(raw)` 返回全新数组；非数组 → `[]` |
| 合并去重 | 先入者保留 | 调度者先装统一组，再只追加未出现过的仅调度者项；合并结果不再截到 50，所以两组各满 50 且无重名时调度者可收 100 个不同技能 |

### 设置键（六个；键名 / 默认 / 界的真相在 `subplugins/settings/lib/schema.mjs`）

| 键 | kind | 出厂默认 | 谁读 / 语义 |
|---|---|---|---|
| `skillInjectPresets` | presetList | `['adg-ptc']` | 注册层白名单；可空＝谁都不注入 |
| `skillInjectEnabled` | boolean | `true` | 内容层总开关；关＝整段空 |
| `skillInjectSkillsShared` | skillList | `[]` | 内容层统一组；调度者与全部子代理。出厂为空，子代理默认不收任何技能 |
| `skillInjectSkillsMainOnly` | skillList | `['agsi-elegance', 'agent-sediment']` | 内容层仅调度者组；按此顺序只给调度者，子代理永不可见 |
| `skillInjectText` | string | `''` | 内容层自定义正文；调度者总在技能后；子代理看下键。与两组清单独立，技能组都空也照常注入 |
| `skillInjectTextSubagent` | boolean | `false` | 子代理是否也收自定义正文；不影响统一组，也不让仅调度者组外泄 |

`lib/user-settings.mjs` 的 `USER_DEFAULTS` / `factoryDefaults()` / `readUserDefaults()` 只产出五个内容键（上表除白名单），数组每次全新。两组清单读法与设置侧 `sanitizeSkillList` 同口径：缺键或非数组回落该组新默认；合法数组如实（含空数组）；数组内坏项逐项丢、保序去重、每组截到 `MAX_SKILLS`。`readPresetWhitelist()` 继续单独读注册层白名单，三层语义不变。

**出厂时的实际注入**：调度者先取到空的统一组，再按仅调度者组顺序收到 `agsi-elegance`、`agent-sediment` 两份正文；子代理只取空的统一组且自定义正文开关为 `false`，所以整段为空。调度者默认见到优雅准则与沉淀准则，不表示它们被放进统一组；想让子代理也收某份技能，必须把它加入 `skillInjectSkillsShared`。

**旧设置硬切**：`skillInjectSkills` 与 `skillInjectSkillsSubagent` 从读取逻辑与登记表移除。`readUserDefaults()` 根本不看它们；`normalizeSettings()` 把它们列为 `RETIRED_KEYS` 静默跳过（不进 `settings` / `unknown` / `dropped`，不告警）。旧技能自定义列表不迁移：缺新键就用新出厂默认，避免旧默认 `thinking-framework` 被带回。POST 仍按登记表拒绝已退役键（未知键 400），页面按新 `fields` 保存时从前一次归一后的 `stored` 合并，所以下次落盘只留新键。`skillInjectText` / `skillInjectTextSubagent` 原义与既有值保留。

`thinking-framework` 技能文件仍在仓库，可被用户手动加回任一清单；它不在新出厂默认里。

### 一个入口、一份真相

```text
侧边栏「Adg 设置」 ──> GET/POST /api/adg-settings/settings ──> <profile>/adg-settings.json
                                                             └─ sectionTextNow() 每次组装重读设置 → resolveConfiguredSection()
```

本包无浏览器半边、无输入框 chip、无第二份状态。技能文件内容每次组装按路径现读，修改文件后已注册的 agent 下一次组装也读到新版（无需重启；测试用临时技能根或仓库真文件复验）。

### 注入判据（两层）

**注册层**在 `agent/created` 与 `agent-preset/selected`（全局层监听全部 agent；`agentPresets.select` 切 preset 不重发 `agent/created`）判定，决定是否在 `agent.ctx.systemPrompt` 注册或拆除 `name/order` 固定的 section：

1. 身份优先 `ctx.get('agentPresets')?.composedPreset?.(agent.ctx)`（standing mount），后备 durable 会话头 `agentPreset`。
2. 现读 `readPresetWhitelist()`；身份为非空字符串且在该数组才注册。缺身份 / 非字符串 / 空串 / 空白名单均不注册（fail-closed）。
3. 只看 preset，不看是否子代理；白名单内调度者与子代理都注册同一段。改白名单只影响之后到达的创建 / 切换事件，已在跑的 agent 不补挂也不摘。重复事件幂等（同一个 agent 只保留一份 section）。

**内容层**是每次系统提示词组装的 `text: () => sectionTextNow({ subagent })`。`subagent` 由 `isSubagentHeader(header)` 读 durable `origin === 'subagent'` 得出；内容选择全部在纯函数 `resolveConfiguredSection`，接线不另判。改任何内容键后下一次组装即生效。

**为什么放全局层**：`agent-preset-registry` 把子代理 scope 直接绑到 generation scope，调度者与子代理到组合层距离相同；scoped section 会同时落到二者，无法只给调度者。所以只能在全局层逐 agent 注册，再由纯函数决定给哪些正文。

### 装载链

`install.*` 把仓库 `subplugins/skill-inject/` 拷到用户根稳定副本 `plugins/adg-skill-inject/`，以 `file:` 依赖装进 profile；`package.json` 的 `dsh.bundle.patch = ./cordis.patch.yml` 在顶层 insert 一行，`id` 必须等于 `export const name`。技能文件由安装脚本技能段复制到用户技能根。

## 不变量

- **I1**：section 注册在 `agent/created` 与 `agent-preset/selected` 时发生（后者为空白会话切 preset 补挂 / 切走拆除）、挂在 `agent.ctx`，随 agent scope 自动拆除；插件只清理自己的监听器。
- **I2**：正文事实源只有技能文件与设置文件；插件不内联技能正文。两个来源都在每次组装时求值；两组清单顺序即注入顺序，跨组统一优先、调度者只收一次。内容选择判据只在 `lib/section.mjs`。
- **I3**：缺文件 / 空正文 / 读失败 → 仅该技能降级 `fallbackText(skill)`，不让挂载或组装失败。总开关关闭返回空串是刻意；子代理不取仅调度者组是刻意；子代理未开正文开关不追加自定义正文也是刻意。
- **I4**：frontmatter 永不出现在注入正文中。自定义正文不经过 frontmatter 处理。
- **I5**：不注册工具、不进 `KNOWN_TOOLS` / `delegate` 工具名单；仅提示词 section。
- **I6**：内容设置（除注册层白名单）保存后下一次组装生效，不要求重启或新会话；注册层白名单只在创建 / 切换 preset 事件到达时读，旧 agent 不补挂不摘除。
- **I7**：五个内容键 + 一个白名单键只在设置登记表定义键名 / 默认 / 界；本模块只读文件、不 import `adg-settings`。出厂值三处一致：登记表 `FIELDS`、本模块 `USER_DEFAULTS` / `factoryDefaults()` / `readUserDefaults()`、设置插件 `cordis.patch.yml` 的 `config:`。退役两键不回到任何读取结果或出厂默认。

## 非功能约束

零运行时依赖，仅 Node 内建模块；纯函数内核可零依赖直测；单个 agent 注册失败被捕获，不拖垮其他 agent；路径不受用户手改数组影响（非法名丢、不拼路径）。

## For Agents（未观测项）

- `composedPreset()` 与会话头在冷恢复是否都取到 `adg-ptc`：重启 dsh 后 resume 旧 Adg 会话，确认默认调度者仍收到仅调度者组出厂的 `agsi-elegance`、`agent-sediment` 两份正文（后备为 durable 会话头）。
- 真宿主里白名单对其他 preset 的拦截、设置页中的预设显示名：按 [testing-guide.md](testing-guide.md) 的 M5 / M11 与设置验收复核。
