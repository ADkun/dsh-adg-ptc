---
kind: finding
status: confirmed
updated: 2026-12-16
sources:
  - install.ps1 顶部 PSModulePath 兜底段
  - 本机实测：从 pwsh 派生的终端里启动 PS 5.1，Get-FileHash 不存在且不报错
topic: install
---

# pwsh 派生终端里 PS 5.1 会静默没有 Get-FileHash

结论：`install.ps1` 要跑在 Windows PowerShell 5.1。若它由 pwsh（PS7）派生的终端启动，`PSModulePath` 指向 PS7 的模块目录，5.1 加载 `Microsoft.PowerShell.Utility` 失败却不报错，`Get-FileHash` 直接不存在 —— 脚本第一次哈希比对就崩。

处理：脚本顶部补了标准 v1.0 Modules 路径再 `Import-Module`，之后 `Get-FileHash` 稳定在位（本机实测通过）。改这段请保留兜底，别把 `Get-FileHash` 换成自写哈希（等于把同一环境的差异重新引进来）。