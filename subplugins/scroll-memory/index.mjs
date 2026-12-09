/**
 * adg-scroll-memory — 宿主半边：空的。
 *
 * 本插件的全部工作在浏览器里：它只是把「这台浏览器上，每个会话读到哪」记进 localStorage，并在会话
 * 再次激活时把视图对回那个锚点。这不需要一条路由、也不需要往会话目录落任何文件，所以这里是一个空
 * apply —— 它只占住「这个包是一个合法 cordis 插件」的形状（loader 按 name 装载包本体，patch 行插的
 * 就是它）。
 *
 * 不注册任何工具，也不写进 preset/agent.cordis.yml：它只是界面增强，不是能力面；写进 preset 会在
 * 子代理 scope 里重复挂载，同层重名会拖垮整个 profile 的插件加载。
 */
export const name = 'adg-scroll-memory';

/** 宿主半边没有事要做；见 client.js。 */
export function apply() {}
