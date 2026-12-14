---
title: effort-scrub 测试与验证
owner: adg-ptc 维护者
status: current
last_reviewed: 2026-12-14
---

# effort-scrub 验证判据

三层：纯函数（机检）、手势状态机与源码契约（机检，假 DOM 真跑 `mount()`）、真机闭环（人工，装进 profile 后）。

## 命令

```sh
cd subplugins/effort-scrub && node --test test                        # 33 个用例（P1–P16 / R1–R11 / C1–C5）
cd subplugins/effort-scrub && node --test --test-isolation=none test  # dsh 沙箱（workspace-write）里必须加这个 flag
node tools/check-subplugin-deploy.mjs                                 # 改过 install.ps1 清单或本包文件后必跑
```

## 用例总表

| 用例 ID | 对象 | 断言内容 | 对应不变量 | 载体 |
|---|---|---|---|---|
| P1 | bandIndex | 两端夹住、中点取较高档、`n≤1` 恒 0、零档不炸 | I4 | [机检] `test/pure.test.mjs` |
| P2 | positionFor | 首尾落在 0 与 1，中间均匀 | I4 | [机检] 同上 |
| P13 | tickLeft | 标签刻度系数 = `positionFor(i, n)`、形状为 `calc(9px + f*(100% - 9px))`、换算成像素与填充条右缘相差 < 0.01px、首尾贴两端 | I12 | [机检] `test/pure.test.mjs` |
| P14 | travelOf | 行程 = 轨道宽 − `NUB`；走满行程位置正好走到 1、走四分之一行程走四分之一位置（1:1 跟手） | I12 | [机检] 同上 |
| P15 | CSS | 填充条宽度由 `NUB` 现算（CSS 里没有硬编码的第二份）、标签带 `translateX(-50%)` | I12 | [机检] 同上 |
| P16 | CSS | 轨道 / 标签行 / 标签三条规则里都没有 `padding` / `margin` / `border` / `width`（两个 `100%` 必须参照同一盒子） | I12 | [机检] 同上 |
| P3 | dragPosition | 1:1 跟手；两端橡皮筋 0.35 并夹在 ±0.06；轨道宽 0 不产生位移 | I4 | [机检] 同上 |
| P4 | levelsOf | 无 `reasoning` → 空；没 `defaultEffort` → 最前补 `Default`（value 为 undefined）；有 `defaultEffort` → 不补 | I8 | [机检] 同上 |
| P5 | currentIndexOf | 认 id、认 `undefined`、未知给 -1 | I4 | [机检] 同上 |
| P6 | choiceFor | Default 档返回 `{}`（不写 `reasoningEffort: undefined`）；越界退回 `{}` | I9 | [机检] 同上 |
| P7 | colorAt | 色带两端可复现、越界夹住、相邻 1% 取样在任一通道上不跳 >12（"无级"的可测定义） | I11 | [机检] 同上 |
| P11 | rampFor | 档位 i 的色 = 色带在 `i/(n-1)` 处取样：2 档取两端、4 档 4 色、**8 档 8 色互不相同**、零档不炸 | I11 | [机检] 同上 |
| P12 | glowOf | 档位色 → `rgba(r,g,b,a)`，透明度原样带出 | — | [机检] 同上 |
| P8 | starField | 同种子同结果、颗数可控、不同种子不同 | 性能 | [机检] 同上 |
| P9 | snapshotOf | 认官方 `getSnapshot`（**没有 `get`/`peek`**）、容错其它形状、读不到返回 null | I4 | [机检] 同上 |
| P10 | errorText / textOf | 只有失败才有字、成功与静止都是空串、非字符串（对象/undefined）一律落回兜底句、**任何情况下不得出现 `[object`** | I10 | [机检] 同上 |
| R8 | mount | 提交成功后浮层一个字都不写（标题行已删），整块浮层不含 `[object` | I10 | [机检] `test/runtime.test.mjs` |
| R10 | mount | 松手瞬间 `data-snap=1`（宽度过渡生效、平滑吸附到档位坐标），下一次拖动立刻回到 `data-snap=0`（不许跟手打架） | I3 / 过渡红线 | [机检] 同上 |
| R11 | mount | 松手 620ms 内按住再拖：旧计时器到点也不许收起浮层，接上之后仍然跟手；收起只发生在**这次**松手之后的时限 | I3 | [机检] 同上 |
| R9 | mount | 拖动中颜色逐帧连续：同一档位内两个位置的填充色不同、相邻两步的通道差 ≤40、背景 `--glow` 跟着走 | I11 | [机检] 同上 |
| R1 | mount | 未达 6px：不建浮层、不提交、**不吞 click** | I1 | [机检] `test/runtime.test.mjs` |
| R2 | mount | 达阈值：浮层出现且只有一个、档位随位置变、松手只提交一次、之后那次 click 被吞 | I2 / I3 | [机检] 同上 |
| R3 | mount | 档位 < 2：一个浮层都不建、不提交 | I5 | [机检] 同上 |
| R4 | mount | Esc：浮层收起、不提交，随后的 pointerup 也不再提交 | I3 | [机检] 同上 |
| R5 | mount | 提交失败：进入错误态，并在时限后自动收起（**不许卡住**） | I3 | [机检] 同上 |
| R6 | mount | dispose：浮层摘除、document 监听归零、之后手势彻底失效 | I6 | [机检] 同上 |
| C1 | client.js 源码 | 无类名选择器（`class*=` / `getElementsByClassName` / `querySelector('.')`） | I7 | [机检] `test/contract.test.mjs` |
| C2 | client.js 源码 | 无本机盘符路径、无 `!important`、无 `require(` | 红线 | [机检] 同上 |
| C3 | client.js 源码 | 无 `import`、不注册工具 | 红线 | [机检] 同上 |
| C4 | client.js 源码 | 等服务名是 `modelDirectories` | 依赖 | [机检] 同上 |
| C5 | client.js 源码 | `__ModuleLoader__.load({ id })` 的 id 是 `adg-effort-scrub` | 五个名字 | [机检] 同上 |
| M1 | 真机 | 装进 profile、重启 dsh、新会话：按住模型位左右拖能改档位，胶囊文字跟着变 | I2 / I4 | [人] 见下「真机闭环」 |
| M2 | 真机 | 只按不拖松手 → 官方菜单照旧弹出（不是被手势吃掉） | I1 | [人] 同上 |
| M3 | 真机 | 当前模型没有推理等级（或只有一档）时，拖动毫无反应、点击照旧 | I5 | [人] 同上 |
| M4 | 真机 | 拖动中按 Esc → 档位不变、浮层消失 | I3 | [人] 同上 |
| M5 | 真机 | 首次把鼠标停模型位 0.8s 浮出提示；成功拖过一次后不再出现（换浏览器/清 localStorage 会再现） | 可发现性 | [人] 同上 |
| M6 | 真机 | 松手后立刻再拖：浮层不中途消失、继续跟手；收起只发生在这次松手之后 | I3 | [人] 同上 |

