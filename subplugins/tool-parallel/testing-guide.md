---
title: tool-parallel 模块测试指南
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-03
---

# testing-guide.md — tool-parallel（`adg-tool-parallel` 并行执行提示插件）

用例全表与未观测项。路由见 [AGENTS.md](AGENTS.md)，设计见 [design.md](design.md)。

## 用例总表

用例 ID：`G-*` = 呈现判定（`isPtcAgent`，现在只决定正文变体）；`S-*` = 正文常量与变体；`L-*` = 动态工具清单（分类 → 渲染 → 组装）；`W-*` = 接线层（假 ctx）；`C-*` = 文件契约（防漂移）；`M-*` = 真实挂载验证（重启 dsh 后在会话内核验）。

| ID | 测什么 | 怎么测 | 对应不变量 | 类型 |
|---|---|---|---|---|
| G1 | 判定：`tools` 服务不存在 ⇒ false | `node --test test`（G1 用例） | I1 / I2 | `[机检]` |
| G2 | 判定：`selectExecutor` 抛错（无执行器 / runtime 缺失等）⇒ false 且不外抛 | 同上 | I2 | `[机检]` |
| G3 | 判定：native 执行器 `describe` 不含 `run_code` ⇒ false | 同上 | I1 / I6 | `[机检]` |
| G4 | 判定：PTC 执行器 `describe` 声明 `run_code`（`knownNames`）⇒ true，且 `selectExecutor` / `definitions` 传的就是 agent 自己 | 同上 | I1 | `[机检]` |
| G5 | 判定：缺 ctx / 缺 agent / `ctx.get` 不是函数 ⇒ false（走通用正文） | 同上 | I2 | `[机检]` |
| G6 | 判定：执行器只给 `schemas`（无 `knownNames`）但 schema 里有 `run_code` ⇒ true（兼容只给 schemas 的版本） | 同上 | I1 | `[机检]` |
| G7 | 判定：`selectExecutor` 返回非对象 / 执行器缺 `describe` ⇒ false（形状不对走通用正文） | 同上 | I2 | `[机检]` |
| S1 | 正文主体：非空、标题是通用的「并行执行」，且不含 `PTC` / `run_code` | 同上 | I3 / I10 | `[机检]` |
| S2 | 正文主体：讲的是**判据与机制**（并发 / 独占 / 上限），不写死上限数字 | 同上 | I3 / I10 | `[机检]` |
| S3 | **防回归（硬断言）**：`GUIDE_TEXT` 与 `CLASSIFICATION_NOTE` 里**不得出现任何工具名**，也不得出现 `run_code`（判定用的名字集合写在测试文件的 `TOOL_NAME_PATTERN` 里，本文档不抄一份 —— 抄一份就成第二份漂移源） | 同上 | I10 | `[机检]` |
| S4 | 过渡句：`CLASSIFICATION_NOTE` 非空，且说明清单是"现算"的 | 同上 | I10 | `[机检]` |
| S5 | PTC 特例：`PTC_NOTE` 只有**一句**、含 `run_code`，剔掉 `run_code` 后不含其它工具名 | 同上 | I3 / I10 | `[机检]` |
| S6 | 正文变体：`guideTextFor({ptc:false})` === `GUIDE_TEXT` 且不含 `run_code`；`{ptc:true}` 以主体开头、含 `PTC_NOTE` | 同上 | I3 / I15 | `[机检]` |
| L1 | 分类：有 `isConcurrencySafe` ⇒ 可并发；没有 ⇒ 独占；`run_code` 自己不进任何一列 | 同上（L1 用例） | I11 / I12 | `[机检]` |
| L2 | 分类：两列都按名称排序（输出稳定，不随迭代顺序抖） | 同上 | I12 | `[机检]` |
| L3 | 分类：`isConcurrencySafe` 存在但不是函数 ⇒ 归独占（形状不对就兜底） | 同上 | I11 | `[机检]` |
| L4 | 分类：只回答"有没有声明"，**绝不调用** `isConcurrencySafe`（无参探测会误判必填参数的工具） | 同上 | I11 | `[机检]` |
| L5 | 分类：入参不是可迭代集合 ⇒ 两列都空（不猜、不补默认值） | 同上 | I11 | `[机检]` |
| L6 | 渲染：两列各出一行、工具名用反引号包着；空列不渲染；两列都空返回空串 | 同上 | I12 / I13 | `[机检]` |
| L7 | 组装：混合定义 ⇒ 指引 + 过渡句 + 两列清单（清单里**不出现** `run_code`） | 同上 | I10 / I12 | `[机检]` |
| L8 | 组装：`tools` 服务不存在 ⇒ 只返回正文主体（没有清单） | 同上 | I13 | `[机检]` |
| L9 | 组装：`view` 抛错 ⇒ 只返回正文主体，不外抛 | 同上 | I13 | `[机检]` |
| L10 | 组装：可见工具为空 ⇒ 只返回正文主体（清单整节不渲染） | 同上 | I13 | `[机检]` |
| L11 | 组装：scope 原样传给 `tools.view`（拿到的是那个 agent 自己的视图） | 同上 | I7 | `[机检]` |
| L12 | 组装：PTC 变体 + 有清单 ⇒ 主体 + 特例 + 过渡句 + 两列（顺序正确） | 同上 | I3 / I13 | `[机检]` |
| W1 | 契约三件套：`name === 'adg-tool-parallel'` / `inject === ['systemPrompt']` / `apply` 是函数 | 同上 | I4 | `[机检]` |
| W2 | 挂载：恰好注册一个 `agent/created` 监听器，effect 标签 `adg-tool-parallel.section()` 在位 | 同上 | I4 | `[机检]` |
| W3 | 调用：PTC 呈现的 agent 在**自己的 scope** 上注册了 section（name `adg:tool-parallel` / order `810` / `text({scope})` 含 `PTC_NOTE`） | 同上 | I7 / I14 | `[机检]` |
| W4 | 调用：非 PTC 呈现的 agent **也要**注册一个 section（判定不再是注入门槛 —— 2026-12-03 翻转） | 同上 | I6 | `[机检]` |
| W5 | 调用：payload 里没有 agent 时不注册、也不抛错 | 同上 | I5 | `[机检]` |
| W6 | 调用：判定抛错时不外抛，且**仍然注册**，正文退回通用变体 | 同上 | I2 / I5 / I6 | `[机检]` |
| W7 | 卸载：effect 返回的 disposer 移除监听器 | 同上 | I9 | `[机检]` |
| W8 | 调用：section 的 `text` 是 **provider**（吃 context），清单随组装现算 | 同上 | I14 | `[机检]` |
| W9 | 调用：**非 PTC agent 的正文不含 `run_code`**（PTC 特例不追加） | 同上 | I15 | `[机检]` |
| W10 | 调用：`text` provider 里现判呈现模式（组装时传入的 `scope` 交给 `selectExecutor`） | 同上 | I1 / I14 | `[机检]` |
| C1 | 契约：`cordis.patch.yml` 的 insert id === `adg-tool-parallel` === `index.mjs` 的 `export const name`，且 `name:` 同级 | 同上（读文件做文本断言） | I4 | `[机检]` |
| C2 | 契约：`package.json` 的 name / main / `dsh.bundle.patch` 与实现一致 | 同上 | I4 | `[机检]` |
| C3 | 契约：`index.mjs` 源码里出现 section name `'adg:tool-parallel'` 与 order `810`，且**不再有** `if (!isPtcAgent(...)) return;` 这种注入门槛 | 同上 | I6 / I7 | `[机检]` |
| C4 | 契约：`index.mjs` 的 `text` 是吃 context 的 provider 且把 `isPtcAgent(ctx, scope)` 交给 `guideTextFor` | 同上 | I14 | `[机检]` |
| C5 | 防残留：源码与三个清单文件里不再出现 `adg-ptc-parallel` / `adg:ptc-parallel` | 同上 | I4 | `[机检]` |
| M1 | 真实运行期：**PTC 会话**的系统提示词里出现「## 并行执行（一次输出里多做）」段，且**多出** `PTC_NOTE` 那句 | 重启 dsh → 新建 Adg 对话 → 让模型读一次自己的系统提示词 | I7 / design 未观测② | `[人]` |
| M2 | 真实运行期：**子代理**的系统提示词里也有这一段（逐 agent 注册，子代理也算） | 同一次会话里派一个子代理，看它的系统提示词 | I6 / design 未观测③ | `[人]` |
| M3 | 真实运行期：**标准呈现（native）会话**里**也有**这一段（2026-12-03 翻转：不再要求"没有"） | 在一个 standard 模式的会话里读系统提示词 | I6 / design 未观测① | `[人]` |
| M4 | 真实运行期：标准呈现会话的正文**不含** `run_code`（特例句缺席） | 同 M3 的那次读取，搜 `run_code` | I15 | `[人]` |
| M5 | 真实运行期：动态清单出现在系统提示词里，且两列与该 agent 的工具面对得上 | 同一次会话里让模型读一次自己的系统提示词，核对清单里的工具名 | I10 / design 未观测⑤ | `[人]` |
| M6 | 真实运行期：模型读完之后，**一次输出里**发出了无依赖的多个调用（标准模式数"一次输出里的调用个数"，PTC 数"一次 `run_code` 里的 `await` 个数"） | 让模型干一件有多步独立读取的活，数一轮输出里的调用个数 | design 未观测⑦ | `[人]` |

