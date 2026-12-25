---
title: tools 模块测试指南
owner: Adg preset 维护者
status: current
last_reviewed: 2026-10-05
---

# tools 模块测试指南

对象与不变量见 [`design.md`](design.md)（本文件不复制它的内容，只给用例与判据）。**判据一律是"跑哪条命令、看哪一行输出、期望什么退出码"，不是任何一次运行的读数**：生成物字节数、`allow` 项数、警告条数、报告行数都会随 persona 或 composition 的每一次编辑漂移，只作为当场读数用来核"这次改动动了什么"，**不许当锚**。

准备动作（下称"夹具 A"）：把 `preset/agent.cordis.yml` 复制到临时文件，只改副本，绝不改仓库里的那份。**读写一律走 UTF-8 感知的工具**（node 的 `fs.readFileSync(p,'utf8')`，或本仓库的 read / edit 工具）：那份文件是 UTF-8 **无 BOM**，Windows PowerShell 的 `Get-Content` / `Set-Content` 会按 ANSI 误读成乱码并改变行数，届时校验器会报出一份看着像"委派行全丢了"的假报告。

## 用例总表

用例 ID：`T-*` = `check-preset.mjs`，`G-*` = `gen-preset-bundle.mjs`，`F-*` = `check-bundle-flavor.mjs` 与各味道，`P-*` = 探测与味道映射（`has-bundle.mjs` / `resolve-flavor.mjs`），`D-*` = 部署计划与部署一致性（`deploy-plan.mjs` / `check-subplugin-deploy.mjs`），`S-*` = 段次序（`check-section-order.mjs`），`Z-*` = 覆盖层层号（`check-overlay-layers.mjs`），`V-*` = vendored 副本（`vendored.mjs`），`K-*` = DSH 兼容预检（`check-dsh-compat.mjs`；单元用例在 `tools/check-dsh-compat.test.mjs`），`R-*` = 人工 review 项。「对应不变量」列沿用 [`design.md`](design.md) 的 I1..I9 与两个状态机（`KnobRow →` / `ExitStatus →`）。

