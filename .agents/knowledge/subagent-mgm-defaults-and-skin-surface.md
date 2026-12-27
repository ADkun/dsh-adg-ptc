---
kind: decision
status: confirmed
topic: subagent-mgm
sources:
  - "2026-12-28 用户要求：三项自动面板开关（自动打开 / 自动关闭 / 拎到前台）以后默认关闭；悬浮卡改用 dsh-arknights-skin 支持的样式重设计"
  - "`subplugins/subagent-mgm/client.js`（DEFAULT_SETTINGS、CSS 主题 token 与 `body[data-dsh-skin] .smgm-digest`）"
  - "`subplugins/subagent-mgm/index.js`（DEFAULT_AUTO_OPEN / DEFAULT_AUTO_CLOSE / DEFAULT_REVEAL=false）与 `subplugins/subagent-mgm/cordis.patch.yml`（autoOpen/autoClose/reveal=false）"
  - "真实页面（web profile + dsh-arknights-skins，暗色）：`.smgm-digest` computed background rgb(38,38,37) 与 hoverTime/hoverStatus 的 rgb(38,38,37) 相同，padding 7px 12px 8px、color rgb(143,141,136)、文字 rgb(189,187,182)，无右侧溢出"
  - "独立验证（agent-2）与修复后实测：原生 DSH 悬浮卡底色两套主题都为 #2c2c2e，专用字色 token 为 --dsw-alias-hovercard-label-secondary #cfd3d6 / --dsw-alias-hovercard-label-tertiary #adb2b8；在自有标签页临时移除皮肤与内联 token 后 computed 读数：卡片 rgb(44,44,46)、摘要透明、名称/数值 rgb(207,211,214)、根/注释 rgb(173,178,184)；皮肤暗色下摘要仍为 rgb(38,38,37) + rgb(189,187,182)/rgb(143,141,136)"
  - "`subplugins/subagent-mgm/verify.mjs` 387 checks：新增 hovercard token、皮肤覆盖、关闭态配色断言"
updated: 2026-12-28
---

**结论**：subagent-mgm 的「运行即开 / 结束即关 / 后台拎前台」三项自动面板开关默认关闭（仅倒序与真实失败原因默认开）；悬浮摘要原生 DSH 读卡片专用 hovercard-label token，皮肤下切通用 label token 并自铺皮肤表面；关闭的开关用字色层级而非 opacity 变淡。

## 默认值口径

- 三处必须同步：`client.js` 的 `DEFAULT_SETTINGS`、`index.js` 的 `DEFAULT_AUTO_OPEN` / `DEFAULT_AUTO_CLOSE` / `DEFAULT_REVEAL`、`cordis.patch.yml` 的 config。任何一处仍为 true 都会让全新安装或「恢复默认」重新打开自动面板。
- 优先级不变：已保存设置文件 → 本行 config → 内置默认。已有用户的 `~/.dsh/subagent-mgm.json` 不受影响；只有从未保存过或点「恢复默认」时才体现新默认。
- `verify.mjs` 断言：fresh install 返回 `true,false,false,false,true`，恢复默认返回自动三项 false、真实原因 true，行 config 缺省回落 autoClose=false。

## 悬浮摘要的主题化

- 皮肤（dsh-arknights-skins）把会话悬浮卡画成透明底，只给 `hoverPath` / `hoverTime` / `hoverStatus` 三行铺 `--rl-white`；插件摘要夹在 time 与 status 之间，原先透明无底且用旧暗色字面色（#cfd3d6 / #adb2b8 / #8c9299），在皮肤下缺背景、浅色主题下不可读。
- 原生 DSH 的悬浮卡在明暗两套主题下都是深底（`--dsw-alias-hovercard-bg` = #2c2c2e），配套的 `--dsw-alias-hovercard-label-secondary` / `--dsw-alias-hovercard-label-tertiary`（#cfd3d6 / #adb2b8）才是它底上的可读字色；通用 `--dsw-alias-label-*` 在浅色主题下会变成深墨（#61666b / #81858c），直接放到原生卡上对比度只有约 2.4 / 3.8。因此基础规则只读 hovercard-label-*（回退 #cfd3d6 / #adb2b8），原生下摘要透明、零额外边距；这是独立对抗验证抓到的本次引入回归，已修并实测。
- 皮肤把卡片画成透明，并把通用 `--dsw-alias-label-*` 覆盖为皮肤墨色；所以只在 `body[data-dsh-skin]` 下，摘要的根/注释改用 `--dsw-alias-label-tertiary`、名称/数值改用 `--dsw-alias-label-secondary`，同时自铺 `--rl-white`（无则回退 `--dsw-alias-bg-layer-2`，再退 `--dsw-alias-bg-overlay`）并加 `padding:7px 12px 8px` 与 1px 内顶线，与皮肤自己的行对齐。
- 设置页关闭态的开关曾用 `.smgm-setDim{opacity:.45}`，恢复 CSS 后暗色下标签/提示对比度只有约 3.4 / 2.8（低于 AA 4.5）；改为不降透明度，只把标签从 primary 降到 secondary、提示从 secondary 降到 tertiary（仍明显区分开/关，暗色实测 7.90 / 4.57，浅色按皮肤 token 为 11.55 / 6.33）。
- 同批把插件里写死的圆角/焦点环换成几何 token：`--dsw-radius-lg`（原生 16px 自动钳成胶囊/圆点、皮肤 0px 直角）、`--dsw-radius-sm`、`--dsw-focus-ring-width/color`，使目录筛选片、设置开关、按钮、能力面板在皮肤下与 DSH 原生组件同形。
