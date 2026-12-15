---
title: settings 模块测试指南
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-15
---

# testing-guide.md — settings（验证：用例全表、消费方契约、未观测项）

本文件回答「我要怎么相信它是对的」。设计见 [design.md](design.md) 的不变量 I1..I14；路由与红线见 [AGENTS.md](AGENTS.md)。

## 1. 命令

```sh
cd subplugins/settings && node --test test                        # 本模块；不碰真机 profile
cd subplugins/settings && node --test --test-isolation=none test  # DSH 沙箱（workspace-write）里加这个 flag
cd subplugins/notify   && node --test test                        # 消费方（含 user-settings.test.mjs 的 10 条）
node tools/check-preset.mjs                            # 仓库根：preset 静态校验（本模块不碰 preset，但改完照跑）
```

全部用例都是**零副作用**的：不弹通知、不起进程、不读写真机 profile —— 落盘一律发生在 `fs.mkdtempSync()` 出来的临时目录里（靠 `DSH_PROFILE_DIR` 指过去，用例结束时恢复环境变量并删目录）。所以这两条命令**任何时候都可以安全跑**。

## 2. 用例总表（`subplugins/settings/test/settings.test.mjs`）

| # | 用例 | 钉住 | 判据要点 |
|---|---|---|---|
| 1 | I1: 登记表自洽 | I1 / I3 | 键唯一；`kind ∈ KINDS`；`labelKey`/`hintKey` 的命名约定；string 必有 `maxLength`、integer 必有 `min`/`max`、skillList / presetList / sectionList 必有 `maxItems`/`maxLength`；`FIELDS` 的键集合**就是**十四项（注入六项 + 通知三项 + run_code 超时一项 + 去除固定段三项：预设白名单 + 段豁免 + 抹词开关 + 超能快捷键一项（`keybinding`），顺序即页面顺序；技术类键不许混进来） |
| 2 | I2: default 必过自己的 validValue | I2 | 逐条 `validValue(field, field.default) === field.default`；`DEFAULTS` 与 `FIELDS` 一致 |
| 3 | I3: `describeFields()` 只有数据 | I4 | `JSON.parse(JSON.stringify(x))` 深等于原值 |
| 4 | validValue: 布尔 | I2 | `true/false/'true'/'false'` 收；`'yes'/1/0/null/undefined/{}/[]` 拒 |
| 5 | validValue: 字符串 | I2 | 非空白、长度内收（**不 trim**、原样返回）；空串 / 全空白 / 超长 / 非字符串拒 |
| 6 | validValue: 整数 | I3 | 合成字段（真实 integer 项 `runCodeTimeoutSeconds` 另有漂移用例覆盖）：`0`/`8000`/`'8000'`/上界收；`''`/`' 8000 '`/`'8000.0'`/`1.5`/越界/`null`/`true`/`'abc'` 拒 |
| 6b | validValue: skill | I3 | 合成字段（`FIELDS` 里当前无 `skill` 项）：`thinking-framework`/`my-skill`/`a1` 收；大写 / 带空白 / `''` / `a/b` / `../etc` / `a b` / `-x` / `x-` / `x_y` / 超长 / 非字符串 拒 |
| 6d | validValue: skillList | I3 | 真实字段 `skillInjectSkillsShared`（统一组与仅调度者组共用同一 kind 与同一界）：`['thinking-framework']` / `['agsi-elegance','adg-doc-criterion']` / 空数组收；非数组 / 含非串 / 空串项 / 超长项 / 非法名 / 重复项 / 超 `maxItems` 拒 |
| 6e | validValue: presetList | I3 | 真实字段有两个（`skillInjectPresets` / `harnessIdentityPresets`）：`['adg-ptc']`/`['A_b.c:d']`/`['standard','x']`/空数组 收；非数组 / 含非串 / 空串项 / 以 `-` 或 `.` 开头 / 带 `/`、`\`、空白 / 超 `maxLength` / 重复项 / 超 `maxItems` 拒 |
| 6c | validValue: enum | I3 | 合成字段（`FIELDS` 里当前无 enum 项）：成员严格相等收；大小写/空白/非成员/非字符串 拒 |
| 7 | refuseMessage | — | 九种 kind 各一句可读理由，且都点名是哪个键（客户端按它出红字） |
| 8 | normalizeSettings: unknown / dropped | I5 / I8 | 认不得的键进 `unknown`、非法值进 `dropped` 并**逐条** `logger.warn`（含键名、原值、拒绝理由、来源描述） |
| 8b | normalizeSettings: 退役注入键静默跳过 | I8 | 输入同时含旧 `skillInjectSkills`（即使值非法）/ `skillInjectSkillsSubagent:true`、既有 `skillInjectText`/`skillInjectTextSubagent` 与真未知 `legacyFlag` → `settings` 只含两个自定义正文键，退役两键不进 `unknown` / `dropped`、不产生 warn；`legacyFlag` 仍进 `unknown` |
| 9 | normalizeSettings: 非对象输入 | I8 | `null`/数字/字符串/数组 → `{settings:{}, unknown:[], dropped:[]}`，不抛错 |
| 10 | buildEffective: 三层优先级 | §2.2 | `stored > configured > default`，逐格 `origin` |
| 11 | `settingsFile()` 的 env 口径 | R10 | `DSH_PROFILE_DIR` > `DSH_HOME` > `~/.dsh`，都拼 `${STORE_NAME}` |
| 12 | 插件名与路由前缀是契约 | I12 | `name === 'adg-settings'`、`STORE_NAME === 'adg-settings.json'` |
| 13 | 漂移: notify 三项的键 / 默认值 / 界 | I1 | 登记表里 `consumer === 'adg-notify'` 的键逐项等于 `USER_DEFAULTS` 的键且默认值相等；`maxLength` 等于消费方的 `MAX_TITLE_LENGTH`；两边 `STORE_NAME` 同名 |
| 13b | 漂移: 注入六项的键 / 默认值 / 界 | I1 | 登记表里 `consumer === 'adg-skill-inject'` 的非白名单五项逐项等于 `subplugins/skill-inject/lib/user-settings.mjs` 的 `USER_DEFAULTS`（`skillInjectEnabled:true` / `skillInjectSkillsShared:[]` / `skillInjectSkillsMainOnly:['agsi-elegance','agent-sediment']` / `skillInjectText:''` / `skillInjectTextSubagent:false`）；两组 `kind==='skillList'`、`maxLength===MAX_SKILL_LENGTH`、`maxItems===MAX_SKILLS`，默认同时等于注入内核的 `DEFAULT_SHARED_SKILLS` / `DEFAULT_MAIN_ONLY_SKILLS`；`skillInjectText.maxLength===MAX_TEXT_LENGTH`；旧两键不在 `USER_DEFAULTS`；两处 `listSkills()` 对同一临时技能根列出的名字一致；`STORE_NAME` 同名 |
| 13c | 漂移: 注入目标预设白名单 | I1 / R1 | 登记表里第六项 `skillInjectPresets` 的 `kind === 'presetList'`、`key === PRESETS_KEY`、`default` 与 `DEFAULT_PRESETS` / `LIMITS.default` 是同一份 `['adg-ptc']`、`maxLength === MAX_PRESET_ID_LENGTH`（100）、`maxItems === MAX_PRESETS`（50）；`validValue` 的 preset id 正则与消费方 `isPresetId()` 行为一致；消费方 `readPresetWhitelist()` 的三层语义（缺键 / 读不出 / 非数组→出厂；全坏→空数组；合法→如实，含空数组）与「读侧回落、判据层不猜」的 R1 口径一致 |
| 13f | 漂移: `harnessIdentityPresets` 的键 / 默认 / 界（三层语义） | I1 | 登记表里 `consumer === 'adg-harness-identity'` 的白名单字段：键名 = 消费方的 `HI_PRESETS_KEY`、`kind === 'presetList'`、`default` 深等于 `HI_LIMITS.default`、`maxLength` / `maxItems` = `HI_LIMITS` 的两界、`STORE_NAME` 同名；消费方读法三层：缺文件 / 缺键 / 坏 JSON / 非数组 → 出厂；数组全坏 → 空数组（＝谁都不覆盖）；合法数组如实采用并去重保序 |
| 13g | 漂移: 抹词开关的键 / 默认 | I1 | `harnessIdentityWordScrub` 的 `kind === 'boolean'`、键名 = `WORD_SCRUB_KEY`、`default === true`；缺文件读 true、显式 false 读 false |
| 13h | 漂移: 段候选目录 vs `SECTION_TARGETS` | I1 | `lib/sections.mjs` 的 `SECTION_CATALOG` 与 `harness-identity/lib/section.mjs` 的 `SECTION_TARGETS` 逐项相等（名 / order / complete），`COMPLETE_PROTECTED` 两份相等，且 complete 段必在保护名单、保护名单不许登记不存在的段 |
| 21 | vendored 副本逐字一致 | — | 六份 `lib/settings-file.mjs` 与 `tools/vendored/settings-file.mjs` 逐字节相同（`checkVendored()` 的 `problems` 为空、`checked === 6`）；同名命令 `node tools/vendored.mjs --check` exit 0 |
| 13b3 | validValue: keybinding | I3 | 真实字段 `superPowerShortcut`：`Ctrl+Alt+Shift+S` / `Ctrl+S` / `Alt+Shift+F5` / `Meta+ArrowUp` / `Ctrl+0` / `Ctrl+Alt+Delete` 收；无修饰键 / 修饰键乱序或重复 / 小写修饰键 / 非法键名 / 空串 拒 |
| 13b4 | 漂移: 超能快捷键一项的键 / 默认值 / 界 | I1 / R1 | 登记表 `consumer === 'adg-super-power'` 的 `superPowerShortcut`（`keybinding`）键名 = `adg-super-power` 的 `SHORTCUT_KEY`、默认 = `DEFAULT_SHORTCUT` = `USER_DEFAULTS.superPowerShortcut`；同一批样例下 `validValue` 与 `super-power/lib/hotkey.mjs` 的 `normalizeShortcut` 接受/归一/拒绝**逐一一致**；消费方 `readShortcut` 对缺文件/坏值/非对象回落默认、合法值如实读；六份 `STORE_NAME` 同名 |
| 13b5 | 客户端录制与宿主归一一致 | I3 / R4 | `settings/client.js` 的 `eventToShortcut`（`{code:'KeyS',ctrl/alt/shift}`→`Ctrl+Alt+Shift+S`）与 `isValidKeybinding` 与宿主 `validValue` 的接受集一致；只按修饰键 / 无修饰键 → null |
| 13b2 | 漂移: run_code 超时一项的键 / 默认值 / 界 | I1 | 登记表里 `consumer === 'adg-tool-timeout-mgm'` 的键逐项等于 `subplugins/tool-timeout-mgm/lib/user-settings.mjs` 的 `USER_DEFAULTS`（仅 `runCodeTimeoutSeconds`）；默认值（300）、`min`（1）、`max`（3600）两边相等；两处 `STORE_NAME` 同名 |
| 13c | 漂移: 注入插件读得懂设置页写的文件 | I1 / I14 | 写一份含总开关 false 与自定义正文的文件 → `readUserDefaults()` 读出五项：总开关 false、两组新出厂默认（统一组 `[]`、仅调度者组依次 `['agsi-elegance', 'agent-sediment']`）、自定义正文原值、正文子代理 false；写自定义正文为空串 → 仍为空串且两组仍取上述新默认（总开关仍为 false） |
| 13d | 漂移: 只剩正文子代理开关 | I1 / I14 | 写 `skillInjectTextSubagent:true` 并夹带旧 `skillInjectSkillsSubagent:true` → 前者读出 true，读取结果不含后者；写 false 读 false；缺项回落 false |
| 13d2 | 漂移: 两组技能列表各走三条路径 | I1 / I14 | 分别以 `skillInjectSkillsShared` 与 `skillInjectSkillsMainOnly` 写合法数组（单元素、多元素、空）→ 该组如实读出、另一组保持默认；键缺失 / 非数组（字符串、数字、布尔、null、对象）→ 该组回落自己的新默认；数组内坏项（`'Elegant'`、`'a/b'`、大小写混写、重复项、混合坏项）→ 丢掉坏项、保序去重、好项保留 |
| 13e | 漂移: patch config 出厂值与登记表 default 一致 | I1 | 行级读 `subplugins/settings/cordis.patch.yml` 的 `config:` 块，逐键断言它在 `FIELDS` 里且值深等于 `field.default`（`'…'` 去引号、`true`/`false` 布尔、`''` 空串、整数原样转数字），锁住「改一处必须同时改另一处」 |
| 14 | 漂移: 消费方能读设置页写的文件 | I1 / I14 | 写一份文件 → `readUserDefaults()` 读出三项 → `resolveRequest` 用上标题、静音、存活毫秒 |
| 15 | 漂移: 没保存过时回落出厂默认 | I14 | `readUserDefaults()` 深等于 `USER_DEFAULTS`；请求形状里**不多写** `silent`/`disappearAfterMs` |
| 16 | R12/I13: 客户端 DICT | I13 | 对 `client.js` 做文本级计数：每条 `labelKey`/`hintKey`/`group.<组>`/`option.<键>.<值>`（enum 的每个取值）至少有 zh 与 en 两份定义 |
| 16b | R12 双清单文案 | I13 / §2.1 | 源码含中英文精确标题「技能注入 / Skill injection」、标签「启用注入 / Enable injection」「统一注入（调度者＋子代理） / Shared injection (scheduler + subagents)」「仅调度者注入 / Scheduler-only injection」；中英文 hints 分别写明各出厂默认（统一组为空、仅调度者组依次为两项）、注入对象、组内顺序、统一组优先去重与自定义正文最后；旧 `skillInjectSkills` / `skillInjectSkillsSubagent` 控件文案不存在 |
| 17 | GET 默认态 | I11 / §4.1 | `200`；`content-type`/`cache-control`；`value` = 内置默认、`origin` 全 `default`；`stored`/`unknown`/`dropped` 空；`fields` = `describeFields(listSkillNames())`（临时 DSH_HOME 下技能根为空 ⇒ skill 字段 `options: []`）；`file` 指到临时目录 |
| 18 | POST 写盘 + GET 读回 | I7 / I14 | `200`；文件内容 = 提交的三项；`origin` 转 `stored`；`.tmp` 已改名；非 Windows 上 `mode & 0o777 === 0o600` |
| 19 | POST 逐键合并 | I6 | 先存标题、再存声音，两次之后三项都在，`origin` 逐格正确 |
| 20 | POST 空体 / 非 JSON / 未知键 | I5 | 三条都 `400`（`no settings provided` / `unknown setting "legacyFlag" (not in lib/schema.mjs)`），且**文件不存在** |
| 20b | 退役键路由验收 | I8 | 旧文件 GET：`value` 为新默认两组 + 既有自定义正文两键，`stored` 不含旧键，`unknown`/`dropped`/warn 全空；POST 任一退役键仍 400 `unknown setting` 且不动磁盘；再 POST 新键后磁盘只剩新键及被保留的自定义正文两键，旧默认不回流 |
| 21 | POST 非法值 | I5 | `400` + `field` 点名 + `error` 是 `refuseMessage`；上一次保存的值还在；落盘内容只有那一次 |
| 22 | 插件 Config 是中间层 | §2.2 | 未保存过的键取 `configured`（`origin: 'configured'`）；保存过的以文件为准；Config 里的错键只 `warn` 不进系统 |
| 23 | DELETE 恢复默认 | I11 | `200`；文件没了；`value`/`origin` 回到底层；日志含 `settings cleared` |
| 24 | 坏掉的设置文件不崩 | I8 | 坏 JSON → 默认值且**不 warn**；坏值 → `dropped` + warn；认不得的键 → `unknown`；好值照收 |
| 25 | 请求栅栏 | I9 | 非回环 `Host` / `cross-site` / 外站 `Origin` → `403 forbidden`；同源 → `200` |
| 26 | `connection` 优先 | I9 | `admit` 拒绝 → `401 unauthorized`；放行 → 不看结构栅栏 |
| 27 | 路由表 | I11 | `HEAD` → `405 method not allowed`；别的路径 → `404 not found` |
| 28 | 请求体上限 | I10 | 70KB body → `400`、`req.destroyed === true`、不落盘 |
| 29 | R13: 双入口同页 | R13 | `client.js` 里 `settings.section` 的 id 复用 `PANEL_ID`、组件复用 `AdgSettingsPage`，`settings.section.icon` 同 id，侧边栏入口仍在 |

## 3. 消费方契约（`subplugins/notify/test/user-settings.test.mjs`）

| # | 用例 | 判据要点 |
|---|---|---|
| 1 | `USER_DEFAULTS` | 三项等于出厂默认（标题就是 `subplugins/notify/lib/toast.mjs` 的 `DEFAULT_TITLE`）；冻结；`AUTO_DISMISS_MS === 8000`、`MAX_TITLE_LENGTH === 80`、`STORE_NAME` |
| 2 | `settingsFile()` | 与宿主同口径（`DSH_PROFILE_DIR` > `DSH_HOME`） |
| 3 | 请求形状：默认 | 出厂默认下 `resolveRequest({message})` **只有** `message` + `title` 两个字段 |
| 4-5 | 本次参数压过设置页 | 显式 `title`/`silent` 优先（含显式 `silent:false` 也要写进去） |
| 6 | 空白标题 | `''`/`'   '`/非字符串 → 回落设置页标题 |
| 7 | 两个布尔的效果 | `sound:false` 才写 `silent:true`；`persist:false` 才写 `disappearAfterMs` |
| 8-10 | `readUserDefaults` 的宽容面 | 不存在 / 坏 JSON / 数组 / `null` / 缺项 / 坏项 / 字符串布尔 / 标题 80 收、81 不收、空白不收 —— 全部不抛错 |

**为什么这两份测试都在**：`subplugins/settings/test` 管"框架与漂移"（键名、默认值、界、两份 `STORE_NAME` 是否还对得上），`subplugins/notify/test` 管"消费方自己的形状纪律"（工具参数与请求形状）。漂移一旦发生，两条路都会红。

## 4. 人工验收（装进 profile 之后）

```sh
# 1. 部署（两个脚本都做，Windows 用 ps1）
pwsh -File install.ps1            # 或 bash install.sh
# 2. 重启 dsh（loader 按解析路径缓存 ES 模块），然后打开设置
```

三层判据，缺一层就不算生效（与 [AGENTS.md](AGENTS.md) 的「生效方式」同一口径）：

1. **包在不在**：`<DSH_HOME>/plugins/adg-settings/`（稳定副本，11 个文件）与 `<profile>/node_modules/adg-settings/package.json`（真目录）。
2. **被选没被选**：该 profile 的 `dependencies` 与 `dsh.profile.bundles` 里都有 `adg-settings`。
3. **运行期**：重启 dsh → 左侧边栏「扩展」区与「更多 → 设置」两处都出现「Adg 设置」入口 → 点开任一处能读出「当前生效」十四项、能保存、能恢复默认。

页面上的手动验证步骤（每次改完都值得走一遍）：

1. 打开「Adg 设置」→ 页面自上而下先「技能注入」、再「通知」、再「工具超时」、再「去除固定段」、最后「超能」，十四项显示**出厂默认**：分组标题「技能注入」；总开关标签「启用注入」＝开；目标预设只勾 adg-ptc；「统一注入（调度者＋子代理）」默认为空；「仅调度者注入」默认依次为 `agsi-elegance`、`agent-sediment`；「注入正文」为空且「正文也注入子代理」关；旧「技能也注入子代理」控件不存在。其余默认：标题「DSH 通知」、声音开、常驻开、run_code 超时 300 秒、去除固定段的预设只勾 adg-ptc、抹词开关开、超能快捷键 `Ctrl+Alt+Shift+S`。「当前生效」每格写「来自内置默认」。
2. 改标题 → 保存 → 提示「已保存」→ 刷新页面 → 值还在，来源变「设置文件」。
3. 打开设置文件 → 只有你保存过的键。落点按 `settingsFile()` 的优先序：`${DSH_PROFILE_DIR:-${DSH_HOME:-~/.dsh}}/adg-settings.json` —— 本机 `DSH_PROFILE_DIR` 是当前 profile 目录，所以文件**不在用户根**、在 `<profile>` 下。
4. 让一个子代理弹一条**不带标题**的通知 → 标题就是你在页面上写的那句；关掉「响提示音」再弹一条 → 静音。
5. 点「恢复默认」→ 文件消失 → 页面回到默认。
6. 手工把文件改成 `{"notifySound":"nope","legacy":1}` → 刷新页面 → 不崩，值回落，页面提示"有认不得的键 / 有不合法的值被忽略"。
7. 在「注入正文」里填一段可辨认文本 → 保存 → **不重启**、同一会话下一条消息：调度者的系统提示词里该段在**两组技能之后**；清空保存 → 下一轮自定义正文消失、技能仍在。再验两组清单：统一组加 `adg-doc-criterion` 并上移 → 下一轮调度者与子代理都按新顺序看到；仅调度者组加 `thinking-framework` → 下一轮只有调度者多出它，子代理不变。把同名技能同时放入两组 → 调度者只出现一次、位置按统一组。全程不用重启。
8. 关掉「启用注入」→ 下一轮调度者与子代理的系统提示词里都**没有**技能注入段；再打开 → 两组与（若有）自定义正文回来（设置页是唯一入口，输入框下方没有旧「注入」chip）。
9. 打开「正文也注入子代理」→ 保存 → **不重启**、同一会话再派子代理：它在统一组之后收到自定义正文，仍收不到仅调度者组；出厂统一组为空时，它默认只收到自定义正文，没有任何技能；关闭后下一次派出的子代理整段为空。子代理是否收到统一组技能只由统一组清单决定；调度者始终有自定义正文。判据见 `subplugins/skill-inject/testing-guide.md` 的 M 系列。
10. 「超能快捷键」：点「重新绑定」→ 按下 `Ctrl+Alt+Shift+K` → 键帽显示新组合 → 保存 → **不重启**、回会话按 `Ctrl+Alt+Shift+K` 能开关当前会话超能、按旧的 `Ctrl+Alt+Shift+S` 不再触发；再点「恢复默认」保存 → 回到 `Ctrl+Alt+Shift+S`。判据细则（含光晕与任务面板）见 `subplugins/super-power/testing-guide.md` 的 M10 / M11。

## 5. 已知限制与未观测

- **已知限制（Windows）**：`0600` 的权限断言只在非 Windows 上生效（Windows 的 `fs.statSync().mode` 不表达 ACL），这条在 Windows 上靠代码评审而非用例。
- **已知限制**：`install.sh` 的语法在本机**未观测**（无 `sh`）—— 与 `browser/` / `desktop/` 的既有口径一致；改动它之后只能靠逐行比对 `install.ps1` 的对应段落。
- **未观测**：重启 dsh 后「更多 → 设置」导航行是否出现「Adg 设置」、点开是否与侧边栏入口是同一页；量法：重启 → 打开「更多 → 设置」→ 点该行改一项并保存 → 回侧边栏入口看值一致。
- **未观测**：真浏览器里的观感（开关命中区域、窄窗口换行、暗色主题对比度、侧边栏入口 `order: 20` 是否与别的插件撞车、main 面板在无内边距/无滚动的 `.mainPanel` 里的排版）；量法：重启 dsh → 看左侧边栏「扩展」区是否出现入口、点开排版是否正常 → `node -e` 列出各插件的 `order` 比对。
- **未观测**：`dsh.client` 的 `immediately: true` / `inject: []` 在 web 半边打包时的实际语义；量法：重启 dsh 后页面出现证明载入路径可用，**不**证明这两个键的语义。
- **未观测**：Composition 没有 HTTP 载体（没有 `webServer` 服务）时本插件的装载行为；量法：在没有 webServer 的宿主上装一次，看是否只缺一页设置而不报错。
- **未观测**：`adg-notify` 与 `adg-settings` **只装了一个**时的行为（理论上两者互不依赖：少装 settings 时 notify 用出厂默认；少装 notify 时设置页照常能读写）；量法：在只装其中一个的 profile 上重启 dsh，分别验证。