| 用例 | 对象 | 断言内容 | 对应不变量/迁移 | 载体 |
|---|---|---|---|---|
| K-1 | 范围求值器 | `node --test tools/check-dsh-compat.test.mjs`：`^0.3.0-rc.4 \|\| ^0.4.0-alpha.1` 接住 0.3.0-rc.4 / 0.3.0-rc.5 / 0.4.0-alpha.1 / 0.4.0、挡住 0.5.0 与 0.2.3；单条 `^0.4.0-alpha.1` 不接 0.3.0-rc.4；`latest` 这种认不出的形状返回 undefined | 范围求值器 = 兼容判定的核心，直接对照 dsh 的 semver.satisfies | 机检：全绿 |
| K-2 | 版本不接受 | 造一棵只有 `dsh`（version `0.9.0`）的假安装树，`node tools/check-dsh-compat.mjs --install <那棵树>` | engines.dsh 不接受运行时版本 ⇒ incompatible-version | 机检：exit `1`，stdout 有 `不接受这棵安装树的版本 0.9.0` |
| K-3 | 被引用的包缺失 | 造一棵 `dsh` 版本 `0.4.0-alpha.1` 的假安装树（别的包都不在）跑同一条 | 被引用的包名必须存在于安装树 | 机检：exit `1`，逐条点名缺失的包与引用方（如 `@deepseek-ai/dsh-tool-registry-ptc … 引用方：preset/agent.cordis.yml`） |
| K-4 | 安装树定位失败 | `--install` 指一个不存在的目录 | 找不到安装树 ≠ 不兼容 | 机检：exit `2`（不是不兼容，是没找到安装树） |
| K-5 | 20 份清单同一条 `engines.dsh` | `node --test tools/check-dsh-compat.test.mjs` 的「仓库自己的 20 份清单」用例 | 20 份 manifest 的 engines.dsh 单一书写 | 机检：19 个子插件 + `preset/bundle.package.json` 全部有 `engines.dsh`，值唯一 |
| T-1 | `allow` 里的策略性越界名 | 给夹具 A 的委派行（`- id: agent` 那一段，本身刻意不写 `allow`）临时补一段 `allow:` 并加 `agent`、`delegate`、`bash`、`read_image`、`subagent_codex`、`workflow`、`ralph`，逐个跑 `node tools/check-preset.mjs <夹具>` | I1 | 机检：`agent` / `delegate` / `bash` / `read_image` / `subagent_codex` 各自只出现一条 `WARN`、退出码 `0`；`workflow` / `ralph` 各一条 `ERROR`（这两个名字不在 composition 的注册面里）、退出码 `1` |
| T-2 | `allow` 里的未注册名 | 同上加 `not_a_tool_name` | I1 | 机检：`ERROR ... allow 里的 "not_a_tool_name" 不是本组合注册过的工具名`，退出码 `1` |
| T-3 | 委派行不唯一 | 复制 `- id: agent` 那一行块（同 `toolName` 两条） | I1 | 机检：`ERROR … 有 2 个 toolName: agent 的委派入口（…）：委派入口必须唯一，能力面由 delegate 在委派时给`、退出码 `1` |
| T-4 | `FACTORY_DEFAULTS` 的用法 | 全文检索 `check-preset.mjs`，查是否存在"取值 == 期望值"的比较 | I2 | 人：`FACTORY_DEFAULTS` 只参与摘要打印，不出现在任何 `fail()` 分支 |
| T-5 | 显式写回的合法覆盖 | 夹具 A 的 `compaction-basic` 写回 `thresholdRatio: 0.9` / `retainRatio: 0.05` | I2 | 机检：无 `ERROR`；摘要里对应键标成 `（已覆盖）` |
| T-6 | 旋钮行存在性 | 从夹具 A 删掉 `- id: tool-result-pruner` 那一行块 | I3 / `KnobRow →` 命中 0 条 | 机检：`ERROR ... 找不到 tool-result-pruner 行`，退出码 `1` |
| T-7 | 期望包名 | 把 `- id: tool-web` 那行的 `name:` 改成别的包名 | I3 / `declared → declared` 滞留 | 机检：`ERROR ... name 应为 <期望包名>` |
| T-8 | 行被关掉 | 在 `- id: tool-web` 行同级加 `disabled: true` | I3 | 机检：`ERROR ... 被 disabled: true 关掉了` |
| T-9 | 重复 id | 复制一整块 `- id: tool-web` 行块（同 id 两条） | I3 / `KnobRow →` 命中 ≥ 2 条 | 机检：`ERROR ... 命中 2 条 ... 哪一行生效不可判定`，且**不再**对第一条做取值比较 |
| T-10 | 旋钮键的位置 | 把 `fetchMaxOutputChars` 提到与 `name:` 同级 | I4 / `declared → declared` 滞留 | 机检：`ERROR ... 被提到与 name: 同级` |
| T-11 | 旋钮键嵌得更深 | 把 pruner 的 `thresholdChars` 嵌到 `config: > someBlock: > thresholdChars` | I4 | 机检：`ERROR ... 写在了 ...，不是直接挂在 config: 下` |
| T-12 | ratio 不变量 | `compaction-basic` 写 `thresholdRatio: 0.6` + `retainRatio: 0.7` | I5 | 机检：`ERROR ... retainRatio 0.7 必须小于 thresholdRatio 0.6` |
| T-13 | ratio 范围 | `compaction-basic` 写 `thresholdRatio: 1.5` | I5 | 机检：`ERROR ... 超出 (0,1]` |
| T-14 | 正整数 | pruner 写 `thresholdChars: 8192` + `headChars: 4.5` | I5 | 机检：`ERROR ... 不是十进制正整数` |
| T-15 | `fetchMaxOutputChars` 上界 | `tool-web` 写 `fetchMaxOutputChars: 250000` | I5 | 机检：`ERROR ... 超过 200000 ... 整行挂载失败` |
| T-16 | `fetchMaxOutputChars` 的 WARN 档 | `tool-web` 写 `fetchMaxOutputChars: 24000` 与 `65000` 各跑一次 | I5 | 机检：`24000` 无 `ERROR` 且**无** `> 60000` 的 WARN；`65000` 无 `ERROR` 但有那条 WARN |
| T-17 | 未知键点名 | `tool-web` 的 `config:` 下加 `fetchMaxOutpuChars: 1000`（拼错一个字母） | I6 | 机检：`ERROR ... config 里的 "fetchMaxOutpuChars" 不是 <期望包名> 认识的键`，行号指向该键所在行 |
| T-18 | pruner 算式必须带 39 字符标记 | pruner 写 `thresholdChars: 4096` + `headChars: 2048` + `tailChars: 2010` | I7 | 机检：`ERROR ... headChars + 标记(39) + tailChars = 4097 超过 thresholdChars 4096`（只看 `head+tail` = 4058 < 4096 会漏报，这正是该用例的存在理由） |
| T-19 | 同样的输入、摘要与判错一致 | 用 `PRUNER_MARKER_CHARS = 39` 为常量比较 T-18 与一个合法例的摘要行 | I7 | 机检：摘要里 `标记 39` 与实际算式一致；改常量必须同时改动摘要与判错 |
| T-20 | WARN 不是失败 | 干净副本上只制造一条 WARN（如 `allow` 加 `bash`） | I8 / `ExitStatus →` `passed(0)` | 机检：退出码 `0`，末行形如 `通过：0 个错误，1 个警告`（条数是当场读数） |
| T-21 | `exit 0` 的语义 | 检索 [`design.md`](design.md)、[`AGENTS.md`](AGENTS.md)、`preset/AGENTS.md` 里"校验通过 = 已挂载"这类等价写法 | I9 | 人：三处都必须保留"不是 YAML 解析器 / 不证明挂载"的限定语 |
| T-22 | 目标缺省 | 不带参数跑 `node tools/check-preset.mjs` | `ExitStatus →` `target-resolved` | 机检：目标解析为 `<repo>/preset/agent.cordis.yml`，退出码 `0` |
| T-23 | 目标给路径 | 传夹具 A 的绝对路径与相对路径各一次 | `ExitStatus →` `target-resolved` | 机检：校验的是那一份文本；退出码随该文本内容而定 |
| T-24 | 目标不存在 | 传一个不存在的路径 | `ExitStatus →` `unreadable(2)` | 机检：stderr 一行 `无法读取 ...`、stdout 无报告摘要、退出码 `2` |
| T-25 | 目标是目录 | `node tools/check-preset.mjs tools` | `ExitStatus →` `unreadable(2)` | 机检：stderr `无法读取 ...：不是普通文件`、退出码 `2`（必须在 `readFileSync` 之前用 `statSync().isFile()` 拦下：目录在 Windows 上会被读到垃圾字节而不是报错） |
| T-26 | 失败收尾 | 夹具 A 里制造至少一条 `ERROR` | `ExitStatus →` `failed(1)` | 机检：逐条打印 `ERROR ...`；末行 `不通过：<N> 个错误`；退出码 `1` |
| T-27 | 不取第一条了事 | 读代码确认"命中多行后直接 `continue`" | 禁止的迁移 | 人：代码里不存在"命中多行时取第一条继续比较"的路径 |
| G-1 | 生成器基本契约 | 干净仓库跑 `node tools/gen-preset-bundle.mjs` | — | 机检：退出码 `0`；stdout 报输出目录 + `cordis.patch.yml <字节数> 字节 / <N> 个顶层子插件条目（preset id=adg-ptc, order=20）`（字节数与条目数是当场读数），末行是"下一步：装进 profile"的提示；产物两份文件都在 |
| G-2 | 无随机性 | 同一条命令连跑两次，比对产物 | — | 机检：两份产物逐字节相同（只读源、只写这两个文件） |
| G-3 | `preset.yml` 缺显示名 | 临时副本里删掉 `preset/preset.yml` 的 `name:` 行后跑生成器 | — | 机检：退出码 `1`，stderr 报 `preset/preset.yml 里没有可用的 name: <显示名>` |
| G-4 | `order` 不是数字 | `preset/preset.yml` 写 `order: abc` | — | 机检：退出码 `1`，stderr 报 `order 不是数字` |
| G-5 | 首行不是数组项 | 把 `preset/agent.cordis.yml` 第一条有效行改成不是 `- ` 开头 | — | 机检：退出码 `1`，stderr 报"第一条有效行不是 `- ` 开头的数组项" |
| G-6 | 制表符 / CR 行尾 | 往 `preset/agent.cordis.yml` 里塞一个制表符，另一次塞一个 CR 行尾，各跑一次 | — | 机检：都退出码 `1`（YAML 缩进不允许 tab；CR 会让缩进块带上 `\r`） |
| G-7 | 生成物形状 | 读一份产物 | — | 人：一行 `insert:` → Loader 行 `id: preset-adg-ptc` / `name: '@deepseek-ai/dsh-agent-preset'` / `config:` 里 `id` + `name` + `description`（有才写）+ `order` + `plugins:`；条目缩进 10 空格；标量一律双引号（JSON 转义是合法 YAML） |
| G-8 | 分工不混用 | 判"该用哪个脚本" | — | 人：`check-preset.mjs` 管 `agent.cordis.yml` 的**语义硬约束**，生成器管**形状与嵌缩进**；谁都不覆盖对方 |
| G-9 | 生成物的运行期效果 | 装进 profile 后看真实挂载 | — | **未观测**：见文末「未观测」 |
| F-0 | 全部味道的生成 + 断言 | 按 `node tools/resolve-flavor.mjs --list` 的每一行跑 `node tools/gen-preset-bundle.mjs bundle/adg-<记号> <旗标> && node tools/check-bundle-flavor.mjs bundle/adg-<记号>/cordis.patch.yml <味道键>`（单跑一种：`node tools/gen-preset-bundle.mjs --with-billion-context --with-compaction-weave bundle/adg-bili-weave`） | — | 机检：**清单里每一行都退出码 `0`**（条目数 = 2^组数，别把条数写死）。改了 `tools/flavors.mjs`、`tools/gen-preset-bundle.mjs` 或 `preset/agent.cordis.yml` 就必须全跑：`check-preset.mjs` 只看源文件，产物是它的盲区 |
| F-1 | 逐味道的残留与 auto 断言 | 看 F-0 每条断言各自的报告行 | — | 机检：每种味道的报告首行都是 `context-tools[absent]`；生成物里不得出现 `**本会话的上下文工具` 旧说明（出现即 ERROR）；不含 `bili` 的味道报 `compaction-basic[auto=未写]`，含 `bili` 的报 `auto=false` |
| F-2 | 自动补入的名单、次序与去重 | `cd subplugins/delegate && node --test --test-isolation=none test`（C 系列） | — | 机检：C1 判目录表与 `contextToolNames` 的过滤、顺序、去重；C2 判合并次序（点名的在前、自动补的在后，重复只算第一次）；C6 端到端判 `restrict()` 收到的 `allow` 与返回的 `tools` / `tools_note` 三者一致。生成物本身不承载名单，**不能拿产物核名单** |
| F-3 | `compaction-basic` 的 `auto` | 报告里的 `compaction-basic[auto=…]` 行 | — | 机检：不含 `bili` 的味道（`plain` / `save-token` / `weave` / `save-token+weave`）报 `auto=未写`；含 `bili` 的报 `auto=false`（这个键只在 bili 组激活时注入；weave 组不要求它） |
| F-4 | 负例：生成物残留旧说明 | 在 plain 产物里临时插一行 `**本会话的上下文工具`，按 `plain` 断 | — | 机检：退出码 `1`；报告行变成 `context-tools[LEAK 1]`；一条 `ERROR`（生成物里仍有 1 段旧说明）；末行 `不通过：1 个错误（plain 味道 / 2 行报告）` |
| F-5 | 负例：错味道的 auto | 拿 bili 产物按 `plain` 断 | — | 机检：退出码 `1`；报告 `compaction-basic[auto=false]`；一条 `ERROR`（味道 plain 不该有 config.auto）；末行 `不通过：1 个错误（plain 味道 / 1 行报告）` |
| F-6 | 负例：未知味道键 | `node tools/check-bundle-flavor.mjs bundle/adg-plain/cordis.patch.yml nope` | — | 机检：退出码 `2`、stderr `未知的味道键：nope（可用：<flavorKeys() 全集>）`（全集与 `resolve-flavor.mjs --list` 一致，别手抄成固定集合 —— 现役 8 种） |
| F-7 | 手写上下文工具名进源文件（反向守卫） | 夹具 A 的委派行（`- id: agent` 那一段，本身刻意不写 `allow`）临时补一段 `allow:`，在末尾分别加 `save_token_expand`、`acp_cache`、`compress` 三行，各跑一次 `node tools/check-preset.mjs <夹具>` | I1 的推论 | 机检：三条都退出码 `1`；报错文本里点名该名字、说明这类名字由 `delegate` 在派发时按本进程实际注册的名字自动补入、**不许手写**（`acp_cache` 那支多一句：这类名字故意不给子代理，真需要请同时改 `tools/flavors.mjs` 的 `notInjected` 与 `subplugins/delegate/lib/context-tools.mjs` 的目录表）；**不再指回任何生成旗标**（那会把人引去改一个与工具名无关的开关）。名字清单由校验器直接 `import` `subplugins/delegate/lib/context-tools.mjs` 的 `CONTEXT_TOOL_GROUPS`（四组全覆盖），只额外从 `tools/flavors.mjs` 的 `notInjected` 补 `acp_cache` —— 不另抄 |
| F-9 | 手写 `config.auto` 进源文件 | 在夹具 A 的 `compaction-basic` 行 `config:` 下加 `auto: false`，跑校验器与 `node tools/gen-preset-bundle.mjs --with-billion-context <临时出目录>` | — | 机检：两条都退出码 `1`（校验器报"构建期注入的键"；生成器拒绝叠加第二份 `config`）。这个键在插件的 `allowedKeys` 里，所以它必须**单独**一条规则挡住，不能靠"未知键"那条 |
| F-10 | 生成物里委派行恰好一条 | 拿一份产物按它自己的味道断 | — | 机检：``ERROR 委派行应当恰好一条 `- id: agent`，实际 N 条``、退出码 `1` |
| P-1 | 逐组探测 | `node tools/has-bundle.mjs ~/.dsh/profiles <profile...>`（缺省探测 billion-context），再换 `--package=dsh-plugin-save-token` / `--package=dsh-compaction-weave` 问同一批 profile | — | 机检：每 profile 一行 `<name>\t<0\|1>`、**退出码恒 0**（挂没挂是数据，不是错误）；缺参数退出码 `2` |
| P-2 | 键 → 目录 → 旗标 | `node tools/resolve-flavor.mjs --billion-context --save-token --compaction-weave`，另跑每个单组与无参数各一次 | — | 机检：一行三列 TSV `<味道键>\t<稳定目录名>\t<gen 旗标>`；都退出码 `0`，旗标列与味道键对应的组集合一致 |
| P-3 | 两个入口的旗标不是一套 | `node tools/resolve-flavor.mjs --with-save-token`（把 gen 的旗标传给它） | — | 机检：退出码 `2`、stderr `不认识的旗标 --with-save-token（可用：<各组 --名字>；味道键共 <--list 的全集>）` —— 前者表示"装着该组"，后者表示"生成时带上该组" |
| P-4 | 补丁文件名来源 | `node -p "require('<profile>/node_modules/<包名>/package.json').dsh.bundle.patch"` | — | 机检：应打印该包自己声明的补丁文件名（`dsh-plugin-save-token` 是 `./cordis.patch.yml`）；`flavors.mjs` 的 `probeBundle` 从包自己的 `package.json` 读，读不到才退回 `dsh.bundle.patch.yml`。写死历史名会把装了它的 profile 判成"没装"。位置按环境变量读（`$env:USERPROFILE` 或 `${DSH_HOME}`），账户名以本机为准 |
| P-5 | 未知味道键不静默降级 | 读 `flavors.mjs` 的 `parseFlavorKey` | — | 人：未知键**抛错**，不返回 `plain`（静默降级会让安装脚本把错味道的产物选给 profile） |
| P-6 | 味道清单自洽（安装脚本的生成表来源） | `node tools/resolve-flavor.mjs --list`；再 `node tools/resolve-flavor.mjs --list --billion-context` | — | 机检：行数 = 2^组数、每行三列 TSV；把每行第一列还原成组集合再单跑一次，输出与那一行逐字相同；`--list` 与别的参数混用时退出码 `2` |
| D-1 | 干净树上跑 | `node tools/deploy-plan.mjs --verify` 与 `node tools/check-subplugin-deploy.mjs` | — | 机检：两条都 exit 0（前者报计划完整，后者报 19 枚 / 文件总数） |
| D-2 | 计划漏一个被 import 的文件（复现原故障） | 临时把 `subplugins/turn-bookmarks/lib/outline.mjs` 从「被 import 且已进 `files`」改成只在 `files` 外被 import（或直接删 `files` 那一项） | — | 机检：`--verify` exit 1，报「`index.mjs` 运行期 import 了 `lib/outline.mjs`，计划里没有」 |
| D-3 | 靠 `exports` 加载的文件（`client.js`） | 从 `subplugins/turn-bookmarks/package.json` 的 `files` 删掉 `client.js` | — | 机检：`--verify` exit 1，报 `exports` 指向的 `client.js` 不在计划里 —— 专抓"不经 import、靠 manifest 加载"的盲区 |
| D-4 | `cli.mjs` 这种不在 index 图上的入口 | 从 `subplugins/notify/package.json` 的 `dsh.deploy.extra` 删掉 `cli.mjs` | — | 机检：`--verify` exit 1，报 `cli.mjs` 不在计划里（它只被 `scripts.toast` 调用、刻意不进 `files`，`extra` 是它唯一的来路） |
| D-5 | 新增模块自动被带上 | 造一个带 `package.json` 的 `subplugins/scaffold/` | — | 机检：`--list` 多出一行 scaffold；两份脚本一行不改就会拷它（新增模块不会静默漏配） |
| D-6 | sh 回填手写清单 | 在 `install.sh` 里加一段 `for delegate_rel in …` | — | 机检：`check-subplugin-deploy` exit 1，报「`install.sh` 里还有第二份手写清单」 |
| D-7 | ps1 回填手写清单 | 在 `install.ps1` 里加一段 `$tbFiles = @(` | — | 机检：`check-subplugin-deploy` exit 1，报「`install.ps1` 里还有第二份手写清单」 |
| D-8 | 脚本不消费计划 | 删掉 `install.sh` 里调用 `tools/deploy-plan.mjs` 的那一段 | — | 机检：`check-subplugin-deploy` exit 1，报「`install.sh` 没有调用 tools/deploy-plan.mjs」 |
| D-9 | 旧技能清理表漂移 | 只从 `install.sh` 的 `for stale_name in …` 删掉 `retro` | — | 机检：`check-subplugin-deploy` exit 1，报「两份安装脚本的旧技能清理表不一致：install.ps1 独有 retro」（2026-12-25 实测） |
| D-10 | 旧技能清理表整张没了 | 把 `install.sh` 的 `for stale_name in …; do` 改成 `true; do` | — | 机检：`check-subplugin-deploy` exit 1，报「`install.sh` 里找不到旧技能清理表」（2026-12-25 实测） |
| S-1 | 干净树上跑 | `node tools/check-section-order.mjs` | — | 机检：exit 0 |
| S-2 | 夹心散了 | 把 `subplugins/skill-inject/index.mjs` 的 `SECTION_ORDER` 改成 101 | — | 机检：exit 1，契约值与「99 < 100 < 101」双报 |
| S-3 | 新写者未登记 | 在任一模块 `index.mjs` 里加一处 `.section(` | — | 机检：exit 1，报未登记写者并打印写者计数 |
| S-4 | delegate 次序写死 | 把 `getSectionOrder('DEPLOYMENT_PERSONA_PREFIX')` 换成字面数字 | — | 机检：exit 1 |
| S-5 | shadow 镜像漂移 | 改 `subplugins/settings/lib/sections.mjs` 的 `SECTION_CATALOG` 某一项 | — | 机检：exit 1，报与 `harness-identity` 的 `SECTION_TARGETS` 不等 |
| Z-1 | 干净树上跑 | `node tools/check-overlay-layers.mjs` | — | 机检：exit 0；另有 3 条 WARN（30 / 100 / 1 各被两处同占，都是有意的同层） |
| Z-2 | 调号 | 把 `turn-bookmarks` 的 `.atb_mgr_tip` 改成 2147483001 | — | 机检：exit 1，报值不等于登记值 |
| Z-3 | 同包同号 | 把 `pinned-sessions` 的 toast 从 102 改成 101 | — | 机检：exit 1，报同包两个选择器同号 |
| Z-4 | 未登记 | 任一 `client.js` 里新写一条 `z-index: 500` | — | 机检：exit 1，报未登记的 `z-index` |
| Z-5 | 选择器改名 | 把 `.adg-ps-tip` 改成别的名字 | — | 机检：exit 1，报登记项在源码里找不到 |
| Z-6 | 局部层挤进带 | 把 `.smgm-head` 的 1 改成 30 | — | 机检：exit 1，报局部层落进了 `decor` 带 |
| Z-7 | 包目录缺失 | 临时移走一个受检包目录 | — | 机检：exit 2 |
| V-1 | 干净树上跑 | `node tools/vendored.mjs --check` | — | 机检：exit 0（6 份副本逐字节相同） |
| V-2 | 改副本不改作者版 | 在 `subplugins/notify/lib/settings-file.mjs` 里改一个字 | — | 机检：exit 1 并报第一处不同的行；`node tools/vendored.mjs --write` 后复绿 |
| V-3 | 副本缺失 | 删掉一份 `lib/settings-file.mjs` | — | 机检：exit 1，报副本缺失 |
| V-4 | 未登记副本 | 在 `subplugins/delegate/lib/` 下再放一份 `settings-file.mjs` | — | 机检：exit 1，报未登记的副本 |

