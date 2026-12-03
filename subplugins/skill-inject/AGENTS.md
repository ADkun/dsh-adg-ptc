# AGENTS.md — skill-inject（`adg-skill-inject` 注入插件）

本模块是仓库的**第四枚第一方子插件**：包名 `adg-skill-inject`，在**全局层**注册一段系统提示词 section，把框架**正文**注入**设置页勾选的那些预设的 agent** 的系统提示词（出厂只勾 **Adg PTC 模式** `adg-ptc`）—— 不依赖模型自觉去 `read`（早年 persona 里的【思考框架闸门】段已被证过不可靠、该段也已随精简退场，这正是本模块存在的理由）。注入的**是哪些技能**由设置键 `skillInjectSkills` 从**当前 DSH 可用的技能列表**里选（值为技能目录名组成的**有序数组**，如 `['thinking-framework']` / `['thinking-framework','my-skill']`；设置页列表实时枚举技能根，可增删、可排序、可空），**出厂默认 `['thinking-framework']`（思考框架）**；**注入到哪些预设**由设置键 `skillInjectPresets` 从**当前已装的预设**里选（值为 preset 的 `config.id` 组成的**有序数组**，参考 `harnessIdentityPresets` 同款口径，默认 `['adg-ptc']`，可增删、可空＝哪个预设都不注入）。
装载形状与 `subplugins/notify/` 同一种（稳定副本 + profile 的 `file:` 依赖 + `dsh.profile.bundles`）；它**不注册任何工具**，不占 `KNOWN_TOOLS` 名单。设计细节在 [design.md](design.md)，验证判据在 [testing-guide.md](testing-guide.md)。

**正文与开关都是用户可配的**（设置页一个入口、一份真相）：技能正文取 **`skillInjectSkills` 列表**（技能目录名数组，**默认 `['thinking-framework']`**；按数组顺序逐个读 `skills/<技能名>/SKILL.md`，列表从当前 DSH 可用技能里实时枚举，可增删/排序，空列表＝不注入任何技能正文）；也可以在「设置 → Adg 设置」里写自定义正文（`skillInjectText`，**永远追加在技能正文之后**，留空＝不追加）；子代理是否也注入拆成两个开关 —— `skillInjectSkillsSubagent`（子代理是否注入技能正文）与 `skillInjectTextSubagent`（子代理是否注入自定义正文），**默认都关** ＝ 只注入调度者。总开关 `skillInjectEnabled`（要不要注入）、**目标预设白名单 `skillInjectPresets`**（默认 `['adg-ptc']`，空数组＝哪个预设的 agent 都不注入）与其余键都只在设置页写入。**六个键**的登记在 `subplugins/settings/lib/schema.mjs` 的 `FIELDS`，本模块只**读**设置文件（`lib/user-settings.mjs` 的 `readUserDefaults()` / `readPresetWhitelist()`），**不 import `adg-settings` 包**。

## 命令

零依赖；只要 Node（`subplugins/skill-inject/package.json` 声明 `>= 22`）。

```sh
cd subplugins/skill-inject && node --test test                        # 单元测试；纯函数，零副作用
cd subplugins/skill-inject && node --test --test-isolation=none test  # DSH 沙箱（workspace-write）里必须加这个 flag
```

本模块不 import `@deepseek-ai/dsh-tools`，所以不依赖仓库根的 `node_modules/` 解析桥（与 notify 不同）。

## 红线

每条只写结论、理由与载体（**违反即返工**）。根 `AGENTS.md` 的「关键红线」同样适用于本模块。

