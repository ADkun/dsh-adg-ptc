// 版本门铃：装着的 DSH 是哪个版本、adg 是对着哪个版本验的。

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * 从候选的 @deepseek-ai 目录里读 dsh 自己的 package.json 版本（与 dsh --version 同一个值）。
 * @param {string[]} packageDirs
 * @returns {Promise<string|null>}
 */
export async function installedVersion(packageDirs) {
  for (const base of packageDirs) {
    try {
      const raw = JSON.parse(await readFile(join(base, 'dsh', 'package.json'), 'utf8'));
      if (typeof raw.version === 'string') return raw.version;
    } catch {
      // 换下一个候选目录
    }
  }
  return null;
}

/**
 * 读基线文件（subplugins/health/verified.json）：{ "dsh": "0.2.2-rc.5", "verifiedAt": "…" }。
 * 这是"我们验过哪个 DSH 版本"的唯一真相，文档只指向它、不复写版本号。
 * @param {string} file
 * @returns {Promise<{dsh: string, verifiedAt: string|undefined}|null>}
 */
export async function readVerified(file) {
  try {
    const raw = JSON.parse(await readFile(file, 'utf8'));
    if (typeof raw.dsh !== 'string' || raw.dsh === '') return null;
    return { dsh: raw.dsh, verifiedAt: typeof raw.verifiedAt === 'string' ? raw.verifiedAt : undefined };
  } catch {
    return null;
  }
}
