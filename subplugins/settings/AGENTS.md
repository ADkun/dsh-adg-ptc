# AGENTS.md — settings（Adg 设置页框架）

本模块 = 一个 dsh 插件包 **`adg-settings`**：在左侧边栏「扩展」区与「更多 → 设置」各注册一个入口 **Adg 设置**（两处共用同一个页面；浏览器半边 `client.js`），并提供宿主半边的同源读写路由 **`/api/adg-settings/settings`** 与一个设置文件 **`<DSH_PROFILE_DIR|DSH_HOME|~/.dsh>/adg-settings.json`**（**优先 profile 目录**：本机宿主进程里 `DSH_PROFILE_DIR` 就是当前 profile 目录 ⇒ 真实落点是 `<profile>\adg-settings.json`，**不是**用户根那份）。它是**一套框架**：加一项配置 = 在 `lib/schema.mjs` 的 `FIELDS` 加一条登记 + 在 `client.js` 的 DICT 里加两条文案（`label` / `hint`），宿主与客户端的逻辑都不用改 —— **例外**是新增一种 `kind`：那属于改框架，宿主的校验与客户端的控件选择都要同步（见 [design.md](design.md) 的 I3）。现有**七个**写入 / 读取方（本页 + 六个消费方）、共**十五条**登记：通知三项（`notifyTitle` / `notifySound` / `notifyPersist`，由 `adg-notify` 消费）、技能注入六项（`skillInjectPresets` / `skillInjectEnabled` / `skillInjectSkillsShared` / `skillInjectSkillsMainOnly` / `skillInjectText` / `skillInjectTextSubagent`，由 `adg-skill-inject` 消费；**`skillInjectPresets` 是 `presetList` kind，值＝当前已装 preset 的 `config.id` 组成的有序数组，默认 `['adg-ptc']`，可空＝哪个预设都不注入**，候选由宿主实时问 `agentPresets` 服务，见 `lib/presets.mjs` 的 `listPresetOptions(ctx)`；`skillInjectSkillsShared` 与 `skillInjectSkillsMainOnly` 都是 `skillList` kind，各＝**有序技能目录名数组**、可空、每组 `maxLength:100` / `maxItems:50`，选项由当前 DSH 技能根实时枚举；统一组默认 `[]`，本组列出的技能同时注入调度者与全部子代理，出厂为空所以默认不给子代理任何技能；仅调度者组默认 `['agsi-elegance', 'agent-sediment']`，按此顺序只注入调度者，任何子代理都不收；总开关 `skillInjectEnabled` 默认 `true`。`skillInjectText` 永远追加在所有技能之后；`skillInjectTextSubagent` 只决定子代理是否也收该自定义正文（默认 `false`），子代理是否收到统一组技能只看统一组清单。旧 `skillInjectSkills` / `skillInjectSkillsSubagent` 已退役，不在登记表、不读、读取规范化时静默丢弃）、run_code 超时一项（`runCodeTimeoutSeconds`，**唯一一个 `integer` 项**，默认 300、范围 1–3600，由 `adg-tool-timeout-mgm` 消费；经用户明确授权入页，见 R1 的例外）与去除固定段预设一项（`harnessIdentityPresets`，`presetList` kind，默认 `['adg-ptc']`，由 `adg-harness-identity` 消费，与 `skillInjectPresets` 同形状同候选）、段过滤一项（`harnessIdentitySectionExempt`，`sectionList` kind，默认 `[]`＝全部过滤；值为「不过滤（豁免）」的段名数组，候选与原文预览由宿主 GET 时用全局 `systemPrompt` 服务无 scope `assemble()` 现枚举、退化为静态三段目录；`complete` 段受静态名单 `COMPLETE_PROTECTED` 保护、永不被过滤）、抹词开关一项（`harnessIdentityWordScrub`，`boolean` kind，默认 `true`＝开；开启后把保留提示词里的品牌指纹词换成中性说法、并删掉「当前实现路径 / Web GUI URL」两条值行，由 `adg-harness-identity` 消费；仓库主人 2026-12-15 要求新增）、快捷键一项（`superPowerShortcut`，`keybinding` kind，默认 `Ctrl+Alt+Shift+S`，由 `adg-super-power` 消费；用户 2026-12 要求给超能开关加强快捷键、并允许在设置页重新绑定 / 恢复默认，故入页）、delegate 子模型开关一项（`delegateModelSelection`，`boolean` kind，默认 `false`＝关，由 `adg-delegate` 消费；用户要求为 delegate 实现子模型选择、并加一个默认不开启的 Adg 开关）。设计与不变量见 [design.md](design.md) 的 I1..I14。

