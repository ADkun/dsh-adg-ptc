// adg-super-power 侧读「超能快捷键」这一项：读 adg-settings 那一页写下的 `superPowerShortcut`。
//
// 为什么直接读文件、不 import `adg-settings` 那个包：两者是各自独立的插件包，profile 里
// 可能只装其中一个（import 一个解析不到的包会在挂载期把整个插件炸掉）。设置文件是两个模块
// 之间**唯一**的契约，所以「设置页改完快捷键立即生效」是真的 —— 浏览器半边每次取配置都重读
// 一次文件（宿主半边用本函数现读），不是热重载、也不需要重启 dsh。
//
// 键名与默认值的真相在 dsh-adg-ptc/subplugins/settings/lib/schema.mjs 的 keybinding 登记项；
// 本文件只**读**、不定义界。漂移用例（settings 侧）核对 SHORTCUT_KEY 与 DEFAULT_SHORTCUT 都对得上。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { DEFAULT_SHORTCUT, normalizeShortcut } from './hotkey.mjs';

/** 与 adg-settings 的 STORE_NAME 同名（文件契约，两个模块各核一次）。 */
export const STORE_NAME = 'adg-settings.json';

/** 设置文件里的键名（＝ settings 登记表里那一项的 key）。 */
export const SHORTCUT_KEY = 'superPowerShortcut';

/** 出厂默认：与登记表 default 逐项相等（漂移用例钉住）。 */
export const USER_DEFAULTS = Object.freeze({ superPowerShortcut: DEFAULT_SHORTCUT });

/** 设置文件的落点（与 subplugins/settings/index.js 的 settingsFile() 同一口径）。 */
export function settingsFile() {
  const base =
    process.env.DSH_PROFILE_DIR ||
    process.env.DSH_HOME ||
    path.join(os.homedir(), '.dsh');
  return path.join(base, STORE_NAME);
}

/**
 * 读出当前快捷键规范串：文件里这一项合法就用它，缺项 / 坏项 / 读不出文件都回落出厂默认。
 * 宽容读法（与 notify 的 readUserDefaults 同一套思路）：设置文件坏了不该让超能整条失效。
 * @param {string} [file] 设置文件路径（缺省用 settingsFile()）
 * @returns {string} 规范串（一定是合法值）
 */
export function readShortcut(file = settingsFile()) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return DEFAULT_SHORTCUT;
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return DEFAULT_SHORTCUT;
  return normalizeShortcut(raw[SHORTCUT_KEY]) ?? DEFAULT_SHORTCUT;
}
