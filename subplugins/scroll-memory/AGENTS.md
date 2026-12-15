# AGENTS.md — scroll-memory（adg-scroll-memory 会话阅读位置记忆插件）

本模块 = 一个 dsh 插件包 **adg-scroll-memory**，两半各干一件事：

- **浏览器半边**（`client.js`）：记住**每个会话最后的阅读位置**——用「最上面那张可见锚点行 + 它距视口顶的偏移 + 原始 scrollTop」三元组表示——存进浏览器 `localStorage`。下一次打开这个会话时，dsh 会先把视图拉到底（它内存里没有跨重启的记忆），本插件随即起一个有限帧循环，把 scrollTop 对回保存的锚点；**用户一动（滚轮 / 触摸 / 指针 / 翻页键）就立刻收手**，把控制权还给用户。滚动停止时防抖落盘；**贴近底部不记忆**（底部等于 dsh 的默认行为，记它没有意义）。
- **宿主半边**（`index.mjs`）：**空的**。位置只活在浏览器本地，不需要路由、不需要往会话目录落文件、不新增任何持久化。

**不注册任何工具。** 设计与不变量见 [design.md](design.md)，验证与未观测项见 [testing-guide.md](testing-guide.md)。

**为什么本模块有独立文档**（三样信号都在）：有独立命令（`cd subplugins/scroll-memory && node --test test`）；有模块特有红线（只准靠公开 DOM 契约读写 scrollTop、只写浏览器本地、不注册工具）；有跨模块路由（`install.ps1` 部署它）。

## 五个名字（不同名也不同物，别串）

| 名字 | 值 | 用在哪 |
|---|---|---|
| 包名 | `adg-scroll-memory` | profile 的 `dependencies` 与 `dsh.profile.bundles`、`cordis.patch.yml` 的 `name:`、`package.json` 的 `name` |
| 行 id（= 插件模块的 `export const name` = 浏览器工厂 id） | `adg-scroll-memory` | `cordis.patch.yml` 的 `id:`；`client.js` 的 `__ModuleLoader__.load({ id })` |
| 存储键 | `qjf.zrwdkmpYl6hbnvxP` | `client.js` 的 `STORE_KEY`；`localStorage` 里那一条 `{ v, s:{ 会话id: {a,o,t,u} } }` |
| DOM 契约 | `[data-conversation-scroll]`（滚动容器）/ `[data-conversation-session]`（会话号）/ `[data-chat-anchor-key]`（锚点行）/ `[data-chat-following-tail]`（dsh 正在贴尾）/ `[data-composer-seat]`（输入框座位：落在里面的按键算打字、不算翻页） | `client.js`；也是它唯一的对外耦合 |
| 工具名 | **无**（不注册工具） | 不进 preset 的任何 `allow`，也不进 `delegate` 的 `tools` |

## 命令

下列命令的 cwd 都是仓库的 `subplugins/scroll-memory/` 目录：

```sh
node --test test                        # 25 个用例：纯逻辑 + 源码契约 + 假 DOM 真跑 mount()
node --test --test-isolation=none test  # dsh 沙箱（workspace-write）里必须加这个 flag
```

零第三方依赖：只用 Node 内建能力；`client.js` 不 `require` 任何模块、不自带 import。没有构建步骤，`main` 直接指 `./index.mjs`。

## 红线

每条一行结论 + 就地理由 + 载体（`[机检]` 给命令与期望判据，`[评]` 给评审判据）。**违反即返工。**