**为什么本模块有独立文档**（三样信号都在）：有独立于仓库根的命令（`node --test test`）；有模块特有红线（只放用户要的项、技术类键不许进页面、键名真相只在 `lib/schema.mjs`、消费方不许 import 本包、未知键与非法值必须拒且不落盘）；有跨模块路由（`install.ps1` / `install.sh` 部署它；`adg-notify` 按**文件契约**读它写的设置文件）。

五个名字**不同名也不同物**，别串：

| 名字 | 值 | 用在哪 |
|---|---|---|
| 包名 | `adg-settings` | profile 的 `dependencies` 与 `dsh.profile.bundles`、`subplugins/settings/cordis.patch.yml` 的 `name:` |
| 行 id（= 插件模块的 `export const name`） | `adg-settings` | `subplugins/settings/cordis.patch.yml` 的 `id:` |
| 路由前缀 | `/api/adg-settings` | 宿主半边 `index.js` 的 `ROUTE_PATH`（**未导出**，是 HTTP 契约，不是模块契约） |
| 设置页路由 | `/api/adg-settings/settings` | `client.js` 的 `ROUTE`；GET 读 / POST 写 / DELETE 恢复默认 |
| 设置文件 | `adg-settings.json` | `subplugins/settings/index.js`、`subplugins/notify/lib/user-settings.mjs`、`subplugins/skill-inject/lib/user-settings.mjs`、`subplugins/tool-timeout-mgm/lib/user-settings.mjs`、`subplugins/super-power/lib/user-settings.mjs` 与 `subplugins/delegate/lib/user-settings.mjs` 各有一份同名常量（文件契约，七份同名靠漂移用例钉住；七份 `lib/settings-file.mjs` 是 `tools/vendored/settings-file.mjs` 的逐字副本） |
| 侧边栏入口 id / main key / 设置页 section id | `adg-settings` | `client.js` 的 `PANEL_ID`：同时用作 `sidebar.panellist` 的 `id`、`main` 面板的 `key` 与 `settings.section` 的 `id`（两处入口渲染同一个 `AdgSettingsPage`）；两处 `order` 都是 20 |

## 命令

cwd 都是仓库的 `subplugins/settings/` 目录：

```sh
node --test test                        # 本模块全部用例：不碰真机 profile（全部走 mkdtemp），可安全跑
node --test --test-isolation=none test  # DSH 沙箱（workspace-write）里必须加这个 flag
```

零第三方依赖：宿主半边只用 Node 内建模块；浏览器半边只用 dsh 供给的 `react`（`window.__ModuleLoader__`）。没有构建步骤 —— `main` 直接指 `./index.js`，`exports` 另给 `./client` 与 `./lib/schema.mjs`。

## 红线

每条一行结论 + 就地理由 + 来源与载体（`[机检]` 给命令与期望判据，`[评]` 给评审判据）。**违反即返工。**

