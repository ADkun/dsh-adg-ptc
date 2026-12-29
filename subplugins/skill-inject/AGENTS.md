# AGENTS.md — skill-inject（`adg-skill-inject` 注入插件）

本模块是仓库的第一方子插件：包名 `adg-skill-inject`，在全局层为白名单 preset 的调度者与子代理注册同一段系统提示词 section，把选中的技能文件正文直接放进提示词，不依赖模型自觉 `read`。出厂白名单只勾 `adg-ptc`（`skillInjectPresets`，可增删、可空；空＝谁都不注入）。

技能正文由**两组独立的有序清单**决定，全部来自设置页、只读设置文件：`skillInjectSkillsShared`（统一注入，出厂 `[]`，调度者与全部子代理都收——出厂为空，所以默认不给子代理任何技能）、`skillInjectSkillsMainOnly`（仅调度者注入，出厂 `['agsi-elegance', 'agent-sediment']`，按此顺序只给调度者，任何子代理都收不到）。出厂默认因此是调度者依次收到优雅准则与沉淀准则、子代理不收技能。另有总开关 `skillInjectEnabled`（出厂 `true`）、调度者与子代理共用的自定义正文 `skillInjectText`（出厂空）、只放行子代理是否收到自定义正文的 `skillInjectTextSubagent`（出厂 `false`）。`thinking-framework` 文件保留，但不在任何出厂清单里。设计细节在 [design.md](design.md)，验证判据在 [testing-guide.md](testing-guide.md)。

**六个设置键都是用户可配的**：键名 / 默认值 / 界只在 `subplugins/settings/lib/schema.mjs` 的 `FIELDS`；本模块只读文件（`lib/user-settings.mjs` 的 `readUserDefaults()` / `readPresetWhitelist()`），不 import `adg-settings`。旧 `skillInjectSkills` / `skillInjectSkillsSubagent` 已退役：读取逻辑不认、不迁移；设置规范化静默丢弃它们，不算 unknown / dropped、不告警。自定义正文两键的原义与既有值保留。

## 命令

零依赖；只要 Node（`subplugins/skill-inject/package.json` 声明 `>= 22`）。本模块不 import `@deepseek-ai/*` 运行时模块。

```sh
cd subplugins/skill-inject && node --test test                        # 纯函数内核 + 设置读取 + 现读接线，零副作用
cd subplugins/skill-inject && node --test --test-isolation=none test  # DSH 沙箱（workspace-write）里必须加这个 flag
```

## 红线

每条只写结论、理由与载体（违反即返工）。根 `AGENTS.md` 的关键红线同样适用。

| # | 红线 | 理由 | 载体 |
|---|---|---|---|
| R1 | 两层判据不许混：**注册层** `shouldInjectFor(header, composedPresetId, presets = DEFAULT_PRESETS)` 只判 preset 是否在用户白名单；身份拿不到 / 非字符串 / 空串 / 空白名单都**不注入**（fail-closed），空白名单是明确选择，不许回落出厂。**内容层**只由纯函数 `resolveConfiguredSection(settings, { subagent })` 决定正文。 | 白名单是「别把正文塞进用户没勾的会话」的安全边界，只能在注册层按 agent 创建时收窄；给谁哪些正文是可即时改的内容偏好。 | `test/section.test.mjs` 的 `shouldInjectFor` 与 `resolveConfiguredSection` 用例；`subplugins/settings/test/settings.test.mjs` 的漂移用例 |
| R2 | **禁止把本插件行写进 `preset/agent.cordis.yml`**。 | preset composition 的 scoped section 会经 `composeFrom` 同时落到子代理，无法区分调度者；必须在全局层逐 agent 注册。 | `subplugins/skill-inject/cordis.patch.yml`；`node tools/check-preset.mjs` |
| R3 | 禁止在 prompt section 之外再注册工具或监听器（`agent/created` 与 `agent-preset/selected` 除外，两处都只做同一件事：按白名单对齐该 agent 的 section）。 | 本插件只做注入，多挂就是多一份每步开销；不只听 `agent/created` 是因为 `agentPresets.select` 切 preset 不重发它，空白会话切进白名单 preset 会静默漏注入。 | [评] 读 `index.mjs` 的 `apply()`；`test/section.test.mjs` 的「接线」用例 |
| R4 | 注入正文一律来自 `lib/section.mjs`：技能文件按名现读；**禁止内联技能正文副本**。 | 文件是事实源；内联副本会随技能更新漂移，自定义正文只来自用户设置。 | [评] `index.mjs` 不出现任何技能正文句子 |
| R5 | SKILL.md 缺失 / 空 / 读失败必须走 `fallbackText(skill)`；不得静默注册空 section，也不得让插件挂载失败。 | 空 section 被渲染丢弃等于无声失效；降级文案点名实际技能，保住先 `read`。 | `test/section.test.mjs` 的缺失 / 空文件用例 |
| R6 | frontmatter 必须剥掉（`stripFrontmatter`）。 | 登记元数据不是给模型的指令。 | `test/section.test.mjs` 的 stripFrontmatter 用例 |
| R7 | section 的 `name` / `order`、出厂清单 `DEFAULT_SHARED_SKILLS`（空）/ `DEFAULT_MAIN_ONLY_SKILLS`（`agsi-elegance`、`agent-sediment` 依序）、省略技能名时的低层兜底 `DEFAULT_SKILL`（仅调度者组首项，不参与注入选择）、组上限 `MAX_SKILL_LENGTH`（100）/ `MAX_SKILLS`（50）与 preset 常量 / 界只在 `lib/section.mjs` 写一次。 | 接线、设置读取、测试都从那里取；另抄一份就是漂移源。 | `test/section.test.mjs` 契约常量用例；settings 漂移用例 |
| R8 | `export const name = 'adg-skill-inject'` 必须等于 `cordis.patch.yml` 的 insert 行 `id`。 | 不匹配＝加载失败或落错行。 | `cordis.patch.yml`；`index.mjs` |
| R9 | 禁止写死本机绝对路径或用户根；路径按 `${DSH_HOME:-~/.dsh}/skills` 拼装（`skillsRoot` / `skillPathFor` / `listSkills`），`DEFAULT_SKILL_PATH` 只是兜底技能的便捷别名。 | 由环境解析，安装与测试可替换根。 | [评] 读 `lib/section.mjs` 与测试的临时目录 |
| R10 | 禁止为装插件杀进程或重启正在跑的 dsh。 | dsh 在跑时文件可能被占用，安装脚本应如实报告。 | `install.ps1` / `install.sh` 的 2b / 4c 段 |
| R11 | **禁止另存开关状态**：真相只在设置文件；本插件只读，写入口只有设置页 POST。每次组装系统提示词必须现读设置，index 接线只转交纯函数，不另判开关 / 分组 / 顺序 / 去重。 | 第二份状态会让界面与宿主各说各话；判据留在内核才可直测。 | [评] `sectionTextNow()` 只有 `resolveConfiguredSection(readUserDefaults(), options).text` |

