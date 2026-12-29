---
kind: finding
status: confirmed
topic: dsh-upgrade
sources:
  - "subplugins/settings/client.js:1228（修前还有一行旧的 ctx.locale.register(NS,{zh,en}) 与新增的 zh/en/ja 一行重复）"
  - "git 9e00197 给 adg-settings 加 ja 词表时只加了新行、没删旧两语行"
  - "subplugins/settings/test/settings.test.mjs 的 R12：词表只注册一次（zh/en/ja），作用域拆除后可重挂"
updated: 2026-12-30
---

**结论**：`adg-settings` 的 `client.js` 在 `apply(ctx)` 里把同一 locale ns 注册了两次（旧的两语行与新增的 zh/en/ja 三语行相邻）——`dsh-client-locale` 的 `register` 对同 ns+locale 二次注册抛 `locale namespace "settings.adgSettings" already has locale "zh"`，设置页整个插件在挂载时炸掉。删掉旧行，只留一次 `ctx.locale.register(NS,{zh,en,ja})`。

复现：修前跑 settings 的 R12 用例报 `Got unwanted exception: 一次挂载只能注册一次词表 / Actual message: locale namespace ... already has locale "zh"`（exit 1）；修后 62/62 过。