## 迁移矩阵

### `KnobRow`：`declared → validated`

唯一入口 `readRowBlock()` + `EXPECTED_ROWS` 三个结构守卫。`declared` 只表示"命中了 `- id:`"，不代表取值已判；`validated` 不代表运行期生效。

| 迁移 | 触发条件 | 期望结果 | 载体 |
|---|---|---|---|
| （无状态）→ `declared` | `- id:` 以期望前缀命中，且命中恰好 1 条 | 行进入候选；继续读 `config:` 路径 | 机检：T-1 / T-5 的通过路径 |
| （无状态）→ 报错终止该行 | 命中 0 条 | `fail(EXPECTED_ROWS[i].missingRow)` | 机检：T-6 |
| （无状态）→ 报错终止该行 | 命中 ≥ 2 条 | `fail(... 命中 N 条 ... 不可判定)`；**跳过**后续取值比较 | 机检：T-9 |
| `declared` → `declared`（滞留） | `name:` 与期望包名不符 | `fail(... name 应为 ...，实际 ...)`；不再前进 | 机检：T-7 |
| `declared` → `declared`（滞留） | 行内 `disabled: true` | `fail(... 被 disabled: true 关掉了 ...)` | 机检：T-8 |
| `declared` → `validated` | 行存在、包名正确、未 disabled、id 唯一 | 做 I4 / I5 / I6 检查 | 机检：T-1 / T-5 |
| `validated` → `validated`（带 WARN） | 旋钮键未写回 | 摘要标 `（默认）` | 机检：T-5 的对照例（干净副本） |
| `validated` → `validated`（带 WARN） | 旋钮键写回且取值合法 | 摘要标 `（已覆盖）`；`fetchMaxOutputChars > 60000` 另给 WARN | 机检：T-5 / T-16 |
| `validated` → 报错（留在 `validated`，退出码变 1） | 旋钮键写回但取值非法 / 位置不对 / 出现未知键 | `fail(...)`；退出码 `1` | 机检：T-10 ~ T-15、T-17、T-18 |
| 禁止的迁移 | "命中多行时取第一条继续取值比较" | 代码里不存在该路径（命中多行后直接 `continue`） | 人：T-27 |

