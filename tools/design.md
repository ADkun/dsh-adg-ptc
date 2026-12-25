---
title: tools 模块设计
owner: Adg preset 维护者
status: current
last_reviewed: 2026-10-05
---

## 职责与边界

负责：对 `preset/agent.cordis.yml`（**仓库里的这一份就是唯一文本真相源**，没有"已安装的第二份文本"）做**零依赖的逐行静态扫描**，把"这些硬约束在文本上被破坏"的情形提前拦下来——行尾 / 末尾换行 / BOM、`delegation` 组里恰好一条委派行（形如 `    - id: agent`：4 空格缩进、`id` 以 `agent` 开头，不匹配的行会被解析器静默跳过）、该行字段齐全且 `toolName` 全局唯一、`allow`（若写）只写已注册工具名、不存在通用委派行、调度 persona 的「你手上的子代理」段提到的委派工具名与那条唯一的 `- id: agent` 委派行一一对应、`adg-delegate` 的 `BUILTIN_DENY` 覆盖六个入口（`agent` / `delegate` 缺 ⇒ ERROR；`workflow` / `ralph` / `ask_user_question` 缺 ⇒ WARN）、`ask_user` 必须留在可给名单里（`MUST_BE_AVAILABLE_TO_CHILDREN`：它出现在 `BUILTIN_DENY` 里 ⇒ ERROR —— 那是子代理唯一的提问通道，被禁就等于把它打回"单向喊一声 + 轮询"）、`notify_user` 出现在名单里 ⇒ WARN、承载三组体积旋钮的三行结构完好（含"万一某键被写回时"的合法性）、**别的 bundle 注册在全局层的上下文工具名没有被手写进委派行的 `allow:`**（射程就到这里：写在注释或别的键里它扫不到，靠 review）；并在 stdout 打印两行生效值摘要。

不负责（逐条，防越权）：

- **不是 YAML 解析器。** 证明不了整份文件能被 YAML 解析，更证明不了解析结果等于写的人以为的结构。它逐行扫文本：锚点 / 别名、flow 风格、制表符缩进、一行两个键，它都看不见。
- **不证明插件真的挂载。** 包能否解析、行是否被 `disabled` 或条件表达式关掉、服务是否发布了全局 realm——这三类只有真实挂载能证明：`agentPresets.resolve('adg-ptc')` 的 `.broken` 为空是判据。
- **不修改任何文件。** 只读目标，不写、不格式化、不修 BOM、不部署（复制到用户根是 `install.ps1` / `install.sh` 的事）。
- **不校验条件性注册的名字在当前这台机器上是否真的注册**（`bash` / `read_image` / `subagent_codex` / `subagent_claude_code`）：静态检查求值不了条件表达式，只给 WARN。
- **不保证生成物的运行期效果。** `gen-preset-bundle.mjs` 只保证形状（能被 YAML 解析成一行 `insert:`），dsh 会不会挂载它要装进 profile 后看真实挂载。

## 依赖关系

- 依赖：Node 内建 `node:fs`（`readFileSync` / `statSync`）、`node:url`（`fileURLToPath`）、`node:path`（`dirname` / `join` / `resolve`）。**零第三方依赖，不引入 YAML 库**——文件形状由本仓库自己固定，逐行扫描足够。
- 依赖的事实来源（改这几处时必须重新核对本模块的常量）：

  - 三个插件包的**出厂默认值**：见 `tools/check-preset.mjs` 的 `FACTORY_DEFAULTS`（**唯一真相源**，本文件不复述具体数字——换插件版本时会漂移，脚本只把它当对照）；
  - **构建期味道组的组表**：见 `tools/flavors.mjs` 的 `INJECTION_GROUPS` / `GROUP_ORDER`（**唯一真相源**——旗标、包名、是否关自动压缩、味道键与目录名的拼法、探测判据全在那里；`check-preset.mjs` / `gen-preset-bundle.mjs` / `check-bundle-flavor.mjs` / `has-bundle.mjs` / `resolve-flavor.mjs` 一律 `import` 它，本文件不复述里面的字符串）。**工具名不在它这里**：运行期要补哪些名字只写在 `subplugins/delegate/lib/context-tools.mjs` 的目录表；组表只额外交代 `notInjected`（目录表刻意不收、同样不许手写进源文件的那几个）。
- 被依赖：`install.ps1` / `install.sh`（把仓库源文件生成成 bundle 并选落点）、`preset/AGENTS.md`（把 `check-preset.mjs` 当门禁引用）。
- 跨模块改动路由：
  - 改 composition 的 tool 行 → **必须同步 `tools/check-preset.mjs` 的 `KNOWN_TOOLS`**，改完读 `preset/design.md`；
  - 改三个旋钮插件的版本或包名 → 同步 `FACTORY_DEFAULTS` 与 `EXPECTED_ROWS` 的 `name` / `allowedKeys`，再重跑 `node tools/check-preset.mjs`。`@deepseek-ai/*` 的包名会随 dsh 升级**改名**（引擎行那次改名就让整份 preset 被判 `broken`），所以这一步是每次 dsh 升级后都要重核的。

## 核心数据模型

### Finding（不可变值对象）

一条 `ERROR` 或 `WARN`，创建后内容冻结；报告阶段按类别批量打印，不做二次改写。

