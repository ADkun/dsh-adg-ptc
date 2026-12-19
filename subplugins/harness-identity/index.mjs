import { shadowSections, shouldInjectFor } from './lib/section.mjs';
import { readPresetWhitelist, readSectionExempt, readWordScrub } from './lib/user-settings.mjs';
import { scrub, scrubPresentation } from './lib/brand-scrub.mjs';
import {
  COMPLETE_PERSONA_OWNER_KEY,
  COMPLETE_PERSONA_TRANSFORM_KEY,
  completePersonaShadow,
  findCompletePersonaSection,
  isCompletePersonaPreset,
  isStockCompletePersona,
  resolveSectionText,
} from './lib/complete-persona.mjs';

/** 插件模块名：必须与 cordis.patch.yml 的 insert id 逐字一致。 */
export const name = 'adg-harness-identity';

/** 依赖的系统提示词服务：提供 ctx.systemPrompt.section() 与只读 assemble 探针。 */
export const inject = ['systemPrompt'];

/**
 * 全局层监听 agent/created：对白名单里的每个 preset 的 agent（调度者与子代理都算），
 * 在**它自己的 scope** 上做三件事：
 *   1. 注册与平台固定段同名的空文本 section（harness:identity / harness:source / app:web-surface），
 *      把这几个默认段整段删掉（正文为空 => renderPrompt 丢弃）。
 *   2. 注册一个 scoped `system-prompt/assemble` waterfall 监听器，做「抹词」（开关 harnessIdentityWordScrub，
 *      默认开）：把保留下来的段/context 里的品牌词换成中性说法，并删掉两条 path/URL 值行（见 lib/brand-scrub.mjs）。
 *   3. 对 chat/minimal 这类 complete-persona 预设去指纹：若 dsh-unrestricted 已占用该 agent scope 的
 *      complete 段，则通过共享 transform 句柄把 scrub 结果写进它的融合正文；否则另装一个保留 complete:true
 *      的 sanitized persona 影子。因为宿主会在 waterfall 之后还原 complete 段，普通抹词到不了它。
 * 三者都挂在 agent.ctx 上，agent 注销时随 scope 自动拆除；本插件只负责拆 agent/created 监听器。
 *
 * 白名单、段豁免与抹词开关每次现读一次设置文件（不缓存）：设置页保存后对新会话 / 下一次组装立即生效，
 * 不需要重启 dsh。
 */