### `ExitStatus`：`target-resolved → passed(0) | failed(1) | unreadable(2)`

| 迁移 | 触发条件 | 期望结果 | 载体 |
|---|---|---|---|
| （起点）→ `target-resolved` | `process.argv[2]` 缺省 | 目标解析为 `<repo>/preset/agent.cordis.yml` | 机检：T-22 |
| （起点）→ `target-resolved` | `process.argv[2]` 给了绝对 / 相对路径 | 目标解析为该路径的绝对形式 | 机检：T-23 |
| `target-resolved` → `unreadable(2)` | 目标不存在 | stderr 一行 `无法读取 ...`，stdout 无报告摘要，退出码 `2` | 机检：T-24 |
| `target-resolved` → `unreadable(2)` | 目标是目录 | stderr `无法读取 ...：不是普通文件`，退出码 `2` | 机检：T-25 |
| `target-resolved` → `failed(1)` | 至少一条 `ERROR` | 逐条打印 `ERROR ...`；末行 `不通过：N 个错误`；退出码 `1` | 机检：T-26 |
| `target-resolved` → `passed(0)` | 0 条 `ERROR`（WARN 任意条数） | 末行 `通过：0 个错误，N 个警告`；退出码 `0` | 机检：T-20 |
| `passed(0)` 的收尾方式 | 报告末尾未显式 `process.exit(0)` | 靠 Node 事件循环自然退出得 `0` | 人：读报告收尾代码 |

