/**
 * adg-harness-identity 的判定与覆盖常量（纯函数，不 import cordis，可 node --test 直接测）。
 *
 * 目标：把平台在每个 agent 系统提示词里固定添加的几段默认文本完全去掉：
 *   1. 'harness:identity' —— 开头那行 "You are an AI agent, powered by DeepSeek Harness."（平台 SystemPrompt 构造时注册）
 *   2. 'harness:source'   —— "The runtime context names the … implementation checkout …" 一段（dsh-harness-dev-context 注册）
 *   3. 'app:web-surface'  —— "You are interacting with the user through the … Web GUI …" 一段（dsh-harness-dev-context 注册）
 *
 * 机制：这些都是平台/内置插件在 global 层注册的 section。我们在**该 agent 自己的 scope**
 * 上注册**同名** section、正文为空字符串 —— ScopedLayers.merge 让 scoped 同名项覆盖 global
 * 同名项，renderPrompt 又按 text.length>0 过滤掉空段，于是那一段消失、且不留空行。
 *
 * 常量与平台对齐；升级 dsh 后按 design.md 第 5 节重核。
 */

/**
 * 要覆盖掉的平台固定 section 名单。
 * name 必须逐字等于全局那一段的名字；order 与平台 SECTION_ORDERS / 注册处对齐
 * （段最终被丢弃，order 只要求有限数，此处仅为与平台保持一致）。
 */
export const SECTION_TARGETS = [
  { name: 'harness:identity', order: -1000 }, // 平台 SystemPrompt 构造时注册（SECTION_ORDERS.HARNESS_IDENTITY === -1e3）
  { name: 'harness:source', order: 10000 }, // dsh-harness-dev-context（SECTION_ORDERS.HARNESS_SOURCE === 1e4）
  { name: 'app:web-surface', order: 10100 }, // dsh-harness-dev-context（SECTION_ORDERS.WEB_SURFACE === 10100）
];

/** 只对 Adg PTC 模式的 agent 生效（调度者与子代理同 preset 身份）。 */
export const TARGET_PRESET = 'adg-ptc';

/** 覆盖用的空正文：renderPrompt 会把它丢弃，从而不产生任何输出、也不留空行。 */
export const SHADOW_TEXT = '';

/**
 * 该 agent 是否要覆盖这些固定 section。
 * @param {{agentPreset?: string}} [header] agent.session.header
 * @param {string} [composedPresetId] agentPresets.composedPreset(agent.ctx) 的返回值（优先）
 * @returns {boolean} 仅当 preset 身份确定为 adg-ptc 时为 true（拿不到即 false，fail-closed）
 */
export function shouldInjectFor(header, composedPresetId) {
  const presetId = composedPresetId ?? header?.agentPreset;
  return presetId === TARGET_PRESET;
}

/**
 * 组装要注册到 agent scope 上的覆盖 section 列表（每项一份全新的 {name, order, text}）。
 * @returns {{name: string, order: number, text: string}[]}
 */
export function shadowSections() {
  return SECTION_TARGETS.map(({ name, order }) => ({ name, order, text: SHADOW_TEXT }));
}