- 属性：类别（`ERROR` / `WARN`）、文本（含出错行号与 `id`，便于直接跳到 composition 那一行）、所属不变量（下面是能被追溯到的那一条，供用例表对齐）。
- 不变量：
  - **I1**：**ERROR 的含义只有一个——这次委派必然抛错**（例如 `allow` 里写了未注册的工具名，`restrict()` 会抛 `names unknown global tool ...`）。策略性越界（`agent` / `delegate`）与条件性注册（`bash` / `read_image` / `subagent_codex` / `subagent_claude_code`）**禁止**判成 ERROR，只能 WARN。`workflow` / `ralph` 不在 composition 的注册面里，落在"未注册名 ⇒ ERROR"那一侧（`restrict()` 确实会抛）。
  - **I2**：**禁止**把"取值等于某个数"写成判错。本 preset 一律用插件出厂默认值，`FACTORY_DEFAULTS` 只在报告里当对照，不参与任何 `fail()` 分支。

### KnobRow（不可变值对象）

承载体积旋钮的三行：`compaction-basic` / `tool-result-pruner` / `tool-web`。三行各有期望包名，由 `EXPECTED_ROWS` 声明。

**这是只读投影，不是受控操作对象**：脚本没有任何"批准"接口、不封装任何特权操作；三个结构守卫（行存在 / 包名正确 / 未被 `disabled` 且 id 不重复）是**检查器的前置条件**，不是对象上的门。

- 属性：行号、`id`、`name`、`disabled`、`config:` 下的键值路径（`paths` / `pathLines` / `rootScalars`）。
- 无状态机（值对象一律写不变量）。**禁止**把"解析完成 / 已校验"读成对象的状态：一轮检查的信息由 `Finding[]` 与 `ExitStatus` 承载，对象本身始终是同一份原文快照。
- 唯一的读取入口是 `readRowBlock()`。**禁止绕过它直接读原文**，也**禁止"命中多行时取第一条了事"**——重复 id 必须报错，因为"哪一行生效"不可判定。
- 不变量：
  - **I3**：三行必须存在、`name:` 必须是期望包名、不得 `disabled: true`、同一 `id` 不得重复。
  - **I4**：万一某个旋钮键被写回，它必须**直挂**在 `config:` 下；嵌得更深、或提到与 `name:` 同级，都必须在报错里点名。
  - **I5**：被写回的取值必须落在插件会接受的范围内——两个 ratio ∈ (0, 1] 且 `retainRatio < thresholdRatio`；pruner 三个键为正整数且 `headChars + 标记(39) + tailChars ≤ thresholdChars`；`fetchMaxOutputChars ≤ 200000`，且 `> 60000` 另给 WARN。
  - **I6**：`config:` 里出现插件不认识的键必须报错并点名（插件校验键集时会抛 unknown key，整行挂载失败）。
  - **I7**：pruner 的算式**必须**带上那个固定长度的标记（`PRUNER_MARKER_CHARS = 39`，标记文本是 `"[... tool result middle pruned ...]"`）：标记占掉的字符同样吃 `thresholdChars`，只看 `head + tail` 会把越界判成合法，而运行期确实会越界。

### ExitStatus（不可变值对象）

脚本的退出码，取值集合固定为 `{0, 1, 2}`。

- 属性：`0` 通过（允许有 WARN）、`1` 有 ERROR、`2` 目标不存在或不是普通文件。
- 无状态机：退出码是**进程的返回契约**（`readTarget()` 的返回 / 退出分支与报告末尾的 `process.exit`），不是对象的生命周期。三码的判定规则写成不变量，不写成迁移。
- 两条必须说清的语义：`unreadable` 判定必须先 `statSync().isFile()`（目录在 Windows 上会被 `readFileSync` 读到垃圾字节，而不是报错）；`passed` 不是"运行期会生效"，`failed` 不是"挂载会失败"。
- 不变量：
  - **I8**：**禁止**把 WARN 当成失败：有 WARN 而 ERROR 为 0 时，退出码必须为 `0`（否则 CI 会把"通过"判成失败）。
  - **I9**：**禁止**把 `exit 0` 解读为"运行期一定按这个口径生效"；它只承诺"这些硬约束在文本上没被破坏"。

### InjectionGroup（`tools/flavors.mjs` 的冻结组表）

`tools/` 里除校验器与生成器外还有一份**组表**：`tools/flavors.mjs`。它回答四个问题，每题只有这一处答案。

