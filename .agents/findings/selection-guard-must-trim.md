---
kind: finding
status: confirmed
topic: maximize
sources: 真机 web 页面 http://127.0.0.1:3080（Chrome 159）真实双击复现 2026-12-28；subplugins/maximize/client.js 的选区守卫；subplugins/maximize/test/dblclick.test.mjs
updated: 2026-12-28
---

**结论**：Chrome 里真双击空白处会把选区拉到附近的空白字符（实测 `isCollapsed === false`、`String(getSelection()) === "\n"`），所以「双击后有文字选区就不触发」这条守卫必须 `trim()` 后再判空，否则它会把所有真双击都挡掉。

## 证据

- 真机：在正文区里的普通元素上真实双击，document 捕获到 `dblclick`（`isTrusted: true`、`defaultPrevented: false`），选区非折叠、文本是 `"\n"`；旧守卫 `String(selection).length > 0` 判成「用户选中了文字」，于是不进全屏。
- 合成事件测不出：`el.dispatchEvent(new MouseEvent('dblclick'))` 不改选区，同一处合成派发能进全屏，真双击不能 —— 单测与假 DOM 都看不见这一层。
- 改 `String(selection).trim().length > 0` 后，同一个真双击进了全屏，再双击一次退出（真机两向都过）。

## 教训

- 浏览器的「默认动作」（选区、焦点）只在真实输入路径里发生；用合成事件做的行为测试证明不了与它相邻的守卫。
- 用 `trim()` 判「有没有选中文字」，不要用长度。
