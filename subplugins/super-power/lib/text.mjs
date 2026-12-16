// 注入正文的唯一来源：$DSH_HOME/adg-super-power.md，整份、原样（只归一 CRLF 与去掉首尾空白）。
// 不再读 thinking-framework —— 那份正文已经在种子里，重读会发两遍。
// 磁盘按 mtime + size 缓存：pre-step 每步都问，但只有文件真变了才重读。
import fs from 'node:fs';

import { textFile } from './state.mjs';

/**
 * 读整份注入正文。cache 是调用方持有的可变对象：同一路径、同一 mtime/size 直接复用上次文本。
 * 缺文件 / 空文件 / 读失败 → 空串（这一步不发，不补默认话术、不报错）。
 *
 * @param {string} [file]
 * @param {{file?: string, stamp?: string, text?: string}} [cache]
 * @returns {string}
 */
export function readInstructionText(file = textFile(), cache) {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    if (cache) { cache.file = file; cache.stamp = 'missing'; cache.text = ''; }
    return '';
  }
  if (!stat.isFile() || stat.size === 0) {
    if (cache) { cache.file = file; cache.stamp = 'empty'; cache.text = ''; }
    return '';
  }
  const stamp = stat.mtimeMs + ':' + stat.size;
  if (cache && cache.file === file && cache.stamp === stamp) return cache.text ?? '';
  let text;
  try {
    text = String(fs.readFileSync(file, 'utf8')).replace(/\r\n/g, '\n').trim();
  } catch {
    text = '';
  }
  if (cache) { cache.file = file; cache.stamp = stamp; cache.text = text; }
  return text;
}
