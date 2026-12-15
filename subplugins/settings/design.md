---
title: settings 模块设计 —— 设置页的登记表驱动框架（adg-settings）
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-15
---

# design.md — settings（Adg 设置页框架：对象、不变量、接口）

本文件说清 **`adg-settings` 是什么、由哪些对象组成、哪些不变量不许破、接口长什么样**。路由与红线见 [AGENTS.md](AGENTS.md)；用例总表与未观测项见 [testing-guide.md](testing-guide.md)。

## 1. 目的与边界

**要解决的事**：把这个 preset 的「可配置项」集中成用户看得见、点得动的一页设置，并让**加一项配置 = 一次登记**（不动宿主逻辑、不动客户端逻辑）。

**明确不做**：

- 不做技术类键的界面（`appId` / `timeoutMs` / `scriptPath` / `powerShellPath`）—— 那些属于机器与部署细节，改它们的位置是 `cordis.patch.yml` 的 `config:` 或 profile。用户的硬约束原话是「以现有的可配置项为准，不新增可配置项，如果要新增可配置项，先问我」。
- 不做运行期推送 / 热重载：设置文件是唯一真相，谁需要谁读（`adg-notify` 每次调用重读一次）。
- 不做第二份界：页面渲染与本地校验都用宿主 `GET` 回来的 `fields[]`。
- 不装任何东西：本插件只读写一个 JSON 文件，零第三方依赖、不弹通知、不起进程。

## 2. 核心数据模型

### 2.1 Field（一条登记项）

| 字段 | 含义 | 谁用 |
|---|---|---|
| `key` | 设置文件的键名（也是 POST body 的键名） | 宿主、客户端、消费方 |
| `kind` | `boolean` / `string` / `integer` / `enum` / `skill` / `skillList` / `presetList` / `sectionList` / `keybinding`（`KINDS`） | 宿主校验、客户端选控件 |
| `group` | 页面上的分组名（现为 `skillInject` / `notify` / `toolTimeout` / `harnessIdentity` / `superPower` 五组） | 客户端聚卡片 |
| `default` | 内置默认（三层里的第三层） | 宿主、客户端 |
| `consumer` | 谁读它（现为 `adg-skill-inject` / `adg-notify` / `adg-tool-timeout-mgm` / `adg-harness-identity` / `adg-super-power`）；漂移检查按它分组 | 测试 |
| `labelKey` / `hintKey` | 客户端 DICT 的取字键（约定 `field.<key>.label` / `.hint`） | 客户端 |
| `maxLength`（string 与 skill）/ `min`+`max`（integer）/ `allowValues`（enum）/ `maxItems`（skillList / presetList / sectionList） | 界；字符串的界同时是消费方的长度上限；enum 的界就是它的取值集合；skill 按技能名语法 + `maxLength` 校验；skillList 是技能名数组，每项按技能名语法 + `maxLength`、数组长度 ≤ `maxItems`、不许重复 | 宿主、客户端、消费方 |
| `allowEmpty`（string，可选） | `true` ＝ 空串 / 全空白算合法值（语义由消费方定义，如「留空＝跟随默认」） | 宿主校验、客户端 |
| `multiline`（string，可选） | `true` ＝ 客户端画多行文本框（仍是 `kind: 'string'`，**不是**新 kind） | 客户端 |

