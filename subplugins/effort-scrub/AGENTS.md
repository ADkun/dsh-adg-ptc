# AGENTS.md — effort-scrub（`adg-effort-scrub` 模型位拖动改推理等级）

本模块 = 一个 dsh 插件包 **adg-effort-scrub**，两半各干一件事：

- **浏览器半边**（`client.js`）：在 composer 的模型位上接住指针手势 —— 按住左键左右拖，连续改当前会话的推理等级（填充条 1:1 跟手、档位按最近档判定），模型位上方浮出星云滑块；**松手才提交一次**，未达 6px 位移阈值时完全让位给原生点击（照旧开菜单）。
- **宿主半边**（`index.mjs`）：**空的**。不注册工具、不开路由、不落盘 —— 它只占住「这个包是一个合法 cordis 插件」的形状。

**为什么本模块有独立文档**（三样信号都在）：有独立命令（`cd subplugins/effort-scrub && node --test test`）；有模块特有红线（只认公开 DOM 契约、一次拖动只提交一次、失败必须自己收起）；有跨模块路由（`install.ps1` 部署它，且消费两个上游契约）。

## 五个名字（不同名也不同物，别串）

| 名字 | 值 | 用在哪 |
|---|---|---|
| 包名 | `adg-effort-scrub` | profile 的 `dependencies` 与 `dsh.profile.bundles`、`cordis.patch.yml` 的 `name:`、`package.json` 的 `name` |
| 行 id（= `export const name` = 浏览器工厂 id） | `adg-effort-scrub` | `cordis.patch.yml` 的 `id:`；`client.js` 的 `__ModuleLoader__.load({ id })` |
| 提示标记键 | `adg-effort-scrub.hint` | `client.js` 的 `HINT_KEY`（`localStorage`，唯一的持久化） |
| DOM 契约 | `[data-provider-id]` / `[data-model-id]`（模型名 span）、按钮的 `aria-haspopup="menu"`、`[data-conversation-session]`（会话号） | `client.js` 的 `triggerOf` / `sessionIdOf` |
| 工具名 | **无**（不注册工具） | 不进 preset 的任何 `allow`，也不进 `delegate` 的 `tools` |

## 命令

cwd 都是仓库的 `subplugins/effort-scrub/`：

```sh
node --test test                        # 33 个用例：纯函数 + 源码契约 + 假 DOM 真跑 mount()
node --test --test-isolation=none test  # dsh 沙箱（workspace-write）里必须加这个 flag
node tools/check-subplugin-deploy.mjs   # 改过 install.ps1 清单或本包文件后必跑（在仓库根）
```

零第三方依赖：只用 Node 内建能力；`client.js` 不 `require` 任何模块、不自带 import。没有构建步骤，`main` 直接指 `./index.mjs`。

## 红线

- **R1 一次拖动只准提交一次；拖动中禁止调用 `select`。** 理由：每次 `select` = 1 次 RPC + 1 条会话事件 + 1 次全局默认模型保存，没有节流；逐档提交会写四遍并让官方按钮闪 loading。载体：[机检] `test/runtime.test.mjs` 的 R2。
- **R2 未达位移阈值的那次点击必须原样抵达官方按钮。** 理由：模型位的主职责是开菜单；手势是附加的，不能把它挤掉。载体：[机检] R1 用例 + 真机 M2。
- **R3 失败必须自己收起（ERR_HOLD 内回到 Idle）。** 理由：用户实测过原型里「提交失败后窗口卡着不消失」—— 一个停住的浮层会盖住输入框、且看不出该做什么。载体：[机检] R5 用例。
- **R4 档位与当前值只来自 `ctx.modelDirectories` 的快照，禁止解析 `title` / `aria-label`。** 理由：模型名本身就含「 · 」（如 `DeepSeek V4.1 Flash 1017 · i2yun`），切分必错；且文案会随语言变。载体：[评] 读 `source()` 的实现。
- **R5 只认公开 DOM 契约，禁止类名选择器（构建期哈希）与读别的插件的内部。** 理由：类名每版都变，`data-*` 不会。载体：[机检] `test/contract.test.mjs` 的 C1。
- **R6 锚点 / 服务 / 档位任一不满足 → 一条监听都不挂、一个像素都不画。** 理由：失效形态必须是「和没装一样」，不能是「点了没反应」或「画了个空滑块」。载体：[机检] R3 用例。
- **R7 `dispose()` 必须把 8 个监听、3 个定时器、3 个 DOM 节点全撤干净。** 理由：插件卸载后还在偷听 pointerdown 会拖慢每个点击。载体：[机检] R6 用例。
- **R8 不写死本机绝对路径、不 `!important`、不 `require`、不开路由、不发网络请求。** 理由：源码出现盘符路径就换了机器跑不了；`!important` 会污染官方样式。载体：[机检] C2 / C3。

