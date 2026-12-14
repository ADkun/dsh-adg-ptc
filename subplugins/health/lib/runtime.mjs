// 运行期层：插件在宿主里此刻是 active 还是 pending / failed（失败还带原因）。
//
// 两条路：优先问宿主的 pluginInventory 服务（结构化、带诊断）；它不在就退回 loader 的原始
// entry 列表。两条都拿不到时返回 null —— 调用方据此不判坏（"查不到"不等于"坏了"）。

const PHASE_BY_STATE = { 0: 'pending', 1: 'loading', 2: 'active', 3: 'failed', 4: null, 5: 'unloading' };

/**
 * @param {any} ctx 插件挂载上下文
 * @returns {Promise<Record<string, {phase: string|null, diagnostic: string|null}> | null>}
 */
export async function readRuntimeStates(ctx) {
  const fromInventory = await readInventory(ctx);
  if (fromInventory !== null) return fromInventory;
  return readLoader(ctx);
}

async function readInventory(ctx) {
  try {
    const service = typeof ctx?.get === 'function' ? ctx.get('pluginInventory') : undefined;
    if (service === undefined || service === null || typeof service.list !== 'function') return null;
    const snapshot = await service.list();
    const entries = Array.isArray(snapshot?.entries) ? snapshot.entries : null;
    if (entries === null) return null;
    const states = {};
    for (const entry of entries) {
      const name = typeof entry?.moduleName === 'string' && entry.moduleName !== '' ? entry.moduleName : entry?.entryId;
      if (typeof name !== 'string' || name === '') continue;
      states[name] = {
        phase: typeof entry?.fiberPhase === 'string' ? entry.fiberPhase : null,
        diagnostic: typeof entry?.diagnostic === 'string' ? entry.diagnostic : null,
      };
    }
    return states;
  } catch {
    return null;
  }
}

function readLoader(ctx) {
  try {
    const loader = typeof ctx?.get === 'function' ? ctx.get('loader') : undefined;
    // loader.entries() 是生成器（cordis 的 *entries()）—— 要铺成数组，不能拿 Array.isArray 判。
    const entries = typeof loader?.entries === 'function' ? Array.from(loader.entries()) : null;
    if (!Array.isArray(entries)) return null;
    const states = {};
    for (const entry of entries) {
      const name = entry?.options?.name;
      if (typeof name !== 'string' || name === '') continue;
      const state = entry?.fiber?.state;
      states[name] = { phase: typeof state === 'number' ? PHASE_BY_STATE[state] ?? null : null, diagnostic: null };
    }
    return states;
  } catch {
    return null;
  }
}
