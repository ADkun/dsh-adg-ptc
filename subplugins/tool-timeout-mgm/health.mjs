// adg-tool-timeout-mgm 的契约清单：设置页那个 run_code 超时秒数真的生效。
//
// 它把设置值同步进 PTC 运行时的 config（timeoutMs / maxTimeoutMs），并在每次 tools/execute
// 出队前再同步一次。运行时服务或 config 字段一改名，同步就悄悄失效 —— 设置页照常保存，
// 跑起来还是旧预算。

export const health = {
  plugin: 'adg-tool-timeout-mgm',
  feature: 'run_code 超时调节',
  half: 'host',
  needs: [
    { kind: 'service', name: 'ptcRuntime', pkg: 'dsh-ptc-runtime' },
    { kind: 'service', name: 'tools', pkg: 'dsh-tools' },
    { kind: 'api', name: 'maxTimeoutMs', pkg: 'dsh-ptc-runtime-node' },
    { kind: 'event', name: 'tools/execute', pkg: 'dsh-tools' },
  ],
};
