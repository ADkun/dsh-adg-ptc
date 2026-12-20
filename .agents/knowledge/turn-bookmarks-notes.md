---
kind: decision
status: confirmed
topic: turn-bookmarks
sources: 用户 2026-12-20 对第 1 轮 7 问全答「可」并第 2 轮选 A；用户 2026-12-20 提议与截图；subplugins/turn-bookmarks/design.md §4b、I19–I20
updated: 2026-12-21
---

**结论**：轮次书签注释的设计已由用户 2026-12-20 全盘确认：注释当 chip 主文（淡字「第 N 轮」后随）、右键原地单行输入、≤40 字、同一 sidecar 的 notes、只改书签管理页的轮次 chip。

## 第 1 轮已定（7 项全「可」）
1. 显示形态：注释为主文 + 淡字「第 N 轮」；无注释仍是「第 N 轮」。
2. 编辑交互：右键 chip → 原地单行输入框（预填并全选）；Enter 保存，Esc 取消，失焦也保存；清空再保存 = 删注释、回「第 N 轮」。
3. 长度：单行、首尾 trim、上限 40 字符；超限不保存并就地提示（不静默截断）。
4. 存储：同一 sidecar 加可选 notes（键是轮次号）；version 仍 1；旧文件照读（等于没注释）；取消收藏 / 清空该会话 / 维护一起删。
5. 范围：只书签管理页的轮次 chip；轨道刻度右键不动；「编辑」删除态下右键仍可编辑。
6. 可发现性：不改外观不加按钮；chip 的 title / aria-label 补「右键写注释」，页顶说明补一句；右键时 preventDefault 浏览器菜单。
7. 悬停预览：不放注释，气泡只管问答预览。

## 第 2 轮已定（Q8–Q11）
8. 选型：A「同形 chip」。
9. 接口：并进同一条会话路由——GET /<sessionId> 回 `{turns, notes}`，GET / 聚合 record 带 `notes`，PUT 同一条整份体 `{turns, notes}` 整份替换，不新开路由。
10. 脏数据：宽容归一——只留 turns 里的轮次、值为 string，trim 后空删、超 40 字丢弃，坏项丢弃、不整次 400。
11. 写失败：沿用书签的乐观更新 + 失败回滚 + console.warn，不弹框，并把草稿留在输入框里。

## 现状
- 2026-12-21 已按此实现（lib/bookmarks.mjs 的 normalizeNotes / index.mjs 路由 / client.js 的 chip 编辑）；design.md 已把 §7 原「不给书签加备注」转为目标并补 I19–I20。样张：`_tmp/turn-bookmarks-notes-prototype/index.html`（?variant=A|B|C，可清）。
- 2026-12-21 验证：`cd subplugins/turn-bookmarks && node --test test` 59/59；无头 Chrome 验收底座（生产 client.js + 生产 index.mjs handler）跑通初始两态、右键预填全选、Enter/失焦保存、Esc、清空删、41 字提示不保存、写失败回滚留草稿、编辑态右键、悬停预览不含注释（`_tmp/turn-bookmarks-notes-acceptance/README.md`，可清）。
- 2026-12-21 独立对抗验证（零上下文子代理）发现 1 个中等缺陷：IME 组字中 Enter 会提前保存 → 已加 `isComposing || keyCode===229` 守卫 + 两条源码断言 + design I20 记；另修 design I14 旧句、README 总览缺词、去掉输入框的 contextmenu preventDefault。复核通过。