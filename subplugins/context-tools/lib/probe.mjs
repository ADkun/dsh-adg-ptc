// 运行期探测：当前 profile 到底装了哪些相关插件。
//
// 判据与仓库安装期的 probeBundle 同源：
//   1. 包名必须出现在该 profile `package.json` 的 `dsh.profile.bundles` 里
//      （只有 node_modules 里的包、没被选中 = dsh 根本不读它的 patch 层）；
//   2. 装上的那份包里确实有它自己声明的 `dsh.bundle.patch` 文件
//      （缺了它这个包只是普通依赖，里面没有任何工具被注册）。
// 第二个判据的 patch 文件名从被测包自己的 package.json 读，不写死：生态里既有
// `dsh.bundle.patch.yml`，也有 `cordis.patch.yml`。
//
// ── profile 目录来源（官方惯例；2026-12-06 修正）────────────────────────────────
//   优先 `ctx.get('profileContext').dir`：dsh profile-boot 用
//   `hostCtx.provide('profileContext', { dir: composed.profile.dir, … })` 暴露它，
//   dsh 核心（dsh-app-boot / dsh-config-editor / dsh-cua / dsh-hmr / dsh-plugin-market /
//   dsh-shell-env …）全都读 `ctx.get('profileContext').dir`。
//   **宿主进程 process.env 没有 DSH_PROFILE_DIR**——它只由 dsh-shell-env 注入到「子 shell 工具
//   执行」环境里；拿 env 当主来源会退化成 `~/.dsh`（缺 `/profiles/<name>`），探测恒为空、整句
//   静默消失。故 env 只在「没有 profileContext」时兜底（单测 / 无 ctx 场景）：
//     · DSH_PROFILE_DIR 是精确 profile 目录，可直接用；
//     · DSH_HOME 是 home 根（常 =`~/.dsh`），**不是** profile 目录，只有在 `<DSH_HOME>/profiles`
//       下恰好一个 profile 时才用，绝不把 `~/.dsh` 当 profiles 根。
//   解析在「每次系统提示词组装」时惰性求值（见 index.mjs 的 section.text provider），装/卸后下一次
//   组装即反映，动态性不丢。
//
// ── 缓存瞬态（已知边界）─────────────────────────────────────────────────────────
//   文案按 profile/package.json 的 mtime + 一个很短时间窗（默认 1500ms）刷新，装/卸后**文案即时**
//   反映；但同名工具在「正在运行的 dsh 进程」里真正可用仍需**重启**（工具在 boot 时注册）。所以刚装
//   尚未重启时，文案可能点名一个当前进程还没注册的工具——delegate 会把未注册名字记入 tools_note
//   （不致命）。这是磁盘清单与运行进程之间的固有缝隙，探测层无法可靠区分，显式记录为边界。
//
// 探测只读两个文件（profile/package.json 与包/package.json）+ 一次 existsSync，不扫目录（唯一例外是
// 无 profileContext 时的 DSH_HOME 兜底会列一下 `profiles/`，仅限该边缘场景）。

import fs from 'node:fs';
import path from 'node:path';

import { CONTEXT_TOOL_GROUPS, contextToolsText } from './catalog.mjs';

/**
 * 从 ctx（单个或候选数组）取官方 `profileContext.dir`；取不到返回空串。
 * @param {object|object[]} [ctx]
 * @returns {string}
 */
export function profileDirFromCtx(ctx) {
  const list = Array.isArray(ctx) ? ctx : [ctx];
  for (const c of list) {
    try {
      const dir = c && typeof c.get === 'function' ? c.get('profileContext')?.dir : undefined;
      if (typeof dir === 'string' && dir !== '') return dir;
    } catch {
      // 某个 ctx 取不到就试下一个
    }
  }
  return '';
}

/** `<home>/profiles` 下恰好一个 profile 目录时返回它，否则空串（谨慎兜底，不把 home 根当 profile）。 */
function soleProfileUnder(home, io) {
  try {
    const root = path.join(home, 'profiles');
    const names = io.readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    if (names.length === 1) return path.join(root, names[0]);
  } catch {
    // 没有 profiles/ 或读不了：返回空串
  }
  return '';
}

/**
 * 解析当前 profile 目录：官方 `profileContext.dir` 优先，env 兜底，都拿不到返回空串（调用方据此
 * 输出空文案，而不是去读一个不存在的路径）。
 * @param {{ctx?: object|object[], env?: Record<string, string | undefined>, io?: typeof fs}} [options]
 * @returns {string}
 */
