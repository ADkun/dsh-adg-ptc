// adg-super-power 侧读「超能快捷键」这一项：读 adg-settings 那一页写下的 `superPowerShortcut`。
//
// 为什么直接读文件、不 import `adg-settings` 那个包：两者是各自独立的插件包，profile 里
// 可能只装其中一个（import 一个解析不到的包会在挂载期把整个插件炸掉）。设置文件是两个模块
// 之间**唯一**的契约，所以「设置页改完快捷键立即生效」是真的 —— 浏览器半边每次取配置都重读
// 一次文件（宿主半边用本函数现读），不是热重载、也不需要重启 dsh。
//
// 文件名 / 落点 / 宽容信封在 `lib/settings-file.mjs`（vendored 副本，作者版在
// `tools/vendored/settings-file.mjs`；`node tools/vendored.mjs --check` 钉住六份逐字相同）。
// 键名与默认值的真相在 dsh-adg-ptc/subplugins/settings/lib/schema.mjs 的 keybinding 登记项；
// 本文件只**读**、不定义界。漂移用例（settings 侧）核对 SHORTCUT_KEY 与 DEFAULT_SHORTCUT 都对得上。

import { DEFAULT_SHORTCUT, normalizeShortcut } from './hotkey.mjs';
import { STORE_NAME, readStore, settingsFile } from './settings-file.mjs';

export { STORE_NAME, settingsFile };

/** 设置文件里的键名（＝ settings 登记表里那一项的 key）。 */
export const SHORTCUT_KEY = 'superPowerShortcut';

/** 出厂默认：与登记表 default 逐项相等（漂移用例钉住）。 */
export const USER_DEFAULTS = Object.freeze({ superPowerShortcut: DEFAULT_SHORTCUT });

/**
 * 读出当前快捷键规范串：文件里这一项合法就用它，缺项 / 坏项 / 读不出文件都回落出厂默认。
 * 宽容读法（与 notify 的 readUserDefaults 同一套思路）：设置文件坏了不该让超能整条失效。
 * @param {string} [file] 设置文件路径（缺省用 settingsFile()）
 * @returns {string} 规范串（一定是合法值）
 */
export function readShortcut(file = settingsFile()) {
  const raw = readStore(file);
  if (raw === null) return DEFAULT_SHORTCUT;
  return normalizeShortcut(raw[SHORTCUT_KEY]) ?? DEFAULT_SHORTCUT;
}