1. **有哪些注入组**：`INJECTION_GROUPS`，顺序由 `GROUP_ORDER = ['billion-context', 'save-token', 'compaction-weave']` 固定（它决定味道键里记号的次序）。一组 = 一个旗标（`--with-billion-context` / `--with-save-token` / `--with-compaction-weave`）+ 一个插件包名（取自目录表）+ 故意不给子代理、目录表刻意不收的名字（`notInjected`）+ 是否顺手关掉 preset realm 里 `compaction-basic` 的 `auto`（只有 bili 要求关；weave 自己就是替换后的压缩引擎，不关）。
2. **味道是"组的集合"，不是枚举**：`plain` = 空集；其余键按 `GROUP_ORDER` 把各组的 `flavorToken` 用 `+` 连起来（三组 = 八种：`plain` / `bili` / `save-token` / `weave` / `bili+save-token` / `bili+weave` / `save-token+weave` / `bili+save-token+weave`）。`flavorKeys()` / `parseFlavorKey()` 都按组表算，`resolve-flavor.mjs --list` 把它们逐行打印给安装脚本用。**把味道写成枚举是这类机制最容易犯的错**：加第三个组时手写的枚举会漏掉半数组合，而组表推导一次就对。
3. **稳定目录名是推导结果**：`dirNameFor(key)` —— 空集是 `DIR_PREFIX`（`dsh-adg-ptc`），否则 `dsh-adg-ptc-` + 各 token 以 `-` 连接（味道键里的 `+` 换成 `-`）。**文档与脚本都不许写死这串名字**；安装脚本用 `resolve-flavor.mjs` 的输出拿目录名。
4. **怎么判断一个 profile"装着某个组"**：`probeBundle(profilesDir, profile, packageName)` = ① 包名在该 profile 的 `dsh.profile.bundles` 里（**声明选中**）；**且** ② 该 profile 的 `node_modules/<包名>/` 下真的有这个包自己的补丁文件。两条都要，因为它们各自会失效：
   - 只看 ①：清单里写了名字、`node_modules` 里却没有实体（依赖没装成、链接断了）——这两个判据现在只决定味道（挑哪一份生成物、要不要关 `auto`），工具名另有运行期真相，所以后果是**挑错味道目录**；
   - 只看 ②：包被别的东西当传递依赖带进来，而 profile 并没有**选中**这个 bundle——dsh 根本不读它的 patch 层，插件其实没挂载，味道就会挑错；
   - 补丁文件名**从包自己的 `package.json` 的 `dsh.bundle.patch` 字段读**（billion-context 是 `./dsh.bundle.patch.yml`、`dsh-plugin-save-token` 与 `dsh-compaction-weave` 都是 `./cordis.patch.yml`），读不到才退回历史名 `dsh.bundle.patch.yml`。写死历史名的后果不是报错而是**静默漏判**：新插件换文件名时判据恒为假、味道恒落 plain，而没有任何一处会说出来。
5. **谁做映射、谁做判定**：`resolve-flavor.mjs` **只做"键 → 目录 → 旗标"的映射**，不探测、不做 auto/on/off 决策。这样它能在没有 profile 的机器上被调用、也能被直接喂输入测试；探测（`has-bundle.mjs`）与覆盖策略（安装脚本）各自独立，任一环换实现都不影响另外两环。

**加一个新的注入组**（例如某个新插件往全局层注册 `foo`）：改两处 —— ① `subplugins/delegate/lib/context-tools.mjs` 的目录表加一条（`key` / `package` / `tools`），工具名的唯一源；② `tools/flavors.mjs` 的 `INJECTION_GROUPS` 加一项（旗标 / 包名 / `flavorToken` 等），再在 `GROUP_ORDER` 里插上它的位置。之后自动获得：新的味道键与稳定目录名、`gen-preset-bundle.mjs` 的新旗标、`check-preset.mjs` 的"手写即 ERROR"拦截（名单与包名都从上面两处取，校验器不另抄）、`check-bundle-flavor.mjs` 的逐组断言、`has-bundle.mjs --package=<新包>` 与 `resolve-flavor.mjs --<新组>`。**禁止**在校验器、生成器、检查器或文档里另抄一份名字清单——那正是这套机制要消灭的漂移源。

## 对外接口

全部是脚本式 CLI，模块内导出面只有 `tools/flavors.mjs` 的纯函数（`flavorKeyOf` / `parseFlavorKey` / `flavorKeys` / `autoCompactionOffFor` / `dirNameFor` / `probeBundle` / `probeGroups`）与 `INJECTION_GROUPS` / `GROUP_ORDER` / `PLAIN_FLAVOR`；其余脚本的常量（`KNOWN_TOOLS` / `CONDITIONAL_TOOLS` / `SCHEDULER_ONLY` / `FACTORY_DEFAULTS` / `EXPECTED_ROWS` / `PRUNER_MARKER_CHARS`）都**不 export**，要读它们只能读源码。调用方（技能、安装脚本、CI）一律只按"退出码 + stdout 摘要行"消费。

| 命令 | 参数 | 退出码 |
|---|---|---|
| `node tools/check-preset.mjs` | 可选 `[<path-to-agent.cordis.yml>]`，省略时校验仓库里的 `preset/agent.cordis.yml` | `0` 通过（允许 WARN）/ `1` 有 ERROR / `2` 目标不存在或不是普通文件；报告走 stdout，读不到目标的原因走 stderr |
| `node tools/gen-preset-bundle.mjs` | `[--with-billion-context] [--with-save-token] [--with-compaction-weave] [<outDir>]`（旗标可叠加；不传位置参数时是 `bundle/adg-ptc/`） | `0` 成功 / `1` 输入缺失、形状不符或不认识的旗标（错误在 stderr） |
| `node tools/check-bundle-flavor.mjs` | `<cordis.patch.yml> <味道键>`（全部合法键见 `resolve-flavor.mjs --list`） | `0` 断言成立 / `1` 有 ERROR / `2` 参数、味道键或文件不对 |
| `node tools/has-bundle.mjs` | `<profilesDir> <profile> [...] [--package=<包名>]`（缺省包名 `billion-context`） | `0` 正常输出 / `2` 缺参数或包名为空；**不因 profile 没挂那个包而失败** |
| `node tools/resolve-flavor.mjs` | `[--billion-context] [--save-token] [--compaction-weave]`（含义是"这个 profile **装着**该组"，不是 gen 的旗标）；`--list` 枚举全部味道 | `0` 成功 / `2` 不认识的旗标、位置参数，或 `--list` 与别的参数混用 |
| `node tools/check-subplugin-deploy.mjs` | 无参数（读仓库里的 `install.ps1` / `install.sh`） | `0` 通过 / `1` 有 ERROR / `2` 读不到安装脚本 |
| `node tools/deploy-plan.mjs` | `--list` / `<包名或源目录>` / `--verify` | `0` 计划完整 / `1` 有 ERROR / `2` 用法错或读不到 `subplugins/` |
| `node tools/check-section-order.mjs` | 无参数 | `0` 通过 / `1` 有 ERROR / `2` 读不到受检文件 |
| `node tools/check-overlay-layers.mjs` | 无参数 | `0` 通过（跨包同号给 WARN）/ `1` 有 ERROR / `2` 读不到 `subplugins/` 或受检文件 |
| `node tools/vendored.mjs` | `--list` / `--check` / `--write` | `0` 通过（`--list` 恒 `0`）/ `1` 有 ERROR / `2` 用法错或读不到作者版 |
| `node tools/check-dsh-compat.mjs` | 可选 `--install <安装树>`（npm 前缀 / `@deepseek-ai` 目录 / dsh 包目录）；也可用 `DSH_ANCHOR` 或 PATH 上的 `dsh` 垫片定位 | `0` 通过 / `1` 有不兼容（`engines.dsh` 不一致或不接受这棵安装树的版本、被引用的 `@deepseek-ai/*` 包缺失）/ `2` 找不到或读不了安装树 |