- **R1 不注册任何工具，也不把本插件行写进 `preset/agent.cordis.yml`。** 理由：它只是界面增强，不是能力面；写进 preset 会在子代理 scope 重复挂载、同层重名直接拖垮整个 profile 的插件加载。载体：[机检] `test/contract.test.mjs` 的「不注册任何工具：exports.inject 为空，且 preset 里没有它」。
- **R2 只准用公开 DOM 契约定位：`[data-conversation-scroll]` / `[data-conversation-session]` / `[data-chat-anchor-key]` / `[data-chat-following-tail]` / `[data-composer-seat]`；禁止按类名（构建期哈希）或 `[class*=]` 选元素，也禁止读别的插件的 DOM。** 理由：类名每版都会变，属性名不会；这几条属性正是 dsh 自己 capturePosition / restore / 按键归属 用的契约（见 dsh 客户端 ui-chat 的 use-chat-viewport）。载体：[机检] 「只认公开 DOM 契约」「不写本机绝对路径、不用类名选择器、不 !important」。
- **R3 位置只写浏览器 `localStorage` 一个键，禁止写 `adg-settings.json`、禁止落会话目录、禁止新增路由、禁止 import 别的插件。** 理由：位置是「这台浏览器上这个人读到哪」的界面偏好，天然属于浏览器本地；放设置文件会越滚越大且跨设备无意义，放会话目录让宿主凭空多一份持久化。载体：[机检] 「只把位置写进浏览器 localStorage」「不新增路由、不 fetch、不碰宿主 webServer、不自带 import」。
- **R4 贴近底部不记忆：`capture` 判为贴底时返回 `{ bottom:true }`，落盘时删掉该会话条目而不是存一个底部位置。** 理由：底部就等于 dsh 的默认行为（打开就到最新），记它纯属冗余，还会让「用户其实想回到底」被一条陈旧锚点劫持。载体：[机检] `test/runtime.test.mjs` 的「贴近底部不记忆：先记一条，滚到底后自动抹掉」。
- **R5 还原必须能让位于用户：还原循环一收到滚轮 / 触摸 / 指针 / 翻页键就 `stopRestore()`；且只在「锚点行已找到并对正、且 dsh 不再贴尾」连续两帧后收手，或到（内容增长时顺延、硬顶 `MAX_RESTORE_MS` 的）时限收手。** 理由：会话打开后 dsh 自己会贴尾（约 500ms 才采样、放弃），不重试压不住；而用户一旦表态，程序再抢 scrollTop 就是和用户对着干。载体：[机检] `test/runtime.test.mjs` 的「用户一动就收手」「会话打开后还原」「切换会话：新会话有记忆才还原」。
- **R6 落盘必须绑对会话：防抖保存记住「触发时的滚动容器 + 会话号」，真正写盘时若容器已换会话就放弃这条。** 理由：切换会话时 React 会就地换掉滚动容器的内容，若不校验会话号，欠着的定时器会把新会话的位置记到旧会话名下。载体：[评] 读 `client.js` 的 `onScroll` / `flushSave`（`pending` 带 `sid`、写前比对 `sessionOf`）。
- **R7 卸载必须回收：断开 MutationObserver / 定时器、移除滚动与意图监听、摘掉 window 上的 pagehide / beforeunload / visibilitychange 监听。** 理由：不回收会在宿主上留下仍在跑的观察器与定时器，插件卸了还在偷写 localStorage。载体：[机检] `test/runtime.test.mjs` 的「卸载后解绑：dispose 之后滚动不再写盘」+ [评] 读 `client.js` 的 `dispose()`。
- **R8 不写死本机绝对路径、不 `!important`。** 理由：源码出现盘符路径就换了机器跑不了。载体：[机检] 「不写本机绝对路径…」用例。

## 跨模块路由

| 你要做什么 | 先读 | 再读 |
|---|---|---|
| 改锚点表示 / 存储形状 / 上限 / 淘汰 | `client.js` 的 `parseStore` / `serializeStore` / `putEntry` / `pickAnchor` | [design.md](design.md) 的「数据模型」 |
| 改还原算法 / 时机 / 收手条件 | `client.js` 的 `mount` 内 `beginRestore` / `tick` / `stopRestore` / `onIntent` | [design.md](design.md) 的「为什么能盖住 dsh 的自动到底」+ [testing-guide.md](testing-guide.md) |
| 改保存触发 / 贴底判定 | `client.js` 的 `capture` / `onScroll` / `flushSave` / `nearBottom` | [design.md](design.md) 的「数据模型」+ 状态机 |
| 改会话识别 / 观察器 / 自愈 | `client.js` 的 `findScroller` / `sessionOf` / `refresh` / `scheduleRefresh` | [design.md](design.md) 的「会话识别与自愈」 |
| 改装载方式 | `install.*` 的 2b / 4c 段 | （同 pinned-sessions / turn-bookmarks 的装法：稳定副本 + `dsh plugin add` + 读回断言三格） |

## 文档（真相与判据）

本模块三份文档：`subplugins/scroll-memory/AGENTS.md`（本文件，路由）→ [design.md](design.md)（设计与不变量）→ [testing-guide.md](testing-guide.md)（用例与未观测项）。三份都进 git、改了就原地更新，不建「最新稿」；过程件住 `.gitignore` 排除的 `docs-work/`。**文件在哪、各文件讲什么由 `dk` 代码索引覆盖**；给人看的说明在根 `README.md`。

## 生效方式

**本模块是 dsh 插件，装进 profile 之后必须重启 dsh**（loader 按解析路径缓存 ES 模块），再在**新建对话**里验收；`client.js` 那半随 web 客户端加载，同样要重启。判据分三层，缺一层就不算生效：

1. **包在不在**：`<DSH_HOME>/plugins/adg-scroll-memory/`（稳定副本）与 `<profile>/node_modules/adg-scroll-memory/package.json`（真目录）。
2. **被选没被选**：该 profile 的 `dependencies` 与 `dsh.profile.bundles` 里都有 `adg-scroll-memory` —— **装了 ≠ 被选中**。
3. **运行期生效没生效**：重启 dsh 之后，在一个会话里往上滚一段再切走，回来（或重开会话）时视图应回到上次那段，而不是落到底部 —— 只有这一步能证明它真的挂上了。

部署由 `install.*` 的 2b 段（把 `subplugins/scroll-memory/` 拷到用户根的稳定副本）与 4c 段（逐 profile `dsh plugin --profile <n> add file:<稳定副本>` + 读回断言三格）完成；文件集由 `tools/deploy-plan.mjs` 从该模块的 `package.json` 推导，两份脚本都没有手写清单。**`install.sh` 覆盖同一批包**（与 turn-bookmarks / pinned-sessions 等一致）—— Windows 上装本模块走 `install.ps1`。

**未观测**：装载后，真机上「切走再回来 / 重启 dsh 重开会话」是否真的回到上次阅读位置；会话打开后 dsh 先到底、本插件再对回的过程用户是否可见闪烁；滚动保存与还原在长会话、图片较多时是否稳定。量法与逐条判据见 [testing-guide.md](testing-guide.md) 的「未观测项」。
