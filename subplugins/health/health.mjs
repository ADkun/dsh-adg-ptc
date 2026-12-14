// adg-health 自己的契约清单（体检器也要被体检）。
//
// 它只碰三样：systemPrompt（注册那一段）、agent/created（什么时候注册）、pluginInventory
// （宿主里每个插件此刻是 active 还是 pending / failed）。pluginInventory 不在时退回 loader 的
// 原始 entry 列表，再不行只靠装配层与静态层 —— 所以这两个都是 optional。

export const health = {
  plugin: 'adg-health',
  feature: 'adg 体检',
  half: 'host',
  needs: [
    { kind: 'service', name: 'systemPrompt', pkg: 'dsh-system-prompt' },
    { kind: 'event', name: 'agent/created', pkg: 'dsh-agent' },
    { kind: 'service', name: 'pluginInventory', pkg: 'dsh-host-plugin-inventory', optional: true },
    { kind: 'service', name: 'loader', pkg: 'cordis-plugin-loader', optional: true },
    { kind: 'service', name: 'profileContext', pkg: 'dsh', optional: true, note: '有它才能判装配层（宿主进程里读不到 DSH_PROFILE_DIR）' },
  ],
};
