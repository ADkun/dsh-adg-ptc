# AGENTS.md — tools

`tools/` 有八个脚本：`check-preset.mjs`（源文件静态校验器）、`check-plugins-health.mjs`（子插件体检：把每个子插件 `health.mjs` 登记的外部名字拿装好的 DSH 与各 profile 的装配对一遍，出表 + 写日志 + 退出码 0/1/2，判定内核与插件共用 `subplugins/health/lib/`）、`check-subplugin-deploy.mjs`（部署清单一致性校验器：`install.ps1` / `install.sh` 的每张手写「拷哪些文件」清单必须覆盖该模块 `package.json` 声明的入口（`files` / `main` / `exports` / `dsh.*`）与运行期 import 的每个本地文件）、`gen-preset-bundle.mjs`（从 `preset/` 源文件生成 bundle）、`check-bundle-flavor.mjs`（产物自检：生成物里不许残留已退场的「本会话的上下文工具」旧说明、且 `compaction-basic` 的 `auto` 与该味道相符）、`flavors.mjs`（味道组表的单一事实来源：旗标、包名、味道键与目录名都从这里取；工具名只在运行期目录表里）、`has-bundle.mjs`（逐 profile 探测）、`resolve-flavor.mjs`（味道键 → 目录 → 旗标映射）。设计见 [`design.md`](design.md)；生成器的形状与退出码记在它自己的头部注释里。

## 命令

```sh
node tools/check-preset.mjs        # 校验仓库里的 preset/agent.cordis.yml（唯一文本真相源；exit 0 通过 / 1 有 ERROR / 2 读不到目标文件）
node tools/check-plugins-health.mjs    # 子插件体检（终端那半边；exit 0 全过 / 1 有坏项 / 2 找不到装好的 DSH 或用法错）
node tools/check-subplugin-deploy.mjs   # 部署清单一致性：每张手写清单都要覆盖该模块 package.json 的 files / main / exports / dsh.* 与运行期真实 import 闭包（exit 0 通过 / 1 有 ERROR / 2 读不到安装脚本）
# 为什么非跑不可：清单漏一个文件，装进 profile 后 index.mjs 的静态 import 解析不到，dsh 启动即 ERR_MODULE_NOT_FOUND 而整个插件不激活
# （真实故障：install.ps1 的 $tbFiles 曾漏 lib\outline.mjs，adg-turn-bookmarks 报 failed to import）。改任何 install.* 的清单或加删模块文件后跑一次。
node tools/gen-preset-bundle.mjs   # 不带旗标 = plain；不传位置参数时才落到缺省出海目录 bundle/adg-ptc/（在 .gitignore 里，不手改）；install.* 每次安装都重跑生成器，且每次都显式传位置参数
# 改过生成器、flavors.mjs 或 agent.cordis.yml → **清单里每个味道都要生成并各自验一遍**。
# 味道清单只有一份（tools/flavors.mjs）：`resolve-flavor.mjs --list` 逐行给出"味道键 / 稳定目录名 / gen 旗标"。
# 为什么非跑不可：check-preset 读的是**源文件**（委派行按 4 空格缩进就够它匹配），产物是它的盲区 ——
# "那段说明在不在 / 自动压缩没关掉"只有 check-bundle-flavor.mjs 钉得住，它自己探测缩进。
# 它只 grep `**本会话的上下文工具` 这一个 marker，**不逐名扫描**：fold / delay / budget 是通用英文词，
# 扫名字会把注释一起误伤。名字那一侧（有没有被手写进源 allow）由 check-preset.mjs 拦。
node tools/resolve-flavor.mjs --list | while IFS="$(printf '\t')" read -r key dir flags; do
  out="bundle/adg-$(printf '%s' "$key" | tr '+' '-')"
  node tools/gen-preset-bundle.mjs $out $flags && node tools/check-bundle-flavor.mjs "$out/cordis.patch.yml" "$key"
done
# 单跑一种：node tools/gen-preset-bundle.mjs --with-billion-context --with-compaction-weave bundle/adg-bili-weave
# 味道键的记号按固定顺序用 + 连（bili / save-token / weave）；写错会 exit 2「未知的味道键」。旗标可叠加。
# 探测与味道映射（安装脚本对**每个注入组各问一次**，再拿结果去映射目录与旗标）：
# 探测只回答"这个 profile 装着哪几组"，据此挑味道目录、决定要不要关 preset realm 的自动压缩；
# 它**不决定任何工具名** —— 子代理要哪些上下文工具，由 `delegate` 在派发那一刻按本进程实际注册的名字补入；
# auto 模式下味道由该 profile 自己的探测结果决定（`--<组>=on|off` 才整体覆盖），装完用 check-bundle-flavor.mjs 断言那一份 —— 见根 `AGENTS.md` 红线 10。
node tools/has-bundle.mjs ~/.dsh/profiles web [desktop ...]                       # 每 profile 一行 "<name>\t<0|1>"（1 = 挂着；缺省探测 billion-context）；正常输出 exit 0，**用法错**（参数不成对等）才 exit 2
node tools/has-bundle.mjs ~/.dsh/profiles web --package=dsh-plugin-save-token    # 换一组问同一个 profile
node tools/has-bundle.mjs ~/.dsh/profiles web --package=dsh-compaction-weave
node tools/resolve-flavor.mjs --billion-context --save-token --compaction-weave   # "<味道键>\t<稳定目录名>\t<gen 旗标>"
node tools/resolve-flavor.mjs --list                                            # 全部味道（组数决定条数），安装脚本据此生成
```

