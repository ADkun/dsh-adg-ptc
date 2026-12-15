// adg-skill-inject 侧的「用户设置」：读 adg-settings 那一页写下的总开关、两组注入技能、自定义正文与目标预设白名单。
//
// 为什么直接读文件、不 import `adg-settings` 那个包：两者是各自独立的插件包，profile 里
// 可能只装了其中一个（import 一个解析不到的包会在挂载期把整个插件炸掉）。设置文件是两个
// 模块之间**唯一**的契约，所以「设置页保存后立即生效」是真的 —— 内容层每次组装系统提示词
// 重读一次文件，注册层每个 agent 创建时重读一次白名单；都不是热重载、也都不需要重启 dsh
// （但白名单只影响之后新建的会话，见 AGENTS.md 的「生效方式」）。
//
// 键名与界的真相在 subplugins/settings/lib/schema.mjs（本文件只**读**、不定义）。
// subplugins/settings/test/settings.test.mjs 里有跨模块的漂移检查：核对本文件读的五个内容键 +
// 白名单键 skillInjectPresets 都还在登记表里、默认值与界的上限也一致。退役的
// skillInjectSkills / skillInjectSkillsSubagent 不读、不迁移；缺新键就回落到新出厂默认。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  DEFAULT_MAIN_ONLY_SKILLS,
  DEFAULT_PRESETS,
  DEFAULT_SHARED_SKILLS,
  MAX_PRESET_ID_LENGTH,
  MAX_PRESETS,
  MAX_SKILL_LENGTH,
  MAX_SKILLS,
  sanitizePresets,
  sanitizeSkills,
} from './section.mjs';

export { MAX_SKILL_LENGTH, MAX_SKILLS };

/** 与 adg-settings 的 STORE_NAME 同名（文件契约，两个模块各核一次）。 */
export const STORE_NAME = 'adg-settings.json';

/**
 * 注入目标白名单的键名（与登记表上那条 presetList 的 key 一致）。
 * 它与下面五项是**分开读**的两组：那五项是内容层（每轮组装系统提示词都读），
 * 这一项是注册层（每个 agent 创建时读一次）。
 */
export const PRESETS_KEY = 'skillInjectPresets';

/** 「注入正文」的长度上限：与登记表上 `skillInjectText` 的 `maxLength` 一致。 */
export const MAX_TEXT_LENGTH = 20000;

/**
 * 五项出厂默认：与登记表（`subplugins/settings/lib/schema.mjs` 的 `DEFAULTS`）逐项一致。
 * `skillInjectSkillsShared` 是有序技能目录名数组，调度者与全部子代理都收，出厂为空（子代理默认不收技能）；
 * `skillInjectSkillsMainOnly` 同样有序，只给调度者，出厂依次为 agsi-elegance、agent-sediment；
 * `skillInjectText: ''` 指「设置页没填自定义正文」，非空白时它**永远排在所有技能正文之后**；
 * `skillInjectTextSubagent` 只控制自定义正文是否也注入子代理（默认关）；统一组不受它影响。
 */
export const USER_DEFAULTS = Object.freeze({
  skillInjectEnabled: true,
  skillInjectSkillsShared: DEFAULT_SHARED_SKILLS,
  skillInjectSkillsMainOnly: DEFAULT_MAIN_ONLY_SKILLS,
  skillInjectText: '',
  skillInjectTextSubagent: false,
});

/** 设置文件的落点（与 `subplugins/settings/index.js` 的 `settingsFile()` 同一口径）。 */
export function settingsFile() {
  const base =
    process.env.DSH_PROFILE_DIR ||
    process.env.DSH_HOME ||
    path.join(os.homedir(), '.dsh');
  return path.join(base, STORE_NAME);
}

/** `true` / `false` 与它们的字符串写法都算；别的都算「没写这一项」。 */
function validBoolean(value) {
  if (value === true || value === false) return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
}

