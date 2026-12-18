---
kind: decision
status: confirmed
topic: preset-coverage
sources:
  - "2026-12-18 用户拍板：只加 `dsh-doc`；`dsh-upgrade-plugin` 不挂，用 `tool-skill` 的 `config.excludedSkills: ['dsh-upgrade-plugin']` 实现"
  - "`~/.dsh/bundles/dsh-adg-ptc/cordis.patch.yml` 与 `preset/agent.cordis.yml`：本 preset 从未挂 `@deepseek-ai/dsh-plugin-manager`（它常驻一条工具 schema）"
updated: 2026-12-18
---

**结论**：技能面只挂 `dsh-doc`；`dsh-upgrade-plugin` 与它依赖的 `plugin_manager` 一起不挂，用 `excludedSkills` 按名字把前者从技能目录里隐去。

## 为什么

- `dsh-upgrade-plugin` 是「升级 dsh / 装插件」的急救技能，它第一步要靠 `plugin_manager`（`disabled: !!js "!ctx.get('profileContext')"` 的那一行）分清「被拒」与「用户关掉」。本 preset 不挂那个工具（它常驻一条工具 schema，与本 preset「固定开销尽量小」的目标冲突），所以那个技能挂上去只会让模型点进去发现工具不全。
- `excludedSkills` 是**按名字**隐去：目录里文件还在（dsh 升级时不会被我们改坏），同时从「技能目录、点名加载、用户调用」三处一起消失，比「只给它一个错路径」干净。
- `customSkillDirs` 是目录级的，没法只挑一个技能 —— 所以「目录进来 + 名字排掉」是唯一的组合方式。

## 复核条件（什么时候该把这条翻过来）

- 哪天决定挂 `plugin_manager`（例如确实需要在会话里装卸 bundle），就把 `dsh-upgrade-plugin` 从 `excludedSkills` 里放出来，并重新评估它那 44 行正文值不值那份上下文。
- dsh 升级后随包技能目录多了第三个技能：`tools/check-skill-root.mjs` 会报「没有被 excludedSkills 排除」（否则它会**静默**进目录）—— 那时要么排除它，要么把它写进 `preset/design.md` 的「对外接口」技能面口径。