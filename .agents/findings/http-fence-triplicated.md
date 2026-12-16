---
kind: finding
status: confirmed
updated: 2026-12-16
sources:
  - subplugins/settings/index.js:73–126（LOOPBACK_NAMES / authorityOf / rejectionFor）
  - subplugins/super-power/index.mjs:53–111
  - subplugins/turn-bookmarks/index.mjs:226–268
  - subplugins/turn-bookmarks/AGENTS.md 的 R9（自述「栅栏写法与 subplugins/settings/index.js 同源」）
topic: duplication
---

# 同源栅栏在三个包里各写一份，且已分叉

结论：`authorityOf` + `LOOPBACK_NAMES` + `rejectionFor` + `readJson`（含 `MAX_BODY_BYTES`）这套 HTTP 面判据在 settings / super-power / turn-bookmarks 各有一份，约 40–70 行/份。它是**安全判据**（谁可以把状态写进用户根），三份已经出现文本级分叉：`authorityOf` 的默认协议参数（settings 可传 `defaultScheme`，另两份写死 `http`）、`sec-fetch-site` 的取值写法、常量集合的字面顺序。

风险：任何一份被放宽（或三份分别演进）都不会报警 —— 没有跨包的内容一致性机检（对比：部署清单有）。表现为「其中一个路由可被跨站写」，静默。

边界：包独立性约束（见 `knowledge/subplugin-independence-constraint.md`）使「import 一份共享实现」不成立；可行的替代只有生成同源副本 + 内容哈希机检，或让平台 `connection` 服务成为唯一判据并删除本地复刻（后者需要先证明该服务在目标 composition 里恒在）。
