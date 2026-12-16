---
kind: knowledge
status: confirmed
updated: 2026-12-16
sources:
  - tools/vendored/settings-file.mjs（作者版）
  - tools/vendored.mjs（VENDORED 表 + --list / --check / --write）
  - 六份副本：subplugins/{notify,skill-inject,super-power,harness-identity,tool-timeout-mgm,settings}/lib/settings-file.mjs
topic: vendored-copy
---

# 「一份作者版 + 逐字副本 + 字节哈希门」是跨包复用共享代码的现行形态

结论：子插件互不 import（见 `subplugin-independence-constraint.md`），所以共享代码只能是副本；副本的漂移风险由「作者版 + 生成 + 哈希门」兜住 —— 作者版 `tools/vendored/settings-file.mjs`，`node tools/vendored.mjs --write` 逐字拷到六份 `lib/settings-file.mjs`，`--check` 逐字节比对并报第一处不同的行。

被共享的只是**读法**：`STORE_NAME`、`settingsFile()`（`DSH_PROFILE_DIR` > `DSH_HOME` > `~/.dsh`）、宽容信封 `readStore`、两个 coercer（`validBoolean` / `validText`）。各消费方自己的业务读取仍住 `lib/user-settings.mjs` —— 那是刻意分叉的合法位置（harness-identity 的抹词开关「读不出就开」只认真布尔；tool-timeout-mgm 的 `clampSeconds` trim 后接受）。

边界：这是「同源文件」的解法，不是「共享内核」的解法 —— 后者要每个 profile 多装一枚包，代价更大。