`check-preset.mjs` 的 stdout 里两行是生效值摘要：`体积旋钮（生效值）` 与 `裁剪后实际吐出（按生效配置算）`。`check-bundle-flavor.mjs` 的 stdout 固定两行：`context-tools[absent|LEAK N]` 与 `compaction-basic[auto=未写|false]`。正常通过时第一行恒是 `context-tools[absent]`；残留旧说明时变成 `context-tools[LEAK N]` 并配一条 ERROR。**它钉的是那一句说明本身**（`**本会话的上下文工具` 是唯一 marker）：那句会点名工具、还会让模型自己照抄进 `tools`，所以整段退场、出现即错。不做逐名扫描是刻意的 —— `fold` / `delay` / `budget` 是通用英文词，扫产物会把注释一起误伤（现成的证据：plain 产物里就有一句 `keys every fold by Session`，那是动词，来自 `preset/agent.cordis.yml` 关于 `tokenMeter` 的英文注释）；"名字有没有被写进源 `allow`"由 `check-preset.mjs` 那一侧拦。

## 味道目录与运行期上下文工具

`gen-preset-bundle.mjs` 从 `preset/preset.yml`（顶层标量）+ `preset/agent.cordis.yml`（原样缩进进 `config.plugins`）+ `preset/bundle.package.json`（原样拷贝）生成 `<outDir>/{cordis.patch.yml,package.json}`。**上下文工具名一个都不进生成物、也不进系统提示词**：名单的唯一源是 `subplugins/delegate/lib/context-tools.mjs` 的 `CONTEXT_TOOL_GROUPS`，由 `delegate` 在派发那一刻按本进程实际注册的名字补进那次委派（见 [`subplugins/delegate/design.md`](../subplugins/delegate/design.md) 的 I19）。构建期只剩味道目录与 bili 的 `compaction-basic.auto=false` 两件事；各份 `package.json` 逐字节相同、包名都是 `dsh-adg-ptc`（所以 `dsh.profile.bundles` 那一行各味道通用），不同的只有 `cordis.patch.yml`。

| 组键 | 映射表包名 | `delegate` 补入的工具名 | `compaction-basic` 的 `config.auto` | 味道记号 |
|---|---|---|---|---|
| billion-context | `billion-context` | `compress` / `decompress` / `search_context` / `acp_status` | `false`（仅 bili 味道） | `bili` |
| save-token | `dsh-plugin-save-token` | `save_token_expand` | 不写 | `save-token` |
| compaction-weave | `dsh-compaction-weave` | `context_compact` / `history_list` / `history_search` / `history_read` | 不写 | `weave` |

**`dsh-adg-compact` 是纯运行期组，不进构建期味道表**：它在自己的 `cordis.patch.yml` 里就把 `compaction-basic.auto` 设为 `false` 并 `disabled` 掉 `tool-result-pruner`，所以 adg-ptc 不为它生成味道目录（`INJECTION_GROUPS` / `GROUP_ORDER` 仍是三组）；它的五个工具名 `fold` / `unfold` / `recall` / `budget` / `delay` 由 `delegate` 按本进程实际注册的名字补入。

`--with-billion-context` / `--with-save-token` / `--with-compaction-weave` 旗标与对应味道目录名保留兼容：它们决定生成哪一种味道目录、以及 bili 味道是否写 `auto:false`，**与工具名无关**。**味道键**按 `GROUP_ORDER` 把命中的记号用 `+` 连起来（空集 = `plain`），**稳定目录名** = `dsh-adg-ptc` 加这些记号（`+` 换成 `-`）；两者都是推导结果，别手抄：`node tools/resolve-flavor.mjs --list` 逐行给出"味道键 / 稳定目录名 / gen 旗标"。

`billion-context` 的 `acp_cache` 在 `notInjected` 里：它是纯缓存经济性诊断（调度者可以用 `conversation_id` 代读），每多挂一个都白付一份 schema 的 prefix；它出现在**源文件**里就算违规：它根本不该进任何工具面（生成物里本来就一个工具名都没有）。

