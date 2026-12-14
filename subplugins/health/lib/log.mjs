// 日志与快照的落盘：原子写、0600、超长时丢最旧的段。

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/** 报告按段（以行首 '[' 开头）切分，超长时从最旧的段开始丢。 */
function trimBlocks(text, maxBytes) {
  const blocks = text.split(/\n(?=\[)/);
  while (blocks.length > 1) {
    const joined = blocks.join('\n');
    if (Buffer.byteLength(joined, 'utf8') <= maxBytes) return joined;
    blocks.shift();
  }
  return blocks.join('\n');
}

/**
 * 往日志末尾追加一段。读改写是原子的（临时文件 + rename），半截内容不会留在盘上。
 * @param {string} file
 * @param {string} block 以 '[' 开头的一段
 * @param {{maxBytes?: number}} [options]
 */
export async function appendBlock(file, block, options = {}) {
  const maxBytes = options.maxBytes ?? 200 * 1024;
  let previous = '';
  try {
    previous = await readFile(file, 'utf8');
  } catch {
    previous = '';
  }
  const head = previous === '' || previous.endsWith('\n') ? previous : previous + '\n';
  const next = trimBlocks(head + block, maxBytes);
  await mkdir(dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  await writeFile(tmp, next, { mode: 0o600 });
  await rename(tmp, file);
}

/** 读一份 JSON；读不到或坏掉返回 null（调用方按"没有这份信息"处理）。 */
export async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

/** 覆盖写一份 JSON 快照（同一种原子写法）。 */
export async function writeJsonAtomic(file, value) {
  await mkdir(dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  await writeFile(tmp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  await rename(tmp, file);
}
