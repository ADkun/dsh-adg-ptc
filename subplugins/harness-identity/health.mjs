// adg-harness-identity 的契约清单：把三段固定系统提示词去掉。
//
// 它靠同名覆盖：在 agent 的 scope 里注册与平台同名的 section（harness:identity /
// harness:source / app:web-surface）、正文置空。段名一旦被平台改名，覆盖就会落空 ——
// 插件活着，但三段原文照样出现在提示词里，没有任何报错。

export const health = {
  plugin: 'adg-harness-identity',
  feature: '去掉三段固定提示词',
  half: 'host',
  needs: [
    { kind: 'section', name: 'harness:identity', pkg: 'dsh-system-prompt' },
    { kind: 'section', name: 'harness:source', pkg: 'dsh-harness-dev-context' },
    { kind: 'section', name: 'app:web-surface', pkg: 'dsh-harness-dev-context' },
    { kind: 'service', name: 'systemPrompt', pkg: 'dsh-system-prompt' },
    { kind: 'event', name: 'system-prompt/assemble', pkg: 'dsh-system-prompt' },
    { kind: 'service', name: 'agentPresets', pkg: 'dsh-agent-preset-registry' },
    { kind: 'api', name: 'composedPreset', pkg: 'dsh-agent-preset-registry' },
    { kind: 'event', name: 'agent/created', pkg: 'dsh-agent' },
  ],
};
