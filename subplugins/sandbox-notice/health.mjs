// adg-sandbox-notice 的契约清单：把 run_code 结果末尾那句沙箱状态剥掉。
//
// 平台原文逐字匹配（0.3.0 起在 @deepseek-ai/dsh-tool-registry-ptc 的 render() 里；0.2.2 时该包叫
// dsh-tool-executor-ptc）。那句话一旦改字，
// 本插件就剥不掉 —— 不报错、不抛错，只是那句噪声又回来了。

export const health = {
  plugin: 'adg-sandbox-notice',
  feature: '去掉沙箱提示噪声',
  half: 'host',
  needs: [
    { kind: 'text', name: 'File sandbox enforcement is partial on this host.', pkg: 'dsh-tool-registry-ptc' },
    { kind: 'event', name: 'tools/post-execute', pkg: 'dsh-tools' },
    { kind: 'service', name: 'tools', pkg: 'dsh-tools' },
  ],
};
