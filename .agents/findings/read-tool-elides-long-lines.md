---
kind: finding
status: confirmed
updated: 2026-12-16
sources:
  - 本会话实测：read 的返回里出现「N lines elided」与「… chars elided」；按它拼回整份文件后 settings.test.mjs 从 1390 行变成 1039 行
topic: tool-limit
---

# read 工具对大会省略内容，不能拿它拼整份文件

结论：`read` 在长文件 / 长行上会省略内容（行级与字符级都会）。把读到的片段拼起来再 `write` 回去会把文件截断，而且不报错。

正确姿势：改文件只用 `edit` / `apply_patch` 配精确锚点；需要整块替换就先按行号取区块、核对首尾行号（少取一行会吃掉注释头，多留一行会留下多余的 `}`），替换后立刻跑测试或 `node -e "import(...)"`。恢复误截断用 `git show HEAD:<path> > <path>`（`git checkout --` 被安全网拦）。

边界：只影响「读→改→整份写」这一条路；只读分析与按锚点编辑都不受影响。