## 沙箱注意

仓库工作区里跑：`cd subplugins/tool-parallel && node --test --test-isolation=none test`（本机普通沙箱下 `node --test test` 也全绿，40 个用例）。本模块测试零副作用：不写盘、不起进程、不碰真会话、不联网。假 ctx 只实现 `apply()` 真正用到的 `effect` / `on` / `get`，不 import cordis。

## 漂移检测

- 插件名 ↔ insert 行 id：`subplugins/tool-parallel/index.mjs` 的 `export const name` 与 `subplugins/tool-parallel/cordis.patch.yml` 的 `- id:` 逐字一致（R6）。判据：`node -e "const a=await import('./index.mjs');const y=require('fs').readFileSync('cordis.patch.yml','utf8');const m=y.match(/- id: (\S+)/);console.log(a.name===m[1])"` 打印 `true`（C1 已把它钉住）。
- section 名 / order：`index.mjs` 里 `name: 'adg:tool-parallel'` 与 `order: 810` 一字不差（C3 钉住）。改 order 时**同时**核对平台自己的工具段（800）与文件引用段（900）还在原位，否则这段话会插到不该插的位置。
- 判定口径：`lib/guide.mjs` 的 `isPtcAgent()` 与 `RUN_CODE_NAME = 'run_code'` 是唯一判定处；改判据必须同步 G 系列（G1–G7）。**它现在只选正文变体**：谁把它改回注入门槛（`apply()` 里 `if (!isPtcAgent(...)) return;`），C3 会红。
- **正文里的工具名**：S1 / S3 钉住"主体与过渡句不得出现任何工具名、也不得出现 `run_code`"；S5 钉住"`run_code` 只许出现在 `PTC_NOTE` 那一句、且只有一句"。加任何工具名进 `GUIDE_TEXT` / `CLASSIFICATION_NOTE` 都会让 S3 变红 —— 这正是要的效果（工具清单必须现算，不许写死）。
- 分类口径：`classifyVisibleTools()` 与平台调度器同源（"有 `isConcurrencySafe` ⇒ 可并发"）。升级 dsh 后若平台改了分类规则（例如改成看别的字段），要同步 `classifyVisibleTools` 与 L 系列。
- 本模块不 import 任何 `@deepseek-ai/*` 包（I8）：判据是 `grep -c "@deepseek-ai" index.mjs lib/guide.mjs` 为 0。
- **未观测**：稳定副本 ↔ profile 副本是否随 `install.*` 全量对齐（新文件要重跑安装 —— notify 侧已实测过同形机制的这一坑）；量法：加一个新文件后跑 `install.ps1`，核对 `<profile>/node_modules/adg-tool-parallel/` 里出现该文件。
- **未观测**：改名之后旧包 `adg-ptc-parallel` 是否真的从 profile 的三处（稳定副本目录 / `dependencies` / `dsh.profile.bundles` + `node_modules`）清干净；量法：`dsh plugin --profile web list` 里旧名消失、`<profile>/node_modules/` 下无旧目录、`dsh plugin --profile web remove adg-ptc-parallel` 之后再跑一次 list。

## 覆盖边界（不许越界宣称）

单元测试证明不了监听器真的接到运行期（那是 cordis 运行期行为，归 M1–M4）。M 系列是抽样，证明不了**每个** agent 都拿到了这一段。L 系列证明的是**分类与渲染逻辑**，不证明 dsh 运行期 `tools.view(scope)` 给出的 `visible` 就是模型真正能用的那套（L11 只证明 scope 原样传下去了）。安装脚本的三格断言只证明包在位，不证明 section 注册成功 —— 后者只能看 M1–M3。**这段话是提示词，不是机制闸门**：M6 只能说"读完之后模型更常一次发多个调用"，不能推出"模型一定并行"。