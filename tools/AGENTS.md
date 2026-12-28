# AGENTS.md — tools

`tools/` 有十八个脚本，外加一份作者版文件：`check-preset.mjs`（源文件静态校验器）、`check-subplugin-deploy.mjs`（部署一致性校验器：计划自证 + `install.ps1` / `install.sh` 都只消费部署计划、脚本里没有第二份手写「拷哪些文件」清单、两份脚本的旧技能清理表逐项相同）、`gen-preset-bundle.mjs`（从 `preset/` 源文件生成 bundle）、`check-bundle-flavor.mjs`（产物自检：生成物里不许残留已退场的「本会话的上下文工具」旧说明、且 `compaction-basic` 的 `auto` 与该味道相符）、`flavors.mjs`（味道组表的单一事实来源：旗标、包名、味道键与目录名都从这里取；工具名只在运行期目录表里）、`has-bundle.mjs`（逐 profile 探测）、`resolve-flavor.mjs`（味道键 → 目录 → 旗标映射）、`deploy-plan.mjs`（**子插件部署计划的唯一推导处**：从每个模块 `package.json` 的 `files` / `main` / `exports` / `dsh.*` 与相对 import 闭包算出「装它要带哪些文件」，19 枚一张表）、`check-section-order.mjs`（系统提示词的段次序契约：100 < 810、shadow 段号、`.section(` 写者登记；super-power 已不占 section）、`check-overlay-layers.mjs`（覆盖层层号的跨包契约：四带 30 / 100 / 1199 / 2147483000）、`vendored.mjs`（一份作者版 → 七份逐字副本的字节哈希门；作者版住 `vendored/settings-file.mjs`）、`check-skill-root.mjs`（技能根求值器：把 `skill-filesystem` 的 `customSkillDirs` 那行 `!!js` 用**真实安装位置**求值一次，判它解析出的目录里有 `dsh-doc`、假 ctx 下软降级不抛，并核对目录里没有漏排的技能）、`check-dsh-compat.mjs`（DSH 兼容预检：20 份清单的 `engines.dsh` 全等且接受这棵安装树的版本 + preset / patch / `dsh.client.inject` / `peerDependencies` 点到的 `@deepseek-ai/*` 包名都存在；用例 `check-dsh-compat.test.mjs`）、`check-dsh-home.mjs`（DSH_HOME 双引号 ~ 机检：可跑命令不许把 `${DSH_HOME:-~/.dsh}` 前缀塞进双引号，否则 ~ 不展开、node 报 MODULE_NOT_FOUND；散文里的落点说明允许；用例 `check-dsh-home.test.mjs`）、`check-dsh-dom.mjs`（客户端 DOM 契约预检：10 个本仓读取的 dsh 提供 data-* 在已装 dsh 的 dsh-client-*/lib/client.js 里是否都在，kebab 或 dataset camel 任一命中即算在；用例 `check-dsh-dom.test.mjs`）、`check-dsh-upgrade-guide.mjs`（升级指南选取 + 表面 token 筛查：按 v<T>=被离开版本的语义选对目录并逐条 grep 本仓，筛查非门；用例 `check-dsh-upgrade-guide.test.mjs`）、`precheck-upgrade.mjs`（一键升级预检：按序跑 check-dsh-compat → check-dsh-dom → check-dsh-upgrade-guide 并给结论，硬关失败 exit 1；用例 `precheck-upgrade.test.mjs`）。`pstack-upstream.mjs`（pstack 上游全量镜像的 check / plan / apply / resolve / continue / abort / verify）见 [`design.md`](design.md) 的「pstack 上游镜像」一节；其它脚本的形状与退出码见 [`design.md`](design.md)；生成器的形状与退出码记在它自己的头部注释里。

## 命令

