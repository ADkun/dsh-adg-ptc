// adg-notify 的契约清单：桌面通知（notify_user）。
//
// 它靠 @deepseek-ai/dsh-tools 的 defineTool 造工具定义，再挂到宿主 tools 服务上。
// 两个名字任一消失，插件就起不来（工具不注册，调用方看到的是"没有 notify_user 这个工具"）。

export const health = {
  plugin: 'adg-notify',
  feature: '桌面通知（notify_user）',
  half: 'host',
  needs: [
    { kind: 'api', name: 'defineTool', pkg: 'dsh-tools' },
    { kind: 'service', name: 'tools', pkg: 'dsh-tools' },
  ],
};