为什么必须一枚味道一份：**工具名那一侧已经不需要它** —— 装了就由 `delegate` 在派发时自动补入、没装就静默不出现，两头的错（给一个不存在的名字 / 子代理被插件的通知催着调工具却没有工具可调）都在派发那一刻消掉了。**剩下的唯一理由是 `config.auto` 只能二选一**：含 bili 的味道要为它关掉 preset realm 的自动压缩，不含它的味道绝不能关（那里它是唯一的压缩手段）。所以"多一个组 = 多一个稳定目录"这条结论没变，但它现在只由 `auto` 这一个键撑着。

`auto: false` 只在 `billion-context` 组激活时注入：它的语义是「关掉自动压缩与溢出恢复，手动 `/compact` 仍可用」，**不是**整行 `disabled`。没挂 bili 的 profile 里，dsh 自带的自动压缩是**唯一**的压缩手段，写死 `false` 等于让那些 profile 的上下文无限增长——所以这个键同样禁止手写进源文件。save-token 的入历史改写与内置 `tool-result-pruner` 动的是**同一格**（工具结果进历史的那一刻），但那一行归**插件出厂默认值**管，preset 不去关它；要不要把 pruner 行 `disabled` 是**宿主 profile 自己**的决定，生成物不管这件事。

**生成物本身不参与部署**：`node tools/gen-preset-bundle.mjs` 只在 `<outDir>` 下写出 `cordis.patch.yml` + `package.json`；部署与挂载走的是另一条链 —— `install.*` 把产物拷到 `$DSH_HOME/bundles/<稳定目录名>`，在 profile 的 `node_modules/dsh-adg-ptc` 处 `link:` 到那一份，再把包名写进该 profile `package.json` 的 `dsh.profile.bundles`。dsh **不读** `bundle/`，也不读 `$DSH_HOME/bundles/` 这份目录本身；它们是承载与落点。手改产物不会改变挂载结果（下次安装被覆盖），只会让"为什么没用"看起来像别的原因。

**未观测**：`billion-context` 那份官方补丁打在哪一层、能不能命中 preset realm 里那份 `compaction-basic` 实例；量法：装 bili 的 profile 里读它自己的补丁文件，与产物里 preset `compaction` 组那份逐字对照，再把两边都生效时的行为差异记下来。

**未观测**：全部味道的产物在真实挂载（重启 dsh + 新会话）里是否各自正确；量法：装一份 → 重启 dsh → 新会话里用一次 `delegate` 派一个子代理（只点名任务能力，上下文工具应当自动补进来），让它报自己的工具目录里看得见该味道该有的名字（`plain` 应看不见 `compress` / `context_compact`，`bili+save-token` 应看得见那 5 个，`bili+save-token+weave` 应看得见全部 9 个）。

## 部署计划与部署一致性（`deploy-plan.mjs` + `check-subplugin-deploy.mjs`）

模块的运行期文件此前在**三处**各写一遍：模块自己的 `package.json` 的 `files`、`install.ps1` 的 `$<key>Files`、`install.sh` 的 `for <key>_rel in …`。三处任一处漏一个被 import 的文件，那个模块装进 profile 后启动即 `ERR_MODULE_NOT_FOUND`，且**不报装配错误、只报插件不激活**（真实故障：`install.ps1` 的 `$tbFiles` 漏 `lib\outline.mjs`）。**现在只剩一处**：`deploy-plan.mjs` 从模块自己的声明算出「装它要带哪些文件」，两份安装脚本都只消费它。

`deploy-plan.mjs` 的推导是四路并集（全部来自模块自己的声明，不来自任何脚本）：① `package.json` 的 `files`（目录项递归展开，`*` 只支持最后一段）；② 入口声明 `main` / `bin` / `exports` / `dsh.bundle.patch`（`exports` 与 `dsh.client` 可以是字符串、数组或对象，递归取值）；③ 上述文件里的**相对 import** 闭包（`from` / `import()` / 副作用 `import`；裸 import 一律不跟——那些由 dsh 自己的解析拦截层满足，跟进去只会把 `node_modules` 拖进来）；④ `package.json` 自身（稳定副本要能被 `dsh plugin add file:…` 当包解析）加 `dsh.deploy.extra`（刻意不进 npm `files`、但安装时要带走，例如 `notify` 的 `cli.mjs`）。CLI 三个入口：`--list`（每行 `<包名>\t<源目录>\t<文件…>`）、`<包名|源目录>`（一行一个文件）、`--verify`（文件都在、闭包没漏、包名唯一）。

`check-subplugin-deploy.mjs` 只判四件（每条一个 ERROR）：

1. 计划自身完整（函数入口是 `planAll()` + `verify()`，与 `--verify` 同一套判据）；
2. `install.ps1` 与 `install.sh` 都调用 `tools/deploy-plan.mjs`；
3. 两份脚本里**没有第二份手写清单** —— ps1 的 `$<键>Files = @(` 与 sh 的 `for <键>_rel in` 各是一条判据（写成其中任何一种即 ERROR）；
4. 两份脚本的**旧技能清理表逐项相同** —— ps1 的 `$staleName` 与 sh 的 `stale_name` 各解析出一份名单，缺表或两边不等即 ERROR（技能是「先删后拷」，仓库删掉的技能只有写进这张表才会从 `$DSH_HOME/skills` 清掉；2026-12-25 retro 并进 reflect 时两边就漂过一次）。

判据的重心是「谁说了算」，不是「清单写全了没」：手写清单这一侧已经不存在了，剩下要判的只有**有没有人把它偷偷写回来**。**不负责**：证明拷贝动作真的成功（权限、盘满；`install.ps1` / `install.sh` 装完自己会按计划复查稳定副本）、证明装进 profile 后运行期效果（那是真实重启验收）。**边界**：推导只跟 ESM 静态 `import` / `from` / `import()`，`require('./x.cjs')` 与 `fs.readFileSync(new URL(...))` 这类字符串路径加载不在闭包里（当前全仓库 ESM、无此写法）；`walk()` 跳过 `node_modules` 与 `test`。

