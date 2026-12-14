// adg-health 的清单读取器：把每个子插件自述的 health.mjs 收成一份可检查的名单。
//
// 清单文件长这样（见 subplugins/health/design.md 的「Contract」）：
//
//   export const health = {
//     plugin: 'adg-notify',          // 包名，profile 的 dependencies / bundles 里用它
//     feature: '桌面通知',            // 用户能感知的功能名（报告里点名用它）
//     half: 'host',                  // host | client | both，只用于显示
//     needs: [ { kind: 'service', name: 'tools', pkg: 'dsh-tools' }, ... ],
//   };
//
// 清单里**只许写依赖，不许跑业务逻辑**：这里读的是数据，不是实现。

import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const KINDS = Object.freeze(['service', 'event', 'section', 'slot', 'dom', 'api', 'text']);
export const HALVES = Object.freeze(['host', 'client', 'both']);

const PLUGIN_ID = /^adg-[a-z0-9-]+$/;

/** 一个插件一条的契约清单文件：每个子插件目录下的 health.mjs。 */
export const CONTRACT_FILE = 'health.mjs';

/**
 * 读一棵目录下所有子插件的 health.mjs。
 * 仓库里传 subplugins/，装好之后传 <DSH_HOME>/plugins/ —— 两处的目录布局一样。
 * @param {string} root
 * @returns {Promise<Array<{plugin: string, feature: string, half: string, needs: object[], file: string}>>}
 */
export async function loadContracts(root) {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const found = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) continue;
    const file = join(root, entry.name, CONTRACT_FILE);
    let mod;
    try {
      mod = await import(pathToFileURL(file).href);
    } catch (error) {
      if (error && error.code === 'ERR_MODULE_NOT_FOUND' && String(error.message).includes(CONTRACT_FILE)) continue;
      throw new Error('读不了 ' + file + '：' + (error && error.message));
    }
    found.push(normalize(mod.health, file));
  }
  return found;
}

/** 校验并规范化一条清单；形状不对就当场报错（写错清单不该静默变成"没有这条检查"）。 */
export function normalize(raw, file) {
  if (raw === null || typeof raw !== 'object') throw new Error(file + '：没有 export const health');
  if (typeof raw.plugin !== 'string' || !PLUGIN_ID.test(raw.plugin)) {
    throw new Error(file + '：plugin 必须是 adg-* 形状的包名，实际是 ' + String(raw.plugin));
  }
  if (typeof raw.feature !== 'string' || raw.feature.trim() === '') {
    throw new Error(file + '：feature（用户能感知的功能名）不能为空');
  }
  if (!HALVES.includes(raw.half)) throw new Error(file + '：half 只能是 ' + HALVES.join(' / '));
  if (!Array.isArray(raw.needs) || raw.needs.length === 0) {
    throw new Error(file + '：needs 至少写一条');
  }
  const needs = raw.needs.map((need, index) => {
    const at = file + ' 的第 ' + (index + 1) + ' 条 need';
    if (need === null || typeof need !== 'object') throw new Error(at + '：不是对象');
    if (!KINDS.includes(need.kind)) throw new Error(at + '：kind 只能是 ' + KINDS.join(' / '));
    if (typeof need.name !== 'string' || need.name === '') throw new Error(at + '：name 不能为空');
    if (typeof need.pkg !== 'string' || need.pkg === '') throw new Error(at + '：pkg 不能为空');
    return {
      kind: need.kind,
      name: need.name,
      pkg: need.pkg,
      optional: need.optional === true,
      note: typeof need.note === 'string' ? need.note : undefined,
    };
  });
  const ignore = Array.isArray(raw.ignore)
    ? raw.ignore.filter((name) => typeof name === 'string' && name !== '')
    : [];
  return { plugin: raw.plugin, feature: raw.feature.trim(), half: raw.half, needs, ignore, file };
}

