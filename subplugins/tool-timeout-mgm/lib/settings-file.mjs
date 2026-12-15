// 「设置文件读法」的唯一作者版（vendored source）。
//
// 为什么要有这一份：adg-settings 写一份 adg-settings.json，另有五个插件包各自按**文件契约**
// 读它 —— 它们不 import adg-settings 那个包（profile 里可能只装了其中一个，import 一个解析
// 不到的包会在挂载期把整个插件炸掉）。于是「文件名 / 落点优先序 / 宽容信封 / 两个 coercer」
// 这段一字不差的东西在六个包里各有一份，改一处漏一处就静默分叉。
//
// 现在它只在这里写一次：`node tools/vendored.mjs --write` 把本文件**逐字**拷到各消费方的
// `lib/settings-file.mjs`，`--check` 用字节哈希门钉住（漂移就报错并指名）。**禁止直接改
// 消费方那一份** —— 下次 --write 会覆盖它，而 --check 会先把它报出来。
//
// 各消费方**自己的业务读取**仍住在各自的 `lib/user-settings.mjs`（读哪几个键、缺项回落什么）。
// 那才是它们真正不同的部分，也是刻意分叉该住的地方：harness-identity 的抹词开关「读不出就开」、
// tool-timeout-mgm 的「trim 后接受」都留在那边，不进本文件。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** 设置文件名（文件契约：六个包各自核一次）。 */
export const STORE_NAME = 'adg-settings.json';

/**
 * 设置文件落点：`DSH_PROFILE_DIR` 优先（宿主进程里它就是当前 profile 目录），其次 `DSH_HOME`，
 * 最后 `~/.dsh`。目录里那个文件就叫 `STORE_NAME`。
 */
export function settingsFile() {
  const base =
    process.env.DSH_PROFILE_DIR ||
    process.env.DSH_HOME ||
    path.join(os.homedir(), '.dsh');
  return path.join(base, STORE_NAME);
}

/**
 * 宽容信封：把一份（可能被手改过的）设置文件读成普通对象。
 * 文件不存在 / 不是 JSON / 顶层不是对象（`null`、数组、标量）一律返回 `null` ——
 * 「读不出来」只意味着「页面还没保存过」，调用方按各自的缺省语义回落，**本函数不抛错**。
 * @param {string} file
 * @returns {object|null}
 */
export function readStore(file) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return raw;
}

/** `true` / `false` 与它们的字符串写法都算；别的都算「没写这一项」（返回 `undefined`）。 */
export function validBoolean(value) {
  if (value === true || value === false) return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
}

/**
 * 文本：字符串且不超过 `maxLength`。`nonBlank` 时还要求去掉首尾空白后非空
 * （空标题算「没写」，否则它会盖掉别人的出厂值）。不做 trim —— 用户打的空格是用户的。
 * @param {unknown} value
 * @param {number} maxLength
 * @param {{nonBlank?: boolean}} [options]
 * @returns {string|undefined}
 */
export function validText(value, maxLength, { nonBlank = false } = {}) {
  if (typeof value !== 'string' || value.length > maxLength) return undefined;
  if (nonBlank && value.trim() === '') return undefined;
  return value;
}
