// adg-tool-parallel 的 cordis 插件入口。
//
// 为什么要这个插件：一次模型输出里可以发**多个**工具调用，平台会按每个工具自己的
// 并发安全声明调度它们（声明了并发的并行跑，没声明的一律独占）。但模型往往不知道
// 这件事，于是把本可一次并行发完的活拆成好几轮：多一轮就多一份上下文、多一次等待。
// 本插件把"怎么多干"写成一段系统提示词，让它**在系统提示词里**，不需要模型调任何
// 工具、也不依赖模型自觉。
//
// 为什么对**所有 agent** 都挂（不再只挂 PTC 呈现的 agent）：
//   - 并发调度是平台层面的通用能力，标准呈现（native 执行器）一样按并发安全声明
//     调度同一次输出里的多个调用 —— 不是 PTC 独有的福利。
//   - 呈现模式只决定**正文的变体**：PTC 呈现的会话里，所谓"一次输出里多发"要落到
//     "同一次 `run_code` 程序里并发 `await tools.x()`"上，所以给它的正文多一句特例；
//     标准呈现的会话不需要那句，正文是纯通用的。
//   - 所以判定（isPtcAgent）从"注入门槛"降级成"选正文变体"的依据，仍只用公开 API。
//
// 为什么要挂在 `agent/created` 而不是别的时机：
//   - 提示词是**每个 agent 自己的** —— 调度者与子代理各自有自己的系统提示词组装。
//     所以注册必须逐 agent 做：在一个 agent 的 scope 上注册，只影响那个 agent。
//   - 挂在 `agent/created` 上，是"这个 agent 刚存在、它的 scope 已经定下来"的那一刻。
//     **运行中的旧 agent 不补挂**（section 只在创建那一刻注册一次），改插件代码后要
//     新会话才看得到。
//   - 注册挂在 `agent.ctx` 上 —— agent 注销时随 scope 自动拆除；插件自己的清理
//     只负责"拆监听器"这一件事，不追着 agent 收尸。
//
// **不注册任何工具**：本插件只往系统提示词里加一段话，不进任何 `allow`、不进
// `delegate` 的 `tools` 名单、不占 `KNOWN_TOOLS`。
//
// 入口形状与 skill-inject 同款（契约三件套 name / inject / apply）：
//   - `name` 必须与 cordis.patch.yml 里 insert 行的 `id` 一致；
//   - `inject: ['systemPrompt']` —— 只依赖系统提示词注册表，别的什么都不碰。
//
// 契约与红线见 AGENTS.md / design.md；生效口径见根 AGENTS.md 的「生效方式」。

import { GUIDE_TEXT, guideTextFor, isPtcAgent } from './lib/guide.mjs';

export { GUIDE_TEXT, guideTextFor, isPtcAgent };

/** 插件名：必须等于 cordis.patch.yml 里 insert 行的 `id`。 */
export const name = 'adg-tool-parallel';

/** 只依赖 systemPrompt 服务。 */
export const inject = ['systemPrompt'];

/**
 * 插件入口：监听 agent/created，给**每个** agent（调度者与子代理都算）在它自己的
 * agent.ctx 上注册一段「并行执行」section。
 *
 * 判定用公开 API：`ctx.get('tools').selectExecutor(agent).describe(...)` 返回的
 * knownNames/schemas 里含 `run_code` —— 说明这个 scope 的执行器是 PTC 执行器，
 * 即这个 agent 是 PTC 呈现的（理由见 lib/guide.mjs 的 isPtcAgent）。
 *
 * 这个判定**不再是注入门槛**，只决定正文里要不要追加那句 PTC 特例。它放在 `text`
 * provider 里求值：每次组装提示词时现判一次，既躲开"agent/created 那一刻执行器
 * 可能还没解析出来"的时序风险，也不用在创建时把一次读数锁死。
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
        agentCtx.systemPrompt.section({
          // section 名：每个 agent 的 scope 内唯一；重挂载时报重复注册是配置错误，不静默吞掉。
          name: 'adg:tool-parallel',
          // order 810：落在平台自己的工具相关段（800）之后、文件引用段（900）之前 ——
          // 这一段是"怎么一次多干"的操作指引，读在工具段之后最顺。
          order: 810,
          // 正文是**provider**，不是常量字符串：提示词每次组装都会重新求值 text，
          // 而这个 agent 看得见的工具集合是会变的（工具面不同、dsh 升级后新增工具），
          // 呈现模式也在这里现判。写死字符串等于把一次读数当锚。
          text: (context) => {
            const scope = context?.scope ?? context?.agent;
            return guideTextFor({ ctx, scope, ptc: isPtcAgent(ctx, scope) });
          },
        });
      } catch {
        // 单个 agent 的注册失败不拖垮其它 agent —— 这段指引缺席的最坏后果是
        // 回到"模型不知道自己能一次多干"的旧状态，不是整个 profile 的插件层报错。
      }
    });
    return () => {
      if (typeof off === 'function') off();
    };
  }, 'adg-tool-parallel.section()');
}