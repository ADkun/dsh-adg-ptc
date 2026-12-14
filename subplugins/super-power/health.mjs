// adg-super-power 的契约清单：逐会话「超能」开关与输入框绿光晕。
//
// 宿主半边注册两段 section 并开 /api/adg-super-power 路由（要走 connection 的同源判定）；
// 网页半边靠三个页面锚点定位会话容器与输入框。光晕画不出来不会报错，只会"看着跟没开一样"。
//
// ignore 里是本插件自己写在光晕元素上的标记（data-on / data-hover / data-readonly / data-show）。

export const health = {
  plugin: 'adg-super-power',
  feature: '超能开关与光晕',
  half: 'both',
  needs: [
    { kind: 'service', name: 'systemPrompt', pkg: 'dsh-system-prompt' },
    { kind: 'service', name: 'agents', pkg: 'dsh-agent' },
    { kind: 'service', name: 'webServer', pkg: 'dsh-host-webserver' },
    { kind: 'service', name: 'connection', pkg: 'dsh-client-connection' },
    { kind: 'dom', name: 'data-conversation-content', pkg: 'dsh-client-ui-conversation' },
    { kind: 'dom', name: 'data-conversation-session', pkg: 'dsh-client-ui-conversation' },
    { kind: 'dom', name: 'data-composer-card', pkg: 'dsh-client-ui-conversation' },
    { kind: 'event', name: 'agent/created', pkg: 'dsh-agent' },
  ],
  ignore: ['data-on', 'data-hover', 'data-readonly', 'data-show'],
};
