// adg-skill-inject 的可测内核：section 文本构造 + 注入目标判定。
//
// 这个文件刻意不 import 任何 cordis API —— 只用 node:fs / node:os / node:path 与纯函数，
// `node --test test` 能在零依赖下直接测它；index.mjs 只做"把内核接到 cordis 上"。

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * 出厂注入技能：与登记表（`subplugins/settings/lib/schema.mjs` 的 `skillInjectSkills.default`）一致。
 * 值就是该技能在用户技能根下的目录名。
 */
export const DEFAULT_SKILL = 'thinking-framework';

/** 技能目录名的合法语法（与 subplugins/settings/lib/schema.mjs 的 skill 校验同一条正则；防路径穿越的最后一道闸）。 */
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** 用户技能根：按 `${DSH_HOME:-~/.dsh}/skills` 拼装（R10：这里不许出现任何本机绝对路径）。 */
export function skillsRoot() {
  return join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'skills');
}

/**
 * 列出当前技能根下所有可用技能名（含 SKILL.md 的子目录名，升序）。
 *
 * 设置页的下拉「从当前 DSH 能使用的技能列表中选择」靠它列出候选。这里枚举目录、不调
 * `skills` 服务，是因为系统提示词的 section text 必须**同步**求值
 * （dsh-system-prompt/lib/index.js:389 不 await），而注入与下拉必须看到同一份磁盘真相。
 *
 * @param {string} [root] 技能根（测试可传临时目录；缺省按环境变量拼）
 * @returns {string[]} 技能目录名数组（升序，空/不存在时为 []）
 */
export function listSkills(root = skillsRoot()) {
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.isDirectory() && existsSync(join(root, entry.name, 'SKILL.md')))
    .map((entry) => entry.name)
    .sort();
}

/** 技能目录名 → 它的 SKILL.md 落点（install.ps1 / install.sh 第 1 节把仓库 skills/ 拷到用户技能根）。 */
export function skillPathFor(skill = DEFAULT_SKILL) {
  return join(skillsRoot(), skill, 'SKILL.md');
}

/** 出厂技能那份的落点（等价于 `skillPathFor(DEFAULT_SKILL)`）。 */
export const DEFAULT_SKILL_PATH = skillPathFor(DEFAULT_SKILL);

/** section 名：每个 agent 的 scope 内唯一；重挂载时报重复注册是配置错误，不静默吞掉。 */
export const SECTION_NAME = 'adg:thinking-framework';

/** section 的 order：落在调度 persona prefix（0）之后、PLAN_POLICY（500）之前。 */
export const SECTION_ORDER = 100;

/**
 * 出厂注入目标白名单：本插件只对这些 preset 身份的 agent 生效。
 *
 * 用户可在「Adg 设置」页勾选任意 preset（含以后新装的）—— 键名 `skillInjectPresets`，
 * 候选由设置页 GET 时实时向 agentPresets 服务问出来，所以新 preset 自动出现在候选里、
 * 不需要改本插件的代码。本常量只是**出厂默认**与读取失败时的回落值。
 *
 * 值必须是 preset 的 config.id（不是显示名）。本仓库里 adg-ptc 的 id 由
 * tools/gen-preset-bundle.mjs 的 PRESET_ID 定；内置的 standard / ptc / minimal / cordis
 * 各自声明在 dsh-web-app 这个内置包的 presets/*.patch.yml 里（config.id）。
 */
export const DEFAULT_PRESETS = Object.freeze(['adg-ptc']);

/**
 * preset id 的合法语法：宽松到能容纳第三方 preset 的 id（允许大写、下划线、点、冒号），
 * 但只收「一段标识符」—— 不许空白、不许斜杠、不许点开头的路径样式。防的是把用户手改的
 * 设置文件当路径用，不防拼写错误（拼错的 id 只是不匹配，fail-closed）。
 */
const PRESET_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

/** 单个 preset id 的长度上限（与设置页登记表上该字段的 maxLength 一致）。 */
export const MAX_PRESET_ID_LENGTH = 100;

/** 白名单条目上限（与设置页登记表上该字段的 maxItems 一致）。 */
export const MAX_PRESETS = 50;

/**
 * 剥掉 SKILL.md 头部的 YAML frontmatter，返回纯正文。
 * 技能文件的头两行 --- 是技能目录的登记元数据，不是要给模型看的思考指令。
 * @param {string} raw 文件全文
 */
export function stripFrontmatter(raw) {
  const text = raw.replace(/\r\n/g, '\n');
  if (!text.startsWith('---')) return text;
  const end = text.indexOf('\n---', 3);
  if (end < 0) return text;
  return text.slice(text.indexOf('\n', end + 1) + 1).replace(/^\n+/, '');
}

/**
 * 缺文件 / 空文件时注入的降级短指令：正文拿不到，至少保住"先读再干活"的次序。
 * 提示的是**这次实际要找的那份**技能文件（按技能名点名），不写死其中一份。
 * @param {string} skill 技能目录名（缺省 = 出厂技能）
 */
export function fallbackText(skill = DEFAULT_SKILL) {
  return [
    `## ${skill}（正文缺失，降级指令）`,
    '',
    `本会话要注入的技能文件（skills/${skill}/SKILL.md）缺失，路径见下。开工先 \`read\` 它，按它组织你的思考再干活；`,
    '找不到就如实向用户报告缺失，不要假装读过。',
  ].join('\n');
}