**未观测**：`install.sh` 在 Linux/macOS 上的行为（Windows 上实际在跑的是 `install.ps1`；`install.sh` 只在 git-bash 里端到端跑过）；量法：在 Linux 上跑一次 `install.sh`，看 2b 段拷出的文件是否恰好等于 `node tools/deploy-plan.mjs --list`，4c 段的读回断言三格是否齐。

## 段次序契约（`check-section-order.mjs`）

正文里的「谁插在哪」是**跨包**关系：`skill-inject` 的 `SECTION_ORDER = 100`、`tool-parallel` 的 `order: 810` 落在平台工具段 800 之后；`harness-identity` 的三段 shadow 用平台的 `-1000` / `10000` / `10100`，并在 `settings/lib/sections.mjs` 的 `SECTION_CATALOG` 里镜像了一份。**`super-power` 已不占 section** —— 它改由 `agent/pre-step` 追加一条 user 消息（`source.kind='super-power'`），旧 99 / 101 已撤，不要加回。**改号不报错，只会让正文顺序悄悄变掉** —— 顺序错了不产生任何日志。

脚本钉四件事：① 可见区间的号仍等于契约值，且 100 < 810、两两不重复、非负；② shadow 段号等于契约、落在可见区间之外，并与 settings 的镜像逐项相等；③ `subplugins` 下每处 `.section(` 都在 `WRITERS` 表里登记过（登记数变了也报），扫的时候跳过整行注释与 `ctx.effect` 标签字符串里的 `.section()`；④ `delegate` 的 persona 次序走 `getSectionOrder('DEPLOYMENT_PERSONA_PREFIX')`，不许写成字面数字 —— 写死就等于把平台次序复制一份。

载体是**文本扫描**而不是 import：`tools/` 全树零第三方依赖，而各 `index.mjs` 会 import `@deepseek-ai/*`，那是装进 profile 之后才存在的东西。

## 覆盖层层号契约（`check-overlay-layers.mjs`）

十九个第一方子插件把各自的 `<style>` 注入**同一个** `document`，`z-index` 因此是跨包共用的命名空间。四带（语义定先后，不是区间凑出来的）：`30` 页内装饰（`super-power` 的 ring 30 / band 31 / hint 32，`maximize` 的 `.mz-dock` 30 与之**同占**，同层靠 DOM 顺序分先后）、`100` 浮层（`pinned-sessions` 的 tip 100 / menu 101 / toast 102 / modal 103，`subagent-mgm` 的 `.smgm-menu` 100）、`1199` / `1200` 控件弹层（`effort-scrub` 的 hint / popup）、`2147483000` 置顶（`turn-bookmarks` 的 `.atb_mgr_tip`）。另有一张 `LOCALS` 表登记容器内部的叠放（`-1` / `1` 之类），判据是**不许落进任何一带**。

扫法是状态机只取**字符串字面量内容**（注释里的 `z-index:9` 因此天然跳过），段内再等长涂白 CSS 注释，用 `{ } ;` 三个边界回找选择器。检查项：值等于登记值、落在所属带、带号严格递增、同包不同选择器不许同号、登记项必须在源码里找得到、未登记的 `z-index` 即 ERROR；**跨包同号只给 WARN**（同层靠 DOM 顺序是有意的）。`COMPOSER_SEAT_Z = 9` 是平台 `.composerSeat` 的读数，作为 `decor.min > 9` 的下界。

## DSH 兼容预检（`check-dsh-compat.mjs`）

升级 dsh（或想把一份候选安装先摸一遍）时跑它。它只判两件事，都是「名字级」的、静态可判的：

1. **`engines.dsh` 一条、20 份逐字相同**（19 个子插件清单 + `preset/bundle.package.json`），且**接受这棵安装树的版本** —— dsh 在 `dsh-app-boot` 里用 `semver.satisfies(运行时版本, engines.dsh, { includePrerelease: true })` 判，不满足就是 `incompatible-version`、插件不加载。脚本带一个只认 `^x.y.z[-pre]` 与比较器（`>=a <b`）写法的范围求值器：认不出的写法按 ERROR 报（fail-closed），免得脚本比 dsh 自己更宽。
2. **被引用的 `@deepseek-ai/*` 包名都在这棵树里存在** —— 扫四处：`preset/agent.cordis.yml` 与各 `subplugins/*/cordis.patch.yml` 的 `name:`、各子插件清单的 `dsh.client.inject` 与 `peerDependencies`。dsh 升级会改名 / 移除包（0.4.0-alpha.1 移除了 `dsh-agent-tool-presentation`，换成 `dsh-tool-registry-ptc`），名字不存在 = 整份 preset 判 broken 或插件装不进 profile。

**它不判 API 行为**（事件、服务、DOM 契约、config 键集）：那些靠各模块单测、`check-preset.mjs` 的 `EXPECTED_ROWS` 与被引用的 dsh 升级指南。安装树可能把兄弟包放在两处（npm 本地安装是 `dsh` 的兄弟；npm 全局安装是 `dsh/node_modules/@deepseek-ai`）——两处都看。

## vendored 副本（`vendored.mjs`）

