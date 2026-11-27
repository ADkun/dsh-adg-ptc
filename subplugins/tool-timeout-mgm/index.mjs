// adg-tool-timeout-mgm / index.mjs
//
// 一句话：把设置页里的「run_code 超时」（runCodeTimeoutSeconds，默认 300 秒、范围 1..3600）
// 同步进 PTC 运行时的 config，使"省略 timeoutMs 的 run_code"以该值为默认预算。
//
// 为什么这么做（已验证的机制，见 design.md）：
//   · dsh 的 run_code(executor=ptc) 在 resolve() 里对省略的 timeoutMs 取
//     clampTimeout(undefined, config.timeoutMs, config.maxTimeoutMs) = min(config.timeoutMs, config.maxTimeoutMs)。
//     所以改运行时的 config.timeoutMs 就等于改默认预算，且 config.maxTimeoutMs 不小于它才不会被截。
//   · ctx.get('ptcRuntime').config 就是运行时那份真实 config 对象（cordis 代理对自身 data 属性原样返回），
//     就地改它的字段，NodeExecution 在 resolve 时读到的就是新值。
//
// 同步两个时机：
//   1) apply 时（依赖就绪那一刻）同步一次 —— 让工具描述/系统提示在组装时就用上设置值；
//   2) 每次 tools/execute 出队前再同步一次 —— 设置页改了值不用重启、下一轮就生效（I14 免重启）。
// 本插件**不注册任何工具**，只在全局层挂一个监听器。

import { readUserSettings } from './lib/user-settings.mjs';

export const name = 'adg-tool-timeout-mgm';

// 依赖 PTC 运行时 + 工具表：任一不在（例如该 profile 用的是原生执行器、没有 ptcRuntime）时
// 本插件自动隐退，不报错 —— 那种环境下也没有 run_code 可调，本插件无事可做。
export const inject = ['tools', 'ptcRuntime'];

const RUN_CODE = 'run_code';

function syncRunCodeTimeout(ctx) {
  const runtime = ctx.get('ptcRuntime');
  if (!runtime || !runtime.config) return;
  const config = runtime.config;
  const seconds = readUserSettings().runCodeTimeoutSeconds;
  const ms = seconds * 1000;
  config.timeoutMs = ms;
  // 保证默认预算不被 maxTimeoutMs 截断：用户把设置调到超过运行时初始 max 时要一并抬高。
  if (!(typeof config.maxTimeoutMs === 'number' && config.maxTimeoutMs >= ms)) {
    config.maxTimeoutMs = ms;
  }
}

export function apply(ctx) {
  ctx.effect(() => {
    // 时机 1：依赖就绪即同步一次（best-effort，任何异常都吞掉，绝不影响插件/工具加载）。
    try {
      syncRunCodeTimeout(ctx);
    } catch {
      /* 超时调节是附加行为，失败即维持运行时默认 */
    }

    // 时机 2：每次 run_code 出队前再同步（让设置页的改动免重启生效）。
    const off = ctx.on(
      'tools/execute',
      async (exec, next) => {
        try {
          if (exec && exec.name === RUN_CODE) syncRunCodeTimeout(ctx);
        } catch {
          /* 同上：绝不因同步失败阻断工具执行 */
        }
        return next();
      },
      { prepend: true },
    );

    return () => {
      if (typeof off === 'function') off();
    };
  }, 'adg-tool-timeout-mgm.sync()');
}