## 消费方契约测试

### `install.ps1` / `install.sh` 消费 preset 与部署落点

两个脚本消费的事实：preset 的**三个源文件**（`preset/preset.yml`、`preset/agent.cordis.yml`、`preset/bundle.package.json`，经 `tools/gen-preset-bundle.mjs` 生成 bundle）、技能路径，以及落点：preset bundle 的**每种味道一个稳定落点**（`$DSH_HOME/bundles/` 下，目录名以 `flavors.mjs` 的 `dirNameFor` 为准；完整清单由 `tools/resolve-flavor.mjs --list` 现取）。`auto` 模式下**逐个注入组**探测、按该 profile 自己的结果选一份（探测入口 `tools/has-bundle.mjs`、键→目录→旗标 `tools/resolve-flavor.mjs`），再把包名写进该 profile 的 `dsh.profile.bundles` 才算选中。**生成表也不手抄**：两个脚本都按 `--list` 的输出逐行生成、逐行断言，加一个注入组只要改 `tools/flavors.mjs`。

| 用例 | 断言内容 | 载体 |
|---|---|---|
| 另建一个工作副本，删掉 `preset/preset.yml`，分别跑 `node tools/check-preset.mjs` 与 `node tools/gen-preset-bundle.mjs` | 校验器**不会**报警（它只看 `agent.cordis.yml`），而生成器退出码 `1` 并报 `preset/preset.yml 里没有可用的 name:` —— 这条脱钩由**构建层**拦截 | 机检 |
| 在 `install.ps1` / `install.sh` 中检索它们引用的仓库内路径，逐个 `Test-Path` | 每条被引用的仓库内路径都存在（当前五项：`preset/preset.yml`、`preset/agent.cordis.yml`、`preset/bundle.package.json`、`skills/`（遍历其下每个 `SKILL.md`）、`subplugins/delegate/`（`adg-delegate` 稳定副本的源））；任一条不存在即为**脱钩** | 人（改脚本后必做） |
| 把一个包从目标 profile 的 `node_modules` 里挪走，重跑 `install.*` | 脚本必须**只报告、不写** `dsh.profile.bundles`（"写进列表"与"包装上了"必须同时成立）；对 profile 层遗留的旧 `- insert:` 挂载行同样**只报告、不代删**（脚本不猜用户手改过的文件） | 机检 |
| **dsh 正在运行时**重跑 `install.*`（有变更需要重装依赖时） | `pnpm add link:` 失败（`os error 32` / `ERR_PNPM_PACKAGE_MANAGER_REMOVE_MODULES_DIR`），脚本**如实报告并继续**；包已在位不算失败。判据：包不在位即被上一条挡住 | 机检 |
| 两份安装脚本只消费部署计划且旧技能清理表一致 | `node tools/check-subplugin-deploy.mjs` | 机检：exit 0。四件 —— `deploy-plan` 自证（文件都在、import 闭包没漏、包名唯一）；`install.ps1` 与 `install.sh` 都调用 `tools/deploy-plan.mjs`；两份脚本里没有第二份手写清单（`$<键>Files = @(` / `for <键>_rel in` 都算）；两份脚本的旧技能清理表（`$staleName` / `stale_name`）逐项相同且都在 |