| # | 红线 | 理由 | 载体 |
|---|---|---|---|
| R1 | 注入判据分两层：**preset 闸门不放宽** —— `shouldInjectFor(header, composedPresetId, presets = DEFAULT_PRESETS)` 只判「这个 agent 的 preset 在不在**用户勾选的白名单**里」（名单来自设置键 `skillInjectPresets`，出厂 `DEFAULT_PRESETS = ['adg-ptc']`；`composedPreset` 优先、会话头 `agentPreset` 后备；身份拿不到 / 非字符串 / 空串 → **不注入**，fail-closed）。白名单**空数组 ⇒ 哪个预设都不注入** —— 那是用户的明确选择，不许回落成出厂、也不许当成故障去救。**子代理不再一律排除** —— 子代理由内容层的两个设置键（`skillInjectSkillsSubagent` / `skillInjectTextSubagent`）决定（默认都 `false` ＝ 只注入调度者）。 | 闸门是「别把框架塞进用户没勾的会话」的防线，只能由用户的白名单收窄，不能因新增开关而松动；「子代理要不要背这份框架」是偏好而非安全边界，所以做成可即时翻的设置键。白名单判在**注册层**（agent 创建那一刻），所以改名单只影响之后新建的会话，已有会话里已注册的段不会被摘掉；两个子代理开关判在**内容层**（每次组装系统提示词求值），翻一下下一轮就生效。 | `test/section.test.mjs` 的 `shouldInjectFor` / `isPresetId` / `sanitizePresets` / `readPresetWhitelist` 用例组；`test/user-settings.test.mjs` 的出厂默认键用例；`subplugins/settings/test/settings.test.mjs` 的白名单漂移用例 |
| R2 | **禁止把本插件行写进 `preset/agent.cordis.yml`**。 | preset composition 里的 scoped section 会经 `composeFrom` 一并落到子代理（agent-preset-registry 的 `join` 把子代理 scope 直接绑到 generation scope），"只给调度者"必须靠全局层 + 逐 agent 判定。 | `subplugins/skill-inject/cordis.patch.yml` 顶注；`node tools/check-preset.mjs`（preset 里没有它就是对的） |
| R3 | **禁止在 prompt section 之外再注册任何工具或监听器**（`agent/created` 与 `agent/disposed` 除外）。 | 本插件只做注入；多挂一个监听器就是多一份每步开销，也越过「最小面」红线。 | [评] 读 `index.mjs` 的 `apply()` |
| R4 | 注入正文一律取自 `lib/section.mjs` 的 `resolveSectionText()` / `sectionTextFor()`：**禁止在插件里内联框架文本的副本**。 | 正文的事实源是所选技能列表里的技能文件（按 `skillInjectSkills` 选，出厂＝`['thinking-framework']`）或用户自定义正文；内联副本会在技能更新后静默漂移。 | [评] `index.mjs` 不得出现框架句子 |
| R5 | SKILL.md 缺失 / 空文件 / 读失败时**必须走降级指令**（`fallbackText(skill)`），不许静默注册空 section，也不许让插件挂载失败。 | 空 section 渲染时被丢弃 = 无声失效；挂载失败 = 整个 profile 的插件层报错。降级指令至少保住"先 read 再干活"的次序。 | `test/section.test.mjs` 的缺失 / 空文件用例 |
| R6 | frontmatter 必须剥掉（`stripFrontmatter`）。 | 技能头的 name/description 是技能目录登记元数据，塞进系统提示词是噪音，还会让模型困惑"该不该调 skill 工具"。 | `test/section.test.mjs` 的 stripFrontmatter 用例组 |
| R7 | section 的 `name` / `order` / **出厂白名单 `DEFAULT_PRESETS` / preset id 的界（`PRESET_ID` / `MAX_PRESET_ID_LENGTH` / `MAX_PRESETS`）** **只写在 `lib/section.mjs` 一处**。 | `index.mjs`、`lib/user-settings.mjs`、测试、设置页登记表一律从那儿 import 或引用，另抄一份就是漂移源（设置页那份靠 `subplugins/settings/test/settings.test.mjs` 的白名单漂移用例钉住）。 | `test/section.test.mjs` 的契约常量用例 |
| R8 | `export const name` 必须等于 `cordis.patch.yml` insert 行的 `id`（`adg-skill-inject`）。 | 同名不匹配 = 插件加载失败或落错行。 | `subplugins/skill-inject/cordis.patch.yml`；`subplugins/skill-inject/index.mjs` |
| R9 | 禁止写死任何本机绝对路径或用户根。 | 默认路径按 `${DSH_HOME:-~/.dsh}` 逐级拼装（`lib/section.mjs` 的 `skillsRoot()`、`skillPathFor(skill)` 与 `listSkills()`；`DEFAULT_SKILL_PATH` 只是出厂技能那份的便捷别名），由环境变量解析。 | D7 同款口径（同 `subplugins/notify/design.md` 的装载不变量）；[评] 读 `lib/section.mjs` |
| R10 | 禁止为装插件杀进程或重启正在跑的 dsh。 | dsh 在跑时 pnpm 报 `os error 32` 是**预期**；安装脚本如实报告并继续。 | `install.ps1` / `install.sh` 第 2b-4 / 4c-8 / 4c-9 步 |
| R11 | **禁止另存一份开关状态**：设置项的真相只有设置文件里那几个键（`skillInjectEnabled` / `skillInjectSkills` / `skillInjectSkillsSubagent` / `skillInjectText` / `skillInjectTextSubagent` / **`skillInjectPresets`**）；本包的写入口只有设置页的 `POST /api/adg-settings/settings`，本插件只读、不写。 | 第二份状态（localStorage / 插件 config / 模块变量）会让界面与宿主各说各话，且宿主读不到。 | [评] `index.mjs` 每次组装都重读文件；本包已无浏览器半边 |

## 跨模块路由

