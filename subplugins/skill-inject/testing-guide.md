---
title: skill-inject 模块测试指南
owner: Adg preset 维护者
status: current
last_reviewed: 2026-11-29
---

# testing-guide.md — skill-inject（`adg-skill-inject` 注入插件）

用例全表与未观测项。路由见 [AGENTS.md](AGENTS.md)，设计见 [design.md](design.md)。

## 用例总表

用例 ID：`U-*` = `test/section.test.mjs` 的单元用例；`S-*` = `test/user-settings.test.mjs`（设置文件的宽容读法）；`M-*` = 真实挂载验证（重启 dsh 后人工/会话内核验）。

| ID | 测什么 | 怎么测 | 对应不变量 | 类型 |
|---|---|---|---|---|
| U1 | frontmatter 剥离：头部 `---` 块去掉、正文保留 | `node --test test`（`stripFrontmatter` 用例组，含无 frontmatter / 正文含 `---` / CRLF 三种） | I4 | `[机检]` |
| U2 | 真文件 → 原样正文（无标题无导语）、`degraded: false`、frontmatter 不在正文里 | `sectionTextFor` 用例（临时目录写真文件） | I2 | `[机检]` |
| U3 | 文件缺失 → `fallbackText(skill)`、`degraded: true` | `sectionTextFor` 用例（指向不存在的路径） | I3 | `[机检]` |
| U4 | 空文件（剥完 frontmatter 剩空白）→ 降级 | `sectionTextFor` 用例 | I3 | `[机检]` |
| U5 | 判据矩阵（注册层）：身份落在白名单里才注入 —— 出厂名单 `['adg-ptc']` 时 Adg 调度者注入 / **Adg 子代理同样注入**（子代理不在注册层被排除）/ 其他 preset 不注入；**白名单可配**（`['standard','my-preset']` 时 standard 注入、adg-ptc 不注入）；**空白名单与非数组谁都不注入**;身份缺失 / 非字符串 / 空串不注入；显式传 `undefined` 走默认参数（只放行 adg-ptc） | `shouldInjectFor` 用例组 | R1 / design 注册层 | `[机检]` |
| U6 | 契约常量：`SECTION_NAME` / `SECTION_ORDER` / **`DEFAULT_PRESETS`（深等于 `['adg-ptc']` 且冻结）/ `MAX_PRESET_ID_LENGTH`（100）/ `MAX_PRESETS`（50）** / `DEFAULT_SKILL` / `skillPathFor` 形状（`SECTION_NAME` 仍是 `'adg:thinking-framework'` —— 它是 section 唯一名，与选哪份技能无关；`DEFAULT_SKILL === 'thinking-framework'`）；`isPresetId` 收第三方 id、拒路径 / 空白 / 空串 / 超长；`sanitizePresets` 非数组→`undefined`、全坏→`[]`、去重保序、超 `MAX_PRESETS` 截断 | 契约常量 + 路径拼装 + `isPresetId` / `sanitizePresets` / `listSkills` 用例 | R7 | `[机检]` |
| U7 | 正文构成与顺序：`resolveSectionText({skills:[a,b], customText:'X'})` → 正文＝a 正文、b 正文、X 依次拼接（两两之间空行），**自定义正文永远在技能之后**；纯正文（`skills:[]` + 有正文）只剩正文；纯技能（`customText:''`）只剩技能正文 —— 都不加标题、不加导语 | `resolveSectionText` 用例组 | I2 / I7 | `[机检]` |
| U8 | 空输入与缺文件降级：`skills:[]` + `customText:''` → 空串；`skills` 里某份文件缺失 → 该技能走 `fallbackText`（其它技能与自定义正文照常拼接）；`normalizeSkills` 丢掉非法/重复技能名 | `resolveSectionText` 用例组 | I2 / I3 | `[机检]` |
| U9 | 子代理的两条独立闸门：总开关开 + `skillInjectSkillsSubagent` **关** → 子代理拿不到技能正文，但 `skillInjectTextSubagent` **开** 时子代理仍拿到自定义正文；两键都关 → 子代理整段空串；两键都开 → 技能正文与正文都拿到；总开关关时都拿不到 | `sectionTextNow({ subagent: true/false })` 用例（设置文件写到临时目录） | R1 / I3 | `[机检]` |
| U10 | `isSubagentHeader` 只认会话头的 `origin === 'subagent'`：子代理头为真，调度者头为假；缺 `origin` 视为非子代理 | `isSubagentHeader` 用例组 | R1 | `[机检]` |
| U11 | 每份技能各自的降级文案提示的是**自己那份**技能文件（不写死一份） | `fallbackText('thinking-framework')` / `fallbackText('adg-doc-criterion')` 用例，各自断言不出现另一份的路径；`fallbackText()` 缺省＝出厂技能 | I3 | `[机检]` |
| U12 | 技能列表端到端：`skillInjectSkills: ['thinking-framework','adg-doc-criterion']` → 两段正文按此顺序出现（走 `sectionTextNow()` + 仓库那两份真 SKILL.md）；单元素、空列表（只出正文/空串）；数组内非法项逐项丢弃、保留好项（全坏项→空串）；非数组才整项回落 `['thinking-framework']` | `section.test.mjs` 的「技能列表」用例 | I2 / I7 | `[机检]` |
| S1 | 出厂默认 `{skillInjectEnabled: true, skillInjectSkills: ['thinking-framework'], skillInjectSkillsSubagent: false, skillInjectText: '', skillInjectTextSubagent: false}`、冻结（含列表冻结）、`STORE_NAME` / `MAX_TEXT_LENGTH` / `MAX_SKILL_LENGTH` / `MAX_SKILLS`；白名单侧：`PRESETS_KEY === 'skillInjectPresets'`、`LIMITS.default` 是同一份 `DEFAULT_PRESETS`、`readPresetWhitelist()` 的三种语义（缺键 / 读不出 / 非数组 → 出厂；数组全坏 → `[]`；合法 → 如实，含空数组） | `user-settings.test.mjs` | I7 | `[机检]` |
| S2 | `settingsFile()` 与宿主同口径（`DSH_PROFILE_DIR` > `DSH_HOME`） | 同上 | I7 | `[机检]` |
| S3 | 文件不存在 / 坏 JSON / 数组 / `null` → 出厂默认、不抛错 | 同上 | I7 | `[机检]` |
| S4 | 缺项 / 坏项只影响那一项（含字符串形式的布尔） | 同上 | I7 | `[机检]` |
| S5 | 正文长度上限：正好 20000 收、20001 回落空串 | 同上 | I7 | `[机检]` |
| S6 | `skillInjectSkills` 的宽容读法（逐项丢坏项、保留好项）：`['thinking-framework']` 默认；多元素保序、空数组合法；数组内非串 / 空串 / 超长 / 非法名（大写、带空白、`'a/b'`、`'../etc'`、`'-x'`、`'x-'`）/ 重复项 → 逐项丢弃（重复去重；全坏得 `[]`）；非数组 → 整项回落 `['thinking-framework']`；条目上限 `MAX_SKILLS` 与登记表 `maxItems` 一致 | 同上 | I7 | `[机检]` |
| M1 | Adg 新会话的系统提示词里有框架段 | 重启 dsh → 新 Adg 会话，看系统提示词（会话日志/轨迹）开头附近出现下拉选中那份技能文件的正文（出厂＝思考框架正文首行「# 思维规范框架」） | I6 | `[人]` |
| M2 | 子代理的系统提示词里**没有**框架段（两个子代理开关默认都关） | 同一次 Adg 会话里派一个子代理，看它的系统提示词（轨迹/会话日志）既无技能正文也无自定义正文（出厂＝无「# 思维规范框架」）；调度者那侧始终有 | R1 / R2 | `[人]` |
| M3 | 其他 preset（standard / ptc / cordis）新会话没有框架段 | 新开一个 standard 会话，同 M1 的检查点 | R1 | `[人]` |
| M4 | 技能文件更新后正文跟着换 | 改 SKILL.md → 重启 dsh → 新 Adg 会话看注入正文已是新版 | I2 | `[人]` |
| M5 | 冷恢复：resume 旧 Adg 会话框架仍在 | 重启 dsh → resume 旧 Adg 会话 → 同 M1 检查点（这条同时是 design.md 的未观测项的量法） | design 未观测① | `[人]` |
| M6 | 设置页改「自定义注入正文」→ 下一轮请求就换正文 | 设置页填一段可辨认的文本 → 保存 → 在同一条会话里发下一条消息，看系统提示词里就是那段文本（前后无标题、无导语）（**不用重启**） | I2 / I6 | `[人]` |
| M7 | 设置页关掉「注入框架」→ 框架段消失；再开 → 回来 | 设置页关掉保存 → 发消息看系统提示词里没有框架段 → 再打开保存 → 发消息看框架段回来 | I7 / R11 | `[人]` |
| M8 | 输入框下方不再有「注入」chip，包里也不再有浏览器半边 | subplugins/skill-inject 目录下已无那颗 chip 的半边源码文件、package.json 无 `./client` 与 `dsh.client` 键；重启 dsh 打开聊天页，输入框下方看不到「注入」开关 | I7 / R11 | `[机检]` |
| M9 | 打开「子代理也注入技能」→ **不重启**、下一轮派出的子代理系统提示词里出现技能正文；关掉 → 技能正文消失。同理验「子代理也注入正文」——两个开关各管各的 | 设置页分别打开两个子代理开关并保存 → 在同一条会话里再派子代理，看它系统提示词里对应内容出现/消失（**不用重启**）；技能开关关、正文开关开时，子代理只有自定义正文没有技能正文 | R1 / I6 | `[人]` |
| M10 | 技能列表编辑：在列表里加 adg-doc-criterion、排到 thinking-framework 之前、或删掉一项 → **不重启**、下一轮系统提示词里技能正文的顺序/数量跟着变（列表顺序即注入顺序）；再往设置页填自定义正文 → 正文出现在所有技能正文**之后** | 设置页增删/上移下移列表并保存 → 在同一条会话里发下一条消息，看系统提示词那一段的顺序（**不用重启**）；填自定义正文再发，确认它排在技能之后 | I2 / I6 / I7 | `[人]` |