## 跨模块路由

| 你要做什么 | 先读 | 再读 |
|---|---|---|
| 改注入判据 / 降级行为 | [design.md](design.md) 的「注入判据（两层）」 | [testing-guide.md](testing-guide.md) 的用例总表 |
| 改 section 名 / order / 出厂清单 / 上限 / 白名单常量 | `lib/section.mjs`（唯一书写点） | 本文件 R7 与 `dk` 定位 |
| 改六键的键名、默认、界或文案 | `subplugins/settings/lib/schema.mjs` 的 `FIELDS` + 本模块 `lib/user-settings.mjs` 的读法；设置文案在 `subplugins/settings/client.js` | `subplugins/settings/design.md`；两边测试都跑 |
| 改技能正文 | 对应 `skills/<名字>/SKILL.md`（插件每次组装现读文件；旧 `skills/thinking-framework/SKILL.md` 仍在，只是不属于出厂清单） | 根 `README.md` 的 skills 说明 |
| 改装载形状 | `install.ps1` / `install.sh` 的 2b / 4c 段 | `subplugins/notify/design.md` 的同形装载 |

**`lib/settings-file.mjs` 是 vendored 副本**（作者版 `tools/vendored/settings-file.mjs`，六个包逐字相同，`node tools/vendored.mjs --check` 判等）：改它要改作者版再 `node tools/vendored.mjs --write`。本模块自己的业务读取（六项注入的键、两组清单的回落）在 `lib/user-settings.mjs`。

## 文档（真相与判据）

本模块三份文档：本文件（路由与红线）→ [design.md](design.md)（设计、不变量）→ [testing-guide.md](testing-guide.md)（用例全表与未观测项）。三份都进 git、改了就原地更新；文件定位由 `dk` 索引负责，不另抄清单。给人看的说明在根 `README.md`。

## 生效方式

| 改了哪类设置 | 生效时机 | 怎么复核 |
|---|---|---|
| 重装 `subplugins/skill-inject/` 的代码 | 重装子插件 + 重启 dsh + 新会话（section 在 `agent/created` 与 `agent-preset/selected` 注册 / 拆除） | `node --test test`；真实挂载按 [testing-guide.md](testing-guide.md) 的 M 系列 |
| 内容层六键中除 `skillInjectPresets` 外的值：`skillInjectEnabled` / `skillInjectSkillsShared` / `skillInjectSkillsMainOnly` / `skillInjectText` / `skillInjectTextSubagent` | 保存后**下一次组装系统提示词**就生效，不重启、不新建会话；切组或改正文同理 | 设置页改动 → 同一会话下一条消息，调度者 / 子代理各自看到的正文按 M6–M10、M13 变化 |
| `skillInjectPresets` | 保存后**新建**的会话、或空白会话**切进这些 preset** 时按新名单，不重启；已在跑的旧会话不因改名单补挂也不摘 | M11、M14 |
| 任何 `.md` | 立即生效（只是文件） | `adg-doc-criterion` 机检与独立评审 |

**未观测（仅指尚未在本轮真实挂载上复验，不是逻辑未知）**：① `composedPreset(agent.ctx)` 在冷恢复时是否仍取到 `adg-ptc`，量法见 M5；② 白名单在真宿主上是否拦住其他预设，见 M11；③ `listPresetOptions()` 给 `adg-ptc` 的显示名，见设置页「注入到哪些预设」。① 的后备是 durable 会话头 `agentPreset`。
