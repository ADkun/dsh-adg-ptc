// adg-health 的判定内核：装配状态 + 静态契约 + 运行期状态 → 一条条结论。
//
// 纯函数（除了读文件），node --test test 能直接测它；index.mjs 与 tools/check-plugins-health.mjs
// 共用这一份判定，别处不许另写一套。

import { installState } from './profile.mjs';
import { missingText } from './scan.mjs';

/** 运行期阶段的短说明（报告里用）。loading 是过渡态，不算坏，故不在表里。 */
const PHASE_TEXT = {
  pending: '宿主里没起来：一直卡在等服务',
  failed: '宿主里没起来：启动时报错',
  unloading: '宿主里没起来：正在卸载',
};

/** 这些 phase 不是"坏了"：active 正常；loading 是过渡态；null 是不知道。 */
const SETTLED_BAD = new Set(['pending', 'failed', 'unloading']);

/**
 * 把一批清单判成结果。
 * @param {{contracts: object[], packages: object, profile: object|null, runtime: object|null}} input
 *   packages 是 scan.mjs 的索引；profile 为 null 表示"不在 profile 里判"；
 *   runtime 为 null 表示宿主状态未知（命令行跑的时候就是这样），此时不据此判坏。
 * @returns {Promise<Array<object>>}
 */
export async function evaluate(input) {
  const { contracts, packages, profile, runtime } = input;
  const results = [];
  for (const contract of contracts) {
    const item = {
      plugin: contract.plugin,
      feature: contract.feature,
      half: contract.half,
      needs: [],
      problems: [],
      state: 'ok',
    };
    if (profile !== null) {
      item.install = await installState(profile, contract.plugin);
      if (item.install.state === 'absent') {
        item.state = 'absent';
        results.push(item);
        continue;
      }
      if (item.install.state !== 'wired' && item.install.detail !== undefined) item.problems.push(item.install.detail);
    }
    if (packages.available === false) {
      // 找不到装好的 DSH：静态层整层查不到 —— 那是"查不到"，不是"坏了"（R4 同一口径）。
      item.staticUnknown = true;
    } else {
      for (const need of contract.needs) {
        const hit = await packages.find(need);
        item.needs.push({ need, ok: hit.ok, optional: need.optional === true, file: hit.file ?? null });
        if (!hit.ok && need.optional !== true) item.problems.push(missingText(need, hit));
      }
    }
    if (runtime !== null && runtime !== undefined) {
      const live = runtime[contract.plugin];
      if (live !== undefined) {
        item.phase = live.phase ?? null;
        if (SETTLED_BAD.has(live.phase)) {
          const head = PHASE_TEXT[live.phase] ?? ('宿主里没起来：' + live.phase);
          item.problems.push(head + (live.diagnostic ? '（' + firstLine(live.diagnostic) + '）' : ''));
        }
      }
    }
    if (item.problems.length > 0) item.state = 'broken';
    results.push(item);
  }
  return results;
}

/** 诊断信息可能是一整段栈，报告里只取第一行。 */
export function firstLine(text) {
  const line = String(text).split('\n').find((part) => part.trim() !== '');
  return (line ?? '').trim().slice(0, 160);
}

/** 结果的分组小计。 */
export function summarize(results) {
  const broken = results.filter((item) => item.state === 'broken');
  const absent = results.filter((item) => item.state === 'absent');
  const ok = results.filter((item) => item.state !== 'broken' && item.state !== 'absent');
  return { broken, absent, ok };
}
