---
title: health 模块设计 —— 子插件体检 adg-health（三层判据、三张脸、取舍）
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-15
---

# design.md — health（子插件体检：对象、不变量、取舍）

本文件说清 **`adg-health` 是什么、由哪些对象组成、哪些不变量不许破**。路由与红线见 [AGENTS.md](AGENTS.md)，验证见 [testing-guide.md](testing-guide.md)。

## 1. 要解决的事与边界

**要解决的事**：DSH 每次升级都可能让某个子插件**静默失效**。宿主的失败语义是（`dsh-app-boot` 的 `auditStartupEntries`）：插件不在"必需启动项"名单里时，起不来只在 stderr 打一行 `dsh: warning: N entr(ies) did not activate`，**不写文件、不阻断启动**；网页里没有任何痕迹。三种原因最难分辨的是第三种 —— fiber 停在 **pending（等一个改名的服务）**，看起来像"加载慢"，其实是永远起不来。

**明确不做**：

- **不改任何东西**：不注册工具、不开路由、不改 DSH 文件、不动别的插件的数据。只"查"与"说"。
- **不自动修复**：升级后自动改写子插件去适配新版 DSH 会掩盖真实失效，且改法无法验证。本模块只做「发现 + 点名」。
- **不做行为级验证**：不跑业务逻辑、不发一次真实的 `delegate` 去看它成不成。那种验证的误报/成本都比它值钱，且和各插件 `testing-guide.md` 的真机闭环重复。

## 2. 对象

**Need（一条依赖）**：`{ kind, name, pkg, optional?, note? }`。`kind` 有七种（下表三行里合并写），含义就是"怎么找"：

| kind | 找法 | 例子 |
|---|---|---|
| `service` | `super(ctx, '名字')` / `provide('名字')`（去掉空白后比） | `tools`、`systemPrompt` |
| `event` / `section` / `slot` | 带引号的字面量 `'名字'` | `agent/created`、`harness:identity`、`settings.section` |
| `dom` / `api` | 整词边界（`dom` 把连字符也算名字的一部分，`api` 按 `\b`） | `data-chat-turn`、`restrictableNames` |
| `text` | 逐字字串 | `File sandbox enforcement is partial on this host.` |

**Contract（一个插件的清单）**：`{ plugin, feature, half, needs[], ignore[], file }`。`plugin` 是包名（用它去 profile 里判装配），`feature` 是**用户能感知的功能名**（报告里点名用它），`ignore` 是"这是我自己的 DOM 标记 / 第三方的东西，不查"。

**InstallState（装配状态）**，三格：`dependencies` 里声明、`dsh.profile.bundles` 里选中、`node_modules` 里有真目录。

| 三格 | 状态 | 算不算坏 |
|---|---|---|
| 全有 | `wired` | 否 |
| 全无 | `absent`（没装） | 否 |
| 有 deps 或 copy、没在 bundles | `not-in-bundles`（装了没加载） | **是** |
| 在 bundles、没 copy | `missing-copy`（选中了但装不上） | **是** |

**Result（一条结论）**：`{ plugin, feature, half, install, needs[], phase?, problems[], state }`，`state` 是 `ok` / `broken` / `absent`。

## 3. 三层判据（各自能看见什么，看不见什么）

| 层 | 怎么查 | 能看见 | 看不见 |
|---|---|---|---|
| 装配层 | 读 `<profile>/package.json` 与 `node_modules` | 装没装、被没被选中、包在不在 | 装上了能不能起来 |
| 静态层 | 每个 `health.mjs` 的 need，拿去装好的 DSH 包里找（只看代码文件 `.js/.ts/.mjs/.cjs`；`dom`/`api` 按整词边界匹配） | 名字还在不在（含网页锚点、逐字原文 —— 这些运行期看不见） | 有没有真的按同样的语义用；服务名是"粗筛"（同名字串遍地都是） |
| 运行期层 | `ctx.get('pluginInventory').list()`（退路：`ctx.get('loader').entries()`） | 每个插件此刻 `active` / `pending` / `failed` + 诊断 | 网页那半边（DOM 锚点失效时宿主完全是活的） |

**装配层在宿主里靠 `ctx.get('profileContext')` 拿 profile 目录**（`{ name, dir, home }`；宿主进程的 env 里没有 `DSH_PROFILE_DIR` —— 那个只给模型的 shell 调用）。这个服务不在时装配层整层跳过，不判坏。

