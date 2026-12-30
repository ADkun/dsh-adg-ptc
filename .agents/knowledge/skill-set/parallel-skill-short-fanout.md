---
kind: decision
status: confirmed
topic: skill-set
sources:
  - 用户确认 2026-12-30（Q1 名字 parallel、Q2 三句正文、Q3 新建不动 swarm、Q4 只入库并手动拷进本机技能根、不跑 install）
  - skills/parallel/SKILL.md（新增；已拷到 ${DSH_HOME}/skills/parallel，diff -rq 一致）
  - subplugins/delegate/design.md I9 与「并发」行（delegate 只回执、isConcurrencySafe: () => true）
  - 2026-12-30 实测：check-docs 仍 ERROR 35 / WARN 84（无新增）；pstack-upstream verify OK；dk_check 我们的三份卡 fresh
updated: 2026-12-30
---

**结论**：新增仅用户技能 `parallel`（三句话）：把任务拆成互不依赖的子任务一次全部 `delegate` 并发做、各写自己的文件或目录、拆不出就自己做、主代理汇总验证交付；`swarm` 不动，二者分工。

## 取舍

- 不把 `run_code` / `Promise.all` 写进正文：`delegate` 只做「建立 + 投递」就返回回执、不等子代理结局（design.md I9），子代理派出后各自后台并发跑，与调用方式无关。
- 正文明写「各写自己的文件或目录、不并发改同一份共享状态」：并发写同一处要么串行、要么丢写。
- 与 `swarm` 分工：swarm 是覆盖 / 赛跑的重型扇出流程（四阶段、race 规则、SHA 复核）；parallel 只要轻量提速。swarm 是 pstack 上游快照，不改。
- 计数按用户批准的 +1 同步：README/AGENTS 82→83 份、自建 9→10 份；这两个计数原本把 legacy/ 的三份也算在内，本次没动那笔旧账。
- 本机技能根是手工 `cp -r` 到 `${DSH_HOME}/skills/parallel`，未跑 install。
