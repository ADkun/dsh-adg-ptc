// adg-skill-inject 的契约清单：把思考框架正文注入系统提示词。
//
// 它只碰两样东西：systemPrompt（注册一段 section）与 agentPresets（判断这个 agent 挂在哪个
// preset 上）。服务名词一变，插件卡在 pending —— 宿主只在启动终端里打一行警告。

export const health = {
  plugin: 'adg-skill-inject',
  feature: '思考框架注入',
  half: 'host',
  needs: [
    { kind: 'service', name: 'systemPrompt', pkg: 'dsh-system-prompt' },
    { kind: 'service', name: 'agentPresets', pkg: 'dsh-agent-preset-registry' },
    { kind: 'api', name: 'composedPreset', pkg: 'dsh-agent-preset-registry' },
    { kind: 'event', name: 'agent/created', pkg: 'dsh-agent' },
  ],
};
