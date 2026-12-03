// adg-skill-inject 的 cordis 插件入口。
//
// 为什么要这个插件：思考框架技能先前的装载方式是"调度 persona 写一段【思考框架闸门】，
// 要求调度者自己去 read 那份 SKILL.md" —— 那依赖模型的自觉性，实测会漏。
// 本插件把它换成机制保证：
//   1. apply() 时按设置页的配置读正文：`skillInjectSkills` 是一串有序技能（默认
//      ['thinking-framework']，逐个读它的 SKILL.md、剥 frontmatter）+ `skillInjectText`
//      自定义正文（永远排在所有技能正文之后），拼成一段 systemPrompt section（order 100，
//      落在调度 persona prefix 之后）—— 这些文本**本身就在系统提示词里**，不需要模型再调工具；
//   2. section 的 text 是**每次组装都求值的 provider**：设置页的开关、技能列表与自定义正文
//      在下一次请求就生效，不需要重启 dsh；系统提示词每次请求原样重发、不参与折叠；
//   3. 注入目标：监听 `agent/created`（serial，全局层监听者收到所有 agent），
//      按 `shouldInjectFor()` 逐 agent 判定 —— 只看 **preset 身份是否落在白名单里**（白名单来自
//      设置键 `skillInjectPresets`，出厂只勾 adg-ptc；用户在设置页可勾任意 preset，含以后新装的）。
//      子代理**也注册**这一段，但**技能正文 / 自定义正文**在内容层各自再判一次：
//      `skillInjectSkillsSubagent` / `skillInjectTextSubagent` 分别控制（默认都关 ⇒ 子代理
//      两者都拿不到）。闸门放在内容层 ⇒ 设置保存后下一次组装系统提示词就生效，不用重启 dsh。
//
// 入口形状与 notify、delegate 同款（契约三件套 name / inject / apply）：
//   - `name` 必须与 cordis.patch.yml 里 insert 行的 `id` 一致；
//   - `inject: ['systemPrompt']` —— 只依赖系统提示词注册表，别的什么都不碰。
//
// 契约与红线见 AGENTS.md / design.md；生效口径见根 AGENTS.md 的「生效方式」。

import {
  DEFAULT_PRESETS,
  DEFAULT_SKILL,
  DEFAULT_SKILL_PATH,
  MAX_PRESET_ID_LENGTH,
  MAX_PRESETS,
  SECTION_NAME,
  SECTION_ORDER,
  fallbackText,
  isPresetId,
  isSubagentHeader,
  listSkills,
  resolveSectionText,
  sanitizePresets,
  shouldInjectFor,
  skillPathFor,
  sectionTextFor,
} from './lib/section.mjs';
import { PRESETS_KEY, readPresetWhitelist, readUserDefaults } from './lib/user-settings.mjs';

export {
  DEFAULT_PRESETS,
  DEFAULT_SKILL,
  DEFAULT_SKILL_PATH,
  MAX_PRESET_ID_LENGTH,
  MAX_PRESETS,
  PRESETS_KEY,
  SECTION_NAME,
  SECTION_ORDER,
  fallbackText,
  isPresetId,
  isSubagentHeader,
  listSkills,
  readPresetWhitelist,
  resolveSectionText,
  sanitizePresets,
  shouldInjectFor,
  skillPathFor,
  sectionTextFor,
};

/** 插件名：必须等于 cordis.patch.yml 里 insert 行的 `id`。 */
export const name = 'adg-skill-inject';

/** 只依赖 systemPrompt 服务。 */
export const inject = ['systemPrompt'];

/**
 * 每次组装系统提示词时的正文：设置页关掉注入就返回空串（空 section 在渲染时被丢弃，
 * 等价于没有这一段），否则拼「所有技能正文（按列表顺序）+ 自定义正文（永远最后）」。
 *
 * **内容层闸门**：子代理（`options.subagent === true`）按两个独立设置键分别放行 ——
 * `skillInjectSkillsSubagent` 管技能正文、`skillInjectTextSubagent` 管自定义正文（默认都关
 * ⇒ 子代理两者都拿不到）。闸门在内容层而不是注册层，所以设置保存后下一次组装就生效 —— 不用重启 dsh。
 *
 * 这里刻意**不缓存**：设置文件是唯一真相，重读一次的开销远小于"改了设置还要重启"的代价。
 * @param {{subagent?: boolean}} [options] 本次组装是不是子代理
 * @returns {string} 本轮的 section 正文（可能是空串）
 */
export function sectionTextNow(options = {}) {
  const settings = readUserDefaults();
  if (settings.skillInjectEnabled !== true) return '';
  const isSub = options.subagent === true;
  const skills = isSub && settings.skillInjectSkillsSubagent !== true ? [] : settings.skillInjectSkills;
  const customText = isSub && settings.skillInjectTextSubagent !== true ? '' : settings.skillInjectText;
  return resolveSectionText({ skills, customText }).text;
}

/**
 * 插件入口：监听 agent/created，给**白名单里那些 preset** 的 agent（含子代理）在它自己的 agent.ctx 上
 * 注册框架 section —— 子代理拿不拿得到正文由内容层闸门（`skillInjectSkillsSubagent` / `skillInjectTextSubagent`）决定。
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
        // 单个 agent 的注册失败不拖垮其它 agent —— 框架缺席的最坏后果是回到"没有框架"。
      }
    });
    return () => {
      if (typeof off === 'function') off();
    };
  }, 'adg-skill-inject.section()');
}
