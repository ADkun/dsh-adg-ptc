# AGENTS.md — health（`adg-health` 子插件体检）

本模块 = 两个半边加一份名单：

- **每个子插件目录下的一份 `health.mjs`**（13 份）：自述「这项功能靠 DSH 的哪些外部名字」，只写数据、不跑业务。
- **`adg-health` 插件（第 14 枚）**：在宿主里自查一遍 —— 每次有新 agent（不含子代理）创建时，把「哪些功能可能失效」写成一段 systemPrompt section（order 50，**只在有坏项时才有正文**），并把证据追加进 `<DSH_HOME>/adg-health.log`。
- **`tools/check-plugins-health.mjs`（命令行那半边）**：不开 DSH 也能查，打印一张表，坏项退出码 1，写同一份日志。

**它解决的问题**：DSH 升级后子插件会**静默失效** —— 插件没起来时宿主只在启动它的那个终端里打一行 `dsh: warning: N entr(ies) did not activate`（不落盘、程序照常跑），网页里看不出任何异常。三种原因：找不到包、启动时抛错、**一直卡在等一个改名的服务**（pending）。本模块把"没起来"变成一句看得见的话。

设计与判据见 [design.md](design.md)，验证见 [testing-guide.md](testing-guide.md)。

三个名字**不同名也不同物**，别串：

| 名字 | 值 | 用在哪 |
|---|---|---|
| 包名 | `adg-health` | profile 的 `dependencies` 与 `dsh.profile.bundles`、`cordis.patch.yml` 的 `name:`、`package.json` 的 `name` |
| 行 id（= 插件模块的 `export const name`） | `adg-health` | `cordis.patch.yml` 的 `id:` |
| section 名 / order | `adg:health` / `50` | `index.mjs` 的 `SECTION_NAME` / `SECTION_ORDER`（落在身份段 -1000 之后、超能预算 99 与思考框架 100 之前） |
| 两个落点 | `<DSH_HOME>/adg-health.log`（证据流水）与 `<DSH_HOME>/adg-health.json`（机器读的最近一次快照） | `lib/paths.mjs`（唯一一处拼路径） |
| 基线 | `subplugins/health/verified.json` 的 `dsh` 字段 | 装着的 DSH 版本与它不同 = 版本门铃响了；**这是"adg 验过哪个版本"的唯一真相**，文档只指向它、不复写版本号 |

## 命令

cwd 都是仓库的 `subplugins/health/`：

```sh
node --test --test-isolation=none test          # 本模块用例（假 DSH 夹具 + 假 profile，不碰真机）
cd ../.. && node tools/check-plugins-health.mjs # 终端那半边：拿真装的 DSH 与各 profile 查一遍
node tools/check-plugins-health.mjs --verbose   # 连通过的检查项也打出证据文件（调清单时用）
node tools/check-plugins-health.mjs --profile web --no-log
node tools/check-subplugin-deploy.mjs           # 改过 install.* 清单或本包文件后必跑
```

退出码（命令行那半边）：`0` 全过 / `1` 有坏项 / `2` 用法错或找不到装好的 DSH（仓库约定 2 = 读不到目标）。

## 红线

每条一行结论 + 就地理由 + 载体（`[机检]` 给命令与期望判据，`[评]` 给评审判据）。**违反即返工。**