/** 读侧技能清单：非数组 → undefined（调用方回落新出厂默认）；数组按组内规则卫生化并返回全新数组。 */
function validSkillList(value) {
  return Array.isArray(value) ? sanitizeSkills(value) : undefined;
}

/** 出厂默认的一份浅拷贝（两组的列表也是新数组），供读取失败 / 缺项时回落，避免调用方改到冻结的 USER_DEFAULTS。 */
export function factoryDefaults() {
  return {
    skillInjectEnabled: USER_DEFAULTS.skillInjectEnabled,
    skillInjectSkillsShared: [...USER_DEFAULTS.skillInjectSkillsShared],
    skillInjectSkillsMainOnly: [...USER_DEFAULTS.skillInjectSkillsMainOnly],
    skillInjectText: USER_DEFAULTS.skillInjectText,
    skillInjectTextSubagent: USER_DEFAULTS.skillInjectTextSubagent,
  };
}

/**
 * 一份（可能被手改过的）设置文件里读得出来的五项；缺项 / 坏项一律回落到新出厂默认。
 *
 * 旧键 `skillInjectSkills` / `skillInjectSkillsSubagent` 直接退役：这里根本不看它们，
 * 所以旧文件里残留的 `thinking-framework` 或旧布尔不会影响新的两组清单。自定义正文两键
 * （`skillInjectText` / `skillInjectTextSubagent`）原义保留。
 *
 * 读不出来（文件不存在 / 不是 JSON / 不是对象）就是「页面还没保存过」，**不抛错**：
 * 注入本身才是主线，一份坏掉的设置文件不该让系统提示词组装挂掉。
 */
export function readUserDefaults(file = settingsFile()) {
  const defaults = factoryDefaults();
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return defaults;
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return defaults;
  const text =
    typeof raw.skillInjectText === 'string' && raw.skillInjectText.length <= MAX_TEXT_LENGTH
      ? raw.skillInjectText
      : defaults.skillInjectText;
  return {
    skillInjectEnabled: validBoolean(raw.skillInjectEnabled) ?? defaults.skillInjectEnabled,
    skillInjectSkillsShared: validSkillList(raw.skillInjectSkillsShared) ?? defaults.skillInjectSkillsShared,
    skillInjectSkillsMainOnly: validSkillList(raw.skillInjectSkillsMainOnly) ?? defaults.skillInjectSkillsMainOnly,
    skillInjectText: text,
    skillInjectTextSubagent: validBoolean(raw.skillInjectTextSubagent) ?? defaults.skillInjectTextSubagent,
  };
}

/**
 * 一份（可能被手改过的）设置文件里读得出来的**注入目标白名单**（注册层用，每个 agent 创建时读一次）。
 *
 * 三层语义（与 `sanitizePresets` 的契约一致）：
 *   - 键缺失 / 文件读不出来 / 值不是数组 => 出厂白名单（`DEFAULT_PRESETS` ＝ 只勾 adg-ptc）；
 *   - 值是数组但里面全是坏项 => 空数组（手改坏了，那就不给任何 preset 注入）；
 *   - 值是合法数组 => 如实采用（含空数组 —— 那是用户明确选择「哪个 preset 都不注入」）。
 *
 * 读不出来**不抛错**：注入本身才是主线，一份坏掉的设置文件不该让 agent 创建挂掉。
 * 这里刻意**不缓存**：设置文件是唯一真相，重读一次的开销远小于「改了设置还要重启」的代价。
 * @param {string} [file]
 * @returns {string[]} 全新数组
 */
export function readPresetWhitelist(file = settingsFile()) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return [...DEFAULT_PRESETS];
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return [...DEFAULT_PRESETS];
  return sanitizePresets(raw[PRESETS_KEY]) ?? [...DEFAULT_PRESETS];
}

/** 界与出厂值（供设置页的漂移检查核对；本文件不定义它们，只是把它们露出来）。 */
export const LIMITS = Object.freeze({
  maxLength: MAX_PRESET_ID_LENGTH,
  maxItems: MAX_PRESETS,
  default: DEFAULT_PRESETS,
});
