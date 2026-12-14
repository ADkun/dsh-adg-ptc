// adg-pinned-sessions 的契约清单：侧边栏顶部那个「关注」目录。
//
// 网页半边：要读会话/工作区的状态与置顶集合、要往侧边栏插一行、置顶解除要走工作区控制器的
// 动作名。目录插不进去了也是静默的 —— 你只会觉得"这功能怎么没了"。
//
// ignore 里分两类：data-show / data-state / data-icon / data-action / data-plugin 是本插件
// 自己写的标记；data-dsm-dot 是第三方 dsh-sessions-manager 的属性（有它才联动未读点，没有不算坏）。

export const health = {
  plugin: 'adg-pinned-sessions',
  feature: '侧边栏「关注」目录',
  half: 'client',
  needs: [
    { kind: 'service', name: 'workspaces', pkg: 'dsh-api-workspace-controller' },
    { kind: 'service', name: 'sessions', pkg: 'dsh-api-session-controller' },
    { kind: 'service', name: 'uiWorkspace', pkg: 'dsh-client-ui-workspace' },
    { kind: 'service', name: 'uiSession', pkg: 'dsh-client-ui-session' },
    { kind: 'service', name: 'layout', pkg: 'dsh-client-ui-layout' },
    { kind: 'service', name: 'locale', pkg: 'dsh-client-locale' },
    { kind: 'slot', name: 'sidebar.panellist', pkg: 'dsh-client-ui-sidebar' },
    { kind: 'dom', name: 'data-sidebar-list-area', pkg: 'dsh-client-ui-workspace' },
    { kind: 'dom', name: 'data-row-key', pkg: 'dsh-client-ui-workspace' },
    { kind: 'api', name: 'workspace/pinSession', pkg: 'dsh-api-workspace-controller' },
  ],
  ignore: ['data-show', 'data-state', 'data-icon', 'data-action', 'data-plugin', 'data-dsm-dot'],
};