有些代码**必须**在多个插件包里各存一份：它们各自独立装进 profile，import 不到别的包。代价是改一处漏一处，而漂移不报错、只表现为两个插件对同一份文件理解不同。现在作者版只有一份（`tools/vendored/settings-file.mjs`：`STORE_NAME`、`settingsFile()`、`readStore(file)`、`validBoolean`、`validText`），`node tools/vendored.mjs --write` 逐字拷到六个消费方的 `lib/settings-file.mjs`；`--check` 逐字节比对并报第一处不同的行。登记表 `VENDORED` 同时定义「副本该叫什么叫在哪」，别处不再手抄路径。

**刻意分叉不进作者版**：消费方自己的业务读取（读哪几个键、缺项回落什么）住各自的 `lib/user-settings.mjs` —— `harness-identity` 的抹词开关「读不出就开」（只认真布尔，`'false'` 字符串算读不出）、`tool-timeout-mgm` 的「trim 后接受」都在那里。分叉写在注释里，别让它变成静默的第三份。

## 非功能红线

- 禁止引入第三方依赖或 YAML 库（来源：零依赖是它的部署前提——本仓库没有 `node_modules`，安装脚本与技能都假设"克隆下来直接能跑"）。
- 禁止钉死体积旋钮取值（来源：preset 侧体积闸门那次压测的实测后果——截断与提前压缩会把工具已取到的事实切掉）。
- 禁止把"文本扫描通过"说成"挂载成功"（来源：`exit 0` 与真实挂载是两件事，静态扫描看不见包解析与 realm 发布）。
- 禁止教人传"已安装的那一份"路径，也禁止把 `$DSH_HOME/bundles/` 或 `bundle/` 下的生成物当校验对象的真相源（来源：仓库里那份源文件是**唯一**文本真相源；生成物每次安装都被覆盖）。
- 改 tool 行必须同步 `KNOWN_TOOLS`（来源：`restrict()` 实测抛 `names unknown global tool`——漏同步会让合法名字被误报，或让拼错的名字漏报）。
- **`KNOWN_TOOLS` 里有名字不来自 preset 包本身时，必须同时核实"每个目标 profile 都装了供给它的那个包"。** 现役四个名字：`notify_user` 由本仓库第一方插件包 `adg-notify`（`subplugins/notify/` 模块），`delegate` 与 `ask_user` 由 `adg-delegate`（`subplugins/delegate/` 模块）在**全局层**注册（`delegate` 只有调度者拿得到；`ask_user` 是给子代理的提问通道，owner 是派它的调度者）—— 这三个都是 profile 级 `file:` 安装、顶层 `insert` 行落在全局层，所以 `restrict()` 认它们；第四个是 `list_all_skills`，由 `adg-skill-tool`（`subplugins/skill-tool/` 模块）注册在 **adg-ptc 调度者的 agent scope**（同一层它还把官方 `skill` 工具遮蔽掉），同样随 profile 级 `file:` 安装而来，但**只有调度者那一层有** —— 子代理不注册，写进某次委派的 `allow` / `tools` 属于策略越界（`check-preset.mjs` 判 WARN）；`restrict()` 是**挂载期**判据——`allow` 写了名字、profile 却没装那个包，**每一次委派都抛 `names unknown global tool "notify_user"`**。当前前提成立：`install.ps1` / `install.sh` 在**同一次运行**里既部署并安装 `adg-notify` / `adg-delegate`、又生成并链接 preset bundle。**若将来把"装 bundle"与"装插件"拆成可分别跳过的两步，这条义务就变成真实缺陷**——那时要么回滚这些行，要么把插件安装变成硬前置。
- 禁止在校验过程中写目标文件（来源：评审决定——校验器必须能在只读介质上跑）。
- **禁止在任何地方再写一份「拷哪些文件」的清单**：文件集只由 `tools/deploy-plan.mjs` 从模块自己的 `package.json` 与 import 闭包算出，两份安装脚本只消费它（来源：`install.ps1` 的 `$tbFiles` 漏 `lib\outline.mjs` ⇒ `adg-turn-bookmarks` 启动即 `ERR_MODULE_NOT_FOUND`；尾部 `$stableSpecs` 漏 `adg-super-power` ⇒ 那一枚的稳定副本从此没人核，且不报错。载体：`node tools/check-subplugin-deploy.mjs` 的第三判据）。
- **禁止改段次序号或覆盖层号而不登记**：两套都是跨包契约，改错不报错（来源：这两类数字此前只活在各自的注释里；载体：`check-section-order.mjs` 的 `WRITERS` 表、`check-overlay-layers.mjs` 的 `LAYERS` / `LOCALS` 表）。
- **禁止直接改 `lib/settings-file.mjs` 副本**：改作者版再 `node tools/vendored.mjs --write`（来源：同一段读法曾在六个包里各一份、已文本分叉；载体：`node tools/vendored.mjs --check`）。

## For Agents

动手前先读：[`AGENTS.md`](AGENTS.md) → 本 `design.md`；要改判错口径，先读 `preset/design.md`。

绝不能做：

- 把一条 WARN 改判成 ERROR，却拿不出"这次委派必然抛错"的依据；
- 用 `check-preset.mjs` 的 `exit 0` 代替真实挂载校验；
- 在校验路径里引入依赖、写文件或联网；
- 把别的 bundle 注册的上下文工具名手写进 `preset/agent.cordis.yml` 或生成物，或在别处另抄一份清单。

停止并升级人类的时机：要求它承担 YAML 解析；要求它校验插件是否挂载；要求它重新钉死体积旋钮取值。

