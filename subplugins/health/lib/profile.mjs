// 装配层：这个插件在某个 profile 里到底装没装、被没被选中。
//
// 判据（见 design.md 的「InstallState」）：
//   - 三样都在（dependencies 里声明、dsh.profile.bundles 里选中、node_modules 里有真目录）→ wired
//   - bundles 里有、node_modules 里没有                                   → missing-copy
//   - dependencies 里有 / node_modules 里有，但 bundles 里没有            → not-in-bundles
//   - 三样都没有                                                          → absent（没装，不算坏）

import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

async function isFile(path) {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/**
 * 读一个 profile 的装配信息。
 * @param {string} dir profile 目录
 * @returns {Promise<{dir: string, deps: Set<string>, bundles: Set<string>} | null>}
 */
export async function readProfile(dir) {
  let raw;
  try {
    raw = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
  } catch {
    return null;
  }
  const deps = new Set(Object.keys(raw.dependencies ?? {}));
  const listed = raw.dsh?.profile?.bundles;
  return { dir, deps, bundles: new Set(Array.isArray(listed) ? listed : []) };
}

/**
 * 一个插件包在这个 profile 里的装配状态。
 * @param {{dir: string, deps: Set<string>, bundles: Set<string>}} profile
 * @param {string} plugin 包名（如 adg-notify）
 */
export async function installState(profile, plugin) {
  const picked = profile.bundles.has(plugin);
  const declared = profile.deps.has(plugin);
  const copy = await isFile(join(profile.dir, 'node_modules', plugin, 'package.json'));
  if (!picked && !declared && !copy) return { state: 'absent' };
  if (!picked) {
    return {
      state: 'not-in-bundles',
      detail:
        '装了没加载：' + plugin + ' ' +
        (declared ? '在 dependencies 里' : '的副本在 node_modules 里') +
        '，但没进这个 profile 的 dsh.profile.bundles',
    };
  }
  if (!copy) {
    return {
      state: 'missing-copy',
      detail: '选中了但装不上：' + plugin + ' 在 dsh.profile.bundles 里，却不在这个 profile 的 node_modules 里',
    };
  }
  return { state: 'wired' };
}

/** 列出 <DSH_HOME>/profiles 下所有带 package.json 的 profile 目录。 */
export async function listProfiles(profilesDir) {
  let entries;
  try {
    entries = await readdir(profilesDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const dirs = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dir = join(profilesDir, entry.name);
    if (await isFile(join(dir, 'package.json'))) dirs.push(dir);
  }
  return dirs;
}

export { isFile };