## 跨模块路由

| 你要做什么 | 先读 | 再读 |
|---|---|---|
| 改拖动映射 / 档位判定 / 橡皮筋 | `client.js` 的 `bandIndex` / `positionFor` / `dragPosition` | [design.md](design.md) 的「核心数据模型」+ [testing-guide.md](testing-guide.md) 的 P1–P3 |
| 改档位口径（Default 行、defaultEffort） | `client.js` 的 `levelsOf` / `currentIndexOf` / `choiceFor` | 官方 `dsh-client-ui-model-selection` 的 `effortChoices` / `chooseEffort`（同口径的唯一真相） |
| 改读快照 / 换 store 实现 | `client.js` 的 `snapshotOf`（官方只有 `getSnapshot()`，没有 `get`/`peek`） | `test/pure.test.mjs` 的 P9 |
| 改配色 / 背景光晕 | `client.js` 的 `PALETTE` / `colorAt` / `glowOf` / `rampFor` | `test/pure.test.mjs` 的 P7 / P11 / P12 + `design.md` 的「配色是一条连续色带」 |
| 改浮层外观 / 文案 / 时长 | `client.js` 的 `CSS` 与 `LINGER` / `ERR_HOLD` / `HINT_DELAY` | [design.md](design.md) 的「非功能红线」+ 渲染台 `_tmp/effort-scrub/harness.html`（原样加载 client.js，改了就能在浏览器里看） |
| 改锚点判定 | `client.js` 的 `triggerOf` / `sessionIdOf` | `test/runtime.test.mjs` 的 `stage()`（同一套契约的假 DOM） |
| 改装载方式 | `install.ps1` 的 2b-14 / 4c-28 / 4c-29 | （同 scroll-memory 的装法：稳定副本 + `dsh plugin add` + 读回断言三格） |

## 文档（真相与判据）

`subplugins/effort-scrub/AGENTS.md`（本文件，路由）→ [design.md](design.md)（对象、状态机、不变量、红线理由）→ [testing-guide.md](testing-guide.md)（用例、迁移矩阵、契约测试、未观测项）。三份都进 git、改了就原地更新；过程件住 `.gitignore` 排除的 `_tmp/`。**文件在哪、各文件讲什么由 `dk` 代码索引覆盖**；给人看的说明在根 `README.md` 与根 `roadmap.md`。

## 生效方式

| 改了什么 | 怎么生效 | 怎么复核 |
|---|---|---|
| `subplugins/effort-scrub/` 任何文件 | 重装子插件（`install.ps1` 第 2b-14 / 4c-28 / 4c-29 步，或 `dsh plugin --profile <p> add "file:<稳定副本>"`）—— **首次装进 profile 那一次要重启 dsh**（让客户端加载新包）；之后改界面半边（`client.js`）**既不用重启、也不用刷新页面**就生效（2026-12-14 用户验收确认：改完直接在模型位上拖就是新行为） | `cd subplugins/effort-scrub && node --test test`；再按 [testing-guide.md](testing-guide.md) 的「真机闭环」M1–M6 逐条走 |
| 只改浮层样式常量 | 同上：改完不用重启、不用刷新，直接看外观变没变 | 真机 M1 / H2：外观是否变 |
| 本模块任何 `.md` 文档 | 立即生效（只是文件） | `node skills/adg-doc-criterion/scripts/check-docs.mjs .` 与 `dk_check` |

**状态**：已装进 `web` profile（`dependencies` + `dsh.profile.bundles` + `node_modules` 三格齐），真机闭环 M1–M6 于 2026-12-14 逐条走通、**需求验收通过**（记录见 [testing-guide.md](testing-guide.md) 的「真机闭环」）。