- **R1 设置页只放「用户需要拍板」的项；技术类键（`appId` / `scriptPath` / `powerShellPath` / 部署级 `timeoutMs` 之类）不许进 `FIELDS`、不许出现在设置页，也不许由页面写进设置文件。** 理由：这是用户定下的口径 ——「以现有的可配置项为准，不新增可配置项。如果要新增可配置项，先问我」（2026-10-07 的设置页任务）。技术类键属于机器/部署细节，改它们的正确位置是 `cordis.patch.yml` 的 `config:` 或 profile，不是给人点的开关。**已获用户明确授权的例外（都属"用户拍板项"而非技术键）**：`runCodeTimeoutSeconds`（run_code 默认超时秒数，默认 300、范围 1–3600）—— 用户 2026-10-08 明确要求「写一个 DSH 插件用于调整 run_code 的超时时间，在 Adg 设置中增加一个板块」，这是"一次运行最多跑多久"的策略选择，不是部署细节，故入页；`superPowerShortcut`（超能快捷键，默认 `Ctrl+Alt+Shift+S`）—— 用户 2026-12 要求「给 super-power 绑定快捷键、并在 Adg 设置里允许重新绑定 / 恢复默认」，这是用户对快捷操作的偏好，不是技术细节，故入页。载体：[机检] `subplugins/settings/test/settings.test.mjs` 的「I1」用例断言 `FIELDS` 的键集合就是那十五项（通知三项 + 注入六项 + run_code 超时一项 + 去除固定段三项（预设白名单 + 段豁免 + 抹词开关）+ 超能快捷键一项 + delegate 子模型开关一项；`skillInjectPresets` 与 `harnessIdentityPresets` 都是用户决定「对哪些预设生效」的 `presetList` 项，`skillInjectText` 是用户要写的正文、`skillInjectSkillsShared` / `skillInjectSkillsMainOnly` 是从可用技能里选的两组**有序技能名列表**（统一组给调度者与子代理、仅调度者组只给调度者）、`skillInjectTextSubagent` 是子代理自定义正文开关、`runCodeTimeoutSeconds`、`harnessIdentityWordScrub`、`superPowerShortcut` 与 `delegateModelSelection` 是用户授权的例外，都不是技术键）；[评] 读 `FIELDS` 与设置页截图。
- **R2 新增一条配置项必须先问用户再动手。** 理由：同上（用户的硬约束）。载体：[评] 读那次对话与 `FIELDS` 的 diff。
- **R3 键名 / 默认值 / 界的真相只在 `subplugins/settings/lib/schema.mjs`；消费方（`adg-notify` / `adg-skill-inject` / `adg-harness-identity` / `adg-tool-timeout-mgm` / `adg-super-power` / `adg-delegate`）只读**文件**、不许 import 本包。** 理由：它们是各自独立的插件包，profile 里可能只装其中一个 —— import 一个解析不到的包会在挂载期把整个插件炸掉；设置文件是模块之间**唯一**的契约。载体：[机检] `subplugins/settings/test/settings.test.mjs` 的多条「漂移」用例（各组消费方键集合与默认值（含两份 presetList 白名单、一项 keybinding 快捷键）、`maxLength` 与整数界、七份 `STORE_NAME` 同名、七份 `lib/settings-file.mjs` 与作者版逐字节相同）。
- **R4 浏览器半边不许自己定义界**：渲染与本地校验都用宿主 `GET` 回来的 `fields[]`。理由：第二份界就是漂移的源头（页面放行、宿主拒掉，就变成"保存了但没生效"）。载体：[评] 读 `client.js` 的 `checkField` / `displayValue`；[机检]「I3」用例断言 `describeFields()` 是可 JSON 化的纯数据（enum 的 `allowValues` 就是靠它一并 JSON 出去 —— 选项集也只有宿主这一个来源，页面不许自己定义）。
- **R5 写侧认不得的键与非法值一律 400，且不许落盘；读侧另有退役键的定向静默。** 理由：旧页面写回无效键不能假报成功，半份写入会让页面与文件各说各话；而退役的 `skillInjectSkills` / `skillInjectSkillsSubagent` 留在旧文件里是合法历史，读取规范化必须静默跳过（不进 settings / unknown / dropped、不告警），下次保存才自然清掉。载体：[机检] 两条 400 用例、退役键规范化与路由验收用例。
- **R6 POST 是逐键合并，不是整份替换。** 理由：页面只提交它这一版认识的键，整份替换会把文件里其它键（例如后续版本加的、或手写的）抹掉。载体：[机检]「POST 是逐键合并不是整份替换」用例。
- **R7 同源栅栏不许放宽**：非回环 Host / `sec-fetch-site: cross-site` / 外站 `Origin` / 外站 `Referer` 一律 403；`connection` 服务在场时**以它的判定为准**，不自己再判一次。理由：这条路由能把设置写进用户根，跨站请求伪造它等于让任意网页改本机通知行为。载体：[机检]「请求栅栏」与「connection 服务在场」两条用例。
- **R8 `export const name` 必须等于 `cordis.patch.yml` 那一行的 `id`。** 理由：patch 行落**全局层**，同一层重名注册会直接失败 —— 那会拖垮整个 profile 的插件加载，不是"多一个页面"。载体：[机检]「插件名与路由前缀是契约」用例；改完在仓库根跑 `node tools/check-preset.mjs`（exit 0）。
- **R9 写盘必须原子（临时文件 + rename）、权限 0600、目录不存在先建。** 理由：设置文件在用户根，半截 JSON 会让页面读成「没保存过」，而这份文件还有第二个读者（`adg-notify`）与第三个读者（`adg-skill-inject`）。载体：[机检] 写盘用例（`.tmp` 已改名；非 Windows 上断言 `mode & 0o777 === 0o600`）。
- **R10 不许写死本机绝对路径。** 理由：仓库红线；落点一律由 `settingsFile()` 从 `DSH_PROFILE_DIR` / `DSH_HOME` / `homedir()` 推出。载体：[评] 读 `index.js` / `client.js`；[机检] 仓库根的 `node tools/check-preset.mjs`。
- **R11 不许把设置文件当"运行期热重载"通道，也不许要求用户重启才能让设置生效。** 理由：`adg-notify` 每次调用重读一次文件、`adg-skill-inject` 每次组装系统提示词重读一次文件（这就是"保存后立即生效"的全部实现）；本插件写盘后下一次 GET 就反映真相。载体：[评] 读 `subplugins/notify/index.mjs` 的 `defaults: () => readUserDefaults()` 与 `subplugins/skill-inject/index.mjs` 的 `sectionTextNow()`。
- **R12 浏览器半边的 DICT 必须给每条 `labelKey` / `hintKey` 各一份 zh 与 en 文案。** 理由：登记表里写的是键名，页面按 `t(field.labelKey)` 取字；少一份就会出现"页面上显示 `field.x.label`"这种裸键。enum 还要给每个取值一份 `option.<键>.<值>` —— 少一份下拉里就是一串裸键。载体：[机检] 「客户端 DICT 覆盖了登记表里的每一条文案键」用例（对 `client.js` 做文本级计数，含 enum 的选项键）。
- **R13 侧边栏与「更多 → 设置」是同一页的两个入口：`settings.section` 的 `id` 必须复用 `PANEL_ID`，组件必须复用 `AdgSettingsPage`；不许复制第二套页面或另起一个 id。** 理由：用户要两处都能找到；两套实现会在字段与文案上漂移，换 id 会让设置页导航和侧边栏指向不同的页。载体：[机检] `test/settings.test.mjs` 的「R13: 设置页入口与侧边栏入口同 id、同一个页面组件」。

