# AGENTS.md — tool-parallel（`adg-tool-parallel` 并行执行提示插件）

本模块 = 一个 dsh 插件包 **`adg-tool-parallel`**：**不注册任何工具**，在全局层监听 `agent/created`，对**每个** agent（调度者与子代理都算，不按 preset、不按呈现模式设门槛）在**它自己的 scope** 上注册一段「并行执行」的系统提示词 section。设计与不变量见 [design.md](design.md)，验证见 [testing-guide.md](testing-guide.md)。

**它解决的什么**：一次模型输出里可以发**多个**工具调用，平台按每个工具**自己的并发安全声明**调度它们（声明了并发的并行跑，没声明的一律独占形成 barrier）。但模型常常不知道这件事，把本可一次并行发完的活拆成好几轮 —— 每多一轮就多一份上下文、多一次等待。这段话进系统提示词，是**机制保证**（不用模型调任何工具、也不靠模型自觉去 `read`），对**所有**会话都成立：标准呈现（native 执行器）同样是这条并发通道。

**PTC 只是特例，不是门槛**：PTC 呈现的会话里，所谓"一次输出里多发"要落到「同一次 `run_code` 程序里并发 `await tools.x()`」，所以给它的正文**多一句**特例（`PTC_NOTE`）。呈现模式由 `isPtcAgent` 判定，但**它只用来选正文变体**，不再决定注不注入。

**为什么改名**（原 `adg-ptc-parallel` / `subplugins/ptc-parallel/`）：早先只对 PTC 呈现的 agent 注入、正文通篇讲 PTC 与 `run_code`；现在口径改成"通用并发指引 + PTC 特例"。包名 / 行 id / section 名 / 部署目录 / 安装脚本一起改，旧包由 `dsh plugin --profile <p> remove adg-ptc-parallel` 卸载（顺序见根 `README.md` 的安装节与本文「生效方式」）。

**为什么本模块有独立文档**（三样信号都在）：有独立命令（`cd subplugins/tool-parallel && node --test test`）；有模块特有红线（判定只准用公开 API、正文不许写死工具名与上限、异常一律按通用变体走）；有跨模块路由（`install.ps1` 部署它）。

三个名字**不同名也不同物**，别串：

| 名字 | 值 | 用在哪 |
|---|---|---|
| 包名 | `adg-tool-parallel` | profile 的 `dependencies` 与 `dsh.profile.bundles`、`subplugins/tool-parallel/cordis.patch.yml` 的 `name:`、`package.json` 的 `name` |
| 行 id（= 插件模块的 `export const name`） | `adg-tool-parallel` | `subplugins/tool-parallel/cordis.patch.yml` 的 `id:` |
| section 名 | `adg:tool-parallel` | 注册到 agent scope 上的那一段（**不是**工具名） |
| 工具名 | **无**（本插件不注册工具） | 不进 preset 的任何 `allow`，也不进 `delegate` 的 `tools` |

## 命令

下列命令的 cwd 都是仓库的 `subplugins/tool-parallel/` 目录：

```sh
node --test test                        # 单元测试：判定 + 正文常量与变体 + 动态工具清单 + 假 ctx 接线 + 文件契约，零依赖、零副作用
node --test --test-isolation=none test  # DSH 沙箱（workspace-write）里必须加这个 flag
```

零第三方依赖：只用 Node 内建能力与两个仓库内文件（`index.mjs` / `lib/guide.mjs`）。没有构建步骤 —— `main` 直接指 `./index.mjs`。**没有 `node_modules` 依赖**：本模块不 import 任何 `@deepseek-ai/*` 包（平台契约按 [design.md](design.md) 第 5 节抄录的字段名写死判据），所以仓库根的解析桥对本模块不是前提。

## 红线

每条一行结论 + 就地理由 + 来源与载体（`[机检]` 给命令与期望判据，`[评]` 给评审判据）。**违反即返工。**