## 测试与验证

见 [`testing-guide.md`](testing-guide.md)：不变量 I1..I9 的用例、两个状态机的迁移矩阵、跨模块消费侧契约、各味道的生成与断言（含负例）、以及本校验器**故意不做**的检查清单。

## pstack 上游镜像（pstack-upstream.mjs）

负责：让 `skills/` 的 60 个 pstack 技能保持为 `cursor/plugins` pstack 0.15.51（`6e5454d`）的完整、可升级镜像。不负责安装（`install.*`）、不写 `$DSH_HOME`、不提交 git。

- **P1 双底账。** `tools/pstack-upstream.lock.json` 的 `sourceFiles` 是上游原件的唯一身份（`pstack/skills` 605 个 + `pstack/agents` 2 个，sha256 按 LF 文本算）；`dshFiles` 是交付输出的身份。两者都只有这一份，不自建第三份清单。
- **P2 源树完整。** 60 个技能目录、605 个源文件全部在 `skills/`；两份 agent persona 并入 `poteto-mode/poteto-agent.md` 与 `no-comments/comment-sicko.md`。60 个 `SKILL.md` 都要有 `name` / `description` / `disable-model-invocation: true`。跨 skill 只能写 `${DSH_HOME:-~/.dsh}/skills/<name>/…`（first read … then follow it），同 skill 附件才可用相对路径。
- **P3 适配可重放。** 每个有 DSH 改动的 slug 一份 `tools/pstack-adaptation/<slug>.patch`（unified diff，相对上游原文）；`git apply` 原文即得当前输出。`verify` 对每份 sidecar 还做逆向重放：在临时 git 树 `git apply --reverse` 后逐文件 sha 必须等于 `sourceFiles`（header-only / 坏块直接红）。不存在「改了 DSH 文本不落 patch」的用法；改完必须重算 `dshFiles` 与 patch。升级完成时 `continue` 按新原文重算全部 sidecar（不再有差异的删掉）。
- **P4 检查只读。** `verify` 只读本地；`check` 可把上游树取到 `_tmp/pstack-upstream-<sha>/`；`plan` 只写 `_tmp/pstack-upgrade/<sha>/{plan.json,conflicts.md,stage}`。没有用户点头，`apply` 不得跑。`apply` 前把整个 `skills/` 备份到 `_tmp/pstack-upgrade/<sha>/backup/`。
- **P5 冲突不硬猜。** 三方合并是「旧原文 → 新原文 → 当前 DSH 版」；干净并集才自动落。冲突文件留原样（exit 2），`state.json.status = in-progress`，`lock` 不前移。`conflicts.md` 每条有 file:line 的「原句 / 上游改成 / 我们改成 / 建议改法 / 为什么」；`resolve --take suggested|ours|theirs|skip|custom` 逐条记，`continue <sha>` 才重验。state 的每个 conflict 带 `dshSha256`（冲突前**整份** DSH 文件的 sha256，不是 `blocks.ours` 片段的）；`--take custom` 与 `continue` 的「文件已改」只认整份哈希确实变了且无冲突 marker，未改文件保持未决（`continue` exit 2）。
- **P6 完成才换锁。** `continue` 先看冲突为 0，再用 `validatePort(next, REPO_ROOT, {checkPatches:false})` 预检 next（旧 patch 尚未重算）并跑内部门 + `check-preset` / `check-skill-root` / `check-subplugin-deploy` / `deploy-plan --verify` / 段落与覆盖层门 / vendored；门全过后 `writeAdaptationPatches(next)` 重生 sidecar，再全量 `validatePort(next)`（含逆向重放）通过才 `saveLock(next)` 并把 state 置 complete；如失败恢复原 patch。`abort` 用 backup 还原 `skills/` 并删本 sha 的 `_tmp` 目录，`lock` 不动。
- **P7 越界是红线。** 不调 `install.*`，不写 `$DSH_HOME`，不 git add/commit/push；不做定时任务。`check` 只报版本/commit/new/changed/deleted，发现更新只等用户确认。

```mermaid
stateDiagram-v2
  [*] --> clean
  clean --> planned: plan <sha>
  planned --> complete: apply <sha>（无冲突）
  planned --> in-progress: apply <sha>（有冲突, exit 2）
  in-progress --> complete: continue <sha>（冲突清零且门全过）
  in-progress --> clean: abort <sha>
```

| 命令 | 作用 | 退出码 |
|---|---|---|
| `node tools/pstack-upstream.mjs verify` | 本地门：lock、60 个 frontmatter、引用、Cursor-only、20 patch 逆向重放 | 0 / 1 |
| `check [<sha>] [--json]` | 只拉/比上游，报 version、commit、new/changed/deleted | 0 完成；1/2 读/用法 |
| `plan <sha>` | 写 `_tmp/pstack-upgrade/<sha>/conflicts.md`，不动仓库文件 | 0 无冲突；3 有冲突；1/2 |
| `apply <sha>` | 先落自动文件 + backup；有冲突 exit 2 保持 in-progress | 0 complete；2 in-progress；1 |
| `resolve <sha> <file> --take …` | 逐条记 conflict 的决定并落建议/上游文本 | 0 / 1 |
| `continue <sha>` | 冲突清零后重验并写新 lock；`abort <sha>` 回退 | 0 complete；2 未决；1 门败 |

测试见 [`testing-guide.md`](testing-guide.md) 的「pstack 上游镜像」一节；流程入口在 `.agents/skills/pstack-upgrade/SKILL.md`。