`FIELDS` 是这几条登记的冻结数组；`DEFAULTS` 由它派生。**现存十四条、五个分组，页面自上而下按这个数组顺序铺卡（先「技能注入」，再「通知」，再「工具超时」，再「去除固定段」，最后「超能」）**：`skillInject` 组的 `skillInjectPresets`（presetList，默认 `Object.freeze(['adg-ptc'])` ＝ 技能注入到哪些预设的 agent；`maxLength: 100`、`maxItems: 50`；可空＝哪个预设都不注入；候选由宿主实时问 `agentPresets` 服务，见 `lib/presets.mjs` 的 `listPresetOptions(ctx)`）、`skillInjectEnabled`（boolean，默认 `true` ＝ 注入总开关）、`skillInjectSkillsShared`（skillList，默认 `[]`；统一组：本组技能调度者与全部子代理都收，出厂为空，所以默认不给子代理任何技能；可空、有序，组内顺序即注入顺序，候选由宿主实时枚举技能根）、`skillInjectSkillsMainOnly`（skillList，默认 `['agsi-elegance', 'agent-sediment']`；仅调度者组：按出厂顺序先优雅准则再沉淀准则，只注入调度者，任何子代理都不收；可空、有序，追加在统一组之后，与统一组同名项忽略）、`skillInjectText`（string，`maxLength: 20000`、`allowEmpty: true`、`multiline: true`，默认 `''`；自定义正文永远排在所有技能之后，独立于两组清单）、`skillInjectTextSubagent`（boolean，默认 `false`；只决定子代理是否也收自定义正文；子代理是否收到统一组技能只由统一组清单决定，与本开关无关），`consumer` 都是 `adg-skill-inject`；`notify` 组的 `notifyTitle`（string，`maxLength: 80`，默认 `DSH 通知`）、`notifySound`（boolean，默认 `true`）、`notifyPersist`（boolean，默认 `true`），`consumer` 都是 `adg-notify`；`toolTimeout` 组的 `runCodeTimeoutSeconds`（integer，`min: 1`、`max: 3600`，默认 `300` ＝ run_code 省略 timeoutMs 时的默认执行预算秒数），`consumer` 是 `adg-tool-timeout-mgm`；`harnessIdentity` 组的 `harnessIdentityPresets`（presetList，默认 `Object.freeze(['adg-ptc'])` ＝ 那三段固定系统提示词对哪些预设去掉；`maxLength: 100`、`maxItems: 50`），`consumer` 是 `adg-harness-identity`；同一组的 `harnessIdentitySectionExempt`（sectionList，默认 `Object.freeze([])` ＝全部过滤＝现状；值是「豁免（不过滤）」的段名数组；`maxLength: 100`、`maxItems: 20`；候选与原文预览由宿主 GET 时用全局 `systemPrompt` 服务的无 scope `assemble()` 现枚举 global 段，退化为静态三段目录），`consumer` 是 `adg-harness-identity`；同一组的 `harnessIdentityWordScrub`（boolean，默认 `true` ＝开；开启后把保留下来的系统提示词里的品牌指纹词（DeepSeek / DSH / 深度求索 等）换成中性说法，并删掉「当前实现路径 / Web GUI URL」两条值行；每次组装现读现算、保存后立即生效），`consumer` 是 `adg-harness-identity`；`superPower` 组的 `superPowerShortcut`（keybinding，默认 `'Ctrl+Alt+Shift+S'` ＝ 超能开关的快捷键，值是一条规范串如 `Ctrl+Alt+Shift+S`；`maxLength: 64`；`consumer` 是 `adg-super-power`）。

`allowEmpty` 与 `multiline` 是**修饰**，不是新的 `kind`：它们只影响「这个字符串允许什么值」与「客户端画成什么控件」，宿主的 `validValue` / `refuseMessage` 与客户端的控件选择都读同一条登记项 —— 所以加一个多行可空文本项仍然只是「加一条登记 + 两条文案」。

**九种 kind 各自一条登记项**（`KIND_ENTRIES`）：每条给出 `refuse`（拒绝文案）/ `valid`（写半边判据）/ `read`（读半边宽容口径）/ `options`（要不要候选集）/ `list`（是不是有序列表）。`KINDS = Object.keys(KIND_ENTRIES)`（顺序即页面顺序），`kindEntry(kind)` 对认不得的 kind 回落 `string`（与老行为一致 —— 认不得的 kind 不会让整页崩）。新增一种 kind ＝ 表里加一条 + 客户端 `VIEWS` 里加一行；`validValue` / `refuseMessage` / 三个 `sanitize*` / `normalizeSettings` 的分发与 trimming 告警都只查表，**不用再改分支**。

浏览器半边是同一张表的镜像：`KIND_FACETS`（`draft` 草稿值 / `check` 提交前自检 / `body` 正文渲染 / `display` 列表展示 —— `TEXT_FACETS` 由 `string` 与 `skill` 共用，`LIST_SHAPE` 与 `checkOrderedList` 共用）与 `VIEWS`（每种 kind 一个 `view*` 函数加一个控件：`viewBoolean` / `viewString` / `viewInteger` / `viewEnum` / `viewSkill` / `viewOrderedList` / `viewSectionFilter` / `viewKeybinding`）。`multiline` 是字段修饰、不是 kind；`presetList` 的口味由 `viewOrderedList` 那一行给，`OrderedListControl` 自己不再判 kind。

`kind: 'integer'` 现在有了**第一个使用者** `runCodeTimeoutSeconds`（默认 `300`、界 `1..3600`，经用户明确授权入页，见 `AGENTS.md` 的 R1 例外）——页面按 `min`/`max` 画数字输入、宿主按 `min`/`max` 判非法。它的校验分支另有自测用合成字段覆盖。新增整数项仍要先问用户（R2）。