```sh
node tools/check-preset.mjs        # 校验仓库里的 preset/agent.cordis.yml（唯一文本真相源；exit 0 通过 / 1 有 ERROR / 2 读不到目标文件）
node tools/check-skill-root.mjs    # 技能根求值（exit 0 通过 / 1 有 ERROR / 2 读不到 preset 或找不到 dsh 安装；DSH_ANCHOR 可指定）
node tools/check-dsh-compat.mjs     # DSH 兼容预检（exit 0 通过 / 1 有不兼容 / 2 找不到安装树）；--install <树> 查候选安装，DSH_ANCHOR 可指定
node tools/check-dsh-home.mjs       # DSH_HOME 双引号 ~ 机检：可跑命令不许把 ${DSH_HOME:-~/.dsh} 前缀塞进双引号（exit 0 通过 / 1 有误写 / 2 读不到扫描根）
node tools/check-dsh-dom.mjs        # DSH 客户端 DOM 契约预检：10 个本仓读取的 dsh data-* 在已装 dsh 的 dsh-client-*/lib/client.js 是否都在（exit 0 通过 / 1 缺契约 / 2 找不到安装树）；--install 同 check-dsh-compat
node tools/check-dsh-upgrade-guide.mjs --from <被离开版本>   # 升级指南选取 + 表面 token 筛查：按 v<T>=被离开版本选对目录并逐条 grep 本仓（exit 0 报告 / 2 参数或读不到；筛查非门）
node tools/precheck-upgrade.mjs --from <被离开版本> [--install <树>]   # 一键：按序 check-dsh-compat → check-dsh-dom → check-dsh-upgrade-guide，硬关失败 exit 1
node --test tools/check-dsh-compat.test.mjs   # 它的范围求值器与 CLI 判据
node tools/pstack-upstream.mjs verify  # pstack 全量镜像：lock/dsh 哈希、60 个 SKILL.md、跨 skill 引用、Cursor-only 残留（exit 0 / 1）
node --test tools/pstack-upstream.test.mjs # pstack-upstream 的 lock/冲突合并/sidecar 重放测试
# 为什么非跑不可：`customSkillDirs` 里那行 `!!js` 是本仓库唯一一处「文本看着对、求值会炸」的配置 —— 照抄 standard 的
# `baseUrl` 写法时 preset 的 baseUrl 是 profile 根，解析必得 MODULE_NOT_FOUND（2026-12-18 实测），registry 据此判整份 preset broken（机制结论，未造坏样本复现）。
# `check-preset.mjs` 只扫形状（关键词 + 有没有 catch），表达式真解析出什么只有它能看见；它还会判「锚点解析出的目录里其余技能有没有被 excludedSkills 排掉」。
node tools/check-subplugin-deploy.mjs   # 部署一致性：计划自证 + 两份安装脚本都只消费 deploy-plan 的表 + 脚本里没有第二份手写清单 + 两份脚本的旧技能清理表逐项相同（exit 0 通过 / 1 有 ERROR / 2 读不到安装脚本）
# 为什么非跑不可：清单漏一个文件，装进 profile 后 index.mjs 的静态 import 解析不到，dsh 启动即 ERR_MODULE_NOT_FOUND 而整个插件不激活
# （真实故障：install.ps1 的 $tbFiles 曾漏 lib\outline.mjs，adg-turn-bookmarks 报 failed to import）。改任何模块的文件集、入口或 dsh.deploy.extra 之后跑一次。
node tools/deploy-plan.mjs --verify     # 计划自身完整（文件都在、闭包没漏、包名唯一）；它不算「装了没装」，只算「该带哪些文件」
node tools/deploy-plan.mjs --list       # 每行一枚：<包名>\t<源目录>\t<文件…>（install.* 的 2b / 4c 段读的就是它）
node tools/deploy-plan.mjs turn-bookmarks   # 单枚的文件，一行一个（posix 分隔）
# 判据分工：计划只负责「算出」，漏没漏由 check-subplugin-deploy.mjs 判 —— 它第一件事就是 planAll() + verify()。
node tools/check-section-order.mjs      # 段次序契约：100 < 810、shadow 段号与 settings 镜像逐项相等、
# 每处 .section( 都在 WRITERS 表里登记过（登记数变了也报）、delegate 的 persona 次序不许写死数字
node tools/check-overlay-layers.mjs     # 覆盖层层号契约：四带 30 / 100 / 1199 / 2147483000，未登记的 z-index 即 ERROR；
# 跨包同号只给 WARN（同层靠 DOM 顺序是允许的），局部叠放（-1 / 1 之类）登记在 LOCALS 且不许落进任何一带
node tools/vendored.mjs --check         # 七份 lib/settings-file.mjs 逐字节等于作者版；漂移即 ERROR 并报第一处不同的行
node tools/vendored.mjs --write         # 改完作者版用它覆盖全部副本；node tools/vendored.mjs --list 看登记表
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

退出码：`check-preset.mjs` — `0` 通过（允许有 WARN）/ `1` 有 ERROR / `2` 目标不存在或不是普通文件；stdout 里两行摘要是 `体积旋钮（生效值）` 与 `裁剪后实际吐出（按生效配置算）`。`gen-preset-bundle.mjs` — `0` 成功 / `1` 输入缺失、形状不符或不认识的旗标（错误在 stderr；两个旗标叠加合法）。`check-bundle-flavor.mjs` — `0` 断言成立 / `1` 有 ERROR（生成物里残留 `**本会话的上下文工具` 旧说明、`- id: agent` 委派行不恰好一条、`compaction-basic` 的 `auto` 值或有无与该味道不符）/ `2` 参数、味道键或文件不对。`has-bundle.mjs` — 每 profile 一行 `<name>\t<0|1>`（1 = 挂着）：`0` 正常输出（命中与未命中都只是数据，它**不因某个 profile 没挂那个包而失败**）/ `2` **用法错**（参数不成对等：缺 `profilesDir`、一个 profile 都没给、`--package=` 为空）。`resolve-flavor.mjs` — `0` 成功 / `2` 不认识的旗标、位置参数，或 `--list` 与别的参数混用。`flavors.mjs` 不是 CLI，没有退出码。`deploy-plan.mjs` — `0` 计划完整（`--list` 与单枚查询恒 `0`）/ `1` 有 ERROR（文件不在、闭包漏了被 import 的本地文件、包名重复）/ `2` 用法错或读不到 `subplugins/`。`check-subplugin-deploy.mjs` — `0` 通过（可带 WARN）/ `1` 有 ERROR（计划自身不完整、某份安装脚本没调用 `deploy-plan.mjs`、某份脚本里还留着第二份手写清单、两份脚本的旧技能清理表不一致或缺失）/ `2` 读不到 `install.ps1` 或 `install.sh`。`check-section-order.mjs` — `0` 通过 / `1` 有 ERROR（契约号被改、100 < 810 散了、`.section(` 写者没登记或登记数变了、delegate 把次序写成字面数字）/ `2` 读不到受检文件。`check-overlay-layers.mjs` — `0` 通过（跨包同号给 WARN）/ `1` 有 ERROR（层号被改、越出所属带、同包同号、未登记的 `z-index`、登记项在源码里找不到）/ `2` 读不到 `subplugins/` 或受检文件。`vendored.mjs` — `0` 通过（`--list` 恒 `0`）/ `1` 有 ERROR（副本缺失、字节不等、有未登记的副本）/ `2` 用法错或读不到作者版。`check-skill-root.mjs` — `0` 通过 / `1` 有 ERROR（锚点解析失败、目录里没有 `dsh-doc`、`SKILL.md` 的 `name:` 对不上、目录里有没被 `excludedSkills` 排掉的技能、兜底分支抛错或指向一个真实存在的目录）/ `2` 读不到 preset、或 PATH 上没有 dsh 垫片且没给 `DSH_ANCHOR`。`check-dsh-compat.mjs` — `0` 通过 / `1` 有不兼容（`engines.dsh` 不一致或不接受这棵安装树的版本、被引用的 `@deepseek-ai/*` 包缺失）/ `2` 找不到或读不了安装树。`check-dsh-home.mjs` — `0` 通过 / `1` 有可跑命令把 `${DSH_HOME:-~/.dsh}` 前缀塞进双引号 / `2` 读不到扫描根。`check-dsh-dom.mjs` — `0` 通过 / `1` 有 DOM 契约缺失 / `2` 找不到或读不了安装树（没有 dsh-client-*/lib/client.js）。`check-dsh-upgrade-guide.mjs` — `0` 已产出报告 / `2` 参数缺失或读不到 upgrade-guide。`precheck-upgrade.mjs` — `0` 一、二硬关通过（第三关筛查不判失败）/ `1` 有硬关未通过。全部零依赖，不需要 `node_modules`。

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
7. **部署计划只有一个推导处，两份安装脚本只许消费它。** 文件集由 `tools/deploy-plan.mjs` 从每个模块 `package.json` 的 `files` / `main` / `exports` / `dsh.*` 与相对 import 闭包算出；`install.ps1` 与 `install.sh` 的 2b 段（拷稳定副本）/ 4c 段（逐 profile 装）都只读这张表，**禁止再写第二份「拷哪些文件」清单** —— 三处手抄实测出过两次事：`$tbFiles` 漏 `lib\outline.mjs` ⇒ 插件启动即 `ERR_MODULE_NOT_FOUND`；尾部 `$stableSpecs` 漏 `adg-super-power` ⇒ 那一枚的稳定副本从此没有任何人核，且不报错。
   来源：清单漏一个文件，那个模块装进 profile 后运行期静态 import 解析不到，dsh 启动即 `ERR_MODULE_NOT_FOUND`、整个插件不激活；`package.json` 的 `files` 是给 npm pack 用的，安装脚本的清单是另一份，两边漂移不报错、只静默少文件；**靠 `exports` / `dsh.bundle.patch` 加载的文件（如 `client.js`）不在 import 图上，只有「读 `main`/`exports`/`dsh.*`」这条判据抓得住**。载体：[机检] `node tools/check-subplugin-deploy.mjs` ⇒ exit `0`；四个负例（删计划里的文件 / sh 回填清单 / ps1 回填清单 / 脚本不消费计划）都要 exit `1` 并指名。
8. **提示词段次序是跨包契约：`skill-inject` 的 100、`tool-parallel` 的 810（落在平台工具段 800 之后）；shadow 段用平台的 -1000 / 10000 / 10100。** `super-power` 已不占 section（改走 `agent/pre-step` 追加 user 消息，`source.kind='super-power'`），不要把它旧的 99 / 101 加回 `systemPrompt`。改号不报错，只会让正文顺序悄悄变掉，而那没有任何日志。新增一处 `.section(` 必须先在 `WRITERS` 表里写清它插在哪。
   来源：「落在 800 之后」与 shadow 段号此前只写在各自注释里、没有主人；super-power 已于 2026-12-17 退出 section、改走 pre-step，载体：[机检] `node tools/check-section-order.mjs`。
9. **覆盖层层号是跨包契约：四带 `30` 页内装饰 / `100` 浮层 / `1199` 控件弹层 / `2147483000` 置顶。** 十九个子插件把 `<style>` 注入同一个 `document`，层号是共用的命名空间；新增 `z-index` 必须在 `LAYERS`（跨包层）或 `LOCALS`（容器内部叠放）里登记，**跨包同号只给 WARN** —— 同层靠 DOM 顺序是允许的（`super-power` 的 30 与 `maximize` 的 `.mz-dock` 30、`pinned-sessions` 的 100 与 `subagent-mgm` 的 `.smgm-menu` 100 都是这种有意的同层）。
   来源：改一个不报错，只会让某个浮层悄悄钻到别人下面或压住别人；载体：[机检] `node tools/check-overlay-layers.mjs`。
10. **`lib/settings-file.mjs` 是 vendored 副本，作者版在 `tools/vendored/settings-file.mjs`。** 七个包各存一份是硬需求（profile 里可能只装了其中一个，import 不到别的包），但改副本必漏；改作者版、跑 `node tools/vendored.mjs --write`，`--check` 用字节哈希判等。各消费方**自己的业务读取**（读哪几个键、缺项回落什么）仍住各自的 `lib/user-settings.mjs` —— 那是刻意分叉该住的地方（`harness-identity` 的「读不出就开」、`tool-timeout-mgm` 的「trim 后接受」）。
   来源：同一段「文件名 / 落点优先序 / 宽容信封 / 两个 coercer」曾在七个包里各一份、已文本分叉；载体：[机检] `node tools/vendored.mjs --check`。
11. **`engines.dsh` 只有一条，20 份清单逐字相同**（19 个子插件 + `preset/bundle.package.json`），且它必须接受当前 dsh 的版本：dsh 用 `semver.satisfies(运行时版本, engines.dsh, { includePrerelease: true })` 判，不满足就是 `incompatible-version`（插件不加载，Web 里表现为那个插件静默不在）。升级预检就把新线加进同一条范围（`^旧 || ^新`），别把旧线删早了 —— 本机还在旧线时插件要靠它继续加载。
    来源：`@deepseek-ai/dsh-app-boot` 的 `evaluatePluginDshRequirements`（读它时逐字核过 satisfier 的选项）；载体：[机检] `node tools/check-dsh-compat.mjs` + `node --test tools/check-dsh-compat.test.mjs`。

## 上下文工具组（运行期补入，唯一映射表）

**上下文工具名既不许进 `preset/agent.cordis.yml`，也不许进生成物：`delegate` 在派发那一刻把它们自动补进那次委派的工具集合。** 名单唯一源是 `subplugins/delegate/lib/context-tools.mjs` 的 `CONTEXT_TOOL_GROUPS`（billion-context → `compress` / `decompress` / `search_context` / `acp_status`，同属该插件的 `acp_cache` 故意不给子代理；save-token → `save_token_expand`；compaction-weave → `context_compact` / `history_list` / `history_search` / `history_read`；dsh-adg-compact → `fold` / `unfold` / `recall` / `budget` / `delay`）。`tools/flavors.mjs` 只从这张表取**包名**；`tools/check-preset.mjs` 直接 import 这张表建"手写即 ERROR"的名单（四组全覆盖，含没有构建期味道条目的 `dsh-adg-compact`）。构建期只剩味道目录与 bili 的 `compaction-basic.auto=false` 两件事。

所以本模块的两个校验各钉一头：`check-preset.mjs` 判"名字没被手写进委派行的 `allow:`"（四组全覆盖；射程就到这里）；`check-bundle-flavor.mjs` 判"生成物里没残留那段会让模型照抄的旧说明"—— 它只 grep `**本会话的上下文工具` 一个 marker，不逐名扫描（理由见上一节）。**补什么由这台机器的 `restrictableNames` 决定**（平台 `restrict()` 用的同一张校验表），装与卸在下一次派发就跟上 —— 不要试图在安装脚本或构建期固化名单，也不要为了"让子代理拿到某个工具"来改本模块。

**改三个旋钮插件的版本 / 包名 / 键集 → 同步 `FACTORY_DEFAULTS` 与 `EXPECTED_ROWS` 的 `name` / `allowedKeys`，并重跑 `node tools/check-preset.mjs`**。`EXPECTED_ROWS` 里每行的 `name` 是期望包名、`allowedKeys` 是该插件 `config:` 认的全部键，`FACTORY_DEFAULTS` 记的是它该有的出厂值。不同步的后果两边都是缺陷：**合法配置被拦下**，或**整行挂载失败被放过**。来源：`@deepseek-ai/dsh-*` 的包名会随 dsh 升级改名，插件也会加删键。载体：[机检] 改完跑 `node tools/check-preset.mjs` ⇒ **exit 0**（ERROR 必须为 0），且报告里委派行清单非空、旋钮生效值行与插件的出厂默认值一致。

## 文档（真相与判据）

本模块三份文档：`tools/AGENTS.md`（本文件，路由）→ [design.md](design.md)（设计、不变量与数据模型）→ [testing-guide.md](testing-guide.md)（用例全表、迁移矩阵与未观测项）。三份都进 git、改了就原地更新，不建「最新稿」；过程件住 `.gitignore` 排除的 `docs-work/`，交付前清空。**文件在哪、各文件讲什么由 `dk` 代码索引覆盖（`.dk/map.txt` 每个文件一张卡），本模块不再另抄清单**；给人看的说明在根 `README.md`。

## 生效方式

十八个脚本都**无常驻状态、也没有安装步骤**：改完存盘，下一次运行就是新版本（`node tools/check-preset.mjs` 直接读仓库里的 `preset/`）。三处例外：① 已经生成的 `bundle/` 产物**不会自动跟随**脚本改动，要重跑 `node tools/gen-preset-bundle.mjs`（或重跑 `install.ps1` / `install.sh`，它们每次安装都重跑生成器）；② 改 `KNOWN_TOOLS` / `FACTORY_DEFAULTS` / `EXPECTED_ROWS` 之后必须重跑 `node tools/check-preset.mjs`，复核委派行清单与旋钮生效值，且 **ERROR 必须为 0**；③ 改 `vendored/settings-file.mjs`（作者版）之后必须跑一次 `node tools/vendored.mjs --write`，否则七份副本当场漂移、`--check` 报 ERROR。

脚本本身不参与运行期，所以改它们不需要重启 dsh；要让新的生成物在会话里真正生效，走 `preset/AGENTS.md`「生效方式」的口径：重装 bundle → 重启 dsh → 新对话验收。

## pstack 上游镜像（pstack-upstream.mjs）

`skills/` 里的 60 个 pstack 技能不是手写稿：它们来自 `cursor/plugins` 的 pstack 0.15.51 快照，DSH 适配住 `tools/pstack-adaptation/<slug>.patch`，身份和全量 sha256 住 `tools/pstack-upstream.lock.json`。改 pstack 技能或升级上游都只走它：`node tools/pstack-upstream.mjs verify` 是本地门，`check | plan <sha> | apply <sha> | resolve <sha> <file> --take … | continue <sha> | abort <sha>` 由 `.agents/skills/pstack-upgrade/SKILL.md` 手工触发。它不调用 `install.*`、不写 `$DSH_HOME`、不 git commit/push。
