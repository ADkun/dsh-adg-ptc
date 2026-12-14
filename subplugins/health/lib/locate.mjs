// 找到"装好的 DSH 包在哪"：宿主进程里与命令行是两条路，产出同一种 dirs 数组。

import { execSync } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

async function isFile(path) {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/**
 * 一个 dsh 包目录 → 放着 @deepseek-ai/* 的候选位置（插件包可能在 dsh 自己的 node_modules 里，
 * 也可能被提到全局根下；索引按顺序找，第一个命中的赢）。
 * @param {string} dshPackageDir 形如 .../node_modules/@deepseek-ai/dsh
 */
export function packageDirsOf(dshPackageDir) {
  return [join(dshPackageDir, 'node_modules', '@deepseek-ai'), dirname(dshPackageDir)];
}

/** 从某个文件往上找包名为 name 的 package.json，返回那个包的目录。 */
export async function packageDirByName(startFile, name) {
  let current = dirname(startFile);
  for (let depth = 0; depth < 8; depth += 1) {
    const manifest = join(current, 'package.json');
    if (await isFile(manifest)) {
      try {
        const raw = JSON.parse(await readFile(manifest, 'utf8'));
        if (raw.name === name) return current;
      } catch {
        // 坏的 package.json 不当锚点
      }
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

/**
 * 宿主进程里找 DSH 包目录：先问模块解析（宿主给 @deepseek-ai/* 装了运行时解析），
 * 再退回"从 bin 往上找 package.json"。
 * @returns {Promise<string|null>}
 */
export async function hostDshPackageDir() {
  try {
    const url = import.meta.resolve('@deepseek-ai/dsh-tools');
    if (typeof url === 'string' && url.startsWith('file:')) {
      const hit = await packageDirByName(fileURLToPath(url), '@deepseek-ai/dsh-tools');
      if (hit !== null) return join(dirname(hit), 'dsh');
    }
  } catch {
    // 解析不了就走下一条
  }
  const bin = process.argv[1];
  if (typeof bin === 'string' && bin !== '') {
    const hit = await packageDirByName(bin, '@deepseek-ai/dsh');
    if (hit !== null) return hit;
  }
  return null;
}

/**
 * 命令行里找 DSH 包目录，按可靠度依次试：
 *   1. npm root -g（走 shell，Windows 上 npm 是 .cmd，直接 spawn 会被拒）；
 *   2. Windows 上 npm 的全局根固定落在 %APPDATA%\npm\node_modules；
 *   3. 从当前 node 往上找（node 装在全局根里时成立）。
 * @returns {Promise<string|null>}
 */
export async function globalDshPackageDir() {
  try {
    const root = execSync('npm root -g', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (root !== '') {
      const dir = join(root, '@deepseek-ai', 'dsh');
      if (await isFile(join(dir, 'package.json'))) return dir;
    }
  } catch {
    // npm 不在 PATH 上，走下一��候选
  }
  const appData = process.env.APPDATA;
  if (typeof appData === 'string' && appData !== '') {
    const dir = join(appData, 'npm', 'node_modules', '@deepseek-ai', 'dsh');
    if (await isFile(join(dir, 'package.json'))) return dir;
  }
  const fromNode = await packageDirByName(process.execPath, '@deepseek-ai/dsh');
  if (fromNode !== null) return fromNode;
  return null;
}

/** 宿主进程里的候选目录列表（拿不到返回空数组）。 */
export async function hostPackageDirs() {
  const dir = await hostDshPackageDir();
  return dir === null ? [] : packageDirsOf(dir);
}