**怎么发现脱钩**：脱钩的表现是"脚本复制成功、但目标侧少了一样东西"，而 `check-preset.mjs` 只看 composition 的文本，**天生看不见脱钩**。脱钩有两种形态，各有自己的机检载体。① **计划漏文件**（`deploy-plan` 算少了）——`node tools/deploy-plan.mjs --verify` 判文件在不在、相对 import 闭包有没有漏、包名是否唯一，`check-subplugin-deploy.mjs` 再判两份脚本确实消费了它（`check-preset.mjs` 只看 composition 的文本，**天生看不见这一类**）；② **拷了却没到**（计划对、目标侧仍缺）——`install.ps1` 尾部的「稳定副本 ↔ profile 副本」逐文件核对会报出来，并且**直接从稳定副本补齐**（`dsh plugin add` 对 manifest 里已有的依赖是空操作，补不了缺文件）。



### `preset/agent.cordis.yml` 的 tool 行 ↔ `KNOWN_TOOLS` 双向一致性

契约：**改 composition 的 tool 行必须同时改 `KNOWN_TOOLS`**。方向不同，失效模式不同：

| 漂移方向 | 失效模式 |
|---|---|
| composition 里注册了工具 X，`KNOWN_TOOLS` 里没有 X | **误报**：preset 里任何 `allow` 写进 X 都会被判成 `ERROR ... 不是本组合注册过的工具名`，而它其实合法 → 合法配置被拦下 |
| `KNOWN_TOOLS` 里有工具 Y，composition 里已经不再注册 Y | **漏报**：preset 里任何 `allow` 写进 Y 得到 `exit 0`，而运行期 `restrict()` 会抛 `names unknown global tool ...` → 坏配置被放过 |

