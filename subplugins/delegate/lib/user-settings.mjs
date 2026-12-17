// adg-delegate / lib/user-settings.mjs
//
// 本插件对「允许 delegate 选择子模型」这一项设置的读法。它只做一件事：从 DSH 设置文件里读出
// `delegateModelSelection`（布尔，默认 false），读不到或非法就回落默认。
//
// 关键约束（与 adg-notify / adg-skill-inject / adg-tool-timeout-mgm 的 user-settings 同形，见
// subplugins/settings/AGENTS.md R3）：
//   · 只读文件，**不 import adg-settings 包** —— profile 可能只装了本插件、没装设置页，
//     import 一个解析不到的包会把这个插件整个炸掉。
//   · 键名 / 默认值的唯一真相在 subplugins/settings/lib/schema.mjs 的 FIELDS；这里这份
//     USER_DEFAULTS 只是“读文件时的兜底”，两边靠 subplugins/settings/test 的漂移用例钉住相等。
//   · 任何异常都不向上抛：读设置失败只意味着“用默认值（关）”，绝不让委派本身出问题。
//
// 文件名 / 落点 / 宽容信封在 lib/settings-file.mjs（vendored 副本，作者版在
// tools/vendored/settings-file.mjs；node tools/vendored.mjs --check 钉住逐字相同）。

import { STORE_NAME, readStore, settingsFile, validBoolean } from './settings-file.mjs';

export { STORE_NAME, settingsFile };

/** 设置键：是否允许 delegate 选择子模型（默认关）。真相在 subplugins/settings/lib/schema.mjs。 */
export const DELEGATE_SETTING_KEY = 'delegateModelSelection';

/** 出厂默认：关。 */
export const DEFAULT_DELEGATE_MODEL_SELECTION = false;

/** 与 subplugins/settings/lib/schema.mjs 里 consumer==='adg-delegate' 的登记项逐项相等（漂移用例钉住）。 */
export const USER_DEFAULTS = Object.freeze({
  delegateModelSelection: DEFAULT_DELEGATE_MODEL_SELECTION,
});

/**
 * 宽容读法：文件缺失 / 坏 JSON / 非对象 / 该项类型不对 → 回落默认（关）。绝不抛错。
 * @param {string} [file]
 * @returns {boolean}
 */
export function readDelegateModelSelection(file = settingsFile()) {
  const raw = readStore(file);
  if (raw === null) return DEFAULT_DELEGATE_MODEL_SELECTION;
  const value = validBoolean(raw[DELEGATE_SETTING_KEY]);
  return value === undefined ? DEFAULT_DELEGATE_MODEL_SELECTION : value;
}

/** 读全部（本插件只这一项）：与 readDelegateModelSelection 同值，留个整表入口便于扩展。 */
export function readUserSettings(file = settingsFile()) {
  return { delegateModelSelection: readDelegateModelSelection(file) };
}