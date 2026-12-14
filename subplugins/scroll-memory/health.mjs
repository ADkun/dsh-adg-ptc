// adg-scroll-memory 的契约清单：切走再回来回到上次读到的位置。
//
// 全靠五个页面锚点：滚动容器、会话号、消息锚点键、贴底标记、输入框座位。
// 少一个就还原不了（而且不会报错，你会以为是自己记错了）。

export const health = {
  plugin: 'adg-scroll-memory',
  feature: '记住阅读位置',
  half: 'client',
  needs: [
    { kind: 'dom', name: 'data-conversation-scroll', pkg: 'dsh-client-ui-chat' },
    { kind: 'dom', name: 'data-conversation-session', pkg: 'dsh-client-ui-conversation' },
    { kind: 'dom', name: 'data-chat-anchor-key', pkg: 'dsh-client-ui-chat' },
    { kind: 'dom', name: 'data-chat-following-tail', pkg: 'dsh-client-ui-chat' },
    { kind: 'dom', name: 'data-composer-seat', pkg: 'dsh-client-ui-chat' },
  ],
};