**`loading` 是过渡态**：刚启动时读到的 `loading` / 拿不到状态（null）都不算坏，只有 `pending` / `failed` / `unloading` 才算。

**主次**：运行期层是"真的坏了"的实锤；静态层是"不启动也能提前说坏在哪"的预览（命令行那半边的全部）；装配层管"装了没加载"这类与版本无关的坏。

**服务名的静态判定是粗筛**，这是有意的：`agents` 这种词满地都是，改名后仍可能被找到 —— 但那种改法会让插件停在 pending，由运行期层抓住。反过来，纯静态的环境（命令行）拿不到运行期状态时**不判坏**（R4）：宁可少报，不可假报。

## 4. 三张脸

1. **会话里那一句**（systemPrompt section `adg:health`，order 50）：只在有坏项时非空，形如 `## adg 体检：2 项功能可能失效` + 点名的功能 + **日志路径** + 一句"请在本轮开头告诉用户"。它不搬细节：细节在日志里，模型只需指路。
2. **日志**（`<DSH_HOME>/adg-health.log`）：一次体检一段，段头 `[YYYY-MM-DD HH:MM]` + profile + 版本对比，段内逐条 `x 功能（包名）：缺 宿主服务 X —— 在 dsh-tools 里没找到`，末尾 `修法：换到支持这个 DSH 版本的 adg-ptc（先更新仓库，再按 README 的重装口径装一遍）；问题提 <issue>`（文案常量在 `lib/paths.mjs` 的 `FIX_HINT`，命令行与宿主共用它）。
3. **快照**（`<DSH_HOME>/adg-health.json`）：机器读的最近一次结果；命令行那半边用它显示"上次宿主里看到的状态（时间）"。

## 5. 不变量

- **I1 平时静默**：全好时 section 正文是空串、不写日志（首次装好之后日志可以不存在）。
- **I2 只在坏项变化时写日志**：同一个坏项集合不重复追加（签名相同即跳过），否则每次会话都会多一段。
- **I3 静态层一个进程算一次，运行期层每次 `agent/created` 重读**：DSH 升级必须重启，进程活着静态事实就不变；运行期层读的是内存表（便宜），所以每次新会话都重算，修好了下一次就不报。挂载时只预热静态层（那时插件还在装载，读到的 `loading` 不算数）。
- **I4 版本门铃不单独判坏**：装着的版本 ≠ `verified.json` 只让"版本变了"这件事进日志、并让静态层那句提示带上"adg 是对着 X 验的"。
- **I5 装配三格全无 = 没装**，不判坏、不影响退出码（`install.sh` 与 `install.ps1` 装的枚数本来就不同）。
- **I6 落点只有一处**：两个路径在 `lib/paths.mjs`；DSH 安装位置在 `lib/locate.mjs`（宿主用 `import.meta.resolve`，命令行用 `npm root -g`，都带退路）。
- **I7 判定只有一份**：`lib/checks.mjs`；插件与命令行共用它，别处不许另写一套。

## 6. 取舍（写了理由的那几条）

- **为什么新开一个插件，不并进 `adg-settings`、也不塞进 preset bundle**：preset bundle 恰恰是"包名一改就整份作废"的东西 —— 塞进去会和在它要报告的东西一起死；`adg-settings` 与设置页同生共死，而且它的宿主半边要碰 `webServer` 路由与界面，绑的契约更多。新插件的依赖面只有五条（`health.mjs` 里逐条列着）：`systemPrompt`（硬依赖）与四个软取的 —— 事件 `agent/created`、服务 `pluginInventory`（运行期状态）、`profileContext`（profile 目录）、`loader`（`pluginInventory` 不在时的退路）。
- **为什么让 agent 报"日志路径"而不是把细节搬进提示词**：细节会随每一项检查变化，写进系统提示词就是每轮重发一大段；而"路径"是稳定的一句话，细节想看就看。
- **为什么不用网页横幅**：那要浏览器半边 + 槽位 + 页面元素 —— 正是最容易随升级坏的一层；更糟的是它坏了你也不知道它坏了。
- **为什么不查"改了但还在"（语义漂移）**：比如某个服务名还在、但签名变了。静态查不出来，行为验证代价太高；这类失效由各插件自己的 `testing-guide.md` 真机闭环兜底。
