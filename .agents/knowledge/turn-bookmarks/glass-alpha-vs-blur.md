---
kind: knowledge
status: confirmed
topic: turn-bookmarks
sources:
  - "`_tmp/bookmark-window-prototype/probe-glass-metrics.mjs` 的实测（一次样本张 + headless Chrome 截图，2026-12-22）；源图 `probe-baseline.png` / `probe-glass{1,2,3}.png` / `probe-body{1,2,3}.png`"
  - "用户 2026-12-22：浮窗要做成半透明，不然挡住后面的内容"
updated: 2026-12-22
---

**结论**：要让浮窗「不挡住后面的会话正文」，只有 `backdrop-filter` 模糊能做到；**降 alpha 不行** —— 背景正文的局部对比度是线性衰减的，42% 底色下仍透出 59%（9.46 / 16.03），字照样可辨、会和窗内 11–12px 小字抢注意力。`blur(16–18px)` 后只剩 0.9%（0.14），背景成了色块。

## 读数（同一块正文矩形 x 360..700 / y 190..430，局部对比度＝平均相邻像素亮度差）

| 处理 | 局部对比度 | 占裸背景 | 亮度 sd |
|---|---|---|---|
| 裸背景（窗挪开） | 16.03 | 100% | 51.07 |
| 58% + blur 18 / saturate 1.25 | 0.14 | 0.9% | 4.52 |
| 42%，无 blur | 9.46 | 59.0% | 29.67 |
| 42% 框 + 正文区另垫 65% 深底 | 3.28 | 20.5% | 10.30 |
| 54% + blur 7 | 0.85 | 5.3% | 9.14 |

## 由它推出的三条做法

- 真实组件用 `background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 62%, transparent)` + `backdrop-filter: blur(16px) saturate(1.2)`；`@supports not ((backdrop-filter:…) and (color:color-mix(…)))` 时退回不透明 —— 宁可实，不做「半透明但背景字还清楚」。
- 浮窗本体**不要**写 `isolation:isolate`（或任何 `filter` / `opacity<1`）：那会自建 backdrop root，让 `backdrop-filter` 采不到背后的页面。`position:fixed` + `z-index:1199` 已经建了层叠上下文，管得住窗内菜单的 `z-index:1`。
- 结论是「模糊」而非「更透」：想更让路就加 blur 半径或做成「静止更透、悬停变实」，而不是继续降 alpha。

## 边界

**未观测**：真实 DSH 里 `backdrop-filter` 是否被祖先的 `transform` / `filter` 吃掉、流式输出时模糊重绘的代价。量法：装插件重启后开浮窗盖在正在流式输出的正文上，读 `.atb_win` 的 computed `backdrop-filter`，并看拖动时是否掉帧。