| M11 | 目标预设白名单真的收窄/放宽：设置页把 `adg-ptc` 勾掉、只留 `standard` → **新建** Adg 会话的系统提示词里**没有**框架段，新建 standard 会话里**有**；改回只勾 `adg-ptc` → 新建 Adg 会话里又有。改名前已开着的 Adg 会话不受影响（白名单判在注册层，预期如此、不算未生效） | 设置页改名单并保存 → 新建对应预设的会话读系统提示词（**不用重启 dsh**）；同时记录「改名前那条会话」仍带框架段作为对照 | R1 / I6 | `[人]` |

## 沙箱注意

仓库工作区里跑：`cd subplugins/skill-inject && node --test --test-isolation=none test`。本模块测试只写临时目录（`mkdtemp`），不碰工作区文件，零网络。

## 漂移检测

- 插件名 ↔ insert 行 id：`subplugins/skill-inject/index.mjs` 的 `export const name` 与 `subplugins/skill-inject/cordis.patch.yml` 的 `- id:` 逐字一致（R8）。
- 正文无内联副本：`subplugins/skill-inject/index.mjs` 里 grep 不到任何框架句子（R4）—— 判据：文件里不出现「思维规范」等正文词。
- 设置六键的键名 / 默认值 / 长度上限：`subplugins/skill-inject/lib/user-settings.mjs` 的 `USER_DEFAULTS` / `PRESETS_KEY` / `LIMITS` / `MAX_TEXT_LENGTH` / `MAX_SKILL_LENGTH` / `STORE_NAME` 必须与 `subplugins/settings/lib/schema.mjs` 里 `consumer === 'adg-skill-inject'` 的六条登记（`skillInjectPresets` / `skillInjectEnabled` / `skillInjectSkills` / `skillInjectSkillsSubagent` / `skillInjectText` / `skillInjectTextSubagent`）逐项相等；两处 `listSkills()` 对同一临时技能根列出的名字一致 —— **守卫在 `subplugins/settings/test/settings.test.mjs`**（跨模块漂移用例，含白名单三层语义那条），所以改任一侧都要跑 `cd subplugins/settings && node --test test`。
- **未观测**：稳定副本 ↔ profile 副本是否随 `install.*` 全量对齐（硬链接逐文件、新文件要重跑安装 —— notify 侧已实测过同形机制的这一坑）；量法：加一个新文件后跑 `install.ps1`，核对 `<profile>/node_modules/adg-skill-inject/` 里出现该文件。**本次已经踩过一次**：`lib/user-settings.mjs` 是后加的，`install.*` 的部署清单必须同步加（现已加）；原浏览器半边文件后来删除，清单也已同步去掉。

## 覆盖边界（不许越界宣称）

单元测试证明不了注入真的发生（那是 cordis 运行期行为，归 M1–M5）；M 系列证明不了**每个** Adg 会话都注入（抽样性质）。安装脚本的三格断言只证明包在位，不证明 section 注册成功 —— 后者只能看 M1。**设置页开关的显示也证明不了注入变化**：M7 必须同时看「设置页状态变了」与「系统提示词里框架段没了」，只看到前者是界面层的自证。
