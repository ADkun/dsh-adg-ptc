// adg-skill-inject 的 cordis 插件入口。
//
// 为什么不靠调度 persona 写一段【照读某份 SKILL.md】：那依赖模型的自觉性，实测会漏。
// 本插件用机制把技能正文直接放进系统提示词：
//   1. 每次组装系统提示词都由 section provider 现读设置（`readUserDefaults()`），再交给
//      纯函数 `resolveConfiguredSection(settings, { subagent })` 决定本轮正文；
//      index.mjs 不另写开关、分组、顺序或去重判据；
//   2. 内容层的规则：总开关打开时，调度者收「统一组（列表顺序）→ 仅调度者组（列表顺序，忽略
//      与统一组同名的项）→ 非空自定义正文」；子代理只收统一组（列表顺序），自定义正文当且仅当
//      `skillInjectTextSubagent === true` 时接在最后；总开关关闭则整段为空；
//   3. 注册层监听 `agent/created`（serial，全局层收到所有 agent），按 `shouldInjectFor()`
//      逐 agent 判定 preset 身份是否在 `skillInjectPresets` 白名单里（出厂只勾 adg-ptc）：
//      白名单在 agent 创建那一刻现读，改名单只影响新会话；
//   4. section 的 text 是闭包 provider：内容层每次组装都重读设置，下一次请求就生效，不需重启。
//
// 入口形状与 notify、delegate 同款（契约三件套 name / inject / apply）：
//   - `name` 必须与 cordis.patch.yml 里 insert 行的 `id` 一致；
//   - `inject: ['systemPrompt']` —— 只依赖系统提示词注册表，别的什么都不碰。
//
// 契约与红线见 AGENTS.md / design.md；生效口径见根 AGENTS.md 的「生效方式」。

import {
  DEFAULT_MAIN_ONLY_SKILLS,
  DEFAULT_PRESETS,
  DEFAULT_SHARED_SKILLS,
  DEFAULT_SKILL,
  DEFAULT_SKILL_PATH,
  MAX_PRESET_ID_LENGTH,
  MAX_PRESETS,
  MAX_SKILL_LENGTH,
  MAX_SKILLS,
  SECTION_NAME,
  SECTION_ORDER,
  fallbackText,
  isPresetId,
  isSubagentHeader,
  listSkills,
  resolveConfiguredSection,
  resolveSectionText,
  sanitizePresets,
  sanitizeSkills,
  shouldInjectFor,
  skillPathFor,
  sectionTextFor,
} from './lib/section.mjs';
import { PRESETS_KEY, readPresetWhitelist, readUserDefaults } from './lib/user-settings.mjs';

export {
  DEFAULT_MAIN_ONLY_SKILLS,
  DEFAULT_PRESETS,
  DEFAULT_SHARED_SKILLS,
  DEFAULT_SKILL,
  DEFAULT_SKILL_PATH,
  MAX_PRESET_ID_LENGTH,
  MAX_PRESETS,
  MAX_SKILL_LENGTH,
  MAX_SKILLS,
  PRESETS_KEY,
  SECTION_NAME,
  SECTION_ORDER,
  fallbackText,
  isPresetId,
  isSubagentHeader,
  listSkills,
  readPresetWhitelist,
  resolveConfiguredSection,
  resolveSectionText,
  sanitizePresets,
  sanitizeSkills,
  shouldInjectFor,
  skillPathFor,
  sectionTextFor,
};

/** 插件名：必须等于 cordis.patch.yml 里 insert 行的 `id`。 */
export const name = 'adg-skill-inject';

/** 只依赖 systemPrompt 服务。 */
export const inject = ['systemPrompt'];

/**
 * 每次组装系统提示词时的正文：现读设置并原样交给纯函数内核 `resolveConfiguredSection`，
 * 自己只取 `.text`。总开关、两组清单、跨组去重、子代理的自定义正文闸门都只在核心里判。
 *
 * 这里刻意**不缓存**：设置文件是唯一真相，重读一次的开销远小于"改了设置还要重启"的代价。
 * @param {{subagent?: boolean}} [options] 本次组装是不是子代理
 * @returns {string} 本轮的 section 正文（可能是空串）
 */
export function sectionTextNow(options = {}) {
  return resolveConfiguredSection(readUserDefaults(), options).text;
}

/**
 * 插件入口：监听 agent/created，给**白名单里那些 preset** 的 agent（调度者与子代理都注册）
 * 在它自己的 agent.ctx 上注册技能注入 section。调度者/子代理拿到哪些正文，由内容层纯函数
 * `resolveConfiguredSection` 按当次设置决定，所以设置保存后下一次请求就生效。
 *
 * 白名单**每个 agent 创建时现读**一次（`readPresetWhitelist()`）：设置页保存后新建的会话立即按新名单走，
 * 不需要重启 dsh；已经在跑的旧 agent 不补挂也不摘（section 在 agent 创建那一刻注册）。
 *
 * 注册挂在 agent.ctx 上 —— agent 注销时随 scope 自动拆除（practices.md 的既定模式），
 * 插件自己的清理只负责"拆监听器"这一件事，不追着 agent 收尸。
 *
 * @param {import('@deepseek-ai/cordis').Context} ctx 插件挂载上下文
 */
export function apply(ctx) {
  ctx.effect(() => {
    const off = ctx.on('agent/created', (payload) => {
      try {
        const agent = payload?.agent;
        if (agent === void 0) return;
        const header = agent.session?.header;
        // composedPreset 读 standing mount（scope 链）；判据细节见 lib/section.mjs。
        const composed = ctx.get('agentPresets')?.composedPreset?.(agent.ctx);
        const presets = readPresetWhitelist();
        if (!shouldInjectFor(header, composed, presets)) return;
        const subagent = isSubagentHeader(header);
        const agentCtx = agent.ctx;
        if (agentCtx === void 0) return;
        agentCtx.systemPrompt.section({
          name: SECTION_NAME,
          order: SECTION_ORDER,
          text: () => sectionTextNow({ subagent }),
        });
      } catch {
        // 单个 agent 的注册失败不拖垮其它 agent —— 框架缺席的最坏后果是回到"没有注入"。
      }
    });
    return () => {
      if (typeof off === 'function') off();
    };
  }, 'adg-skill-inject.section()');
}
