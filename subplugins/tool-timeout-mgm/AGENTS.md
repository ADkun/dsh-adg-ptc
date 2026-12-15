# AGENTS.md — tool-timeout-mgm（Adg run_code 超时调节插件）

本模块 = 一个 dsh 插件包 **adg-tool-timeout-mgm**：它**不注册任何工具**，只在全局层挂一个 **tools/execute** 监听器 —— 每次 **run_code** 出队前，把设置页里的 **runCodeTimeoutSeconds**（默认 300 秒、范围 1–3600）同步进 PTC 运行时的 **config.timeoutMs**（并保证 **maxTimeoutMs** 不小于它），使"省略 timeoutMs 的 run_code"以该值为默认执行预算。机制、不变量与取舍见 [design.md](design.md)；验证用例见 [testing-guide.md](testing-guide.md)。

**为什么本模块有独立文档**（三样信号都在）：有独立于仓库根的命令（node --test test）；有模块特有红线（免重启实时生效、只读设置文件不 import adg-settings、绝不因同步失败阻断工具执行）；有跨模块路由（install.ps1 部署它；subplugins/settings/lib/schema.mjs 是它读的那个键的真相，两边靠漂移用例钉住）。

三个名字**不同名也不同物**，别串：

| 名字 | 值 | 用在哪 |
|---|---|---|
| 包名 | adg-tool-timeout-mgm（index） | profile 的 dependencies 与 dsh.profile.bundles、subplugins/tool-timeout-mgm/cordis.patch.yml 的 name |
| 行 id（= 插件模块的 export const name） | adg-tool-timeout-mgm | subplugins/tool-timeout-mgm/cordis.patch.yml 的 id |
| 设置的键 | runCodeTimeoutSeconds | subplugins/settings/lib/schema.mjs 的 FIELDS（键名真相）；本插件只**读**设置文件、不 import adg-settings |

## 命令

下列命令的 cwd 都是仓库的 subplugins/tool-timeout-mgm/ 目录：

    node --test test                         # 单元测试：不碰真机、不起进程，安全
    node --test --test-isolation=none test   # DSH 沙箱（workspace-write）里必须加这个 flag

零第三方依赖：只用 Node 内建模块。没有构建步骤 —— main 直接指 ./index.mjs。

## 红线

每条一行结论 + 就地理由 + 来源与载体。**违反即返工。**

- **R1 不许注册任何工具、不许有自己的设置文件。** 本插件只读 adg-settings 的那份 adg-settings.json，把值同步进运行时。理由：它是一项"默认预算"的调节器，不是新工具；自存一份状态就会和设置页各说各话。载体：[评] 读 index.mjs 只有 tools/execute 监听；[机检] 仓库根 node tools/check-preset.mjs（exit 0）。
- **R2 键名 / 默认值 / 界的真相只在 subplugins/settings/lib/schema.mjs；本模块只读**文件**、不许 import adg-settings。** 理由：profile 可能只装本插件、没装设置页，import 一个解析不到的包会在挂载期把整个插件炸掉。载体：[机检] subplugins/settings/test 的「漂移: run_code 超时一项…」用例（默认值 / 界 / 设置文件名两边相等）；cd subplugins/tool-timeout-mgm && node --test test。
- **R3 免重启实时生效**：每次 run_code 出队前都重读一次设置文件并同步。理由：设置页保存即生效是本仓库的既有口径（subplugins/settings/AGENTS.md R11）；只靠 apply 时读一次会要求重启才生效。载体：[机检] apply.test.mjs 的「每次 run_code 出队前再同步」用例。
- **R4 绝不因同步失败阻断工具执行**：读文件 / 改 config 的异常一律吞掉，next() 照常调用。理由：超时调节是附加行为，一项读不到的设置不该让 run_code 本身报错。载体：[机检] apply.test.mjs 的「执行器异常被吞掉，next() 仍被调用」用例。
- **R5 不写死本机绝对路径、不弹通知、不碰 profile 真文件。** 理由：仓库红线；设置文件落点由 settingsFile() 从 DSH_PROFILE_DIR / DSH_HOME / homedir() 推出。载体：[评] 读 lib/user-settings.mjs 的 settingsFile()。

**`lib/settings-file.mjs` 是 vendored 副本**（作者版 `tools/vendored/settings-file.mjs`，六个包逐字相同，`node tools/vendored.mjs --check` 判等）：改它要改作者版再 `node tools/vendored.mjs --write`。本模块自己的业务读取在 `lib/user-settings.mjs`，其中一处**刻意分叉**：`clampSeconds` 接受 trim 后的数字串（settings 的 `integer` 判据不 trim —— 页面写进来的一定是纯数字，trim 只是为了容忍手改）。

## 文档（真相与判据）

本模块三份文档：subplugins/tool-timeout-mgm/AGENTS.md（本文件，路由）→ [design.md](design.md)（机制、不变量、取舍）→ [testing-guide.md](testing-guide.md)（用例与未观测项）。三份都进 git、改了就原地更新。文件在哪、各文件讲什么由 dk 代码索引覆盖。

## 生效方式

**是 dsh 插件，装进 profile 之后必须重启 dsh**（loader 按解析路径缓存 ES 模块），再新建对话验收。判据分三层，缺一层就不算生效：

1. **包在不在**：<DSH_HOME>/plugins/adg-tool-timeout-mgm/（稳定副本）与 <profile>/node_modules/adg-tool-timeout-mgm/package.json（真目录）。
2. **被选没被选**：该 profile 的 dependencies 与 dsh.profile.bundles 里都有 adg-tool-timeout-mgm —— 装了 ≠ 被选中。
3. **运行期生效没生效**：只有重启 dsh 之后才能观测 —— 见 testing-guide.md 的「未观测」。

部署由 `install.*` 的 2b 段（把 `subplugins/tool-timeout-mgm/` 拷到用户根的稳定副本）与 4c 段（逐 profile `dsh plugin add file:<稳定副本>` + 读回断言三格）完成；两份脚本都没有手写清单，文件集由 `tools/deploy-plan.mjs` 从本模块 `package.json` 推导，`install.sh` 同样覆盖。改了仓库里 `subplugins/tool-timeout-mgm/` 的源码**必须重跑一次 `install.*`**。
