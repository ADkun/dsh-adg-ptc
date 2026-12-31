---
kind: finding
status: open
topic: super-power
sources:
  - "subplugins/super-power/lib/state.mjs:98-112"
  - "browser POST /api/adg-super-power/session 2026-12-31 15:03（返回 500 EPERM）"
  - "~/.dsh/adg-super-power.json（2026-12-31，1569 字节，23 条关闭记录）"
updated: 2026-12-31
---

**结论**：`adg-super-power` 的点击光晕无效不一定是缺文件 —— 实测是 Windows 上 `writeState` 的 `fs.renameSync(tmp, file)` 覆盖 `~/.dsh/adg-super-power.json` 返回 `EPERM`，宿主路由答 500，光晕保持原状态。插件文件齐全、宿主注入正常，只有状态写入失败。

**证据**：页面 DOM 有 `[data-adg-sp-ring]` 与四条命中带；`GET /api/adg-super-power/session?id=...` 返回 200，`POST`（切换开关）返回 `{"error":"could not save: EPERM: operation not permitted, rename 'C:\\Users\\C1863\\.dsh\\adg-super-power.json.tmp-16404-…' -> 'C:\\Users\\C1863\\.dsh\\adg-super-power.json'"}`；同一文件 `renameSync` 移走再移回成功、覆盖其它 `.dsh` 文件成功，只有覆盖该文件 EPERM；用 PowerShell `Move-Item -Force` 替换该文件后，Node 覆盖 rename 恢复、点击光晕可正常在开/关间切换，状态文件恢复原 23 条记录且逐字节一致。

**风险**：`lib/state.mjs` 的原子写没有覆盖失败回退；若同类 EPERM 再次出现（外部占用 / AV / 别名文件状态），开关会再次表现为「点不动」。