- **R1 一条 need 只写"去哪个包找哪个名字"，禁止把业务逻辑或判定写进清单。** 理由：清单是声明，判定逻辑只有一份（`lib/checks.mjs` + `lib/scan.mjs`）；清单里跑逻辑就没法一眼看出"我们依赖什么"，也没法机检。载体：[机检] `test/contracts.test.mjs` 的清单形状用例。
- **R2 名字找不到就判坏（可选依赖除外），不许"只记一笔继续报绿"。** 理由：本模块存在的全部意义就是把"静默"变"显式"；把找不到降级成提示等于回到静默。载体：[机检] `test/checks.test.mjs` 的「平台改掉一个名字：只点名受影响的那个插件」。
- **R3 「没装」不算坏：装配三格（`dependencies` / `dsh.profile.bundles` / `node_modules` 里的真目录）全没有 = absent，不判坏也不影响退出码；三格里缺任意一格 = 坏。** 理由：`install.sh` 只装 4 枚、`install.ps1` 装 14 枚，profile 装的本来就不一样；把"没装"报成坏会让每次体检都满屏红。载体：[机检] `test/checks.test.mjs` 的 absent / not-in-bundles / missing-copy 三条。
- **R4 「查不到」不等于「坏了」：运行期状态拿不到时（`runtime === null`）不据此判坏；命令行那半边本来就没有运行期层。** 理由：命令行不开 DSH，猜出来的"没起来"是假警报；真相由宿主那半边补。载体：[机检] `test/checks.test.mjs` 的「运行期状态查不到时不许据此判坏」。
- **R5 会话里那段正文只在有坏项时非空；平时一个字都不占。** 理由：systemPrompt 每次请求原样重发，常驻一段提示是永久成本；而"全好"不需要任何人知道。载体：[机检] `test/report.test.mjs` 的「会话那句：全好时一个字都不给」。
- **R6 报错按检查动态生成：点名「哪项功能」+「缺了什么」+「去哪找过」；末尾给修法与 issue 链接，且不许把"重跑 install"当修法。** 理由：重装修不好"DSH 升级带来的坏"（升级改的是平台契约，不是部署），把它写成修法会把人引到一条无效路径上。载体：[机检] `test/report.test.mjs` 的日志用例（`修法：换到支持这个 DSH 版本的 adg-ptc` 与 issue 链接）；文案唯一源是 `lib/paths.mjs` 的 `FIX_HINT`。
- **R7 日志只追加、按段裁剪（超 200KB 丢最旧的段）、0600、原子写；禁止覆写整份。** 理由：它是"什么时候开始坏的"的唯一时间线；覆写会丢掉事故的起点，半截写会让下一个读者读到坏 JSON。载体：[机检] `test/log.test.mjs`。
- **R8 基线版本只有 `verified.json` 一个家。** 理由：版本字面量写在两处必然漂移，而"验过哪个版本"正是体检的判据本身。载体：[评] 根 `AGENTS.md` 的外部依赖表只指向本文件；[机检] 命令行读它（`readVerified`）。
- **R9 本模块不做运行期探测以外的任何事：不注册工具、不开路由、不写别的插件的数据、不改 DSH 文件。** 理由：它是"体检器"，一旦开始动手就会变成第二个真相源；而且它自己必须尽量少的依赖面，才能在其他插件都挂了的时候还活着。载体：[评] 读 `index.mjs`（只有一个 `agent/created` 监听器与一处 `section()`）。
- **R10 子代理不注册那段 section。** 理由：子代理的回复用户看不到；把"请告诉用户"塞进子代理的提示词会让它对着上级说一句莫名其妙的话。载体：[评] 读 `index.mjs` 的 `agent/created` 处理（`header.origin === 'subagent'` 直接返回）。
- **R11 "用到了却没登记"的名字必须登记或在 `ignore` 里说明它是什么。** 理由：漏登记的那条依赖只会在下次 DSH 升级时变成一次静默失效 —— 这正是本模块要消灭的东西。载体：[机检] `test/coverage.test.mjs`。
- **R12 13 份清单必须跟着各自插件一起部署**：每份 `health.mjs` 都要在它那个 `package.json` 的 `files` 里（进而被 `tools/check-subplugin-deploy.mjs` 逼进两份安装脚本的清单）。理由：漏了它，装进 profile 的副本里就没有清单 —— 宿主端只看得到 `adg-health` 自己那份，于是「DSH 升级后会话里那句话」永远不会因别的插件坏而响，而且没有任何报错。载体：[机检] `test/contracts.test.mjs` 的 V2 + `node tools/check-subplugin-deploy.mjs`。
- **R13 禁止写死本机绝对路径。** 理由：两个落点由 `lib/paths.mjs` 从 `DSH_HOME` 推出；DSH 安装位置由 `lib/locate.mjs` 现找。载体：[评] 读 `lib/paths.mjs` / `lib/locate.mjs`。

## 跨模块路由

| 你要做什么 | 先读 | 再读 |
|---|---|---|
| 给某个子插件加/改依赖（改了它的 `client.js` / `index.mjs`） | 那个插件目录的 `health.mjs`（只写它自己那一份） | [design.md](design.md) 的「Need」与「三层」；改完 `node --test --test-isolation=none test`（`coverage.test.mjs` 会点名漏登记的名字） |
| 改判定口径（什么算坏、怎么排序、怎么汇总） | `lib/checks.mjs`（唯一判定） | `lib/scan.mjs`（七种 kind 的匹配形状）与 [design.md](design.md) 的「三层」 |
| 改日志 / 会话里那句话的措辞 | `lib/report.mjs` | [design.md](design.md) 的「三张脸」 |
| 改落点 / 文件名 / issue 链接 | `lib/paths.mjs`（唯一一处） | 根 `README.md` 与根 `AGENTS.md` 的 Quality Gates |
| 升级 DSH 之后 | `verified.json` 改一行（验过就改，别改文档） | 根 `AGENTS.md` 的「外部依赖与 ref 解析」 |
| 改装载形状 | `install.ps1` 的 2b-15 / 4c-30 / 4c-31 与 `install.sh` 的同号步 | `subplugins/notify/design.md` 的装载不变量（同一种装法） |

## 文档（真相与判据）

本模块三份文档：`subplugins/health/AGENTS.md`（本文件，路由与红线）→ [design.md](design.md)（对象、不变量、取舍）→ [testing-guide.md](testing-guide.md)（用例全表与未观测项）。三份都进 git、改了就原地更新；过程件住仓库根的 `_tmp/`（已 git 排除）。文件在哪、各文件讲什么由 `dk` 代码索引覆盖；给人看的说明在根 `README.md`。

## 生效方式

**是 dsh 插件，装进 profile 之后必须重启 dsh**（loader 按解析路径缓存 ES 模块），再在**新建对话**里验收。判据分三层，缺一层就不算生效：

1. **包在不在**：`<DSH_HOME>/plugins/adg-health/`（稳定副本）与 `<profile>/node_modules/adg-health/package.json`（真目录）。
2. **被选没被选**：该 profile 的 `dependencies` 与 `dsh.profile.bundles` 里都有 `adg-health`。
3. **运行期查没查**：重启后新建一个会话，看 `<DSH_HOME>/adg-health.log` 有没有新段 —— **全好时它不写日志**（这是设计），所以更稳的判据是：临时把一个名字改坏（或用一个假的 `--dsh-package` 跑命令行那半边），确认会话里出现那句提示。

只改某个插件的 `health.mjs`：重跑 `install.*`（把新清单拷到稳定副本）+ 重启 dsh 即可（清单是运行期读的文件，不是构建期烘进代码的）。