怎么测（两个方向各一条，都可照抄）：

1. **发现误报（composition 有、清单无）**：从 `preset/agent.cordis.yml` 里逐行取注册工具名的来源（`- id: tool-*` / `- id: present` / `- id: skill-filesystem` 等行，以及各插件注册的模型可见工具名），与 `KNOWN_TOOLS` 逐个比对，列出"在 composition 侧存在、清单里缺失"的名字。
2. **发现漏报（清单有、composition 无）**：反向列出"清单里有、composition 侧找不到注册来源"的名字。
3. **结果化验证**：把任一差异名字临时加进委派行的 `allow`（本身刻意不写，临时补一段），跑 `node tools/check-preset.mjs`——**期望 `ERROR` 而实际 `exit 0` = 漏报；期望 WARN/通过而实际 `ERROR` = 误报**。

| 用例 | 断言内容 | 载体 |
|---|---|---|
| 用 `KNOWN_TOOLS` 的每一个名字逐个构造"临时 allow" | 逐个改夹具 A 跑一次即可得到完整矩阵 | 未实现（有替代路径）：当前没有一条命令跑完的自动化 |
| `pwsh` 在 Windows 上、`bash` 在非 Windows 上 | `pwsh` 是常驻名（本机配置 `tool-pwsh` 未被关），`bash` 只给 WARN | 机检 |
| `subagent` / `subagent_fork` | 这两个名字**不在** `KNOWN_TOOLS` 里；出现在任何 `allow` 里必须 `ERROR`，且 composition 里不得存在 `toolName: subagent` / `toolName: subagent_fork` 行 | 机检 |

## 人工 review 项

本校验器**故意不做**的检查，每条都写清由谁兜底；"未覆盖"＝当前没有任何防线，属已知缺口台账。

| 故意不做的检查 | 为什么不做 | 由谁兜底 |
|---|---|---|
| 整份文件能否被 YAML 解析（缩进错位、括号不配、`key:` 后面重复） | 它是逐行正则扫描器，不引入 YAML 库 | **真实挂载**：声明行起不来时 `agentPresets.resolve('adg-ptc')` 的 `.broken` 报出是哪一行。YAML 语法错误具体在哪一步炸：**未观测**；量法：故意造一处缩进错位，看 `.broken` 的报文本里有没有可定位的坐标 |
| 锚点 `&a` / 别名 `*a` | 逐行扫描看到的只是一个标量字符串 | **真实挂载**（解析期展开后才知道指向什么）；人 |
| flow 风格（`{a: 1}`、`[]`、行内两个键） | 只处理 block 风格的 `key: value` | **真实挂载**；人 |
| 制表符缩进 | 缩进只用空格数计算，tab 不会报错 | **真实挂载**（YAML 规范禁止 tab 缩进）；人（生成器侧另有 G-6） |
| **委派行不在 4 空格缩进上** | 脚本的行匹配器写死 `^ {4}- id: (agent[a-z0-9-]*)`：缩进或命名一变，**整段委派行检查静默跳过、脚本照旧报"通过"**。当前 `delegation` 是带 `isolate` 的 `cordis:group`、其条目恰好 4 空格 | **改 `delegation` 结构后必须人工确认**：跑 `node tools/check-preset.mjs`，报告里委派行清单必须**非空、且恰好一条**（当场数，不许写成固定数字）；缺失或条数不对就说明一行都没匹配上 |
| 同一行里写两个键 | 一行的正则只取第一个 `key: value` | **真实挂载**；人 |
| 运行期是否真的挂载（包解析、行被条件表达式关掉、服务发布到全局 realm） | 静态扫描拿不到运行期信息 | **真实挂载**：`agentPresets.resolve('adg-ptc')` 的 `.broken` 为空 / `agentPresets.list()` / `agentPresets.compositionInventory()`（按 `README.md`「真实挂载验证」那一步做） |
| `install.ps1` / `install.sh` 的部署集合与落点 | 与本模块职责无关 | 人（见「`install.ps1` / `install.sh` 消费 preset 与部署落点」小节） |
| `KNOWN_TOOLS` 之外的名字是否在当前这台机器上注册 | 条件性注册求值不了 | **未覆盖**：`bash` / `read_image` / codex / claude-code 四类只在缺条件的部署上以"那一次委派抛错"暴露 |
| 生成物的运行期效果（dsh 会不会挂载它、键有没有真生效） | 生成器只保证形状 | **真实挂载** + 「未观测」小节两条 |

## 未观测

