# findings / test-seam

2 条 · 2026-12-28 · 由 `sediment.mjs index` 生成，别手改。

| 状态 | 结论 | 文件 |
|---|---|---|
| confirmed | 六份 client.js 里有四份把纯规则抽出来测了（导出 10–24 个符号，用例 76 条起），但**真正的顺序 / 层号 / 作用域**这一步在测试面之外；另两份（turn-bookmarks、settings）连挂载层都没有可驱动的缝 —— 它们的用例是对源码做字符串断言（`source.includes(...)`）与按 marker 抽函数体 `new Function(...)` 求值。三次真机故障全部落在这个没被覆盖的位置。 | `browser-half-no-mount-seam.md` |
| confirmed | 用排除法写的多条命中规则会互相遮蔽 —— 删掉其中一条，用例照样全绿，因为另一条先把那个夹具挡掉了；每条规则都要有一个「只有它挡得住」的夹具，靠变异核对找空转的那条。 | `exclusion-rules-mask-each-other.md` |