| 你要做什么 | 先读 | 再读 |
|---|---|---|
| 改注入判据 / 降级行为 | [design.md](design.md) 的「核心数据模型」 | [testing-guide.md](testing-guide.md) 的「用例总表」 |
| 改 SKILL 路径 / section 名 / order / 白名单常量与 preset id 的界 | `lib/section.mjs`（唯一事实源） | 本文件 R7 与 `dk_map` 定位 |
| 改开关、技能列表、自定义正文或**目标预设白名单**（`skillInjectEnabled` / `skillInjectSkills` / `skillInjectSkillsSubagent` / `skillInjectText` / `skillInjectTextSubagent` / `skillInjectPresets`） | `subplugins/settings/lib/schema.mjs` 的 `FIELDS`（键名 / 默认值 / 界的真相）+ 本模块 `lib/user-settings.mjs`（读法）；白名单候选来自 `subplugins/settings/lib/presets.mjs` 的 `listPresetOptions()`（问宿主 `agentPresets` 服务） | `subplugins/settings/design.md` 的「加一项配置的步骤」；两边都要跑 `cd subplugins/settings && node --test test` |
| 改装载形状 | `install.ps1` / `install.sh` 的第 2b-4 / 4c-8 / 4c-9 步 | `subplugins/notify/design.md` 的 I8 / I9 / I10 / I11（同一种装法的既有口径） |
| 改技能正文本身 | 任意技能目录的 `SKILL.md`（如 `skills/thinking-framework/SKILL.md` / `skills/adg-doc-criterion/SKILL.md`；与本模块无关 —— 插件每次组装重读；注入哪些由设置键 `skillInjectSkills` 列表定） | 根 `README.md` 的 skills 一节 |

## 文档（真相与判据）

本模块三份文档：`subplugins/skill-inject/AGENTS.md`（本文件，路由）→ [design.md](design.md)（设计、不变量）→ [testing-guide.md](testing-guide.md)（用例全表与未观测项）。三份都进 git、改了就原地更新，不建「最新稿」；过程件住 `.gitignore` 排除的 `docs-work/`，交付前清空。**文件在哪、各文件讲什么由 `dk` 代码索引覆盖（`.dk/map.txt` 每个文件一张卡），本模块不再另抄清单**；给人看的说明在根 `README.md`。

## 生效方式

| 改了什么 | 怎么生效 | 怎么复核 |
|---|---|---|
| `subplugins/skill-inject/` 任何文件 | 重装子插件（`install.*` 第 2b-4 / 4c-8 / 4c-9 步）+ **重启 dsh** + 新会话（section 在 agent 创建那一刻注册，运行中的旧 agent 不补挂） | `cd subplugins/skill-inject && node --test test`；再在**新 Adg 会话**里核对系统提示词开头附近出现下拉选中那份技能文件的正文（出厂＝思考框架正文首行「# 思维规范框架」） |
| 只改**设置页里的开关、技能列表或自定义正文**（`skillInjectEnabled` / `skillInjectSkills` / `skillInjectSkillsSubagent` / `skillInjectText` / `skillInjectTextSubagent` 的值） | **保存即生效、不用重启**（下一次组装系统提示词就读到新值） | 设置页改一项 → 下一条消息就让调度者读系统提示词，看框架段是否变了 |
| 只改**目标预设白名单**（`skillInjectPresets` 的值） | **保存后新建的会话按新名单生效，不用重启 dsh**；已在跑的会话不会被摘段、也不会补段（白名单判在注册层） | 把名单改成只含别的预设 → **新建**那个预设的会话看系统提示词有没有框架段（应有）；再新建 Adg 会话看有没有（应无）。改名前就开着的 Adg 会话仍带框架段（预期，不算未生效） |
| 本模块任何 `.md` 文档 | 立即生效（只是文件） | 按 `adg-doc-criterion` 技能的质量红线清单自检 |

**未观测**：① `agent/created` 监听里 `composedPreset(agent.ctx)` 在**冷恢复**（resume）场景的取值是否恒为 `'adg-ptc'`（运行期判定走 standing mount，会话头 `agentPreset` 字段是后备）；量法：重启 dsh 后 resume 一个旧的 Adg 会话，在系统提示词里确认框架段落仍在，再对照 `lib/section.mjs` 的 `shouldInjectFor` 用例逐条核。② **白名单真的拦住用户没勾的预设**；量法：设置页保存只含 `standard` 的名单 → 新建 Adg 会话读系统提示词（应无「# 思维规范框架」）→ 改回 `['adg-ptc']` → 新建 Adg 会话（应有）。③ `listPresetOptions()` 在真宿主里给 `adg-ptc` 的 label 是否就是 `Adg PTC 模式 (adg-ptc)`；量法：打开「Adg 设置」看「注入到哪些预设」下拉里的项与文字。

