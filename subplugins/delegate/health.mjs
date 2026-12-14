// adg-delegate 的契约清单：派子代理（delegate）与子代理向你提问（ask_user）。
//
// 这是全仓依赖面最宽的一个插件：要用子代理服务起一个 spawn 前的 activation、要读 agent 的
// 工具全集（restrictableNames 是 restrict() 用的同一张校验表）、要判断自己挂在哪个 preset 上、
// 还要用 userQuestions 把子代理的问题递给你。这几样任一改名，工具会挂上但一调用就抛。

export const health = {
  plugin: 'adg-delegate',
  feature: '派子代理 / 子代理提问',
  half: 'host',
  needs: [
    { kind: 'service', name: 'subagents', pkg: 'dsh-subagent' },
    { kind: 'service', name: 'agents', pkg: 'dsh-agent' },
    { kind: 'service', name: 'userQuestions', pkg: 'dsh-user-questions' },
    { kind: 'service', name: 'systemPrompt', pkg: 'dsh-system-prompt' },
    { kind: 'service', name: 'tools', pkg: 'dsh-tools' },
    { kind: 'event', name: 'agent/created', pkg: 'dsh-agent' },
    // 0.3.0 的 tool-registry-roots 移除了「列可委派工具名」的 API（官方指南原话：ctx.tools 上没有
    // 任何 API 能列出 PTC 根注册表的绑定）。adg-delegate 已降级：deny 全量下发、allow 交平台
    // restrict() 校验。这条因此标 optional —— 缺了是预期，不是坏。
    { kind: 'api', name: 'restrictableNames', pkg: 'dsh-tools', optional: true },
    { kind: 'api', name: 'startActivation', pkg: 'dsh-subagent' },
    { kind: 'api', name: 'composedPreset', pkg: 'dsh-agent-preset-registry' },
  ],
};
