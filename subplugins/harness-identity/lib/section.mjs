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
 *
 * complete：该段在平台上是否为 complete:true 的**快照**（当前三段均 false）。平台升级后必须复核（见
 * design.md 第 5 节）：一旦平台把某段改成 complete:true，这里同步改 true，并把该段名加进下面的
 * COMPLETE_PROTECTED —— S6 用例强制二者一致，漏加即测试失败。
 */
export const SECTION_TARGETS = [
  { name: 'harness:identity', order: -1000, complete: false }, // 平台 SystemPrompt 构造时注册（SECTION_ORDERS.HARNESS_IDENTITY === -1e3）
  { name: 'harness:source', order: 10000, complete: false }, // dsh-harness-dev-context（SECTION_ORDERS.HARNESS_SOURCE === 1e4）
  { name: 'app:web-surface', order: 10100, complete: false }, // dsh-harness-dev-context（SECTION_ORDERS.WEB_SURFACE === 10100）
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
 * 段名（section name）的合法语法（与 subplugins/settings/lib/schema.mjs 的 SEGMENT_NAME 同一条正则）：
 * 小写字母/数字分段，段间用 `.` / `:` / `-` 连接，如 `harness:identity` / `app:web-surface`。
 * 挡住空白、斜杠与路径形状（防把设置文件里的值当路径用）。
 */
const SEGMENT_NAME = /^[a-z0-9]+(?:[.:-][a-z0-9]+)*$/;

/** 单个段名的长度上限（与设置页该字段的 maxLength 一致）。 */
export const MAX_SEGMENT_NAME_LENGTH = 100;

/** 段豁免名单的条目上限（与设置页该字段的 maxItems 一致）。 */
export const MAX_SEGMENT_EXEMPT = 20;

/**
 * 绝不允许被过滤（遮蔽）的段名 —— 安全红线。
 * complete:true 的段一旦被同名空段遮蔽，scoped 同名整条替换（dsh-scope/src/store.ts:208-216）会把
 * 那条 section 连同它的 complete 标志一并丢掉，于是 dsh-system-prompt 在 src/index.ts:688 不再走
 * 「只呈现该 complete 段」的分支，而是早返回 {...transformed}＝其余所有非空段；系统提示词因此变成
 * 其余段拼起来，**并非空串**（空串只在 complete 段自身 text 本为空时出现，如 persona prefix=''）。
 * 而 assemble() 的输出（AssembledSection）不带 complete 标志，运行时仍无法判定，所以只能在此静态登记。
 *
 * 判据（平台升级后逐条复核，见 design.md 第 5 节）：SECTION_TARGETS 里每个 complete:true 的段，其
 * name 必须出现在本名单内 —— 即「平台标为 complete 的段必须被保护」；名单里的每一项也必须是
 * SECTION_TARGETS 里真实存在的段名（禁止登记死项/拼写错的段名，避免假保护）。S6 用例把这两条钉住：
 * 当前三段都不是 complete、本名单为空；一旦某段 complete 变 true 却漏加进来，S6 立刻失败。
 */
export const COMPLETE_PROTECTED = Object.freeze([]);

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
 * 一个段名是否合法（写侧由宿主按同一正则校验；读侧容错用这个）。
 * @param {unknown} value
 * @returns {boolean}
 */
export function isSegmentName(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_SEGMENT_NAME_LENGTH &&
    SEGMENT_NAME.test(value)
  );
}

/**
 * 宽容读法：逐项丢掉坏项、保留好项（保序、去重、最多 MAX_SEGMENT_EXEMPT 条）。
 * 非数组返回 undefined（调用方回落「全部过滤」）；全被丢掉返回 []（同样＝全部过滤）。
 * @param {unknown} raw
 * @returns {string[] | undefined}
 */
export function sanitizeSegmentExempt(raw) {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (!isSegmentName(item)) continue;
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item);
    if (out.length >= MAX_SEGMENT_EXEMPT) break;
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
 * @param {readonly string[]} [exempt] 用户勾选「不过滤」的段名（= 不遮蔽它们，fail-open）
 * @returns {{name: string, order: number, text: string}[]}
 */
export function shadowSections(exempt = []) {
  const skip = new Set(Array.isArray(exempt) ? exempt : []);
  return SECTION_TARGETS
    .filter(({ name }) => !skip.has(name) && !COMPLETE_PROTECTED.includes(name))
    .map(({ name, order }) => ({ name, order, text: SHADOW_TEXT }));
}
