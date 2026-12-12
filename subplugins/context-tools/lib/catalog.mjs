// adg-context-tools 的插件与工具名映射（单一事实来源）。
//
// 本文件只描述「哪些外部插件会往全局工具层注册工具，以及那些工具叫什么」。运行期探测
// （lib/probe.mjs）按这张表逐个问当前 profile 装没装；命中哪些组，就把对应组的工具名按
// 本表顺序并入同一句系统提示词说明。
//
// 新增一个相关插件时只加一条：
//   package  profile 的 dsh.profile.bundles 与 node_modules 里要出现的包名；
//   tools    该插件注册在全局层、子代理会需要调用的工具名（顺序即提示词里的次序）。
// 不需要改生成器、安装脚本或任何别的文件。

export const CONTEXT_TOOL_GROUPS = Object.freeze([
  Object.freeze({
    key: 'billion-context',
    package: 'billion-context',
    tools: Object.freeze(['compress', 'decompress', 'search_context', 'acp_status']),
  }),
  Object.freeze({
    key: 'save-token',
    package: 'dsh-plugin-save-token',
    tools: Object.freeze(['save_token_expand']),
  }),
  Object.freeze({
    key: 'compaction-weave',
    package: 'dsh-compaction-weave',
    tools: Object.freeze(['context_compact', 'history_list', 'history_search', 'history_read']),
  }),
  Object.freeze({
    key: 'dsh-adg-compact',
    package: 'dsh-adg-compact',
    tools: Object.freeze(['fold', 'unfold', 'recall', 'budget', 'delay']),
  }),
]);

/** 本说明只注入 Adg PTC preset 的 agent（调度者与它派出的子代理同属这个 preset）。 */
export const CONTEXT_TOOL_PRESETS = Object.freeze(['adg-ptc']);

/** 系统提示词里这段话的固定前缀。与旧的安装期注入文案逐字一致。 */
export const CONTEXT_TOOLS_PREFIX = '**本会话的上下文工具**：用 delegate 派子代理时，必须把这几个名字一并写进该次委派的 `tools`：';

/** 组键 → 组定义。未知键返回 undefined（调用方跳过，不抛错）。 */
export function groupByKey(key, groups = CONTEXT_TOOL_GROUPS) {
  return groups.find((group) => group.key === key);
}

/**
 * 已安装组键 → 一段提示词正文；一个组都没装时返回空串（空 section 会被渲染层丢弃）。
 *
 * 名字按 `groups` 表的顺序收，同一组内按 `tools` 的顺序收；重复的组键只算一次。
 *
 * @param {readonly string[]} installedKeys 探测到的组键
 * @param {readonly {key: string, tools: readonly string[]}[]} [groups] 可注入替代表（测试可扩展）
 * @returns {string} 系统提示词正文（可能是空串）
 */
export function contextToolsText(installedKeys, groups = CONTEXT_TOOL_GROUPS) {
  const wanted = new Set(Array.isArray(installedKeys) ? installedKeys : []);
  const names = [];
  for (const group of groups) {
    if (!wanted.has(group.key)) continue;
    for (const tool of group.tools) {
      if (!names.includes(tool)) names.push(tool);
    }
  }
  if (names.length === 0) return '';
  return `${CONTEXT_TOOLS_PREFIX}${names.join(' / ')}。`;
}
