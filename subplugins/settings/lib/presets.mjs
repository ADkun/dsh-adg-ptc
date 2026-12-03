// 设置页「preset 白名单」下拉的候选来源：向 agent-preset-registry 服务要它声明的全部 preset。
//
// 为什么要问服务而不是写死一份名单：本插件的用途是「让用户勾任意 preset」，而 preset 是
// 可以随时新装的（一个 bundle 里的一行声明）。写死一份名单就意味着以后每装一个 preset 都要
// 改这个插件的代码 —— 那就不是「适配任意新预设」了。
//
// 服务是**问**来的不是 inject 的（与 webServer 同一套写法）：没有该服务的 composition 只少
// 几个候选项，插件本身照常；此时 `list()` 返回空数组，设置页照常能用（值原样保留）。
//
// 返回的是 [{value, label}]：value 是 preset 的 config.id（判定用的是它），label 是显示名 + id
// （显示名可能重复、可能缺省，id 不会）。broken 的 preset 也列出来但标注「损坏」—— 它仍然是
// 一个合法身份，用户有权勾选（勾了当然也不会生效，因为那个 preset 起不来）。

/**
 * @param {{get?: Function}} ctx cordis 上下文（只用 get 拿服务）
 * @returns {Promise<{value: string, label: string, broken?: string}[]>}
 */
export async function listPresetOptions(ctx) {
  let rows;
  try {
    const registry = ctx?.get?.('agentPresets');
    if (registry === void 0 || typeof registry.list !== 'function') return [];
    rows = await registry.list();
  } catch {
    return [];
  }
  if (!Array.isArray(rows)) return [];
  const options = [];
  for (const row of rows) {
    if (row === null || typeof row !== 'object') continue;
    const id = row.id;
    if (typeof id !== 'string' || id === '') continue;
    const name = typeof row.name === 'string' && row.name !== '' ? row.name : id;
    options.push({
      value: id,
      label: name === id ? id : `${name} (${id})`,
      ...(typeof row.broken === 'string' && row.broken !== '' ? { broken: row.broken } : {}),
    });
  }
  return options;
}