## 文档（真相与判据）

本模块三份文档：`subplugins/settings/AGENTS.md`（本文件，路由）→ [design.md](design.md)（设计：对象、不变量、接口）→ [testing-guide.md](testing-guide.md)（验证：用例总表、消费方契约、未观测项）。三份都进 git、改了就原地更新，不建「最新稿」；过程件住 `.gitignore` 排除的 `docs-work/`，交付前清空。**文件在哪、各文件讲什么由 `dk` 代码索引覆盖（`.dk/map.txt` 每个文件一张卡），本模块不再另抄清单**；给人看的说明在根 `README.md`。

## 生效方式

**与 `browser/` 口径不同，别承诺错**：本模块是 **dsh 插件**，装进 profile 之后**必须重启 dsh**（loader 按解析路径缓存 ES 模块），再刷新页面 / 新建对话看效果。判据分三层，缺一层就不算生效：

1. **包在不在**：`<DSH_HOME>/plugins/adg-settings/`（稳定副本）与 `<profile>/node_modules/adg-settings/package.json`（真目录）。
2. **被选没被选**：该 profile 的 `dependencies` 与 `dsh.profile.bundles` 里都有 `adg-settings` —— **装了 ≠ 被选中**。
3. **运行期注册没注册**：重启 dsh 之后，左侧边栏「扩展」区与「更多 → 设置」两处都出现「Adg 设置」入口，点开都能读能写 —— 只有这一步能证明宿主半边的路由与浏览器半边的 `sidebar.panellist` + `main` + `settings.section` 都注册上了。

部署由 `install.*` 的 2b 段（把 `subplugins/settings/` 拷到用户根的稳定副本）与 4c 段（逐 profile `dsh plugin add file:<稳定副本>` + 读回断言三格）完成；两份脚本都没有手写清单，文件集由 `tools/deploy-plan.mjs` 从本模块 `package.json` 推导，`install.sh` 同样覆盖。仓库源与稳定副本在不同盘，不可能硬链接 ⇒ 改了仓库里 `subplugins/settings/` 的源码**必须重跑一次 `install.*`**。

**未观测**：重启 dsh 后这一页在真浏览器里的观感（开关的命中区域、窄窗口下的换行、暗色主题的对比度、侧边栏入口 `order: 20` 是否与别的插件撞车、main 面板在无内边距/无滚动的 `.mainPanel` 里的排版）；量法：重启 dsh → 看左侧边栏「扩展」区与「更多 → 设置」是否都出现入口、点开排版是否正常 → 用 `node -e` 列出各插件注册的 `order` 比对。