判据是**退出码**，不是任何一次运行的字节数：生成物的大小会随 persona 正文的每一次编辑漂移，只有 `check-bundle-flavor.mjs` 的断言才是判据。

退出码：`check-preset.mjs` — `0` 通过（允许有 WARN）/ `1` 有 ERROR / `2` 目标不存在或不是普通文件；stdout 里两行摘要是 `体积旋钮（生效值）` 与 `裁剪后实际吐出（按生效配置算）`。`gen-preset-bundle.mjs` — `0` 成功 / `1` 输入缺失、形状不符或不认识的旗标（错误在 stderr；两个旗标叠加合法）。`check-bundle-flavor.mjs` — `0` 断言成立 / `1` 有 ERROR（生成物里残留 `**本会话的上下文工具` 旧说明、`- id: agent` 委派行不恰好一条、`compaction-basic` 的 `auto` 值或有无与该味道不符）/ `2` 参数、味道键或文件不对。`has-bundle.mjs` — 每 profile 一行 `<name>\t<0|1>`（1 = 挂着）：`0` 正常输出（命中与未命中都只是数据，它**不因某个 profile 没挂那个包而失败**）/ `2` **用法错**（参数不成对等：缺 `profilesDir`、一个 profile 都没给、`--package=` 为空）。`resolve-flavor.mjs` — `0` 成功 / `2` 不认识的旗标、位置参数，或 `--list` 与别的参数混用。`flavors.mjs` 不是 CLI，没有退出码。`check-subplugin-deploy.mjs` — `0` 通过（可带 WARN，如清单有重复项）/ `1` 有 ERROR（清单项在源里不存在、清单漏了 `package.json` 的 `files` 项、清单漏了 `main`/`exports`/`dsh.*` 指向的入口、清单漏了运行期 import 闭包里的本地文件、同一模块在两份脚本里清单不一致、某个带 `package.json` 的 `subplugins/<dir>` 没有任何部署块覆盖、某个部署块解析不到源目录）/ `2` 读不到 `install.ps1` 或 `install.sh`。全部零依赖，不需要 `node_modules`。

## 红线

1. **ERROR 只留"这次委派必然抛错"的情形**（例：`allow` 里写了未注册的工具名 ⇒ `restrict()` 抛 `names unknown global tool ...`）。策略性越界（`agent` / `delegate`）与条件性注册的名字（`bash` / `read_image` / `subagent_codex` / `subagent_claude_code`）只能判 WARN。
   来源：`restrict()` 未知名直接抛的实现；载体：[机检] 夹具 A 插 `not_a_tool_name` / `workflow` / `ralph` ⇒ exit `1`（这两个名字不在 composition 的注册面里），插 `bash` ⇒ exit `0` 且各一条 WARN（[`testing-guide.md`](testing-guide.md) 用例 `T-1`）。
