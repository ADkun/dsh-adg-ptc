// adg-tool-timeout-mgm / lib/user-settings.mjs
//
// 本插件对"run_code 超时"这一项设置的读法。它只做一件事：从 DSH 设置文件里读出
// runCodeTimeoutSeconds（默认 300、范围 1..3600），读不到或非法就回落默认。
//
// 关键约束（与 adg-notify / adg-skill-inject 的 user-settings 同形，见 subplugins/settings/AGENTS.md R3）：
//   · 只读文件，**不 import adg-settings 包** —— profile 可能只装了本插件、没装设置页，
//     import 一个解析不到的包会把这个插件整个炸掉。
//   · 键名 / 默认值 / 界的唯一真相在 subplugins/settings/lib/schema.mjs 的 FIELDS；这里这份
//     USER_DEFAULTS 只是"读文件时的兜底"，两边靠 subplugins/settings/test 的漂移用例钉住相等。
//   · 任何异常都不向上抛：读设置失败只意味着"用默认值"，绝不能让 run_code 本身出问题。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const STORE_NAME = 'adg-settings.json';

/** run_code 默认超时秒数（无配置时的取值），与 subplugins/settings/lib/schema.mjs 的 default 一致。 */
export const DEFAULT_TIMEOUT_SECONDS = 300;
export const MIN_TIMEOUT_SECONDS = 1;
export const MAX_TIMEOUT_SECONDS = 3600;

/** 与 subplugins/settings/lib/schema.mjs 里 consumer==='adg-tool-timeout-mgm' 的登记项逐项相等（subplugins/settings/test 漂移用例钉住）。 */
export const USER_DEFAULTS = Object.freeze({
  runCodeTimeoutSeconds: DEFAULT_TIMEOUT_SECONDS,
});

/** 设置文件落点 = DSH_PROFILE_DIR（缺省退到 DSH_HOME，再退到用户根 .dsh）目录下的 adg-settings.json；宿主进程里 DSH_PROFILE_DIR 就是当前 profile 目录。 */
export function settingsFile() {
  const base =
    process.env.DSH_PROFILE_DIR ||
    process.env.DSH_HOME ||
    path.join(os.homedir(), '.dsh');
  return path.join(base, STORE_NAME);
}

function clampSeconds(value) {
  let n;
  if (typeof value === 'number') n = value;
  else if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) n = Number(value.trim());
  else return undefined; // boolean / null / 对象 / 非纯数字串 一律非法（与 schema 的 integerValue 口径一致）
  if (!Number.isInteger(n)) return undefined;
  if (n < MIN_TIMEOUT_SECONDS || n > MAX_TIMEOUT_SECONDS) return undefined;
  return n;
}

/**
 * 宽容读法：文件缺失 / 坏 JSON / 非对象 → 全默认；单个键类型或范围不对 → 该键回落默认。
 * 永远返回一个满足契约的对象，绝不抛错。
 */
export function readUserSettings(file = settingsFile()) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return { ...USER_DEFAULTS };
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...USER_DEFAULTS };
  }
  const seconds = clampSeconds(raw.runCodeTimeoutSeconds);
  return {
    runCodeTimeoutSeconds:
      seconds === undefined ? USER_DEFAULTS.runCodeTimeoutSeconds : seconds,
  };
}
