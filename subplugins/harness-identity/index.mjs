import { shadowSections, shouldInjectFor } from './lib/section.mjs';
import { readPresetWhitelist, readSectionExempt } from './lib/user-settings.mjs';

/** 插件模块名：必须与 cordis.patch.yml 的 insert id 逐字一致。 */
export const name = 'adg-harness-identity';

/** 依赖的系统提示词服务：提供 ctx.systemPrompt.section()。 */
export const inject = ['systemPrompt'];

/**
 * 全局层监听 agent/created：对白名单里的每个 preset 的 agent（调度者与子代理都算），
 * 在**它自己的 scope** 上注册与平台固定段同名的空文本 section（harness:identity /
 * harness:source / app:web-surface），把系统提示词里那几段默认文本覆盖掉。
 * 注册在 agent.ctx 上，agent 注销时随 scope 自动拆除；本插件只负责拆监听器。
 *
 * 白名单每次 agent/created 现读一次设置文件（不缓存）：设置页保存后对新开的会话立即生效，
 * 不需要重启 dsh。
 */
export function apply(ctx) {
  ctx.effect(() => {
    const off = ctx.on('agent/created', (payload) => {
      try {
        const agent = payload?.agent;
        if (agent === void 0) return;
        const header = agent.session?.header;
        const composed = ctx.get('agentPresets')?.composedPreset?.(agent.ctx);
        const presets = readPresetWhitelist();
        if (!shouldInjectFor(header, composed, presets)) return;
        const agentCtx = agent.ctx;
        if (agentCtx === void 0) return;
        const exempt = readSectionExempt();
        for (const section of shadowSections(exempt)) agentCtx.systemPrompt.section(section);
      } catch {
        // 判据、读设置或注册抛错都安全跳过：拿不到就不覆盖，绝不拖垮其它 agent 的创建。
      }
    });
    return () => {
      if (typeof off === 'function') off();
    };
  }, 'adg-harness-identity.section()');
}