## 迁移矩阵（AnchoredTrigger）

行=当前状态，列=事件，格=目标状态。

| 当前 \ 事件 | pointerdown | pointermove(|dx|≥6) | pointerup | Esc / pointercancel | 卸载 |
|---|---|---|---|---|---|
| Idle | Armed（档位≥2）/ Idle（否则，且不挂任何效果） | 非法（无现场） | 非法 | 非法 | 保持 Idle |
| Armed | 非法（新一次按下会重建现场） | Dragging | Idle（放行原生点击） | Idle | Idle |
| Dragging | 非法 | Dragging（更新预览） | Committing | Aborted → Idle | Idle |
| Committing | 非法 | 非法 | 非法（await 中） | 非法 | Idle（结果被丢弃） |
| Linger | 非法 | 非法 | 非法 | 非法 | Idle |
| Error | 非法 | 非法 | 非法 | 非法 | Idle |

「非法」的含义：代码里没有这个分支，事件被忽略 —— 不是「什么都不做」的兜底，而是**不该出现**；若真出现，说明 I1/I2/I3 已被破坏，应补用例。

## 消费方契约测试

本模块是两个上游契约的**消费方**，契约漂移时这里是第一道防线：

| 上游 | 被消费的形状 | 本仓的钉子 | 上游改了怎么办 |
|---|---|---|---|
| DSH Web 客户端 | 模型位按钮含 `[data-provider-id]`/`[data-model-id]`、按钮带 `aria-haspopup="menu"`、会话号在 `[data-conversation-session]` | `test/runtime.test.mjs` 的 `stage()` 用这套属性搭场景；真机闭环 M1 | `triggerOf()` / `sessionIdOf()` 返回 null → 静默失效；按新版契约改这两个函数与 `stage()`，再补一条用例 |
| `dsh-client-ui-model-selection` | `ctx.modelDirectories.directoryFor(sid)` → `.store.getSnapshot()`、`.select({provider, model, reasoningEffort?})`、`ModelCatalogModel.reasoning = { efforts, defaultEffort? }` | `snapshotOf()` / `modelOf()` / `levelsOf()` 的纯函数用例（P4 / P9） | 读不到快照 → 静默失效；按新形状改 `snapshotOf` 并补用例 |