`kind: 'enum'`：界不是长度、也不是区间，而是一个**取值集合**（`allowValues`，冻结数组）。宿主只收与集合成员**严格相等**的字符串（不折叠大小写、不 trim），客户端照它画 `<select>`、选项文案走 `option.<键>.<值>`。**当前 `FIELDS` 里没有 enum 项**（原先的框架枚举项已改成下面的 `skill` kind）—— 它像 `integer` 一样是框架备好、由自测用合成字段覆盖的分支。

`kind: 'skill'`：值是**单个技能目录名**（`<DSH_HOME>/skills/<名字>/SKILL.md`）。宿主按 DSH 技能名语法（`/^[a-z0-9]+(?:-[a-z0-9]+)*$/`）+ `maxLength` 校验，含路径分隔符（`/`、`..`）即拒（防穿越）；**不强制**成员必须在当前列表里（技能被移除时容忍，注入时降级）。**当前 `FIELDS` 里没有 `skill` 项**（原先的 `skillInjectSkill` 已改成下面的 `skillList`）—— 与 `enum` 一样是框架备好、由自测用合成字段覆盖的分支。

`kind: 'skillList'`（`KINDS` 的第六种，当前使用者是 `skillInjectSkillsShared` 与 `skillInjectSkillsMainOnly`）：每组是一串**有序**技能目录名（数组，可空、可多个，组内顺序即注入顺序；两组各由同一控件编辑、各有独立的 `maxLength: 100` / `maxItems: 50`）。宿主逐项按技能名语法 + `maxLength` 校验、整表长度 ≤ `maxItems`（50）、不许重复。**写半边（POST，走 `validValue`）严格：任一项非法即整表拒（400）**；**读半边（`normalizeSettings` 与消费方 `readUserDefaults`）宽容：逐项丢弃坏项、保留好项**（去重保序、超 `maxItems` 截断；非数组才整项回落出厂默认，全坏项则得空列表＝不注入）。候选同样**不写进 `FIELDS`**：宿主 `GET` 时用 `lib/skills.mjs` 实时枚举技能根，把 `options: [{value, label}]` 塞进 `describeFields(skillNames)` 的该字段，客户端画成「已选项列表 + 上移/下移/删除 + 下拉添加」的控件（选项标签直接用 `option.label`，不进 DICT）。

