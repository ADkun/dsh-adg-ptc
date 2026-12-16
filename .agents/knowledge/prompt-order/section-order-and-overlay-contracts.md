---
kind: knowledge
status: confirmed
updated: 2026-12-17
sources:
  - tools/check-section-order.mjs（BAND / WRITERS 表）
  - tools/check-overlay-layers.mjs（BANDS / LAYERS / LOCALS 表）
  - 契约值来源：subplugins/skill-inject/lib/section.mjs（SECTION_ORDER）、subplugins/tool-parallel/index.mjs（order 810）、subplugins/harness-identity/lib/section.mjs（SECTION_TARGETS）、subplugins/maximize/client.js 的 `.mz-dock` 规则（z-index 30）、subplugins/turn-bookmarks/client.js 的 `.atb_mgr_tip`（2147483000）
topic: prompt-order
---

# 两套跨包契约：提示词段次序与覆盖层层号

结论：这两类数字都是**跨包**的，各自现在有唯一一张契约表 + 一台机检。

**段次序**（`tools/check-section-order.mjs`）：可见区间现只剩 skill-inject `SECTION_ORDER=100` 与 tool-parallel `order: 810`（落在平台工具段 800 之后）；harness-identity 的三段 shadow 用平台的 `-1000/10000/10100`，并在 settings 的 `SECTION_CATALOG` 里镜像。新增一处 `.section(` 必须先在脚本的 `WRITERS` 表登记（现 4 处），delegate 的 persona 次序不许写成字面数字。

**超能不在段次序契约里**：它已改由 `agent/pre-step` 追加一条 user 消息（`source.kind='super-power'`，form 三态），不占 `systemPrompt` 的 order。它的契约在 `subplugins/super-power/lib/projection.mjs` 与 `test/projection.test.mjs`；把旧 99/101 加回 section 不会让这台机检知道，只会和新的 pre-step 注入同时发两遍。

**覆盖层层号**（`tools/check-overlay-layers.mjs`）：四带 —— `30` 页内装饰（super-power 30/31/32，maximize `.mz-dock` 30 与之同占）、`100` 浮层（pinned-sessions 100–103，subagent-mgm `.smgm-menu` 100）、`1199`–`1200` 控件弹层（effort-scrub）、`2147483000` 置顶（turn-bookmarks `.atb_mgr_tip`）。局部叠放（`-1` / `1`）登记在 `LOCALS`，判据是不许落进任何一带。跨包同号只给 WARN —— 同层靠 DOM 顺序是有意的。

为什么必须机检：改号不报错、不产生任何日志，只有人读提示词或看界面才发现（真机故障已发生过两次：浮层被弹层盖住、层号被后改的包压住）。