---
title: skill-inject 模块测试指南
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-15
---

# testing-guide.md — skill-inject（`adg-skill-inject` 注入插件）

用例全表与未观测项。路由与红线见 [AGENTS.md](AGENTS.md)，设计见 [design.md](design.md)。

## 命令

```sh
cd subplugins/skill-inject && node --test test
# DSH 沙箱（workspace-write）里：node --test --test-isolation=none test
cd subplugins/settings && node --test test   # 消费方漂移的第一道防线
```

单元测试零依赖、只写 `mkdtemp` 临时目录，不读写真机设置或技能根（真实出厂文件那组只读仓库内文件并把 `DSH_HOME` 指到仓库根，结束恢复环境）。安装后的真实验收另走 M 系列；本轮仓库改动不包含执行安装。

## 用例总表

`U-*` = `test/section.test.mjs`（内核、读取与实时接线）；`S-*` = `test/user-settings.test.mjs`（设置文件宽容读取与硬切）；`M-*` = 安装后的真实挂载人工/会话内核验。

| ID | 断言内容（测试用例） | 对应不变量 / 契约 | 载体 |
|---|---|---|---|
| U1 | `stripFrontmatter` 剥头部块保留正文；无 frontmatter 原样；正文内 `---` 不误剥；CRLF 归一、多留的换行处理 | I4、R6 | [机检] |
| U2 | `sectionTextFor` 对真文件原样返回正文、`degraded:false`、不含 frontmatter；技能名不影响正文 | I2、I4 | [机检] |
| U3 | 缺文件 / 空正文 → 点名实际技能的 `fallbackText(skill)`、`degraded:true`；不同技能各点各的，缺省用兜底技能 | I3、R5 | [机检] |
| U4 | `listSkills` 只列含 `SKILL.md` 的子目录并升序；无目录为空 | I2 | [机检] |
| U5 | `shouldInjectFor`：白名单内调度者与子代理均放行；其他 preset、缺身份、非字符串、空串、非数组 / 空白名单均拒绝；白名单可换 | R1 注册层 | [机检] |
| U6 | `isPresetId` / `sanitizePresets` / `readPresetWhitelist`：合法第三方 id；非法项丢；保序去重截 50；缺键 / 坏文件 / 非数组回落出厂；全坏 / 空 → `[]` | R1、R7 | [机检] |
| U7 | `isSubagentHeader` 只认 `origin === 'subagent'`；调度头、缺 origin、`undefined` 都为假 | R1 内容层输入 | [机检] |
| U8 | 契约常量：`SECTION_NAME==='adg:skill-inject'`、`SECTION_ORDER===100`、统一组 `[]`、仅调度者组 `['agsi-elegance', 'agent-sediment']` 且两数组冻结、省略技能名时的低层兜底为仅调度者组首项 `agsi-elegance`（不参与注入选择）；preset 默认与界；`MAX_SKILL_LENGTH===100`、`MAX_SKILLS===50` | R7、design 数据模型 | [机检] |
| U9 | `skillPathFor` 按临时 `DSH_HOME` 拼路径，不写死本机根；省略技能名用兜底 | R9 | [机检] |
| U10 | `sanitizeSkills`：非数组→`[]`；非串 / 空串 / 大写 / 空白 / 斜杠 / .. / 超 100 → 逐项丢；正确隔 100 收、101 拒；保序去重；每组最多 50 | 卫生化与上限 | [机检] |
| U11 | `resolveSectionText`：按给定技能顺序输出，自定义正文永远最后；自定义独立于技能；空输入空串 | I2、I4 | [机检] |
| U12 | `resolveSectionText`：缺失技能降级而其余与正文照常；低层输入同样过滤非法、重复项且不读坏名 | I3、卫生化 | [机检] |
| U13 | `resolveConfiguredSection` 总开关非 `true`：调度者 / 子代理均整段空、不读文件；`undefined` 也空 | I3、总开关 | [机检] |
| U14 | 调度者严格顺序：统一组列表顺序 → 仅调度者组列表顺序 → 非空自定义正文；`skillInjectTextSubagent:false` 不影响调度者 | I2、R11 | [机检] |
| U15 | 子代理只取统一组、保持组内顺序；自定义正文仅 `skillInjectTextSubagent===true` 才最后追加；仅调度者组永不外泄（即使统一组为空且正文开关 true）；调度者不看该布尔 | R1、I2、I3 | [机检] |
| U16 | 跨组同名：统一组优先，仅调度者组重复项忽略；调度者每种正文恰一次、各段相对顺序正确；子代理只读统一组、不因重复多读 | R11、design 正文规则 | [机检] |
| U17 | 运行时纯内核仍按组卫生化；两组各 53 个不同合法名 → 调度者恰取各组前 50 共 100 个、顺序为统一组前 50 再接仅调度者组前 50；子代理仅统一组前 50 | 卫生化与上限 | [机检] |
| U18 | 不写设置文件的默认实时注入：`sectionTextNow()` = 仓库真实 `agsi-elegance` 正文 + 两换行 + `agent-sediment` 正文（两者都来自默认仅调度者组）；`{subagent:true}` 为 `''`；统一组常量为 `[]` | 出厂三处一致、I2、I6 | [机检] |
| U19 | 临时设置文件改新键下一次调用即换；子代理正文开关只改自定义正文；总开关关两者空；新键非数组回落新默认 | I6、R11 | [机检] |
| U21 | 接线：fake ctx 捕获 `agent/created` 与 `agent-preset/selected` 两个监听；不在白名单新建不注册；空白会话切进 adg-ptc 补挂一份（name/order/text 正确）；重复事件幂等不再注册；切出白名单调用 disposer；子代理头 text 走 `sectionTextNow({subagent:true})`；作用域拆除两个监听都摘 | I1、R1、`agent-preset-select` | [机检] |
| U20 | 只剩旧两键的临时设置（旧技能布尔 true）：调度者仍是新默认仅调度者组两项 + 既有自定义正文；子代理在正文开关关时为空、开时只收既有自定义正文，技能仍为空；旧列表 `thinking-framework` 与旧技能布尔不回流 | 旧设置硬切、I7 | [机检] |
| S1 | `USER_DEFAULTS` = `{skillInjectEnabled:true, skillInjectSkillsShared:[], skillInjectSkillsMainOnly:['agsi-elegance', 'agent-sediment'], skillInjectText:'', skillInjectTextSubagent:false}` 且对象与两数组冻结；`factoryDefaults()` 每次新数组可改不污染默认；`STORE_NAME`、`MAX_TEXT_LENGTH===20000`、`MAX_SKILL_LENGTH===100`、`MAX_SKILLS===50` | I7 | [机检] |
| S2 | `settingsFile()` 与宿主同口径（`DSH_PROFILE_DIR` 优先，其次 `DSH_HOME`） | I7 | [机检] |
| S3 | 文件不存在 / 坏 JSON / 数组 / `null` → 出厂默认、不抛错；改返回数组不影响下一次或冻结默认 | I7 | [机检] |
| S4 | 缺项 / 坏项只影响对应项（含字符串布尔）；自定义正文既有值含空白原样保留；超 20000 回落空串，正好 20000 收 | I7 | [机检] |
| S5 | 两组清单分别循环验证：合法非空 / 空数组如实、不串组；缺项与每种非数组回落该组新默认；非法 / 重复 / 超长 / 非串项逐项丢；正好 100 合法；超 `MAX_SKILLS` 截到前 50 | 卫生化与上限、I7 | [机检] |
| S6 | 含旧 `skillInjectSkills`（非空或空）与旧 `skillInjectSkillsSubagent:true` 文件只产出五个新键，两组缺省为新默认；两枚退役键从读取结果消失；同时给新键时按新键（空数组有效）；自定义正文两键既有值保留 | 旧设置硬切、I7 | [机检] |
| S7 | `skillInjectEnabled` / `skillInjectTextSubagent` 各自收 true / false 与字符串写法；坏值回落 true / false 各自默认 | I7、内容规则 | [机检] |
| M1 | 新 Adg 会话的调度者系统提示词先出现 `agsi-elegance` 正文，紧接 `agent-sediment` 正文（均为各文件去 frontmatter 的正文） | I2、I6、出厂默认 | [人] |
| M2 | 同一会话派出的子代理默认没有任何注入正文：**没有** `agsi-elegance`、**没有** `agent-sediment`、没有自定义正文；调度者仍依次有优雅准则与沉淀准则 | R1、出厂统一组为空、仅调度者组不外泄 | [人] |
| M3 | 新开其他 preset（standard / ptc / cordis）会话没有注入正文段 | R1 注册层 | [人] |
| M4 | 改安装后技能根里的 SKILL.md：重启 dsh 新建 Adg 会话，注入的是该文件新版；同一已注册 agent 下一次组装也按路径现读新版（不注入旧内容缓存） | I2 | [人] |
| M5 | 重启 dsh 后 resume 旧 Adg 会话，默认调度者注入仍在（同时验证冷恢复的未观测项） | I6、design 未观测 | [人] |
| M6 | 设置页改「注入正文」保存，同一会话下一轮调度者的自定义文本排在两组技能之后；清空后只剩两组技能 | I2、I6、自定义最后 | [人] |
| M7 | 设置页关「启用注入」保存，下一轮调度者与子代理都没有该段；再开启回来；输入框无旧「注入」chip | I6、I3、R11 | [人] |
| M8 | 无浏览器半边：仓库子插件无旧 chip 源码，`package.json` 无 `./client` / `dsh.client` | I7、R11 | [人/文件检查] |
| M9 | 统一组改顺序或换项，下一轮调度者与子代理同时按新顺序变；仅调度者组改顺序或换项，下一轮**只调度者**变，子代理完全不变 | R1、I6 | [人] |
| M10 | 两组都放同一技能：调度者该技能正文只出现一次，位置与统一组顺序一致；子代理仍只按统一组收一次；去掉仅调度者组重复项后结果不变 | R11、统一组优先 | [人] |
| M11 | 目标预设白名单改后新建会话按新名单生效、旧会话不补挂不摘；其他 preset 被拦截；设置页预设标签正确 | R1、I6 | [人] |
| M12 | 旧版设置文件（含旧两键与旧默认）启动：注入不出现 `thinking-framework` 旧默认，设置页显示新默认且保留既有自定义正文两键，不报 unknown；页面保存后磁盘文件只含新键（及同次保存的其它键） | 旧设置硬切 | [人] |
| M13 | 开 `skillInjectTextSubagent` 保存，下一轮子代理在统一组之后收到自定义正文、仍无仅调度者组；出厂统一组为空时默认只收到自定义正文，另配统一组后才排在共享技能之后；关闭即消失，不重启 | 自定义正文最后、子代理闸门、I6 | [人] |
| M14 | 在默认 preset（如 `ptc`）下新建空白会话（不注入），再用预设选择器切到 adg-ptc：下一轮调度者系统提示词出现注入段（出厂为 `agsi-elegance`、`agent-sediment`）；再切走则注入段消失 | I1、R1、`agent-preset-select` | [人] |