`kind: 'presetList'`（`KINDS` 的第七种，当前使用者两个：`skillInjectPresets` 与 `harnessIdentityPresets`，两者形状完全一样）：值是一串**有序** preset id（`config.id`，如 `adg-ptc` / `standard`，数组，可空、可多个）。**判据与 `skillList` 逐条同形**：写半边严格（非数组 / 含非字符串 / 空串 / 以 `-` 或 `.` 开头 / 带 `/`、`\`、空白 / 超 `maxLength` / 重复 / 超 `maxItems` → 400），读半边宽容（逐项丢坏项、去重保序、截断；非数组才整项回落出厂默认，全坏项得空列表＝那个消费者对谁都不生效）。preset id 的语法比技能名**松**（`/^[A-Za-z0-9][A-Za-z0-9._:-]*$/`，允许大小写与 `.` `:` `-`），因为 preset id 是用户/插件作者自起的（如 `adg-ptc`、`A_b.c:d`），只需挡住能拼路径或带空白的形状。候选同样不写进 `FIELDS`：宿主 `GET` 时用 `lib/presets.mjs` 的 `listPresetOptions(ctx)` **现问**宿主的 `agentPresets` 服务（它列出当前已装的全部 preset，含 `broken`），把 `presetOptions: [{value: id, label: '名字 (id)' 或 id}]` 塞进 `describeFields(skillNames, presetOptions)` 的该字段；服务不在或抛错就给空数组（页面画成「没有可选项」，不崩）。客户端复用与 `skillList` 同一个列表控件（`OrderedListControl`），只是换一套文案（`presetAdd` / `presetPick` / `presetRemove` / `presetUp` / `presetDown` / `presetEmpty`），并且**显示候选里的 label**（`名字 (id)`，方便分辨 `adg-ptc` 与它的中文名），候选里找不到时回退裸 id。

`kind: 'sectionList'`（`KINDS` 的第八种，当前唯一使用者是 `harnessIdentitySectionExempt`）：值是一串**有序**的系统提示词**段名**（数组，可空、可多个），含义是「这些段**不过滤**（豁免，fail-open）」；空数组＝全部过滤＝现状，插件升级后新增的段因不在豁免名单里，默认仍被过滤。写半边严格（非数组 / 含非字符串 / 空串 / 带空白或斜杠 / 超 `maxLength` / 重复 / 超 `maxItems` → 400），读半边宽容（逐项丢坏项、去重保序、截断；非数组才整块 dropped）。段名语法与 `harness-identity` 的 `SEGMENT_NAME` 同一条（`/^[a-z0-9]+(?:[.:-][a-z0-9]+)*$/`）。候选**不写进 `FIELDS`**：宿主 GET 时用 `lib/sections.mjs` 的 `collectSectionOptions(ctx)` 向全局 `systemPrompt` 服务无 scope `assemble()` 取 global 段（含 `harness:identity` / `harness:source` / `app:web-surface` 的原文），把 `sectionOptions: [{value, label, order, present, protected, preview}]` 塞进 `describeFields(skillNames, presetOptions, sectionOptions)`；服务不在 / 抛错 / 超时退回静态三段目录（`SECTION_CATALOG`，无原文预览）。客户端画成逐段清单（段名 + 原文预览 + 状态 + 「不过滤」复选框）。**`complete` 段绝不允许被过滤**：遮蔽 complete 段时 scoped 同名整条替换（`dsh-scope` 的 `src/store.ts` 里「同名牌名整条替换」那段逻辑）会把那条 section 连同 `complete` 标志一并丢掉，于是 `dsh-system-prompt` 在 `src/index.ts` 里（见其同名分支）早返回其余所有非空段（系统提示词变成「其余段拼起来」，**并非空串**——空串只在 complete 段自身 `text` 本为空时出现）；而 `assemble()` 输出不带 complete 标志、运行时无法判定，故只能静态登记（`COMPLETE_PROTECTED`，当前为空）并在页面显示「受保护·不可过滤」。

`kind: 'keybinding'`（`KINDS` 的第九种，当前唯一使用者是 `superPowerShortcut`）：值是一条**快捷键规范串**（如 `Ctrl+Alt+Shift+S`）。Grammar：`Modifier ('+' Modifier)* '+' Key`，Modifier ∈ `Ctrl/Alt/Shift/Meta`（按此顺序、不重复、至少一个），Key ∈ 单个 `A–Z` / 单个 `0–9` / `F1–F24` / 命名键（Enter、Escape、Space、Tab、Backspace、Delete、Insert、Home、End、PageUp、PageDown、ArrowUp/Down/Left/Right）。写半边（`validValue` → `normalizeKeybinding`）严格：不合法即 400（`refuseMessage` 提示形如 `Ctrl+Alt+Shift+S`）。读半边（`normalizeSettings`）走同一个 `validValue`，坏值记 dropped。客户端画专门的录音控件 `KeybindingControl`（点「重新绑定」进入录制、按新组合即捕获、Esc 取消；点「恢复默认」设回 `field.default`）。本 kind 的校验在 `schema.mjs` 是**第二份实现**（消费方 `adg-super-power` 的 `lib/hotkey.mjs` 是另一份、浏览器半边 `client.js` 的录制是第三份）—— 三份被 `test/settings.test.mjs` 的 superPowerShortcut 漂移用例钉成同一套接受/拒绝集；为什么是三份见 `subplugins/super-power/design.md` 的「快捷键」一节。

**已退役的注入键**：`skillInjectSkills`（旧单列表）与 `skillInjectSkillsSubagent`（旧技能子代理布尔）不在 `FIELDS`、不读、不参与三层合成。`normalizeSettings` 对它们静默跳过（见 I8），`fieldFor(key)` 返回 `undefined`；因此 POST 旧键仍按未知键 400、不写盘。下一次合法保存从归一后的 `stored` 合并，只落新键；不迁移旧自定义列表或旧默认 `thinking-framework`。`skillInjectText` / `skillInjectTextSubagent` 的既有值保留原义。

### 2.2 三层优先级

```text
stored（<DSH_PROFILE_DIR | DSH_HOME | ~/.dsh>/adg-settings.json，见 2.3）  >  configured（cordis.patch.yml 的 config 块）  >  default（内置）
```

`buildEffective()` 逐键取第一层有值的，并把**每一格的值来自哪一层**记成 `origin[key] ∈ 'stored' | 'configured' | 'default'`。页面把 `origin` 显示出来（「设置文件 / 插件配置 / 内置默认」），这样"我保存了怎么没变"和"我以为出厂是关的"这两种疑问都能当场自答。

`config:` 块是**页面写文件之前**的逐字段回退值，不是第二份真相：它只对**没被保存过的键**生效。

### 2.3 设置文件

- 落点：`<DSH_PROFILE_DIR> | <DSH_HOME> | <homedir()>/.dsh` + `/adg-settings.json`（`settingsFile()`）—— **优先 `DSH_PROFILE_DIR`**：宿主进程里它就是当前 profile 目录 ⇒ 真实落点是 `<profile>\adg-settings.json`，**不是**用户根那份。
- 形状：一个 JSON 对象，逐键存值（`{"notifyTitle":"…","notifySound":false}`）。**写进去的只有页面认识的键**。
- 写：`mkdirSync(recursive)` → 写 `${file}.tmp`（`mode 0o600`）→ `renameSync`（原子替换）。读不出来（不存在 / 不是 JSON / 不是对象）= 「还没保存过」，不是错误。
- 文件名、落点优先序、宽容信封与两个 coercer（`validBoolean` / `validText`）由 `lib/settings-file.mjs` 提供 —— 那是 `tools/vendored/settings-file.mjs` 的**逐字副本**（六个消费方各一份，`node tools/vendored.mjs --check` 用字节判等）。**改它要改作者版再 `--write`**；本模块只把 `STORE_NAME` / `settingsFile` 原样再导出（`index.js`），消费方各自的业务读取（读哪几个键、缺项回落什么）留在它们自己的 `lib/user-settings.mjs`。

### 2.4 路由与页面

- 宿主半边：`ctx.inject(['webServer'], …)` 注册 `{ kind: 'prefix', path: '/api/adg-settings', handler }`；只有 `/settings` 这条子路由。
- 浏览器半边：`window.__ModuleLoader__.load({ id: 'adg-settings', factory })`，只 `require('react')`；同一个 `AdgSettingsSection` 经 `AdgSettingsPage` 挂到三处注册：
  - `sidebar.panellist` 入口（`id: PANEL_ID`、`order: 20`、`label: () => t('nav')`、`locale: NS`，图标是内联 SVG 齿轮 —— 自动落进第三方 `dsh-sidebar-manager` 折出的「扩展」组、位于「工作区」之上）；
  - `main` 面板（`key: PANEL_ID`，`inject: () => ({ t })`）。点侧边栏入口 → `layout.selectPanel(PANEL_ID)` → 渲染该 main 面板；
  - `settings.section` 与 `settings.section.icon`（`id` 都复用 `PANEL_ID`、`order: 20`、`label: () => t('nav')`），DSH 在「更多 → 设置」里据此生成导航行并渲染同一个 `AdgSettingsPage`。
  `PANEL_ID = 'adg-settings'`，两处入口共用它，没有第二套页面。

### 2.5 消费方（`adg-notify` 与 `adg-skill-inject`）

```text
subplugins/notify/lib/user-settings.mjs:
  readUserDefaults()            # 宽容读设置文件（坏值丢、缺项回落出厂默认），绝不抛错
  resolveRequest(args, defaults) # 本次调用参数 > 设置页值；只写偏离默认的字段

