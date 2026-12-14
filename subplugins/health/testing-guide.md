---
title: health 模块验证 —— 用例全表与未观测项
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-15
---

# testing-guide.md — health（用例全表与未观测项）

本文件只写"怎么证明它成立"。设计与对象见 [design.md](design.md)，路由与红线见 [AGENTS.md](AGENTS.md)。

## 1. 机检

```sh
cd subplugins/health && node --test --test-isolation=none test   # 本模块全部用例（假 DSH + 假 profile，不碰真机）
node tools/check-plugins-health.mjs                              # 拿真装的 DSH 与各 profile 查一遍
node tools/check-subplugin-deploy.mjs                            # 本模块的部署清单一致性
```

## 2. 用例表

| 编号 | 用例 | 期望 | 载体 |
|---|---|---|---|
| C1 | 仓里 14 份 `health.mjs` 形状都对、包名唯一、`adg-health` 自己也在名单里 | 全过 | `test/contracts.test.mjs` |
| C2 | 清单写错（`plugin` 不是 `adg-*` / `feature` 空 / `kind` 不认识 / `needs` 空） | 当场抛错，不静默跳过 | 同上 |
| S1 | 四种匹配形状（服务名 / 带引号 / 裸锚点 / 逐字原文）各自认得出 | 全中 | `test/scan.test.mjs` |
| S2 | 名字没了 vs 包没了 | 两种都 `ok:false`，但文案不同（`在 X 里没找到` / `包 X 不在装了`） | 同上 |
| S3 | 服务名只按声明形状认（同一个词当变量名出现不算） | `ok:false` | 同上 |
| J1 | 全都在 | 两个插件全 `ok` | `test/checks.test.mjs` |
| J2 | **平台改掉一个名字** | 只点名受影响的那个插件，其余不误报（原 roadmap 验收③） | 同上 |
| J3 | 可选依赖缺了 | 不算坏 | 同上 |
| J4 | 装了没进 `dsh.profile.bundles` | 判坏，文案直指那一格 | 同上 |
| J5 | 选中了但 `node_modules` 没有副本 | 判坏 | 同上 |
| J6 | 三格全无 | `absent`，不判坏、不影响退出码 | 同上 |
| J7 | 宿主里卡在等服务 | 判坏，带上 `pending (waiting for services: …)` | 同上 |
| J8 | 运行期状态拿不到 | 不据此判坏 | 同上 |
| R1 | 日志点名功能、写版本对比、末尾给修法与 issue | 逐项匹配 | `test/report.test.mjs` |
| R2 | 全好时会话那句是空串 | `''` | 同上 |
| R3 | 坏了时会话那句点名 + 只指到日志 | 逐项匹配 | 同上 |
| R4 | 终端表中英文混排对齐、没装的行不写契约列 | 逐项匹配 | 同上 |
| L1 | 日志追加两段、超长丢最旧段、0600、不留 `.tmp` | 逐项匹配 | `test/log.test.mjs` |
| V1 | **每个子插件"用到了却没登记"的名字** | 必须登记或在 `ignore` 里说明，否则失败并点名 | `test/coverage.test.mjs` |
| V2 | 13 份 `health.mjs` 都进了各自 `package.json` 的 `files` | 缺一份就失败（漏了它装进 profile 的副本就没有清单，宿主端只看得到 adg-health 自己那份） | `test/contracts.test.mjs` |
| S4 | 整词匹配：`admitted` 不算 `admit`、带后缀的属性名不算短名、README 里的同名字不算数 | 都 `ok:false` | `test/scan.test.mjs` |
| P1 | `apply`：只给调度者注册 section（名字 / order / 空文本）；子代理不注册 | 逐项断言 | `test/index.test.mjs` |
| P2 | 三层合并：全好 → 空文本；坏一个 → 点名 + 日志路径；找不到 DSH → 不判坏 | 逐项断言 | `test/index.test.mjs` |
| P3 | `profileDirOf`：`profileContext` 优先（dir / name+home），没有才回落环境变量 | 逐项断言 | 同上 |
| CLI1 | 命令行壳：`--help` 退 0 / 认不得的参数退 2 / 0 个 profile 退 2 / `--profile` 不存在退 2 | 逐项断言 | `test/cli.test.mjs` |

## 3. 命令行那半边的验收

```sh
node tools/check-plugins-health.mjs                        # 一张表 + 退出码（全过 0 / 有坏 1）
node tools/check-plugins-health.mjs --profile web --verbose # 每个插件的每条 need 都打出来自哪个文件
node tools/check-plugins-health.mjs --dsh-package <假目录>   # 用假 DSH 树测「改坏一个名字只点名它」（别改真装）
```

「装了没加载」在真机上的正例：把某个包从某 profile 的 `dsh.profile.bundles` 里临时摘掉（先备份）再跑 —— 那一行会变成 `x`，文案指向 `dsh.profile.bundles`；跑完把备份放回去。

## 4. 未观测项（每条就地给量法）

**未观测**：DSH 真升级一次之后，会话里那句话是否真的出现在系统提示词里、agent 是否照做把它说给用户。量法：把某个子插件的 `health.mjs` 里任意一条 need 的 `name` 改坏（**只改版本号不行** —— 版本门铃只写日志，不出 section）→ 重跑 `install.*` → 重启 dsh → 新建 Adg 会话，看系统提示词里有没有 `## adg 体检`，以及首句回复有没有提到「有几项功能可能失效 + 日志路径」。

**未观测**：`pluginInventory.list()` 在宿主进程里被插件直接调用时的返回值形状（`entries[].moduleName` / `fiberPhase` / `diagnostic`）；量法：造一个坏项触发一次体检，读 `<DSH_HOME>/adg-health.json` 的 `results[].phase` 是否落在 `active` / `pending` / `failed` 上；若全是 `null`，说明服务拿不到、退回的是 loader 那条路。

**未观测**：首次组装系统提示词是否可能早于体检完成（静态层要读几百个文件）；量法：重启 dsh 后**立刻**发第一条消息，看首条回复里有没有那句提示；没有的话多发一轮再看（体检完成后本轮就带上）。
