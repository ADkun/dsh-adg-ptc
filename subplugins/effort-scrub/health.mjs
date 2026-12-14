// adg-effort-scrub 的契约清单：按住模型位左右拖改推理等级。
//
// 全是网页那半边的锚点：模型位按钮上的 data-provider-id / data-model-id 与菜单标记、
// 会话号属性、以及客户端服务 modelDirectories（改档位要从它的目录快照里取模型列表）。
// 锚点改名 = 拖不动也不报错，这正是"静默失效"的样子。
//
// ignore 里是本插件自己写在元素上的标记（data-on / data-snap / data-err），不是 DSH 的契约。

export const health = {
  plugin: 'adg-effort-scrub',
  feature: '按住模型位改推理等级',
  half: 'client',
  needs: [
    { kind: 'service', name: 'modelDirectories', pkg: 'dsh-client-ui-model-selection' },
    { kind: 'dom', name: 'data-provider-id', pkg: 'dsh-client-ui-model-selection' },
    { kind: 'dom', name: 'data-model-id', pkg: 'dsh-client-ui-model-selection' },
    { kind: 'dom', name: 'data-conversation-session', pkg: 'dsh-client-ui-conversation' },
    { kind: 'api', name: '__ModuleLoader__', pkg: 'dsh-client-modules' },
  ],
  ignore: ['data-on', 'data-snap', 'data-err'],
};