subplugins/skill-inject/lib/user-settings.mjs:
  readUserDefaults()            # 同一个文件、同一种宽容读法，只读自己那五键（skillInjectEnabled / skillInjectSkillsShared / skillInjectSkillsMainOnly / skillInjectText / skillInjectTextSubagent）；旧两键根本不看
  readPresetWhitelist()         # 同一个文件，另读第六键 skillInjectPresets（缺键/读不出/非数组→出厂 ['adg-ptc']；全坏→空数组；合法→如实）
```

生产接线：`subplugins/notify/index.mjs` 的 `apply()` 里 `defaults: () => readUserDefaults()` —— 每次调用重读一次文件；`subplugins/skill-inject/index.mjs` 的 `sectionTextNow()` 在**每次组装系统提示词**时重读设置，并把设置与 `{subagent}` 交给纯函数 `resolveConfiguredSection`：总开关关则整段空；调度者收统一组（列表顺序）→ 仅调度者组（列表顺序，忽略统一组已出现的同名项）→ 非空自定义正文；子代理只收统一组，自定义正文仅在 `skillInjectTextSubagent === true` 时最后追加。空 section 渲染时被丢弃。**这是"保存后立即生效"的全部实现**：文件是契约，不是热重载通道。两个消费方都**不 import `adg-settings` 包**（I1）。

## 3. 不变量

- **I1 键名 / 默认值 / 界的真相只在 `lib/schema.mjs`。** 消费方按**文件契约**读，不许 `import` 本包（两者在 profile 里可能各装一半；import 解析不到会在挂载期炸掉整个插件）。守卫：`subplugins/settings/test/settings.test.mjs` 的漂移用例（通知三项 + 注入六项（白名单、总开关、两组 skillList、自定义正文、正文子代理布尔）+ 去除固定段等其它消费方各自的键集合、默认值与界逐项相等，其中白名单还核 `skillInjectPresets` 的键名与三层读法）；三处出厂值（`FIELDS` / `skill-inject` 的 `USER_DEFAULTS` 与 `factoryDefaults`/`readUserDefaults` / 设置插件 `cordis.patch.yml` 的 `config:`）由漂移用例钉住。
- **I2 每条 `default` 必须能过自己的 `validValue`。** 否则页面一开就是红的。守卫：「I2」用例。
- **I3 `kind` 只有九种（`boolean` / `string` / `integer` / `enum` / `skill` / `skillList` / `presetList` / `sectionList` / `keybinding`）；新增一种 kind = 改框架。** 要同时改三处：`validValue` / `refuseMessage` / 客户端的控件选择；**另外** `describeFields()` 必须把这一 kind 需要的界一并 JSON 出去（enum 的 `allowValues`、skill / skillList 的 `options` 与 `maxItems`/`maxLength`、presetList 的 `presetOptions` 与 `maxItems`/`maxLength`、sectionList 的 `sectionOptions` 与 `maxItems`/`maxLength`、keybinding 只需 `default`/`maxLength`〔自身无候选集〕），否则客户端只能自己定义界，撞上 I4。`presetOptions` 由宿主 `GET` 时现问 `lib/presets.mjs` 的 `listPresetOptions(ctx)`（agentPresets 服务），问不到给空数组；客户端不自己枚举 preset。`sectionOptions` 由宿主 `GET` 时用 `lib/sections.mjs` 的 `collectSectionOptions(ctx)` 向全局 `systemPrompt` 服务无 scope `assemble()` 现枚举（退化为静态三段目录）。守卫：「I1」用例断言 `KINDS` + 白名单候选用例断言 `options` 来自 `describeFields` 参数且是拷贝。
- **I4 `describeFields()` 只吐数据**（可 JSON 化），客户端不吃函数。守卫：「I3」用例。
- **I5 认不得的键与非法值一律 400，且都不落盘、都不动已保存的值。** 静默吞掉会让「设置怎么没生效」变成谜。守卫：两条 400 用例。
- **I6 POST 是逐键合并**（读旧文件 → 覆盖/加入本次键 → 写回），不是整份替换。守卫：「逐键合并」用例。
- **I7 写盘原子 + 0600 + 先建目录。** 守卫：写盘用例（`.tmp` 已改名；非 Windows 上断言 `mode & 0o777 === 0o600`）。
- **I8 读半边宽容、写半边严格。** 读：不存在 / 坏 JSON / 坏值 / 认不得的键都不抛错，坏值丢、认不得的键报进 `unknown`；**例外是 `RETIRED_KEYS`（旧注入单列表与旧技能子代理布尔）读规范化时静默跳过：不进 `settings` / `unknown` / `dropped`，不告警**。写（POST）：任何一条不合法就整次拒绝；已退役键不在登记表，POST 它们按未知键 400，下次只保存新键。守卫：退役两键单测、路由验收用例。
- **I9 同源栅栏不许放宽**：非回环 `Host`、`sec-fetch-site: cross-site`、外站 `Origin`/`Referer` 一律 403；`connection` 服务在场时以它的 `admit` 为准（401 原样透传）。守卫：两条栅栏用例。
- **I10 请求体上限 64KB**，超限 `destroy()` 掉并答 400。守卫：超限用例。
- **I11 路由只认 `/settings`**（其余 404）、**方法只认 `GET` / `POST` / `DELETE`**（其余 405）。守卫：「路由表」用例。
- **I12 `export const name` === `cordis.patch.yml` 的 `id` === 包名。** 行落全局层，重名注册会拖垮整个 profile。守卫：契约用例 + 仓库根 `node tools/check-preset.mjs`。
- **I13 客户端 DICT 覆盖登记表里的每一条 `labelKey` / `hintKey`（zh 与 en 各一份），enum 还覆盖每个取值的 `option.<键>.<值>`；`skill` / `skillList` 的选项来自宿主回报的 `field.options`，不进 DICT。** 守卫：文本级计数用例。
- **I14 内容设置生效不需要重启。** 保存后第二次 `GET` 就反映真相；`adg-notify` 的下一次调用、`adg-skill-inject` 的下一次系统提示词组装都读到新值。改总开关、统一组、仅调度者组、自定义正文或 `skillInjectTextSubagent`，下一次组装调度者 / 子代理各自看到的段落就按本文件 §2.1 的纯函数规则变化，不必重建会话（`skillInjectPresets` 属注册层，只影响新建会话）。

## 4. 接口

### 4.1 HTTP（同源；`content-type: application/json; charset=utf-8`、`cache-control: no-store`）

| 方法 | 路径 | 请求体 | 成功 | 失败 |
|---|---|---|---|---|
| `GET` | `/api/adg-settings/settings` | — | `200` + `describe()` | `403` 栅栏 / `401` connection |
| `POST` | 同上 | JSON 对象，键必须是登记表里的键 | `200` + `describe()` | `400` 空体 `no settings provided`；`400` 认不得的键 `unknown setting "x" (not in lib/schema.mjs)`；`400` 非法值 `{error: refuseMessage(field), field: key}`；`500` 写盘失败；`403`/`401` |
| `DELETE` | 同上 | — | `200` + `describe()`（回到 Config / 内置默认） | `500` 清不掉；`403`/`401` |

`describe()` 的形状：

```jsonc
{
  "ok": true,
  "value":  { "notifyTitle": "…", "notifySound": true, "notifyPersist": true }, // 三层合成后的生效值
  "origin": { "notifyTitle": "stored", "notifySound": "configured", "notifyPersist": "default" },
  "stored":     { },          // 文件里真正存着的键（已被校验过的那一份）
  "configured": { },          // 本行 Config（已被校验过的那一份）
  "defaults":   { },          // 内置默认
  "unknown":    [ ],          // 文件里有、登记表里没有且不是已退役注入键的键（只报告，不删）
  "dropped":    [ ],          // 文件里有、但值不合法而被丢掉的键
  "fields":     [ /* describeFields()：客户端渲染与校验的唯一来源 */ ],
  "file":       "<DSH_PROFILE_DIR | DSH_HOME | ~/.dsh>/adg-settings.json"   // 优先 DSH_PROFILE_DIR ⇒ 真实形状就是 <profile> 目录下这一份
}
```

### 4.2 模块导出

- `subplugins/settings/index.js`：`export const name = 'adg-settings'`、`export function apply(ctx, config = {})`、`export function settingsFile()`、`export const STORE_NAME`。**没有 `inject` 导出** —— `webServer` 是"问"来的（`ctx.inject(['webServer'], …)`），没有 HTTP 载体的 composition 只少一页设置，插件本身照常。
- `subplugins/settings/lib/schema.mjs`：`KINDS` / `KIND_ENTRIES` / `FIELDS` / `DEFAULTS` / `RETIRED_KEYS` / `fieldFor(key)` / `refuseMessage(field)` / `normalizeKeybinding(raw)` / `validValue(field, raw)` / `normalizeSettings(raw, logger?, where?)` → `{settings, unknown, dropped}` / `buildEffective({stored, configured, defaults})` → `{value, origin}` / `describeFields()`。
- `subplugins/settings/client.js`：`exports.apply` / `exports.inject = ['slots','locale']` / `exports.name`（ModuleLoader bundle 的三件套）。
- `subplugins/notify/lib/user-settings.mjs`（消费方）：`STORE_NAME` / `MAX_TITLE_LENGTH` / `AUTO_DISMISS_MS` / `USER_DEFAULTS` / `settingsFile()` / `readUserDefaults(file?)` / `resolveRequest(args?, defaults?)`。
- `subplugins/skill-inject/lib/user-settings.mjs`（第二个消费方）：`STORE_NAME` / `MAX_TEXT_LENGTH` / `MAX_SKILL_LENGTH` / `MAX_SKILLS` / `USER_DEFAULTS` / `factoryDefaults()` / `settingsFile()` / `readUserDefaults(file?)`，并由 `lib/section.mjs` 再导出纯内核常量与函数。它与 `adg-notify` 那份**故意各写一份**（同样的理由：不许 import 本包），两边同名常量靠 `subplugins/settings/test` 的漂移用例钉住。

## 5. 加一项配置的步骤

1. `subplugins/settings/lib/schema.mjs` 的 `FIELDS` 加一条登记（**先问用户**）。
2. （可选）`subplugins/settings/cordis.patch.yml` 的 `config:` 加上同名默认 —— 只影响"页面还没保存过"时的回退值，**不是**第二份真相。
3. `subplugins/settings/client.js` 的 DICT 加 `field.<key>.label` 与 `.hint` 的 **zh + en** 各一份（分组名要给 `group.<group>`）。
4. 消费方接线：读**文件**（照着 `subplugins/notify/lib/user-settings.mjs` 或 `subplugins/skill-inject/lib/user-settings.mjs` 的宽容读法），不要 import 本包。若这一项将来要在**别处**再开一个入口，那处也只能走同一个 `POST` / `GET`，不许自己存一份状态。
5. 跑 `cd subplugins/settings && node --test test`（会连带核漂移）与消费方模块的测试。

宿主与客户端的逻辑**一行都不用改** —— 这就是"框架"的含义。

## 6. 决策与理由（为什么这么设计）

- **为什么是登记表**：把"加一项配置"的成本从"改宿主 + 改客户端 + 改测试"降到"改一张表 + 两条文案"；`describeFields()` 让客户端不必知道有哪些键。
- **为什么显示 `origin`**：三层优先级的代价是"我改的为什么没生效"。把来源打在页面上，把排查变成看一眼。
- **为什么未知键 400 而不是忽略**：一个旧页面写回一个已经删掉的键，静默吞掉会让用户以为保存成功；400 让 STS/页面当场报错。
- **为什么消费方读文件而不是 import**：见 I1（profile 可能只装一半）。
- **为什么 `skillInjectText` 是「追加」而不是「替换」**：两组技能清单已经表达"注入哪些技能、给谁"，自定义正文回答的是另一个诉求——"在技能之外，我还想补一段自己的话"。所以正文**永远追加在所有技能正文之后**（空串＝不追加，仍是合法值 `allowEmpty`）；它与两组清单相互独立，即使两组清空也照常注入；要"整段都不注入"用总开关 `skillInjectEnabled`，三者语义不重叠。
- **为什么注入对象用两组清单、只给自定义正文保留一个子代理开关**：用户要能分别决定哪些技能共享、哪些只给调度者，并自行排序。现行出厂默认统一组为空，子代理默认不收任何技能；仅调度者组依次为 `agsi-elegance`、`agent-sediment`，调度者默认只从这一组收到两份准则。`skillInjectSkillsShared` 表达统一组，列入的技能调度者与全部子代理都收；`skillInjectSkillsMainOnly` 表达仅调度者组，列入的技能只给调度者、任何子代理都不收；同名由统一组优先。`skillInjectText` 是另一类来源（用户手写补充），继续用独立正文与 `skillInjectTextSubagent`（默认 `false`）控制是否也给子代理，不把它并入两块清单。旧单列表与旧技能布尔硬切、不迁移，避免旧默认 `thinking-framework` 或旧布尔被带回；旧自定义正文两键的值保留。组内卫生化与去重、子代理选择、生效时机都在 `adg-skill-inject` 的纯内核与设计文档，本模块只负责登记、校验、落盘与页面文案。
- **为什么 `notifyPersist` 用布尔而不是毫秒数**：用户要的是"常驻 / 不常驻"这一个决定；毫秒数属于技术细节。关掉常驻时用的是**改成常驻之前的原有默认值** `8000ms`（`AUTO_DISMISS_MS`），不引入新的旋钮。
- **为什么两处入口共用一页**：用户要先在左侧边栏「扩展」区找到它，也要能在「更多 → 设置」里找到它。`sidebar.panellist` entry 自动进第三方 `dsh-sidebar-manager` 的「扩展」组；`settings.section` entry 由 DSH 官方设置页按 `id` 收进导航行。两者 `id` 都复用 `PANEL_ID`，组件都复用 `AdgSettingsPage` —— 页面只有一份，改字段与文案不会两处漂移。点侧边栏入口经 `layout.selectPanel` 切到同名 `main` 面板（找不到同名 key 会抛错）。
- **为什么只有一条 `/settings` 子路由**：设置页只需要读/写/清三种动作，方法已经能表达，不需要更多路径。

## 7. 非功能红线

零第三方依赖（宿主半边只用 `node:fs` / `node:os` / `node:path`；浏览器半边只用 dsh 供给的 `react`）；不写死本机绝对路径；不弹通知、不起进程、不落日志噪音（只在保存/清除/丢弃非法值时各写一条 `logger`）；文案中英双语；单文件客户端 bundle，没有构建步骤。

## 8. 未观测

- **未观测**：真浏览器里的观感（开关命中区域、窄窗口换行、暗色主题对比度、侧边栏入口 `order: 20` 是否与别的插件撞车、main 面板在 `.mainPanel`（无内边距/无滚动）里的实际排版）；量法：重启 dsh → 看左侧边栏「扩展」区是否出现入口、点开排版是否正常 → `node -e` 列出各插件注册的 `order` 比对。
- **未观测**：`dsh.client` 里 `immediately: true` 与 `inject: []` 在 web 半边打包时的实际语义（本模块照 `dsh-insert-context` 的 `package.json` 同形声明）；量法：重启 dsh 后页面出现即证明载入路径可用，**不**证明这两个键的语义。
- **未观测**：`ctx.inject(['webServer'], …)` 在没有 HTTP 载体的 composition 里的降级行为（本模块只在有载体的 profile 上装）；量法：在没有 webServer 的宿主上装载，看它是否只缺一页设置而不报错。