export function resolveProfileDir(options = {}) {
  const { ctx, env = process.env, io = fs } = options;
  const fromCtx = profileDirFromCtx(ctx);
  if (fromCtx !== '') return fromCtx;
  if (typeof env?.DSH_PROFILE_DIR === 'string' && env.DSH_PROFILE_DIR !== '') return env.DSH_PROFILE_DIR;
  if (typeof env?.DSH_HOME === 'string' && env.DSH_HOME !== '') {
    const sole = soleProfileUnder(env.DSH_HOME, io);
    if (sole !== '') return sole;
  }
  return '';
}

/** 一个包在这个 profile 里算不算「已挂载」。 */
export function probeBundle(profileDir, packageName, io = fs) {
  if (typeof profileDir !== 'string' || profileDir === '') return false;
  let selected = false;
  try {
    const manifest = JSON.parse(io.readFileSync(path.join(profileDir, 'package.json'), 'utf8'));
    const bundles = (manifest.dsh && manifest.dsh.profile && manifest.dsh.profile.bundles) || [];
    selected = Array.isArray(bundles) && bundles.includes(packageName);
  } catch {
    selected = false;
  }
  if (!selected) return false;
  const pkgDir = path.join(profileDir, 'node_modules', packageName);
  let patch = 'dsh.bundle.patch.yml';
  try {
    const manifest = JSON.parse(io.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
    const declared = manifest.dsh && manifest.dsh.bundle && manifest.dsh.bundle.patch;
    if (typeof declared === 'string' && declared.trim() !== '') patch = declared.trim();
  } catch {
    // 读不到清单：用历史文件名兜底（billion-context 一直是这个名字）。
  }
  return io.existsSync(path.join(pkgDir, patch));
}

/** 按映射表顺序返回已挂载组的键。 */
export function probeInstalledGroups(profileDir, groups = CONTEXT_TOOL_GROUPS, io = fs) {
  const out = [];
  for (const group of groups) {
    if (probeBundle(profileDir, group.package, io)) out.push(group.key);
  }
  return out;
}

/** 进程内缓存：同一个 profile/package.json 的 mtime 不变就复用上一次结果。 */
const probeCache = new Map();

/**
 * @param {{profileDir?: string, ctx?: object|object[], groups?: readonly {key: string, package: string}[], ttlMs?: number, now?: number, io?: typeof fs}} [options]
 * @returns {string[]} 已挂载组的键（顺序同 groups）
 */
export function probeInstalledGroupsCached(options = {}) {
  const { profileDir, ctx, groups = CONTEXT_TOOL_GROUPS, ttlMs = 1500, now = Date.now(), io = fs } = options;
  const dir = profileDir !== undefined ? profileDir : resolveProfileDir({ ctx, io });
  if (typeof dir !== 'string' || dir === '') return [];
  let stamp = null;
  try {
    stamp = io.statSync(path.join(dir, 'package.json')).mtimeMs;
  } catch {
    stamp = null;
  }
  const cacheKey = `${dir}\u0000${groups.map((group) => group.key).join(',')}`;
  const hit = probeCache.get(cacheKey);
  if (hit !== undefined && hit.stamp === stamp && now - hit.at < ttlMs) return hit.groups.slice();
  const groupsNow = stamp === null ? [] : probeInstalledGroups(dir, groups, io);
  probeCache.set(cacheKey, { stamp, at: now, groups: groupsNow });
  return groupsNow.slice();
}

/** 清空缓存（测试或手动刷新用）。 */
export function resetProbeCache() {
  probeCache.clear();
}

/**
 * 每次组装系统提示词时调用：返回该轮应出现的那段正文（没有相关插件时为空串）。
 * @param {{ctx?: object|object[], profileDir?: string, groups?: readonly {key: string, package: string}[], ttlMs?: number, now?: number, io?: typeof fs}} [options]
 * @returns {string}
 */
export function contextToolsTextNow(options = {}) {
  const { profileDir, ctx, groups = CONTEXT_TOOL_GROUPS, ttlMs = 1500, now = Date.now(), io = fs } = options;
  const dir = profileDir !== undefined ? profileDir : resolveProfileDir({ ctx, io });
  if (typeof dir !== 'string' || dir === '') return '';
  const installed = probeInstalledGroupsCached({ profileDir: dir, groups, ttlMs, now, io });
  return contextToolsText(installed, groups);
}