- **R1 判定只准用公开 API，且**只用于选择正文变体**，不准再拿它当注入门槛。** 判定走 `ctx.get('tools').selectExecutor(agent).describe(tools.definitions(agent))`，看结果 `knownNames` / `schemas` 里是否含 `run_code`（先查 `knownNames`，兜底查 `schemas`）；scope 一律传 **agent 对象本身**。理由：呈现只决定"要不要多一句 `run_code` 特例"，注入本身对**每个** agent 都发生 —— 并发调度是平台通用能力，标准呈现一样有。禁止改用内部实现、内部字段或猜测。来源：design.md 第 3.1 节 + I1。载体：[机检] G1–G7 / W3 / W4 / W9 / W10。
- **R2 判据抛错一律当"不是 PTC"，用通用正文 —— 不是不注入。** `selectExecutor` 无执行器时抛 `ToolExecutorUnavailableError`，PTC 执行器的 `describe` 要现造传输层（取 PTC runtime），缺服务时**会抛错**。理由：判据拿不到时宁可少一句特例，也不让整段通用并发指引缺席，更不该把一段讲 `run_code` 的话塞进没有 `run_code` 的会话。来源：design.md 的 I2。载体：[机检] G2 / G7 / W6。
- **R3 正文只写在 `lib/guide.mjs` 一处，分三块：主体 `GUIDE_TEXT`（通用，常量）、特例 `PTC_NOTE`（一句，仅 PTC 变体追加）、过渡 `CLASSIFICATION_NOTE`（清单现算说明）。** 理由：正文是操作指引（平台并发语义不随会话变化），另抄一份就是漂移源。来源：design.md 的 I3。载体：[机检] S1 / S4 / S5 / S6。
- **R3b 禁止把工具名清单（或并发上限数字）写死进正文或文档。** 理由：写死即过期 —— dsh 升级新增工具、agent 的工具面变化，那份清单立刻作废，模型会拿过期清单下结论（「这个能并发」其实早变了）。要清单就现算：每次组装提示词时从 `tools.view(scope).visible` 算出来。**唯一例外**：`run_code` 只许出现在 `PTC_NOTE` 那一句里（它就是那句特例的主语）。来源：design.md 的 I3 / I6 / I11。载体：[机检] S1 / S2（不得出现写死的上限数字）/ S3（`GUIDE_TEXT` 与 `CLASSIFICATION_NOTE` 不得出现任何工具名）/ S5（`PTC_NOTE` 剔掉 `run_code` 后不得有其它工具名）。
- **R4 禁止在本插件里注册任何工具。** 理由：它只是提示词的一部分，不是能力面的一部分 —— 不进 `KNOWN_TOOLS`、不进任何 `allow`、不进 `delegate` 的 `tools` 名单。来源：design.md 的 I4。载体：[评] 读 `index.mjs` 的 `inject` 与 `apply`（只有 `systemPrompt` 与一个 `agent/created` 监听器）。
- **R5 禁止把本插件行写进 `preset/agent.cordis.yml`。** 理由（2026-12-03 重写）：本段是**每个 agent 都要有**的通用操作指引，落全局层一行已足够；preset composition 里的 scoped section 还会经 composeFrom 一并落到子代理（agent-preset-registry 的 join 把子代理 scope 直接绑到 generation scope），在 preset 里再注册一次等于**重复注册**，且对子代理到底挂在哪一层说不清。来源：design.md 第 2 节。载体：`subplugins/tool-parallel/cordis.patch.yml` 顶注；`node tools/check-preset.mjs`（preset 里没有它就是对的）。
- **R6 禁止在 preset 里再注册一次同名插件行。** 理由：本插件的 patch 行落**全局层**（无 scope），同层重名注册会直接失败 —— 那会拖垮**整个 profile 的插件加载**，不是"多一个监听器"。来源：design.md 第 2 节。载体：[机检] C1（`cordis.patch.yml` 的 `- id:` 与 `index.mjs` 的 `export const name` 逐字一致）。
- **R7 禁止只装包、不写 `dsh.profile.bundles`（或反过来）。** 理由：bundle 装载只遍历该列表；只写列表而包装不上会让这个 profile 启动报错。来源：与 `subplugins/notify/AGENTS.md` 的 R7 同源。载体：[机检] `install.ps1` 第 4c-13 步的读回断言三格（`node_modules` 里是真目录 + `dependencies` + `dsh.profile.bundles`）。
- **R8 禁止写死本机绝对路径。** 理由：本模块落点由安装脚本按环境变量解析，源码里出现盘符路径就换了机器跑不了。来源：根 `AGENTS.md` 的同类红线。载体：[评] 读 `index.mjs` 与 `lib/guide.mjs`。
- **R9 禁止在正文里写 token 预算 / 次数上限。** 理由：与根 `AGENTS.md` 红线 4 同源 —— 那是把注意力从"做对"挪到"少写"。来源：根 `AGENTS.md`。载体：[评] 读 `lib/guide.mjs` 的 `GUIDE_TEXT` / `PTC_NOTE`。
- **R10 禁止为了装/换插件去杀或重启正在跑的 dsh。** 理由：宿主进程就是用户正在用的会话；宿主占着 `node_modules` 时 `pnpm` 报 `os error 32` 是**预期**。载体：[评] 按「已知限制」口径如实报告并继续（`install.*` 也是这么做的）。