## 人工 review 项

| # | 项 | 验收判据 | 决策人 |
|---|---|---|---|
| H1 | 官方模型位 DOM 契约与 `triggerOf()` 的判据是否仍一致 | 在一个真实会话里按下面「真机闭环」走 M1–M3 全绿 | adg-ptc 维护者 |
| H2a | 每档停下时填充条右缘是否正对标签中心；首末标签是否探出面板圆角（长名模型）；拖动是否 1:1 跟手 | 浏览器里量：对每个 `[data-adg-es-label]` 取 `rect.left + rect.width/2`，把 `[data-adg-es-fill]` 的 `--p` 依次设成 `i/(n-1)` 后取它在同一刻的 `rect.right`，逐档比对（实测 2/3/4/5/8 档全为 0.0px）；长名（`?n=5`，末档叫 `Maximal Effort`）时末标签应贴右边、且 `rect` 完全落在面板 `rect` 内；拖动时挪 30px 量边缘位移应为 30px | adg-ptc 维护者 |
| H2 | 浮层视觉（连续色带填充条 / 每档一色 / 背景光晕）是否与设计一致 | 用渲染台 `_tmp/effort-scrub/harness.html`（`?n=4` / `?n=8` 切档位数）在浏览器里看：轨道 21px、填充条圆角与右缘位置、拖动中颜色连续变化、背景光晕随档位变色、每个档位标签各有其色、**没有标题行**、**没有旋钮**（两者都是 2026-12-14 按用户要求去掉） | adg-ptc 维护者 |

## 真机闭环（装进 profile 之后）

前提：`install.ps1` 跑完即可 —— 本插件的界面半边（`client.js`）改完**不需要重启 dsh、也不需要刷新页面**就生效（2026-12-14 用户验收确认）；之后的改动直接在模型位上拖就能看到。

1. **M1** 鼠标移到模型位，按住左键往右拖：模型位上方浮出滑块，档位随之变；松手后胶囊文字变成新档位，滑块约 0.6s 后淡出。
2. **M2** 只在模型位上点一下（不动）：官方菜单照旧弹出 —— 手势没有把它吃掉。
3. **M3** 换一个没有推理等级的模型（或到设置里把该模型的推理等级关掉）：拖动毫无反应，点击照旧开菜单。
4. **M4** 拖动中按 Esc：档位不变、浮层消失、胶囊文字不动。
5. **M5** 清掉浏览器里 `adg-effort-scrub.hint` 后把鼠标停在模型位 0.8s：浮出一句「按住左右拖，改思考强度」；成功拖过一次后不再出现。
6. **M6** 拖一下松手，**立刻**（半秒内）再按住继续拖：浮层一路不闪不掉，位置继续跟手；这次松手后约 620ms 才收起。

**实测**（2026-12-14，dsh `0.2.2-rc.5`，用户验收）：M1–M6 逐条在真机上走通，需求整体验收通过。其中 M1 / M6 的现象与判据如上；外观类读数（H2a 的 0.0px、H2 的色带与光晕）在渲染台与真机两边一致。
