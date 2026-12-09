---
title: scroll-memory 验证与用例
owner: Adg preset 维护者
status: current
last_reviewed: 2026-12-09
---

# testing-guide.md — scroll-memory（用例全表与未观测项）

命令（cwd = `subplugins/scroll-memory/`）：

```sh
node --test test                        # 25 个用例，全绿
node --test --test-isolation=none test  # dsh 沙箱里必须加这个 flag
node --check client.js && node --check index.mjs
```

分三层：**纯逻辑**（`test/positions.test.mjs`，7 条）、**源码契约**（`test/contract.test.mjs`，9 条）、**执行层**（`test/runtime.test.mjs`，9 条，配极简 DOM 替身真跑 `mount()`）。

## 纯逻辑（positions.test.mjs）

| 用例 | 判据 |
|---|---|
| nearBottom：离地 <= 阈值才算贴底 | `top=980/floor=1000` 真；`top=900` 假；阈值可覆盖 |
| parseStore：坏输入一律空表，合法条目才留 | null / 空串 / 坏 JSON → `{}`；空锚点键、非数偏移的条目被丢；缺 `u` 补 0 |
| serializeStore：空表返回空串，非空往返一致 | `{}` → `''`；`parseStore(serializeStore(m))` 深等 `m` |
| putEntry：写入 / 覆盖，超上限按最旧淘汰 | 覆盖；写 405 条后剩 400 且最旧的被删、最新保留 |
| removeEntry：删条目，不改入参 | 返回副本；入参不变 |
| pickAnchor：挑最上面一张可见行 | 跳过完全在视口上 / 下的行；空 / 空键 → null |
| desiredTop：按行对齐 / 退回原始 top / 夹紧 | 对值精确；`rowTop=null` 用 `savedTop`；结果夹在 `[0,floor]` |

## 源码契约（contract.test.mjs）

| 用例 | 判据 |
|---|---|
| 只认公开 DOM 契约（排他） | 源码含 `data-conversation-scroll` / `data-conversation-session` / `data-chat-anchor-key` / `data-chat-following-tail` / `data-composer-seat`，且**不允许出现任何其它** `data-*` 契约 |
| 不写本机绝对路径、不用类名选择器、不 `!important` | 无盘符 / unix 绝对路径；无 `querySelector('.…')`、无 `[class*=]`；无 `!important`；无 `require(` |
| 不新增路由、不 fetch、不碰 webServer、不自带 import | 无 `fetch(`、无 `webServer`、无 `/api/`、无 ES `import` / `from '` |
| 只写浏览器 localStorage | 源码含 `localStorage` 与随机 `STORE_KEY` |
| 不注册工具，preset 里没有它 | `exports.inject = []`；无 `ctx.tools`；`preset/agent.cordis.yml` 不含 `adg-scroll-memory` |
| 三个名字一致 | 包名 / `export const name` / 行 id / cordis `id·name` 都是 `adg-scroll-memory` |
| 清单形状 | `main=./index.mjs`、`dsh.client.immediately=true`、`files` 含 `client.js`、bundle patch 指 cordis |
| 宿主半边只有一个空 apply | `export function apply() {}`，不 `import` |
| 淘汰时间戳用墙钟 | 源码含 `Date.now()`；`putEntry` 的时间戳不喂 `nowMs`（performance.now 跨重启不可比） |

## 执行层（runtime.test.mjs，假 DOM 真跑 mount）

| 用例 | 判据 |
|---|---|
| 滚动后防抖落盘 | `scrollTop=50` 滚动 + `advance(200)` → 存 `{ a:'r2', o:-10, t:50 }` |
| 贴近底部不记忆 | 先滚中间记一条，再滚到底 → 该会话条目被删空 |
| 会话打开后还原 | 预置条目 + 容器落底（`scrollTop=300`）且贴尾；贴尾标记消失后 `flushRaf` → `scrollTop` 回到约 50 |
| 没有记忆就交给默认 | 无条目 → `flushRaf` 后 `scrollTop` 仍是 300（不还原） |
| 用户一动就收手 | 还原途中派发 `wheel` → `flushRaf` 后 `scrollTop` 仍 300（不再被拉走） |
| 切换会话：新会话有记忆才还原 | A 无记忆；切到 B（有记忆、落底）→ 还原到 50 |
| 卸载后解绑 | `dispose()` 后滚动 + `advance` → 存储仍空（不再写盘） |
| 锚点行晚到且越过原始时限 | 早期无锚点行只回退到 t、不判落位；内容撑高顺延窗口，越过 1600ms 后行出现仍对齐（target = row.top − o） |
| 锚点行始终不出现 | 无行时不判落位；约 1600ms 窗口到点收手、退回原始 t，rAF 队列排空（不无限重试） |

## 已用程序验证

上面三层 25 条全部通过（`node --test --test-isolation=none test`）。这覆盖了：存储解析/淘汰、锚点挑选与落位算术、源码不含绝对路径/类名/路由/工具、以及「切换会话就还原、贴底不记、用户一动收手、卸载解绑」这些在纯文本 grep 里抓不到的运行时行为。

## 未观测项

以下都要**装插件 + 重启 dsh + 新会话**在真机验证，本文件此前未在真机观测，逐条给量法：

- **未观测**：真机上切走再回来是否回到上次位置；量法：一个长会话里往上滚到中间，切到另一个会话再切回，看视图是否停在中间而不是落到底。
- **未观测**：重启 dsh 后重开同一会话是否回到上次位置（本插件的核心目的）；量法：滚到中间 → 关掉 dsh → 重开 → 进这个会话，看是否回到中间。
- **未观测**：会话刚打开时「dsh 先到底、本插件再对回」用户是否看到可见闪烁；量法：打开一个记过位置的会话，录屏或肉眼确认是否只在极短帧内闪一下、随后稳定在中段。
- **未观测**：长会话 / 图片多（高度不断变化）时还原是否稳定落位；量法：在含图片、折叠块的会话里滚到中间记位，重开，确认最终停在锚点行附近而非被后续撑高推走。
- **未观测**：滚动保存是否在连续快速滚动时只落一次盘、且不卡；量法：快速滚动后停在某处，检查 `localStorage` 里该会话的条目 `t` 接近停下的位置，且页面无明显掉帧。
- **未观测**：多标签页同源时后滚的覆盖先前位置（设计上不做标签同步）；量法：两个标签打开同一会话各滚到不同处，看最后滚动那个的值是否胜出。
- **未观测**：超出当前已加载窗口的旧锚点是否优雅退回原始 top（而不是乱跳）；量法：把会话读到很早的位置记位，产生很多新消息后重开，确认停在「尽量靠近原始 top」而非顶部或底部。
- **未观测**：锚点行进 DOM 晚于还原硬顶（约 8 秒）的极慢长会话 —— 此时还原会放弃、退回原始 top；量法：造一个要 8 秒以上才渲染到锚点行的会话重开，确认最终退回原始 top（而不是卡在底部或乱跳）。

**提醒**：真机未观测不代表没做，只代表「本仓库内无法用单元测试证明」；上表与 design.md 的不变量一起构成验收判据。