## 跨模块路由

| 你要做什么 | 先读 | 再读 |
|---|---|---|
| 改判定口径 / section 名 / order / 正文变体选择 | [design.md](design.md) 的「核心数据模型」 | [testing-guide.md](testing-guide.md) 的「用例总表」 |
| 改正文（通用主体 / PTC 特例 / 过渡句） | `lib/guide.mjs` 的 `GUIDE_TEXT` / `PTC_NOTE` / `CLASSIFICATION_NOTE`（唯一事实源） | 本文件 R3、R3b |
| 改装载形状 | `install.ps1` 的第 2b-6 / 4c-12 / 4c-13 步 | （同一种装法：稳定副本 + `dsh plugin add` + 读回断言三格） |
| 想在别的 preset 里也有这一段 | 什么都不用做 —— 它已经是全 agent 的 | 本文件 R1（判定不是门槛） |

## 文档（真相与判据）

本模块三份文档：`subplugins/tool-parallel/AGENTS.md`（本文件，路由）→ [design.md](design.md)（设计、不变量）→ [testing-guide.md](testing-guide.md)（用例全表与未观测项）。三份都进 git、改了就原地更新，不建「最新稿」；过程件住 `.gitignore` 排除的 `docs-work/`，交付前清空。**文件在哪、各文件讲什么由 `dk` 代码索引覆盖（`.dk/map.txt` 每个文件一张卡），本模块不再另抄清单**；给人看的说明在根 `README.md`。

## 生效方式

**与 `browser/` 口径不同，别承诺错**：本模块是 **dsh 插件**，装进 profile 之后**必须重启 dsh**（loader 按解析路径缓存 ES 模块），再在**新建对话**里验收。

判据分三层，缺一层就不算生效：

1. **包在不在**：`<DSH_HOME>/plugins/adg-tool-parallel/`（稳定副本）与 `<profile>/node_modules/adg-tool-parallel/package.json`（真目录）。
2. **被选没被选**：该 profile 的 `dependencies` 与 `dsh.profile.bundles` 里都有 `adg-tool-parallel` —— **装了 ≠ 被选中**。
3. **运行期注册没注册**：只有重启 dsh 之后才能观测。

部署由 `install.ps1` 的第 2b-6 步（把 `subplugins/tool-parallel/` 拷到用户根的稳定副本）与第 4c-12 / 4c-13 步（逐 profile `dsh plugin --profile <n> add file:<稳定副本>` + 读回断言）完成。**注意 `install.sh` 不管本模块**（它连 `turn-bookmarks` / `harness-identity` 也没管）—— Windows 上装本模块走 `install.ps1`。

**改名后的迁移顺序**（旧包 `adg-ptc-parallel` 必须卸掉，否则同一进程里两个插件都注册 section、两个都往系统提示词里塞同类段落）：先 `dsh plugin --profile web remove adg-ptc-parallel` 再按上面的第 2b-6 / 4c-12 / 4c-13 步装新包 → 重启 dsh → 新会话验收。`node_modules` 被宿主占着时报 `os error 32` 属预期，关掉 dsh 的宿主进程之后再删，不要杀进程硬删。

**未观测**：① 重启 dsh 后，**标准呈现（native）会话**的系统提示词里是否真的出现「## 并行执行（一次输出里多做）」段，且正文**不含** `run_code`；量法：重启 → 新建 standard 模式会话 → 让模型读一次自己的系统提示词。② PTC 会话里同一段**多出**那句 `run_code` 特例；量法：同一次重启后新建 Adg 会话读系统提示词。③ 子代理那侧也有这一段（编排器派一个子代理看它的系统提示词）。④ 模型读完之后是否更常一次发多个调用（两种模式各数一次输出里的调用个数；见 [testing-guide.md](testing-guide.md) 的 M5 / M6）。