/**
 * adg-pinned-sessions — 宿主半边：空的。
 *
 * 本插件的全部工作在浏览器里：置顶集合本来就在宿主的工作区注册表里
 * （workspaces.list 的 pinnedSessionIds），客户端直接读它，所以这里不需要一条路由，
 * 也不需要落盘任何东西。空 apply 只是占住"这个包是一个合法的 cordis 插件"的形状
 * （loader 按 name 装载包本体，patch 行插的就是它）。
 *
 * 不注册任何工具，也不写进 preset/agent.cordis.yml：它只是界面增强，不是能力面；
 * 写进 preset 会在子代理 scope 里重复挂载，同层重名会拖垮整个 profile 的插件加载。
 */
export const name = 'adg-pinned-sessions';

/** 宿主半边没有事要做；见 client.js。 */
export function apply() {}
