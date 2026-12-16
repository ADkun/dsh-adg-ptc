---
kind: finding
status: confirmed
updated: 2026-12-16
sources:
  - subplugins/{pinned-sessions,scroll-memory,super-power,effort-scrub}/test/runtime.test.mjs|client.test.mjs（四份自制假 DOM，78–197 行，来自同一份代码的漂移版本）
  - subplugins/turn-bookmarks/test/routing.test.mjs（98 处 source.includes + 两段 new Function(source.slice(marker))）
  - subplugins/settings/test/settings.test.mjs（只测 eventToShortcut / isValidKeybinding 两个导出，页面靠文案片段断言）
  - git：16f66e0（先等轨道再消费 pending 的等待顺序）、875b7ed（浮层被弹层盖住）、a185219（markFailed 作用域 ReferenceError）
topic: test-seam
---

# 浏览器半边的「挂载层」没有测试缝，而故障都发生在那儿

结论：六份 client.js 里有四份把纯规则抽出来测了（导出 10–24 个符号，用例 76 条起），但**真正的顺序 / 层号 / 作用域**这一步在测试面之外；另两份（turn-bookmarks、settings）连挂载层都没有可驱动的缝 —— 它们的用例是对源码做字符串断言（`source.includes(...)`）与按 marker 抽函数体 `new Function(...)` 求值。三次真机故障全部落在这个没被覆盖的位置。

证据：

- 抽出去测的恰好是对得最容易的部分：`probeScrollTops` / `performJumpStep` 有完整行为用例，真机故障却是「轨道还没渲染就消费 pending」；`placeTooltip` 有边界用例，故障却是 CSS 层号；`markFailed` 有测试却曾在 `apply` 够不着的作用域里。
- 四份假 DOM（pinned 197 行含自制 `^=`/后代选择器解析、super 138 行、scroll 87 行、effort 78 行）互不相同且已漂移（`isConnected` / `hasAttribute` / `style` / `textContent` 各有一份）。
- 契约用例明令 `client.js` 不得 `require`/`import`（scroll-memory:35–41、pinned-sessions:56），所以「共享一套假 DOM / 解析层」在当前离线契约下不成立。

边界：不主张给 React 两个模块补假 DOM（成本高、易碎）；主张把「什么时候动、动哪里」变成返回数据的纯决策，让挂载层只剩执行。

进展（2026-12-16）：按这条口径做了两处增量、不重写 —— turn-bookmarks 的等待门与定位决定早就是同文件内的纯函数（D1 已补行为用例），`<style>` 生命周期改成「引用计数 + DOM 探针 + 每轮自愈」并补了 4 条行为用例（用假 document 跑 `addStyles`，不再新增源码字符串断言）。层号那一侧已由 `tools/check-overlay-layers.mjs` 机检兜住。剩下的仍是「源码字符串断言」那一类，未动。
