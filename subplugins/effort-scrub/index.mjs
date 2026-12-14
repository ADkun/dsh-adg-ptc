/**
 * adg-effort-scrub — 宿主半边：空的。
 *
 * 本插件的全部工作在浏览器里（见 client.js）：它只把「模型位上按住左右拖」这个手势接到
 * 已有的模型选择服务上，不注册工具、不开路由、不往会话目录落任何文件，所以这里是一个空 apply ——
 * 它只占住「这个包是一个合法 cordis 插件」的形状（loader 按 name 装载包本体，patch 行插的就是它）。
 *
 * 不写进 preset/agent.cordis.yml：它只是界面增强，不是能力面；写进 preset 会在每个子代理 scope
 * 里重复挂载，同层重名会拖垮整个 profile 的插件加载。
 */
export const name = 'adg-effort-scrub';

/** 宿主半边没有事要做；见 client.js。 */
export function apply() {}