2. **禁止把"取值等于某个数"写成判错**：体积旋钮一律用插件出厂默认值，`FACTORY_DEFAULTS` 只在报告里当对照。
   来源：preset 侧体积闸门那次压测的实测后果——截断与提前压缩会把工具**已经取到**的事实切掉；载体：[人] 全文检索 `check-preset.mjs` 是否存在"取值 == 期望值"的比较（`FACTORY_DEFAULTS` 不得参与任何 `fail()` 分支）。
3. **改 composition 的 tool 行必须同步 `KNOWN_TOOLS`**：composition 有而清单无 ⇒ 合法名字被误报；清单有而 composition 无 ⇒ 坏配置被放过（运行期 `restrict()` 抛 `names unknown global tool ...`）。
   来源：`restrict()` 的挂载期判定；载体：[机检] 把差异名单里的任一名字临时加进某个 `allow`（委派行本身刻意不写 `allow`，可临时补一段）跑 `node tools/check-preset.mjs`，期望 ERROR 而 exit `0` = 漏报，期望通过而 ERROR = 误报。
4. **禁止把 WARN 当失败，也禁止把 `exit 0` 说成"运行期一定生效"**：有 WARN 而 ERROR 为 0 时退出码必须是 `0`；`exit 0` 只承诺"这些硬约束在文本上没被破坏"。
   来源：WARN 的语义是"条件不成立时那一次委派才抛错"，把它判成失败会让 CI 把通过读成失败；载体：[机检] 干净副本上只制造一条 WARN ⇒ 末行 `通过：0 个错误，1 个警告`、退出码 `0`。
5. **禁止在校验路径里引入第三方依赖、写文件或联网**。
   来源：零依赖是它的部署前提，本仓库没有 `node_modules`，安装脚本与技能都假设"克隆下来直接能跑"；校验器还必须能在只读介质上跑；载体：[人] 读 `check-preset.mjs` 的 import 行与全部写操作（应只有 `readFileSync` / `statSync`）。
6. **生成物不许手改**：`bundle/adg-<味道>/`（如 `bundle/adg-plain/`、`bundle/adg-weave/`、`bundle/adg-bili-save-token-weave/`；不传位置参数时是 `bundle/adg-ptc/`）是 `gen-preset-bundle.mjs` 的产物，`.gitignore` 忽略、每次安装都被覆盖；`$DSH_HOME/bundles/` 下每种味道一个稳定目录，只是落点。**落点目录名不要写死**，以 `flavors.mjs` 的 `dirNameFor(key)` 为准（味道键里的 `+` 换成 `-`）。
   来源：产物是构建输出而非源文件，手改会在下一次安装时静默消失；载体：[机检] 重跑生成器 / 重跑 `install.*` 即被覆盖（[`testing-guide.md`](testing-guide.md) 的「手改过生成物」一行）。
7. **部署清单必须由机检兜住：`package.json` 的 `files`、`install.ps1` / `install.sh` 的手写清单、模块里真实 import 的本地文件，三者任一处加删都要对齐。**
   来源：清单漏一个文件，那个模块装进 profile 后运行期静态 import 解析不到，dsh 启动即 `ERR_MODULE_NOT_FOUND`、整个插件不激活（真实故障：`install.ps1` 的 `$tbFiles` 漏了 `lib\outline.mjs`，`adg-turn-bookmarks` 报 failed to import）；`package.json` 的 `files` 是给 npm pack 用的，安装脚本的清单是另一份，两边漂移不报错、只静默少文件；**靠 `exports` / `dsh.bundle.patch` 加载的文件（如 `client.js`）不在 import 图上，两份同时漏时只有「读 `main`/`exports`/`dsh.*`」这条判据抓得住**。载体：[机检] `node tools/check-subplugin-deploy.mjs` ⇒ exit `0`；负例：从任一清单删掉一个被 import 的文件 ⇒ exit `1` 并指名"运行期 import 了 X，清单没写"。

