---
kind: finding
status: confirmed
topic: test-seam
sources: subplugins/maximize/test/dblclick.test.mjs（otherRegion 用例与其注释）；子代理 2026-12-28 变异核对（9 个变异全部被用例抓住，其中「删掉 region 值判据」起初仍全绿）
updated: 2026-12-28
---

**结论**：用排除法写的多条命中规则会互相遮蔽 —— 删掉其中一条，用例照样全绿，因为另一条先把那个夹具挡掉了；每条规则都要有一个「只有它挡得住」的夹具，靠变异核对找空转的那条。

## 证据（dsh-maximize 双击空白判定，2026-12-28）

- 规则有三层：region 值必须等于 `chat`、region 里必须有 `[data-chat-flow]`、落点不在非空白选择器里。
- 删掉「region 值必须等于 `chat`」后，原有 13 条用例仍然全绿：能造出的非 chat 夹具只有 composer，而 composer 里没有 `[data-chat-flow]`，被空会话那条先挡了，region 值判据成了空转。
- 补上一条「`data-conversation-region="trajectory"` 里也放一份 `[data-chat-flow]`」的夹具后，这条判据才判得动。
- 同类：`.mz-dock` 那条要放在 chat region 之内才测得到（真实 DOM 里它在 shell.overlay、region 之外，放外面会被 region 判据先挡掉）。

## 做法

- 每条排除规则各配一个只触发它的夹具；夹具放不进真实位置就写进注释说明为什么故意放在「非法」位置。
- 收尾做一次变异核对：逐条删判据、看测试是否变红；绿的那条就是空转。
