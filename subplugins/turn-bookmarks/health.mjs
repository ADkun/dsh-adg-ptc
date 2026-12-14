// adg-turn-bookmarks 的契约清单：轮次书签（轨道条 + 正文粉线 + 书签管理页）。
//
// 它要在会话尾部插一个挂载点、按 data-chat-turn / data-chat-flow-kind / data-turn-tail 认轮次与
// 尾部容器、按 nav 里刻度的 data-index 算位置、靠 sessionPersistence 与 workspaceRegistry 找会话
// 文件、网页半边还要 slots / locale / 会话与工作区三个客户端服务。任一处改名，轨道就不画了。
//
// ignore 里分两类：data-on / data-active / data-armed / data-collapsed / data-status / data-plugin /
// data-actions-reveal 是本插件自己写的标记；data-bt-layout 属于第三方 DS Bot 皮肤（有它才做皮肤
// 适配，没有不算坏）。图标 id（dsw-icon-*）由前端运行时拼出，静态查不到，只影响图标长相。

export const health = {
  plugin: 'adg-turn-bookmarks',
  feature: '轮次书签',
  half: 'both',
  needs: [
    { kind: 'slot', name: 'conversation.chat.turnTail', pkg: 'dsh-client-ui-chat' },
    { kind: 'dom', name: 'data-chat-turn', pkg: 'dsh-client-ui-chat' },
    { kind: 'dom', name: 'data-chat-flow-kind', pkg: 'dsh-client-ui-chat' },
    { kind: 'dom', name: 'data-turn-tail', pkg: 'dsh-client-ui-chat' },
    { kind: 'dom', name: 'data-index', pkg: 'dsh-client-ui-chat' },
    { kind: 'service', name: 'sessionPersistence', pkg: 'dsh-session-persistence' },
    { kind: 'service', name: 'workspaceRegistry', pkg: 'dsh-workspace' },
    { kind: 'service', name: 'webServer', pkg: 'dsh-host-webserver' },
    { kind: 'service', name: 'connection', pkg: 'dsh-client-connection' },
    { kind: 'service', name: 'slots', pkg: 'dsh-client-ui-renderer' },
    { kind: 'service', name: 'locale', pkg: 'dsh-client-locale' },
    { kind: 'service', name: 'sessions', pkg: 'dsh-api-session-controller' },
    { kind: 'service', name: 'workspaces', pkg: 'dsh-api-workspace-controller' },
    { kind: 'service', name: 'uiWorkspace', pkg: 'dsh-client-ui-workspace' },
    { kind: 'api', name: 'archivedSessionIds', pkg: 'dsh-api-workspace-controller' },
  ],
  ignore: ['data-on', 'data-active', 'data-armed', 'data-collapsed', 'data-status', 'data-plugin', 'data-actions-reveal', 'data-bt-layout'],
};
