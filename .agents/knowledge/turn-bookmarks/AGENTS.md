# knowledge / turn-bookmarks

3 条 · 2026-12-22 · 由 `sediment.mjs index` 生成，别手改。

| 状态 | 结论 | 文件 |
|---|---|---|
| confirmed | 要让浮窗「不挡住后面的会话正文」，只有 `backdrop-filter` 模糊能做到；**降 alpha 不行** —— 背景正文的局部对比度是线性衰减的，42% 底色下仍透出 59%（9.46 / 16.03），字照样可辨、会和窗内 11–12px 小字抢注意力。`blur(16–18px)` 后只剩 0.9%（0.14），背景成了色块。 | `glass-alpha-vs-blur.md` |
| confirmed | 书签管理入口定为**侧栏脚的 `sidebar.footer.action`**（设置上方一行，宽/窄两态都在），点它只 `createPortal` 一个自家浮窗、**当前会话页留在下面**；形态取 A 骨架 + 搜索框（398×566、可拖可关、⋯ 菜单收刷新/维护/折叠全部），开合与位置存 localStorage 跨会话保留。**注册 `main` 面板或往 `sidebar.panellist` 塞面板行都会把会话页换掉，两条都不能用。** | `turn-bookmarks-floating-window.md` |
| confirmed | 轮次书签注释的设计已由用户 2026-12-20 全盘确认：注释当 chip 主文（淡字「第 N 轮」后随）、右键原地单行输入、≤40 字、同一 sidecar 的 notes、只改书签管理页的轮次 chip。 | `turn-bookmarks-notes.md` |
