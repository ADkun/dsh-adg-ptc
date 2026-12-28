---
kind: finding
status: confirmed
topic: maximize
sources: 真机 web 页面 http://127.0.0.1:3080（Chrome 159 / 安装树 Chrome 158 无头对照）真实双击复现 2026-12-28；subplugins/maximize/client.js 的选区守卫；subplugins/maximize/test/dblclick.test.mjs
updated: 2026-12-28
---

**结论**：Chrome 真双击空白处会把选区拉到最近的词或空白字符上（实测选过 `"\n"`，也选过正文里的 `"还"`、`"Q5 "`），所以「双击后有文字选区就不触发」这条守卫既不能只判长度（`"\n"` 挡住所有真双击），也不能只 `trim()` 判空（正文区左侧落点是装着文字的滚动容器，双击会把旁边的字选成非空选区）。判据要落到「选区矩形有没有盖住这次双击的那个点」：`selection.getRangeAt(0).getClientRects()` 里有一块含 `event.clientX/clientY` 才算选中了文字。

## 证据

- 第一处失灵（只判长度）：真机在正文区的普通元素上真双击，`dblclick` 是可信事件（`isTrusted: true`、`defaultPrevented: false`），选区非折叠、文本 `"\n"`，旧守卫判成「选中了文字」。
- 第二处失灵（只 trim）：用户在正文区左侧空白双击没反应、右侧可以。真机复现：把落点设成正文滚动容器 `div.EvIC1a_scroll` 并真双击，选区文本是正文里的 `"还"`（`isCollapsed: false`），点却离那块文字很远；右侧空白落点是右侧面板 `div.lc-psec`，选区为空，所以右侧能过。
- 合成事件测不出：`el.dispatchEvent(new MouseEvent('dblclick'))` 不改选区，同一处合成派发能进全屏，真双击不能 —— 单测与假 DOM 都看不见这一层。
- 改成「选区矩形盖住双击点」后，同一真双击（选区文本 `" "` 与 `"Q5 "`）进全屏再退出都过；右侧面板那条回归也过（真机两向）。

## 教训

- 浏览器的「默认动作」（选区、焦点）只在真实输入路径里发生；用合成事件做的行为测试证明不了与它相邻的守卫。
- 判「用户是不是选中了文字」看的是选区与那一个点的几何关系，不是选区字符串的形态（空白、长度、是否折叠都只是它的近似）。