## 沙箱与清理

仓库工作区里跑：`cd subplugins/skill-inject && node --test --test-isolation=none test`。测试只写 `os.tmpdir()` 下的临时目录并在 `finally` 删除；真实仓库文件只读不写。没有安装、没有网络、不改用户设置。

## 漂移检测

- 插件名 ↔ insert 行 id：`index.mjs` 的 `export const name` 与 `cordis.patch.yml` 的 `- id:` 逐字一致（R8）+ `tools/check-preset.mjs`。
- 正文无内联副本：`index.mjs` 不出现任何技能正文；只转交 `resolveConfiguredSection(readUserDefaults(), options).text`。
- 设置六键键名 / 默认 / 界：`lib/section.mjs` 的出厂清单与上限、`lib/user-settings.mjs` 的 `USER_DEFAULTS` / 读法、`subplugins/settings/lib/schema.mjs` 的 `FIELDS` 与 `subplugins/settings/cordis.patch.yml` 的 `config:` 三处同值；settings 漂移用例断言内容层五键与登记项顺序 / 默认 / 上限逐项相等，白名单三层语义及两处 `listSkills()` 同口径。改任一侧都要跑 `cd subplugins/settings && node --test test`。
- UI 文案：settings 的 R12 双清单文案用例钉住中英文标签与提示语中的默认、对象、顺序、统一优先去重和正文最后；旧布尔标签必须不存在。
- 退役键：settings 的单测与路由验收钉住读取 / 规范化静默丢弃、不计 unknown/dropped、无告警、POST 拒收旧键、下一次保存只写新键；skill-inject 测试钉住旧值不回流。

## 覆盖边界（不许越界宣称）

单元测试证明纯函数、设置读取、`sectionTextNow` 的同步行为与接线（两个事件的假 ctx），不证明 cordis 已在真宿主上触发 `agent/created` / `agent-preset/selected` 或注册成功；这些归安装后的 M1–M14。M 系列是抽样验收，不证明每个会话。安装脚本包在位也不证明 section 注册，必须看真实新会话的系统提示词。本仓库改动的自动化验证不等同于已安装验证，用户安装后按 M12 特别复验旧设置硬切。
