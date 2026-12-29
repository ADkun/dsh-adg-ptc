# findings / test-seam

3 条 · 2026-12-30 · 由 `sediment.mjs index` 生成，别手改。

| 状态 | 结论 | 文件 |
|---|---|---|
| confirmed | 六份 client.js 里有四份把纯规则抽出来测了（导出 10–24 个符号，用例 76 条起），但**真正的顺序 / 层号 / 作用域**这一步在测试面之外；另两份（turn-bookmarks、settings）连挂载层都没有可驱动的缝 —— 它们的用例是对源码做字符串断言（`source.includes(...)`）与按 marker 抽函数体 `new Function(...)` 求值。三次真机故障全部落在这个没被覆盖的位置。 | `browser-half-no-mount-seam.md` |
| confirmed | 用排除法写的多条命中规则会互相遮蔽 —— 删掉其中一条，用例照样全绿，因为另一条先把那个夹具挡掉了；每条规则都要有一个「只有它挡得住」的夹具，靠变异核对找空转的那条。 | `exclusion-rules-mask-each-other.md` |
| confirmed | 两条存量单测在 0.4.1 升级的基线上就红、与升级无关：`maximize/test/locale-lifecycle.test.mjs` 在 `--test-isolation=none` 时被同进程的 dblclick 测试先 import 了裸 `../client.js`，ES 模块缓存让它的 `__ModuleLoader__.load` 不再触发（spec undefined）——改带查询串的 `import('../client.js?locale-lifecycle')` 另起实例；`skill-inject/test/section.test.mjs` 的 `bodyOf('adg-doc-criterion')` 还读 `skills/` 下的旧路径，但该技能已在 42f14cd 移进 `legacy/`——改用仍在 `skills/` 的 `unslop` 夹时正文。 | `stale-skill-path-and-module-cache.md` |