- **未观测**：全部味道的产物在真实挂载（重启 dsh + 新会话）里是否各自正确；量法：把某一份装进目标 profile（`install.*` 或 `plugin_manager` 的 `install_bundle`）→ 重启 dsh → 新会话里用一次 `delegate` 派一个子代理（只点名任务能力，上下文工具应当自动补进来），让它报自己的工具目录里看得见该味道该有的名字（`plain` 应看不见 `compress` / `context_compact`，`bili+save-token` 应看得见那 5 个，`bili+save-token+weave` 应看得见全部 9 个）。
- **未观测**：装了 compaction-weave 时，带 `context_compact` / `history_*` 的子代理是否真能调用（本仓库只按"包装着"探测并注入名字；weave 的引擎在它把配置树里那条压缩行改名之后才注册这几个工具，而 preset realm 里的 `compaction-basic` 是否被它改名、与 profile 层是否冲突，都没有在本机量过）；量法：装 weave 的 profile → 重启 dsh → 新会话里派一个带这四个名字的子代理，让它调一次 `history_list` 并报返回值；再在调度者侧调一次 `context_compact` 看回执。
- **未观测**：装了 save-token 时派出的子代理收到 `[save-token #id]` 通知后是否真去调 `save_token_expand`；量法：新会话里派一次会产出大工具结果的任务，看转写里有没有那次调用与它的回执（通知文本逐字点名该工具名，所以"通知到了但没调"与"通知没到"要分开看）。
- **未观测**：preset realm 里 `compaction-basic` 的 `auto: false` 是否真的关掉了原生自动折叠（产物断言只证明**键写对了**）；量法：Adg 转写里找自动折叠的痕迹（与手动 `/compact`、bili 的压缩路径对齐），确认没有非预期折叠，且手动 `/compact` 仍可用。
- **未观测**：`billion-context` 那份官方补丁打在哪一层、能不能命中 preset realm 里那份 `compaction-basic` 实例；量法：装 bili 的 profile 里读它自己的 patch 文件，与产物里 preset `compaction` 组那份逐字对照，再把两边都生效时的行为差异记下来。
## pstack 上游镜像（pstack-upstream.mjs）

对象与不变量是 [design.md](design.md) 的 P1–P7。单测入口 `node --test tools/pstack-upstream.test.mjs`；日常门 `node tools/pstack-upstream.mjs verify`。升级的对话流程在 `.agents/skills/pstack-upgrade/SKILL.md`；本表只写判据。

| 用例 | 对象 | 断言 | 对应不变量 |
|---|---|---|---|
| U-1 | 全量镜像门 | `node tools/pstack-upstream.mjs verify` exit 0，stdout 为 `pstack-upstream verify OK: {...}`：`skills` 60、`sourceFiles` 607、`dshFiles` 607、`patches` 20，`dshRefs` > 0 | P1/P2/P3 |
| U-2 | lock ↔ DSH 输出 | `localLockErrors`：改一条 `dshFiles` 哈希报 `differs from lock`；删一条报 `missing DSH output from lock: <path>` | P1 |
| U-3 | 60 个 SKILL.md frontmatter | `validatePort` 对临时 mini 把 `disable-model-invocation: true` 改为 false：报 `not hidden from model` | P2 |
| U-4 | 跨 skill 引用 | 在临时技能插不存在的 `${DSH_HOME:-~/.dsh}/skills/no-such/SKILL.md`：报 `dangling DSH skill ref` | P2 |
| U-5 | Cursor-only 残留 | 在临时技能插一行 `subagent_type: special`：报 `unexplained Cursor-only instruction` | P2 |
| U-6 | 三路合并 | `threeWay`：互不相交的改动 clean 且得并集；同行改 `clean=false`，`conflictBlocks` 拆出 ours/theirs | P5 |
| U-7 | 冲突报告 | `renderReport` 同时含 `**原句**` / `**上游改成**` / `**我们改成**` / `**建议改法**` / `**为什么**` 与 `file:line` | P5 |
| U-8 | sidecar 覆盖 | `sourceFiles` 与 `dshFiles` 哈希不同的 20 个 slug 各有一份 `<slug>.patch` | P3 |
| U-9 | patch 可重放 | `node --test tools/pstack-upstream.test.mjs` 的 replay 用例：`_tmp/pstack-upstream-<pinned sha>/` 的 pstack/skills 605 个源文件加 pstack/agents 两个源文件（映射到 skills/…）铺底，`git apply` 20 份 patch 后逐字等于交付树；快照缺失时用例自动 `ensureSnapshot` 拉回（git fetch）。`verify` 的 validatePort 另在临时 git 树 `git apply --reverse` 每份 patch 后逐文件 sha 必须等于 `sourceFiles`，header-only 的假 patch 报 `patch does not reverse-apply`（第 17 条单测） | P3 |
| U-10 | 同 sha 不得当目标 | `buildPlan(lock.upstream.commit)` 抛 `target equals pinned commit` | P1/P4 |
| U-11 | 只读检查 | `node tools/pstack-upstream.mjs check <pinned sha>` exit 0 并打印 `up to date: pstack 0.15.51 @ <sha>`；`check` 不写仓库 | P4 |
| U-12 | 状态机 | 有冲突的 `apply` exit 2、`state.json.status=in-progress`、冲突文件留原样、lock 不前移；`continue` 前冲突必须清零；`abort` 用 `_tmp/.../backup/skills` 还原并删本 sha 目录。四条 CLI 边界单测（resolve --take theirs 写全文并删文件、take custom 拒未改并接受真改、continue 拒未决、complete 后 abort 拒）；完整有冲突升级无单测（需第二份 upstream sha）：按 SKILL.md 现场走查 | P4/P5/P6 |
| U-13 | 越界 | 读 `pstack-upstream.mjs`：无 `install.*`、无 `$DSH_HOME` 写路径、无 git commit/push、无 schedule；写只到 `skills/`、`tools/pstack-adaptation/`、lock 与 `_tmp` | P7 |
