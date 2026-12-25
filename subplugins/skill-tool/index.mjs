// adg-skill-tool 的 cordis 插件入口。
//
// 本插件在 **adg-ptc 调度者**的 agent scope 上注册两个工具，替代官方 `@deepseek-ai/dsh-tool-skill`：
//   1. `skill` —— 近层遮蔽官方同名工具：按精确技能名加载任意已安装技能（**包括**
//      `disable-model-invocation: true` 的仅用户调用技能，官方工具对它们抛 `SKILL_NOT_MODEL_INVOCABLE`），
//      也能按 `<技能名>/<相对路径>` 加载技能目录内的 .md 文件（例 `poteto-mode/playbooks/prototype`；`.md` 可省，自动补上）；
//   2. `list_all_skills` —— 无参，列出 `skill` 能加载的全部技能（含仅用户调用技能）；发现不全时输出里带 `incomplete: true` 与提示。
//
// 为什么只给调度者、绝不给子代理：dsh-tools 的 `restrict()` 只裁 scope **继承**的层，own layer 的注册
// 不受过滤；给子代理注册就等于绕过根 AGENTS.md 对子代理工具面的红线。门控在
// `lib/preset-gate.mjs`：非子代理且 preset 身份 === `adg-ptc` 才注册，身份缺失 / 非串 / 空串一律不注册。
//
// 为什么工具必须叫 `skill`、渲染必须是 `<skill_content …>`：`dsh-adg-compact` 的技能重注入只认事件里
// 的工具名 `skill` 与含 `<skill_content` 的结果文本。
//
// 注册时机两处：`agent/created`（新 agent）与 `agent-preset/selected`（空白会话里切换 preset ——
// `agentPresets.select` 只 recompose 并记录这条会话事件，不重发 `agent/created`）；两处都走同一个
// 对齐函数 `reconcile`：该有就注册、已有就跳过、不该有就拆掉。
//
// 入口形状与 notify、delegate 同款（契约三件套 name / inject / apply）：
//   - `name` 必须与 cordis.patch.yml 里 insert 行的 `id` 一致；
//   - `inject: ['tools']` —— 其余服务（skills / workingDirectory / execHostPolicy / agents / agentPresets）一律在
//     调用那一刻 `ctx.get` 现取，缺哪个报哪个，不让整个 profile 起不来。
//
// 契约与红线见 AGENTS.md / docs/design.md；生效口径见根 AGENTS.md 的「生效方式」。

import { composedPresetId, resolveExcludedSkills, shouldShadowFor } from './lib/preset-gate.mjs';
import { registerShadowTools } from './lib/skill-tool.mjs';

/** 插件名：必须等于 cordis.patch.yml 里 insert 行的 `id`。 */
export const name = 'adg-skill-tool';

/** 只依赖 tools 服务；其余服务在调用那一刻现取。 */
export const inject = ['tools'];

/**
 * 插件入口：挂 `agent/created` 与 `agent-preset/selected` 两个监听，把每个 agent 的工具面与该时刻的门控判据对齐。
 *
 * - `resolveExcludedSkills(config)` 在挂载时先跑：`excludedSkills` 非法（非数组 / 非法技能名）直接抛
 *   `RangeError` 让插件挂载失败（与官方 tool-skill 同口径），不静默降级；
 * - 门控与注册都在 `registerShadowTools` 里（单一定义）：子代理、非 adg-ptc、身份拿不到的 agent
 *   一律零注册；已注册过的 agent 再次进事件只做对齐、不重注册；
 * - 空白会话里从别的 preset 切到 adg-ptc 时靠 `agent-preset/selected` 补注册，切走时拆掉已注册的两个工具；
 * - 单个 agent 的注册 / 拆除失败只记日志、不往外抛 —— 不拖垮其它 agent；注册随 agent.ctx 的 scope 自动拆除，
 *   插件只负责拆监听器。
 *
 * @param {any} ctx 插件挂载上下文
 * @param {{excludedSkills?: unknown} | undefined} config 插件配置（`cordis.patch.yml` 的 `config:`）
 */
export function apply(ctx, config) {
  const excludedSkills = resolveExcludedSkills(config);
  ctx.effect(() => {
    /** @type {WeakMap<object, () => void>} agent → 拆掉本插件注册的 disposer */
    const shadowed = new WeakMap();
    const warn = (error) => {
      try {
        ctx.logger?.warn?.(`adg-skill-tool: shadow registration failed: ${error?.message ?? error}`);
      } catch {
        // 日志失败不影响其它 agent
      }
    };
    /** 按此刻的 preset 身份对齐这一个 agent 的工具面。 */
    const reconcile = (agent) => {
      if (agent === undefined || agent === null) return;
      try {
        const desired = shouldShadowFor(agent?.session?.header, composedPresetId(ctx, agent));
        const current = shadowed.get(agent);
        if (!desired) {
          if (current !== undefined) {
            shadowed.delete(agent);
            current();
          }
          return;
        }
        if (current !== undefined) return;
        const result = registerShadowTools({
          agent,
          ctx,
          getSkills: () => ctx.get('skills'),
          getWorkingDirectory: () => ctx.get('workingDirectory'),
          getExecHostPolicy: () => ctx.get('execHostPolicy'),
          excludedSkills,
        });
        shadowed.set(agent, result.dispose);
      } catch (error) {
        warn(error);
      }
    };
    const offCreated = ctx.on('agent/created', (payload) => reconcile(payload?.agent));
    const offSelected = ctx.on('agent-preset/selected', (sessionId) => {
      if (sessionId === undefined || sessionId === null) return;
      let agent;
      try {
        agent = ctx.get('agents')?.get?.(sessionId);
      } catch {
        agent = undefined;
      }
      if (agent !== undefined) reconcile(agent);
    });
    return () => {
      if (typeof offCreated === 'function') offCreated();
      if (typeof offSelected === 'function') offSelected();
    };
  }, 'adg-skill-tool.shadow()');
}