## 上下文工具组（运行期补入，唯一映射表）

**上下文工具名既不许进 `preset/agent.cordis.yml`，也不许进生成物：`delegate` 在派发那一刻把它们自动补进那次委派的工具集合。** 名单唯一源是 `subplugins/delegate/lib/context-tools.mjs` 的 `CONTEXT_TOOL_GROUPS`（billion-context → `compress` / `decompress` / `search_context` / `acp_status`，同属该插件的 `acp_cache` 故意不给子代理；save-token → `save_token_expand`；compaction-weave → `context_compact` / `history_list` / `history_search` / `history_read`；dsh-adg-compact → `fold` / `unfold` / `recall` / `budget` / `delay`）。`tools/flavors.mjs` 只从这张表取**包名**；`tools/check-preset.mjs` 直接 import 这张表建"手写即 ERROR"的名单（四组全覆盖，含没有构建期味道条目的 `dsh-adg-compact`）。构建期只剩味道目录与 bili 的 `compaction-basic.auto=false` 两件事。

所以本模块的两个校验各钉一头：`check-preset.mjs` 判"名字没被手写进委派行的 `allow:`"（四组全覆盖；射程就到这里）；`check-bundle-flavor.mjs` 判"生成物里没残留那段会让模型照抄的旧说明"—— 它只 grep `**本会话的上下文工具` 一个 marker，不逐名扫描（理由见上一节）。**补什么由这台机器的 `restrictableNames` 决定**（平台 `restrict()` 用的同一张校验表），装与卸在下一次派发就跟上 —— 不要试图在安装脚本或构建期固化名单，也不要为了"让子代理拿到某个工具"来改本模块。

**改三个旋钮插件的版本 / 包名 / 键集 → 同步 `FACTORY_DEFAULTS` 与 `EXPECTED_ROWS` 的 `name` / `allowedKeys`，并重跑 `node tools/check-preset.mjs`**。`EXPECTED_ROWS` 里每行的 `name` 是期望包名、`allowedKeys` 是该插件 `config:` 认的全部键，`FACTORY_DEFAULTS` 记的是它该有的出厂值。不同步的后果两边都是缺陷：**合法配置被拦下**，或**整行挂载失败被放过**。来源：`@deepseek-ai/dsh-*` 的包名会随 dsh 升级改名，插件也会加删键。载体：[机检] 改完跑 `node tools/check-preset.mjs` ⇒ **exit 0**（ERROR 必须为 0），且报告里委派行清单非空、旋钮生效值行与插件的出厂默认值一致。

## 文档（真相与判据）

本模块三份文档：`tools/AGENTS.md`（本文件，路由）→ [design.md](design.md)（设计、不变量与数据模型）→ [testing-guide.md](testing-guide.md)（用例全表、迁移矩阵与未观测项）。三份都进 git、改了就原地更新，不建「最新稿」；过程件住 `.gitignore` 排除的 `docs-work/`，交付前清空。**文件在哪、各文件讲什么由 `dk` 代码索引覆盖（`.dk/map.txt` 每个文件一张卡），本模块不再另抄清单**；给人看的说明在根 `README.md`。

## 生效方式

七个脚本都**无常驻状态、也没有安装步骤**：改完存盘，下一次运行就是新版本（`node tools/check-preset.mjs` 直接读仓库里的 `preset/`）。两处例外：① 已经生成的 `bundle/` 产物**不会自动跟随**脚本改动，要重跑 `node tools/gen-preset-bundle.mjs`（或重跑 `install.ps1` / `install.sh`，它们每次安装都重跑生成器）；② 改 `KNOWN_TOOLS` / `FACTORY_DEFAULTS` / `EXPECTED_ROWS` 之后必须重跑 `node tools/check-preset.mjs`，复核委派行清单与旋钮生效值，且 **ERROR 必须为 0**。

脚本本身不参与运行期，所以改它们不需要重启 dsh；要让新的生成物在会话里真正生效，走 `preset/AGENTS.md`「生效方式」的口径：重装 bundle → 重启 dsh → 新对话验收。