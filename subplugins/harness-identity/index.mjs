import { shadowSections, shouldInjectFor } from './lib/section.mjs';
import { readPresetWhitelist, readSectionExempt, readWordScrub } from './lib/user-settings.mjs';
import { scrubPresentation } from './lib/brand-scrub.mjs';

/** 插件模块名：必须与 cordis.patch.yml 的 insert id 逐字一致。 */
export const name = 'adg-harness-identity';

/** 依赖的系统提示词服务：提供 ctx.systemPrompt.section()。 */
export const inject = ['systemPrompt'];

/**
 * 全局层监听 agent/created：对白名单里的每个 preset 的 agent（调度者与子代理都算），
 * 在**它自己的 scope** 上做两件事：
 *   1. 注册与平台固定段同名的空文本 section（harness:identity / harness:source / app:web-surface），
 *      把这几个默认段整段删掉（正文为空 => renderPrompt 丢弃）。
 *   2. 注册一个 scoped `system-prompt/assemble` waterfall 监听器，做「抹词」（开关 harnessIdentityWordScrub，
 *      默认开）：把保留下来的段/context 里的品牌词换成中性说法，并删掉两条 path/URL 值行（见 lib/brand-scrub.mjs）。
 * 两者都挂在 agent.ctx 上，agent 注销时随 scope 自动拆除；本插件只负责拆 agent/created 监听器。
 *
 * 白名单、段豁免与抹词开关每次现读一次设置文件（不缓存）：设置页保存后对新会话 / 下一次组装立即生效，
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
        // 1) 整段删空：三段同名空文本 section。
        const exempt = readSectionExempt();
        for (const section of shadowSections(exempt)) agentCtx.systemPrompt.section(section);
        // 2) 抹词：scoped assemble waterfall（只作用于本 agent 的组装；开关默认开）。
        //    next() 在 try 外：底层组装自己失败就让其照常抛出，不被误当成「抹词失败」吞掉。
        if (typeof agentCtx.on === 'function') {
          agentCtx.on('system-prompt/assemble', async (assembly, _context, next) => {
            const original = await next();
            try {
              if (!readWordScrub()) return original;
              return scrubPresentation(original);
            } catch {
              return original;
            }
          });
        }
      } catch {
        // 判据、读设置或注册抛错都安全跳过：拿不到就不覆盖，绝不拖垮其它 agent 的创建。
      }
    });
    return () => {
      if (typeof off === 'function') off();
    };
  }, 'adg-harness-identity.section()');
}
