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

/**
 * 出厂白名单：本插件只对这些 preset 身份的 agent 生效。
 *
 * 用户可在「Adg 设置」页勾选任意 preset（含以后新装的）—— 键名 harnessIdentityPresets，
 * 候选由设置页在 GET 时实时向 agentPresets 服务问出来，所以新 preset 自动出现在下拉里、
 * 不需要改本插件的代码。本常量只是**出厂默认**与读取失败时的回落值。
 *
 * 值必须是 preset 的 config.id（不是显示名）。本仓库里 adg-ptc 的 id 由
 * tools/gen-preset-bundle.mjs 的 PRESET_ID 定；内置的 standard / ptc / minimal / cordis
 * 各自声明在 dsh-web-app 这个内置包的 presets/*.patch.yml 里（config.id）。
 */
export const DEFAULT_PRESETS = Object.freeze(['adg-ptc']);

/**
 * preset id 的合法语法：宽松到能容纳第三方 preset 的 id（允许大写、下划线、点），
 * 但只收「一段标识符」—— 不许空白、不许斜杠、不许点开头的路径样式。防的是把用户手改的
 * 设置文件当路径用，不防拼写错误（拼错的 id 只是不匹配，fail-closed）。
 */
const PRESET_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

/** 单个 preset id 的长度上限（与设置页登记表上该字段的 maxLength 一致）。 */
export const MAX_PRESET_ID_LENGTH = 100;

/** 白名单条目上限（与设置页登记表上该字段的 maxItems 一致）。 */
export const MAX_PRESETS = 50;

/** 覆盖用的空正文：renderPrompt 会把它丢弃，从而不产生任何输出、也不留空行。 */
export const SHADOW_TEXT = '';

/**
 * 一个 preset id 是否合法（供设置页读侧容错用；写侧由宿主按同一条正则校验）。
 * @param {unknown} value
 * @returns {boolean}
 */
export function isPresetId(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_PRESET_ID_LENGTH &&
    PRESET_ID.test(value)
  );
}

/**
 * 宽容读法：**逐项丢弃坏项、保留好项**（顺序不变、去重、最多 MAX_PRESETS 条）。
 * 非数组（读不出「列表」这个形状）返回 undefined，让调用方回落出厂白名单；
 * 全被丢掉时返回空数组 [] —— 那是用户明确选择「哪个 preset 都不覆盖」，与「没配」不同义。
 * @param {unknown} raw
 * @returns {string[] | undefined}
 */
export function sanitizePresets(raw) {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (!isPresetId(item)) continue;
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item);
    if (out.length >= MAX_PRESETS) break;
  }
  return out;
}

/**
 * 该 agent 是否要覆盖这些固定 section。
 * @param {{agentPreset?: string}} [header] agent.session.header
 * @param {string} [composedPresetId] agentPresets.composedPreset(agent.ctx) 的返回值（优先）
 * @param {readonly string[]} [presets] 用户白名单（缺省出厂白名单）
 * @returns {boolean} preset 身份落在白名单里才为 true；身份拿不到或名单为空一律 false（fail-closed）
 */
export function shouldInjectFor(header, composedPresetId, presets = DEFAULT_PRESETS) {
  const presetId = composedPresetId ?? header?.agentPreset;
  if (typeof presetId !== 'string' || presetId === '') return false;
  return Array.isArray(presets) && presets.includes(presetId);
}

/**
 * 组装要注册到 agent scope 上的覆盖 section 列表（每项一份全新的 {name, order, text}）。
 * @returns {{name: string, order: number, text: string}[]}
 */
export function shadowSections() {
  return SECTION_TARGETS.map(({ name, order }) => ({ name, order, text: SHADOW_TEXT }));
}
