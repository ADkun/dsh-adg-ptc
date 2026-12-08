// adg-context-tools 的 cordis 插件入口。
//
// 作用：在**每次组装系统提示词时**，实时探测当前 profile 装了哪些相关插件
// （billion-context / save-token / compaction-weave / dsh-adg-compact，映射见 lib/catalog.mjs），把它们的
// 全局工具名并入同一句「用 delegate 派子代理时，必须把这几个名字一并写进 tools」的说明。
//
// 为什么不是安装时写死：安装期生成的 persona 只能表达「生成那一刻装了什么」，之后用户
// 再装/卸一个相关插件，旧说明就成了错的事实（点名不存在的工具，或漏掉已经存在的工具）。
// section 的 text 是 provider，每次组装都会重新求值；profile 目录在每次组装时用运行期
// ctx.get('profileContext').dir 现取（官方惯例，dsh profile-boot provide），探测结果按
// profile/package.json 的 mtime 刷新——装/卸插件后文案最迟一个很短的时间窗即反映，不用重启、
// 也不用重新生成（注意：文案即时，但同名工具在运行进程中真正可用仍需重启 dsh，见 probe.mjs 边界说明）。
//
// 注入目标：Adg PTC preset 的 agent（调度者与它派出的子代理同属这个 preset）。判据与
// harness-identity / skill-inject 同形：composedPreset(agent.ctx) 优先，会话头 agentPreset 后备。
// 这个插件不注册任何工具，也不读写任何设置文件。

import { CONTEXT_TOOL_PRESETS } from './lib/catalog.mjs';
import { contextToolsTextNow } from './lib/probe.mjs';

/** 插件名：必须等于 cordis.patch.yml 里 insert 行的 id。 */
export const name = 'adg-context-tools';

/** 只依赖系统提示词注册表。 */
export const inject = ['systemPrompt'];

/** section 名：每个 agent 的 scope 内唯一。 */
export const SECTION_NAME = 'adg:context-tools';

/** 落在 persona/skill 注入之后、工具说明之前。 */
export const SECTION_ORDER = 110;

/** 该 agent 的 preset 身份：运行期组合优先，durable 会话头后备；拿不到返回空串。 */
export function targetPresetId(ctx, agent) {
  try {
    const composed = ctx.get?.('agentPresets')?.composedPreset?.(agent.ctx);
    const id = composed ?? agent.session?.header?.agentPreset;
    return typeof id === 'string' ? id : '';
  } catch {
    return '';
  }
}

/**
 * 插件入口：监听 agent/created，对 Adg PTC preset 的 agent 注册一段动态 section。
 * 即使当前一个相关插件都没装也注册（正文为空串、渲染时被丢弃）—— 这样之后装上插件时，
 * 下一次组装就能直接出现那段说明，不用新建会话。
 *
 * @param {import('@deepseek-ai/cordis').Context} ctx 插件挂载上下文
 */
export function apply(ctx) {
  ctx.effect(() => {
    const off = ctx.on('agent/created', (payload) => {
      try {
        const agent = payload?.agent;
        if (agent === void 0) return;
        const agentCtx = agent.ctx;
        if (agentCtx === void 0) return;
        if (!CONTEXT_TOOL_PRESETS.includes(targetPresetId(ctx, agent))) return;
        agentCtx.systemPrompt.section({
          name: SECTION_NAME,
          order: SECTION_ORDER,
          // 每次组装现取 profile 目录：agentCtx 优先（继承 profileContext），插件 ctx 后备；
          // 两者都取不到时 probe 内部退回 env 兜底（单测/无 ctx）。
          text: () => contextToolsTextNow({ ctx: [agentCtx, ctx] }),
        });
      } catch {
        // 单个 agent 的注册失败不拖垮其它 agent：最坏结果是这段说明缺席。
      }
    });
    return () => {
      if (typeof off === 'function') off();
    };
  }, 'adg-context-tools.section()');
}
