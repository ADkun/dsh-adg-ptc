---
kind: finding
status: confirmed
topic: preset-coverage
updated: 2026-12-19
sources:
  - "`preset/agent.cordis.yml` L290 注释：'这一行同时注册 send_message / interrupt_agent / list_agents 三个控制工具'"
  - "本机 `@deepseek-ai/dsh-tool-subagent-control@0.3.0-rc.4` 的 `lib/index.js`：L239 registerListAgents、L242 send_message、L306 interrupt_agent（config.interrupt 默认 true）、L240 registerWaitAgent；README L12 明写 'all four tools'"
  - "同版包的 `package.json` `exports` 只有 `.`，没有 `./list-agents` 子路径"
---

**结论**：`preset/agent.cordis.yml` L290 注释说这行注册「三个控制工具」，但当前安装版本实际注册**四个**：`send_message` / `interrupt_agent` / `list_agents` / `wait_agent`。少写的是 `wait_agent`（`lib/index.js` L176/L240 注册）—— 它是调度者等后台子代理结算通知的通道，漏记会让人以为接续子代理只能靠 `send_message`。

## 影响

- 注释是给人看的清单，与实际工具面不符时会误导「这行到底给了什么」；四个工具都不在 `agent` 行的 `toolFilter` 里，是这一行独立注册的。
- `wait_agent` 对 adg-ptc 尤其关键：委派行是 `backgroundMode: continuable`，子代理结果以结算通知回来，调度者靠 `wait_agent` 等下一个 inbox 输入，而不是轮询 `list_agents`。
- 注释里另一半（list_agents 并入主入口、不要再写 `./list-agents` 子路径行）仍然正确 —— 该子路径在当前包 `exports` 里确实不存在。

## 边界

- 0.2.2 时代的注释写「三个」可能是当时的事实；这里只核当前安装版本，不追历史。