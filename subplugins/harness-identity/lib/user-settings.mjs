// adg-harness-identity 侧的「用户设置」：只读 adg-settings 那一页写下的 preset 白名单。
//
// 为什么直接读文件、不 import adg-settings 那个包：两者是各自独立的插件包，profile 里可能
// 只装了其中一个（import 一个解析不到的包会在挂载期把整个插件炸掉）。设置文件是模块之间
// **唯一**的契约，所以「设置页保存后立即生效」是真的 —— 每次 agent/created 都重读一次文件，
// 不是热重载、也不需要重启 dsh。
//
// 键名与界的真相在 dsh-adg-ptc/subplugins/settings/lib/schema.mjs（本文件只**读**、不定义）。
// subplugins/settings/test/settings.test.mjs 里有一条跨模块的漂移检查：核对本文件读的键还在
// 登记表里、默认值与界也一致。认不得的键、多出来的键一律忽略。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  DEFAULT_PRESETS,
  MAX_PRESET_ID_LENGTH,
  MAX_PRESETS,
  MAX_SEGMENT_EXEMPT,
  MAX_SEGMENT_NAME_LENGTH,
  sanitizePresets,
  sanitizeSegmentExempt,
} from './section.mjs';

/** 与 adg-settings 的 STORE_NAME 同名（文件契约，两个模块各核一次）。 */
export const STORE_NAME = 'adg-settings.json';

/** 白名单字段的键名（与登记表上那条 presetList 的 key 一致）。 */
export const PRESETS_KEY = 'harnessIdentityPresets';

/** 段豁免字段的键名（与登记表上那条 sectionList 的 key 一致）。 */
export const SECTION_EXEMPT_KEY = 'harnessIdentitySectionExempt';

/** 抹词开关字段的键名（与登记表上那条 harnessIdentityWordScrub 一致）。 */
export const WORD_SCRUB_KEY = 'harnessIdentityWordScrub';

/** 出厂白名单的一份浅拷贝（供读取失败 / 缺项时回落，避免调用方改到冻结的常量）。 */
function factoryDefaults() {
  return [...DEFAULT_PRESETS];
}

/** 设置文件的落点（与 adg-settings 的 settingsFile() 同一口径）。 */
export function settingsFile() {
  const base =
    process.env.DSH_PROFILE_DIR ||
    process.env.DSH_HOME ||
    path.join(os.homedir(), '.dsh');
  return path.join(base, STORE_NAME);
}

/**
 * 一份（可能被手改过的）设置文件里读得出来的白名单。
 *
 * 三层语义（与 sanitizePresets 的契约一致）：
 *   - 键缺失 / 文件读不出来 / 值不是数组 => 出厂白名单（['adg-ptc']）；
 *   - 值是数组但里面全是坏项 => 空数组（用户手改坏了，那就不覆盖任何人）；
 *   - 值是合法数组 => 如实采用（含空数组 —— 那是用户明确选择「都不覆盖」）。
 *
 * 读不出来**不抛错**：覆盖本身才是主线，一份坏掉的设置文件不该让 agent 创建挂掉。
 * @param {string} [file]
 * @returns {string[]} 全新数组
 */
export function readPresetWhitelist(file = settingsFile()) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return factoryDefaults();
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return factoryDefaults();
  return sanitizePresets(raw[PRESETS_KEY]) ?? factoryDefaults();
}

/**
 * 一份设置文件里读得出的「段豁免名单」（= 不遮蔽哪些固定段）。
 * 与 readPresetWhitelist 同一种宽容读法，但缺省语义不同：缺键 / 读不出 / 非数组 => []
 * （＝全部照旧过滤，保持现状）；数组坏项逐项丢弃。返回值永远是全新数组。
 * @param {string} [file]
 * @returns {string[]}
 */
export function readSectionExempt(file = settingsFile()) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return [];
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return [];
  return sanitizeSegmentExempt(raw[SECTION_EXEMPT_KEY]) ?? [];
}

/**
 * 一份设置文件里读得出的「抹词开关」。默认开：缺键 / 读不出 / 非布尔 => true（默认开）。
 * 只认真正的布尔值 —— 手改成字符串 "false" 之类按「读不出」处理、回落默认开（宁可多抹，不漏抹）。
 * 与其它读取一样每次现读、不缓存：设置页保存后对下一次组装立即生效，不需要重启 dsh。
 * @param {string} [file]
 * @returns {boolean}
 */
export function readWordScrub(file = settingsFile()) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return true;
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return true;
  return typeof raw[WORD_SCRUB_KEY] === 'boolean' ? raw[WORD_SCRUB_KEY] : true;
}

/** 界与出厂值（供设置页的漂移检查核对；本文件不定义它们，只是把它们露出来）。 */
export const LIMITS = Object.freeze({
  maxLength: MAX_PRESET_ID_LENGTH,
  maxItems: MAX_PRESETS,
  default: DEFAULT_PRESETS,
});

/** 段豁免名单的界与出厂值（供设置页的漂移检查核对；本文件不定义它们，只是露出来）。 */
export const SECTION_LIMITS = Object.freeze({
  maxLength: MAX_SEGMENT_NAME_LENGTH,
  maxItems: MAX_SEGMENT_EXEMPT,
  default: Object.freeze([]),
});