/**
 * 从文件构造 section 正文：**原样**返回 SKILL.md 的正文（frontmatter 剥掉），不加任何标题或导语。
 * @param {string} skillPath SKILL.md 绝对路径
 * @param {string} [skill] 技能目录名（只用于降级文案点名哪份文件）
 * @returns {{text: string, degraded: boolean}} 正文与是否降级
 */
export function sectionTextFor(skillPath, skill = DEFAULT_SKILL) {
  if (!existsSync(skillPath)) return { text: fallbackText(skill), degraded: true };
  try {
    const body = stripFrontmatter(readFileSync(skillPath, 'utf8')).trim();
    if (body.length === 0) return { text: fallbackText(skill), degraded: true };
    return { text: body, degraded: false };
  } catch {
    return { text: fallbackText(skill), degraded: true };
  }
}

/**
 * 规范化技能列表：非数组 → 空数组；逐项要求是合法技能名（`SKILL_NAME`）且不重复，
 * 不合法的项直接丢弃（宁缺勿错：一个写错的技能名不该把整段注入拖成降级）。
 * @param {unknown} raw
 * @returns {string[]}
 */
function normalizeSkills(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (typeof item !== 'string' || item.trim() === '') continue;
    if (!SKILL_NAME.test(item)) continue;
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

/**
 * 组装 section 正文：先按顺序拼接每个技能的 SKILL.md 正文，再把设置页的自定义正文接在**最后**。
 *
 * 语义（见 design.md 的「InjectedSection」）：
 *   - 技能列表可空、可多个；顺序即注入顺序（列表顺序 = 系统提示词里的先后）；
 *   - 每个技能正文取自它的 SKILL.md（`resolvePath(skill)` 可注入，测试用），缺文件/空文件走降级指令；
 *   - 自定义正文（`customText` 非空白）**永远排在所有技能正文之后**，原样注入、不读文件、不剥 frontmatter；
 *   - 段落之间用两个换行分隔；全都没有时返回空串（空 section 渲染时被丢弃）。
 *
 * @param {{skills?: string[], customText?: string, resolvePath?: (skill: string) => string}} [options]
 * @returns {{text: string, degraded: boolean}}
 */
export function resolveSectionText(options = {}) {
  const { customText, resolvePath } = options;
  const pathFor = typeof resolvePath === 'function' ? resolvePath : skillPathFor;
  const pieces = [];
  let degraded = false;
  for (const skill of normalizeSkills(options.skills)) {
    const { text, degraded: missing } = sectionTextFor(pathFor(skill), skill);
    if (missing) degraded = true;
    if (text !== '') pieces.push(text);
  }
  if (typeof customText === 'string' && customText.trim() !== '') {
    pieces.push(customText.trim());
  }
  return { text: pieces.join('\n\n'), degraded };
}

/**
 * 这个 agent 是不是子代理：dsh-subagent 给每个子代理的会话头写 `origin: 'subagent'`（durable）。
 *
 * 子代理**是否也注入**由内容层闸门（设置键 `skillInjectSkillsSubagent` / `skillInjectTextSubagent`）决定，判据层不再排除它。
 *
 * @param {{origin?: string, agentPreset?: string} | undefined} header 会话头（durable meta）
 * @returns {boolean} 是否是子代理
 */
export function isSubagentHeader(header) {
  return header?.origin === 'subagent';
}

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
 * 全被丢掉时返回空数组 [] —— 那是用户明确选择「哪个 preset 都不注入」，与「没配」不同义。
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
 * 注入目标判定（纯函数，逐 agent 调用一次）。
 *
 * 只看 **preset 身份是否落在白名单里**：
 *   - preset 判定：运行期优先 `composedPreset(ctx)`（standing mount，读 scope 链），
 *     会话头 `agentPreset` 字段作后备（两个都由 dsh-subagent / agent-preset-registry 写入）；
 *   - 白名单来自设置键 `skillInjectPresets`（出厂 `DEFAULT_PRESETS` ＝ 只勾 adg-ptc）；
 *     用户可在设置页勾任意 preset，含以后新装的 —— 所以判据不再是硬编码的那一个 id；
 *   - 身份拿不到（非字符串 / 空串）或白名单为空时**不注入**：宁可漏，不可把框架塞给错误会话（fail-closed）。
 *   - 子代理排除已按用户要求移到**内容层**闸门（设置键 `skillInjectSkillsSubagent` / `skillInjectTextSubagent`，默认都关）。
 *
 * @param {{origin?: string, agentPreset?: string} | undefined} header 会话头（durable meta）
 * @param {string | undefined} composedPresetId 该 agent 的 standing mount preset id
 * @param {readonly string[]} [presets] 用户白名单（缺省出厂白名单）
 * @returns {boolean} preset 身份落在白名单里才为 true
 */
export function shouldInjectFor(header, composedPresetId, presets = DEFAULT_PRESETS) {
  const presetId = composedPresetId ?? header?.agentPreset;
  if (typeof presetId !== 'string' || presetId === '') return false;
  return Array.isArray(presets) && presets.includes(presetId);
}