export function apply(ctx) {
  /** agentCtx -> null | { dispose } | { kind:'transform', handle }；null 表示不装/已卸载。 */
  const completeShadows = new WeakMap();
  /** 每次关抹词递增，专门挡住「关掉后仍在飞」的探针回写。 */
  const generations = new WeakMap();

  function dropCompleteShadow(agentCtx) {
    const entry = completeShadows.get(agentCtx);
    generations.set(agentCtx, (generations.get(agentCtx) ?? 0) + 1);
    completeShadows.delete(agentCtx); // 删除 null 占位：重新开启时必须能再次探测。
    if (entry === undefined || entry === null) return;
    if (entry.agent?.[COMPLETE_PERSONA_OWNER_KEY] !== undefined) {
      try { delete entry.agent[COMPLETE_PERSONA_OWNER_KEY]; } catch { /* 已随 scope 拆除 */ }
    }
    if (entry.kind === 'transform') {
      try { entry.handle.setTextTransform(undefined); } catch { /* 对端已拆除；幂等收尾 */ }
      return;
    }
    try { entry.dispose(); } catch { /* 已随 scope 拆除；幂等收尾 */ }
  }

  async function ensureCompleteShadow(agentCtx, presetId, agent) {
    if (!isCompletePersonaPreset(presetId)) return;
    const earlyHandle = agent?.[COMPLETE_PERSONA_TRANSFORM_KEY];
    const existing = completeShadows.get(agentCtx);
    if (existing?.dispose !== undefined && earlyHandle !== undefined && typeof earlyHandle.setTextTransform === 'function') {
      dropCompleteShadow(agentCtx); // 对端后来接管：让出自建静态 shadow，改用 transform。
    }
    if (completeShadows.get(agentCtx)?.kind === 'transform' && agent?.[COMPLETE_PERSONA_TRANSFORM_KEY] !== completeShadows.get(agentCtx).handle) {
      completeShadows.delete(agentCtx); // 对端已卸载旧 shadow，允许重新探测。
    }
    const generation = generations.get(agentCtx) ?? 0;
    if (completeShadows.has(agentCtx)) return;
    completeShadows.set(agentCtx, null); // 先占位，避免并发探针重复注册。
    try {
      const systemPrompt = ctx.get('systemPrompt');
      if (typeof systemPrompt?.assemble !== 'function') return;
      const assembly = await systemPrompt.assemble({ scope: agent });
      let scrubStillOn = true;
      try { scrubStillOn = readWordScrub(); } catch { /* 读失败按开启；下面仍受 generation 保护 */ }
      if ((generations.get(agentCtx) ?? 0) !== generation || !scrubStillOn) {
        completeShadows.delete(agentCtx);
        return;
      }
      if (!isStockCompletePersona(assembly?.sections, presetId, { agent, scope: agent })) {
        // preset 切换时 assemble 可能还返回旧 composition；不要缓存失败，下一次组装重试。
        completeShadows.delete(agentCtx);
        return;
      }
      const section = findCompletePersonaSection(assembly.sections);
      const baseText = resolveSectionText(section?.text, { agent, scope: agent });
      // dsh-unrestricted 已占用同名 complete 段时，绝不注册第二处；只把抹词函数写进它的 transform 句柄。
      const handle = agent?.[COMPLETE_PERSONA_TRANSFORM_KEY];
      if (handle !== undefined && typeof handle.setTextTransform === 'function') {
        if (handle.setTextTransform(scrub) !== false) {
          completeShadows.set(agentCtx, { kind: 'transform', handle });
          return;
        }
      }
      const spec = completePersonaShadow(presetId, baseText, scrub);
      if (spec === undefined) return;
      const dispose = agentCtx.systemPrompt.section(spec);
      completeShadows.set(agentCtx, { dispose, agent });
      try {
        Object.defineProperty(agent, COMPLETE_PERSONA_OWNER_KEY, {
          value: { release: () => dropCompleteShadow(agentCtx) },
          configurable: true, enumerable: false,
        });
      } catch { /* agent frozen；对端只能走正常冲突路径 */ }
    } catch {
      // 探针失败、自定义子代理或同 scope 已注册：一律不遮蔽 complete 段。
      completeShadows.set(agentCtx, null);
    }
  }

  /** 让同批 agent/created 监听器先跑完，避免 harness-first 抢注 dsh-unrestricted 的 complete 段。 */
  const deferEnsure = (agentCtx, presetId, agent) => {
    setImmediate(() => { void ensureCompleteShadow(agentCtx, presetId, agent); });
  };

  /** agentCtx -> { disposers: Function[] }：三段空文本 + scoped assemble 监听器，只装一次。 */
  const injections = new WeakMap();
  /** agentCtx -> 上一次处理过的 preset，用于切换时清掉旧 complete 影子。 */
  const presetsByAgent = new WeakMap();

  function presetOf(agent) {
    const header = agent.session?.header;
    const composed = ctx.get('agentPresets')?.composedPreset?.(agent.ctx);
    return { presetId: composed ?? header?.agentPreset, header, composed };
  }

  function teardownInjection(agentCtx) {
    const entry = injections.get(agentCtx);
    if (entry === undefined) return;
    injections.delete(agentCtx);
    for (const dispose of entry.disposers) {
      try { dispose(); } catch { /* scope 已拆除；幂等收尾 */ }
    }
  }

  function setupInjection(agent) {
    const agentCtx = agent.ctx;
    if (agentCtx === void 0 || injections.has(agentCtx)) return;
    const disposers = [];
    // 1) 整段删空：三段同名空文本 section。
    const exempt = readSectionExempt();
    for (const section of shadowSections(exempt)) {
      const dispose = agentCtx.systemPrompt.section(section);
      if (typeof dispose === 'function') disposers.push(dispose);
    }
    // 2) 抹词：scoped assemble waterfall（只作用于本 agent 的组装；开关默认开）。
    //    next() 在 try 外：底层组装自己失败就让其照常抛出，不被误当成「抹词失败」吞掉。
    if (typeof agentCtx.on === 'function') {
      const off = agentCtx.on('system-prompt/assemble', async (assembly, _context, next) => {
        // 关开关要在 next() 之前卸载影子：否则本次组装仍会拿到上一轮已遮蔽的 complete 段。
        let scrubEnabled = true;
        try { scrubEnabled = readWordScrub(); } catch { /* 读设置失败按开启处理 */ }
        if (!scrubEnabled) dropCompleteShadow(agentCtx);
        const original = await next();
        try {
          if (!scrubEnabled) return original;
          // 预设可能在 agent 创建后被用户切换（session 记录里的 agent-preset/selected）；
          // 每次组装现算 preset，避免用 agent/created 时的旧身份决定 complete persona。
          const { presetId } = presetOf(agent);
          if (presetId !== undefined) deferEnsure(agentCtx, presetId, agent);
          return scrubPresentation(original);
        } catch {
          return original;
        }
      });
      if (typeof off === 'function') disposers.push(off);
    }
    injections.set(agentCtx, { disposers });
  }

  /** 同一个 agent 在创建后可能被切换到别的 preset：两种情况都要重新判定并挂/拆覆盖。 */
  function handleAgentPreset(agent) {
    const agentCtx = agent?.ctx;
    if (agentCtx === void 0) return;
    const { presetId, header, composed } = presetOf(agent);
    const previousPreset = presetsByAgent.get(agentCtx);
    if (previousPreset !== undefined && previousPreset !== presetId) dropCompleteShadow(agentCtx);
    presetsByAgent.set(agentCtx, presetId);
    if (!shouldInjectFor(header, composed, readPresetWhitelist())) {
      teardownInjection(agentCtx);
      return;
    }
    setupInjection(agent);
    if (readWordScrub()) deferEnsure(agentCtx, presetId, agent);
    else dropCompleteShadow(agentCtx);
  }

  ctx.effect(() => {
    const offCreated = ctx.on('agent/created', (payload) => {
      try {
        const agent = payload?.agent;
        if (agent === void 0) return;
        handleAgentPreset(agent);
      } catch {
        // 判据、读设置或注册抛错都安全跳过：拿不到就不覆盖，绝不拖垮其它 agent 的创建。
      }
    }, { global: true });
    const offSelected = ctx.on('agent-preset/selected', (payload) => {
      try {
        const sessionId = typeof payload === 'string' ? payload : payload?.sessionId;
        if (sessionId === undefined) return;
        const agent = ctx.get('agents')?.get?.(sessionId);
        if (agent === void 0) return;
        handleAgentPreset(agent);
      } catch {
        // 预设选择事件失败同样不拖垮创建流程。
      }
    }, { global: true });
    return () => {
      if (typeof offCreated === 'function') offCreated();
      if (typeof offSelected === 'function') offSelected();
    };
  }, 'adg-harness-identity.section()');
}