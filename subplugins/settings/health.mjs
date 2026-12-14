// adg-settings 的契约清单：Adg 设置页（宿主路由 + 网页入口）。
//
// 宿主半边要在 webServer 上开 /api/adg-settings 路由、用 connection 服务判同源、问预设与会话
// 服务取候选；网页半边要拿到 slots / locale 两个客户端服务，再往侧边栏与设置页两个槽位挂入口。
// 任一处改名，页面就打不开或读不到值。

export const health = {
  plugin: 'adg-settings',
  feature: 'Adg 设置页',
  half: 'both',
  needs: [
    { kind: 'service', name: 'webServer', pkg: 'dsh-host-webserver' },
    { kind: 'service', name: 'connection', pkg: 'dsh-client-connection' },
    { kind: 'api', name: 'admit', pkg: 'dsh-client-connection' },
    { kind: 'service', name: 'agentPresets', pkg: 'dsh-agent-preset-registry' },
    { kind: 'service', name: 'systemPrompt', pkg: 'dsh-system-prompt' },
    { kind: 'service', name: 'slots', pkg: 'dsh-client-ui-renderer' },
    { kind: 'service', name: 'locale', pkg: 'dsh-client-locale' },
    { kind: 'slot', name: 'sidebar.panellist', pkg: 'dsh-client-ui-sidebar' },
    { kind: 'slot', name: 'settings.section', pkg: 'dsh-client-ui-settings' },
    { kind: 'slot', name: 'settings.section.icon', pkg: 'dsh-client-ui-settings' },
    { kind: 'api', name: '__ModuleLoader__', pkg: 'dsh-client-modules' },
  ],
};
