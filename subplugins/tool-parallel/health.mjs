// adg-tool-parallel 的契约清单：给系统提示词加一段「并行执行」。
//
// 它要在每次组装时读当前 agent 能看到的工具（selectExecutor / definitions），据此决定正文
// 是通用版还是 PTC 版。工具服务的这两个方法一改名，正文就退化成通用版 —— 不会报错。

export const health = {
  plugin: 'adg-tool-parallel',
  feature: '并行执行提示段',
  half: 'host',
  needs: [
    { kind: 'service', name: 'systemPrompt', pkg: 'dsh-system-prompt' },
    { kind: 'service', name: 'tools', pkg: 'dsh-tools' },
    // 0.3.0 的 tool-registry-roots 移除了 selectExecutor/definitions；PTC 改由 getAll 判（只列 run_code）。
    { kind: 'api', name: 'getAll', pkg: 'dsh-tools' },
    { kind: 'event', name: 'agent/created', pkg: 'dsh-agent' },
  ],
};
