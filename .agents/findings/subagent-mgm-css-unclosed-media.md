---
kind: finding
status: confirmed
topic: subagent-mgm
sources:
  - "`subplugins/subagent-mgm/client.js` CSS 模板字面量 `@media (prefers-reduced-motion:reduce){…}` 行（修复前第 343 行）缺一个闭合 `}`"
  - "真实页面复现：修复前 style 标签 145 条规则中 `.smgm-set` / `.smgm-head` / `.smgm-totals` / `.smgm-chip` / `.smgm-face*` / `.smgm-digest*` 全部未命中；`.smgm-setOpt` computed display 为 inline，`.smgm-digest` 为 block（16px 字、无内边距）"
  - "修复后真实页面（web profile + dsh-arknights-skins）146 条规则、setting 页与悬浮摘要与目录头均恢复弹性布局；`node subplugins/subagent-mgm/verify.mjs` 385/385 通过"
updated: 2026-12-28
---

**结论**：subagent-mgm 的 CSS 字符串里 `@media (prefers-reduced-motion:reduce)` 少了右花括号，浏览器把其后从 `.smgm-set` 到 `.smgm-digestNote` 的全部规则吞进该媒体查询，正常动效下全部失效 —— 会话顶部子智能体目录头、DSH 设置里的子智能体管理页、能力面板与左侧栏会话悬浮摘要的排版错乱同源于这一处。

## 证据

- 断点就在 CSS 的 `@media (prefers-reduced-motion:reduce){.smgm-spinnerMotion,.smgm-spinnerArc{animation:none}.smgm-spinnerArc{stroke-dasharray:18 150;stroke-dashoffset:-3}` 一行：两个规则块闭合了，`@media` 自身没闭合；下一行 `.smgm-set{…}` 起全在 `@media` 内部。
- 修复前在真实页面（http://127.0.0.1:3080，dsh-arknights-skins 生效）量到：`.smgm-menu` 与 `.smgm-row` 有样式，而 `.smgm-head` / `.smgm-search` / `.smgm-chip` / `.smgm-totals` / `.smgm-faceButton` / `.smgm-digest` 均为浏览器默认样式。
- 修复前设置页截图里五个开关挤成一行文字，是因为 `.smgm-setOpt{display:flex}` 未生效、`<label>` 退回 inline；技能面板与模型汇总按钮同样无样式。
- 修复后同一页面：`.smgm-head` display flex、`.smgm-search` 318×25、`.smgm-chip` 38×18、`.smgm-totals` flex、`.smgm-setOpt` flex、`.smgm-digest` flex 12px/18px。

## 防回归

- `subplugins/subagent-mgm/verify.mjs` 新增 `cssShape` 用例：解析 CSS 字面量的花括号配平（depth 0、不早闭）、关键页面规则必须在顶层选择器表里、`reduced-motion` 块内只允许 spinner 规则。
- 这类「整段 CSS 被一个未闭合块吞掉」的故障不会报语法错误、没有日志，只能靠解析括号判据拦住。
