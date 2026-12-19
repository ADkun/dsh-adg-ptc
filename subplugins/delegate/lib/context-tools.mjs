// 上下文工具目录（唯一事实来源）：子代理干活时常要用、却**不属于任务能力**的那些工具。
//
// 为什么需要它：调度者用 `delegate` 限制子代理工具面时，想的是任务能力（Read / Bash / web_search），
// 常常漏掉上下文工具 —— 子代理一旦要翻旧账（折叠掉的历史、被裁掉的工具结果、自己的预算额度），
// 手上却没有那件工具，只能重读、猜，或者停在半路向调度者要重派。所以 `delegate` 在**下发 allow
// 清单时**把这批名字自动补进去（见 `delegate.mjs` 的 `planToolFilter`）：调用方不需要知道它们，
// 也不需要照抄一遍。
//
// 本文件只回答「哪些名字属于这一类、按什么次序补」，**不回答「这台机器上装了没装」** —— 本进程
// 真正注册了哪些全局工具，平台自己知道（`tools.view(agent).restrictableNames`）；调用方拿那份
// 真名单与本表求交即可：装了谁就补谁，没装的静默不出现，绝不会出现"给了名字却没有这个工具"。
//
// 加一个相关插件只加一条：
//   key      组键（`tools/flavors.mjs` 的构建期组按它取本表，改名会让构建当场报错）
//   package  profile 的 `dsh.profile.bundles` 里要出现的包名（安装期探测味道用）
//   tools    该插件注册在全局层、子代理会需要的工具名（顺序即补入次序）
// 除本表外不需要改生成器、安装脚本或别的任何文件。

export const CONTEXT_TOOL_GROUPS = Object.freeze([
  Object.freeze({
    key: 'billion-context',
    package: 'billion-context',
    // `acp_cache` 故意不在表里：纯缓存经济性诊断，白付一份 schema。
    tools: Object.freeze(['compress', 'decompress', 'search_context', 'acp_status']),
  }),
  Object.freeze({
    key: 'save-token',
    package: 'dsh-plugin-save-token',
    // 工具结果进历史那一刻会被换成 `[save-token #id] …` 通知，通知正文直接点名 "Call the
    // save_token_expand tool with id …" —— 子代理手上没有它就会去调一个不存在的名字。
    tools: Object.freeze(['save_token_expand']),
  }),
  Object.freeze({
    key: 'compaction-weave',
    package: 'dsh-compaction-weave',
    // weave 用自己的引擎替换掉 dsh 带的那份压缩（profile 层与本 preset 的 realm 层都被它改名接管），
    // 压缩回执 / 归档提示的正文直接点名这几个名字。只有 `context_compact` 是条件注册（weave 的
    // `proactiveEnabled` 被显式关掉时没有它）：那种 profile 里本表自然补不出它，不致命 ——
    // 子代理仍拿得到 history 那三个检索工具。
    tools: Object.freeze(['context_compact', 'history_list', 'history_search', 'history_read']),
  }),
  Object.freeze({
    key: 'dsh-adg-compact',
    package: 'dsh-adg-compact',
    // 本 preset 自己的压缩插件：折叠 / 回读 / 预算额度 —— 子代理"翻旧账"要用的就是这一组。
    tools: Object.freeze(['fold', 'unfold', 'recall', 'budget', 'delay', 'stash']),
  }),
]);

/**
 * 本进程**实际注册过**的上下文工具名：按目录表顺序收，去重。
 *
 * 对照表（`knownNames`）就是平台 `tools.restrict()` 用来做未知名校验的那份真名单 —— 写进 allow
 * 而未注册的名字会让整次委派抛 `names unknown global tool`，所以这里只做交集，不猜。
 *
 * @param {Set<string> | null} knownNames 本次可用的全局工具名；null 表示无法校验
 * @returns {string[]} 按目录顺序排列、去重后的名字（一个都没装、或无法校验时是空数组）
 */
export function contextToolNames(knownNames) {
  const names = [];
  if (knownNames === null) return names;
  for (const group of CONTEXT_TOOL_GROUPS) {
    for (const tool of group.tools) {
      if (knownNames.has(tool) && !names.includes(tool)) names.push(tool);
    }
  }
  return names;
}
