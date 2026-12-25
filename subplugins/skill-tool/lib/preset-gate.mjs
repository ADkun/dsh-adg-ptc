// adg-skill-tool 的注册门控（纯函数 + 常量，零 import 的叶子模块）。
//
// 本模块只有一件事：决定「这一次 agent 创建该不该给它的 agent.ctx 注册遮蔽工具」。
// 判据是硬的：**非子代理**且 preset 身份 === `adg-ptc`；身份缺失 / 非字符串 / 空串一律不注册
// （fail-closed）。理由与绕开它会破坏的红线见 docs/design.md 的「注册门控」。
//
// `SKILL_NAME_RE` / `isSkillName` 只在这里写一次；lib/skill-tool.mjs 从这里 re-export，测试同源。

/** 唯一允许拿到这两个工具的 preset id。 */
export const TARGET_PRESET = 'adg-ptc';

/** 与官方 tool-skill 在 preset 里的 `excludedSkills` 默认值一致（出厂不暴露给模型的技能）。 */
export const DEFAULT_EXCLUDED_SKILLS = Object.freeze(['dsh-upgrade-plugin']);

/** 合法技能名：小写字母 / 数字，用单个连字符分段（与 dsh-skill 同一条正则）。 */
export const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * 一个值是不是合法技能名。
 * @param {unknown} value
 * @returns {boolean}
 */
export function isSkillName(value) {
  return typeof value === 'string' && SKILL_NAME_RE.test(value);
}

/**
 * 这个会话头是不是子代理：dsh-subagent 给每个子代理的会话头写 `origin: "subagent"`（durable）。
 * @param {{origin?: string} | undefined} header 会话头（durable meta）
 * @returns {boolean}
 */
export function isSubagentHeader(header) {
  return header?.origin === 'subagent';
}

/**
 * 该 agent 的 standing mount preset id。`agentPresets` 服务缺席 / 形状变化 / 抛错一律吞成 undefined，
 * 让调用方回落 durable 会话头的 `agentPreset`（两处都拿不到就 fail-closed 不注册）。
 * @param {object | undefined} ctx 插件挂载上下文（用 `ctx.get` 现取服务）
 * @param {object | undefined} agent 刚创建的 agent
 * @returns {string | undefined}
 */
export function composedPresetId(ctx, agent) {
  try {
    const value = ctx?.get?.('agentPresets')?.composedPreset?.(agent?.ctx);
    return typeof value === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 注册门控：**非子代理**且 preset 身份恰为 `adg-ptc` 才为 true。
 *
 * - 子代理一律 false：本插件的工具只属于调度者（own layer 注册不受 `restrict()` 过滤，给子代理
 *   注册就是绕过子代理工具面的红线）；
 * - 身份先取 standing mount（`composedPresetId`），拿不到回落 durable 会话头的 `agentPreset`；
 *   两者都拿不到、或拿到非字符串 / 空串 → false（fail-closed）。
 *
 * @param {{origin?: string, agentPreset?: string} | undefined} header 会话头（durable meta）
 * @param {string | undefined} composedPresetId 该 agent 的 standing mount preset id
 * @returns {boolean}
 */
export function shouldShadowFor(header, composedPresetId) {
  if (isSubagentHeader(header)) return false;
  const presetId = composedPresetId ?? header?.agentPreset;
  if (typeof presetId !== 'string' || presetId === '') return false;
  return presetId === TARGET_PRESET;
}

/**
 * 解析插件配置里的 `excludedSkills`：缺省用 `DEFAULT_EXCLUDED_SKILLS`；给了就必须是数组、每项都是
 * 合法技能名（与官方 tool-skill 同一条校验）。非法抛 `RangeError` —— 让插件挂载失败，不静默降级。
 * @param {{excludedSkills?: unknown} | undefined} config 插件配置
 * @returns {Set<string>}
 */
export function resolveExcludedSkills(config) {
  const raw = config?.excludedSkills;
  if (raw === undefined) return new Set(DEFAULT_EXCLUDED_SKILLS);
  if (!Array.isArray(raw)) {
    throw new RangeError(`excludedSkills must be an array of skill names, got ${typeof raw}`);
  }
  const result = new Set();
  for (const name of raw) {
    if (!isSkillName(name)) {
      throw new RangeError(`invalid excluded skill name "${String(name)}"`);
    }
    result.add(name);
  }
  return result;
}
