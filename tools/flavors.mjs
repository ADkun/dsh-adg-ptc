// tools/flavors.mjs —— 「构建期注入组」的单一事实来源。
//
// 为什么需要这个文件：Adg 的 preset 生成物按**味道**（flavor）分目录落地，一份产物只服务一类
// profile。要判"这个 profile 是哪种味道"得读它的 package.json —— 这类判据一旦抄成三份（gen 脚本
// 一份、生成物自检一份、两个安装脚本各一份）迟早会漂，漂了的后果是"该关的自动压缩没关"或
// "安装脚本挑错了目录"。
//
// 所以：组表、味道键、目录名、探测判据**只写在下面**，其余脚本一律 import 本文件。
//
// **工具名不进生成物、也不进源文件。** 子代理要用的上下文工具名（`compress` / `fold` / …）由
// `delegate` 在派发那一刻按本进程实际注册的名字自动补进那次委派的工具集合（目录表在
// subplugins/delegate/lib/context-tools.mjs，合并逻辑在 lib/delegate.mjs 的 planToolFilter）。
// 所以本表只从目录表取**包名**（探测用）；名字一个都不经过这里 —— 唯一例外是 `notInjected`：
// **目录表刻意不收、却同样不许手写进源文件**的那几个（红线 10 的审计基准）。
//
// 安装期的口径：逐 profile 探测挂了哪几组，据此挑选味道目录、并决定要不要关 preset realm 的自动
// 压缩；绝不把一份产物将就所有 profile。
//
// 味道（flavor）：一个 profile 需要的"注入组集合"。键按 GROUP_ORDER 固定顺序把各组的
// flavorToken 用 `+` 连起来（空集 = `plain`），所以三种组一共八种味道：
//   []                                    → `plain`      目录 `dsh-adg-ptc`
//   ['billion-context']                   → `bili`       目录 `dsh-adg-ptc-bili`
//   ['save-token']                        → `save-token` 目录 `dsh-adg-ptc-save-token`
//   ['compaction-weave']                  → `weave`      目录 `dsh-adg-ptc-weave`
//   …（其余为上述的组合）；**全部键不要手抄**，用 `node tools/resolve-flavor.mjs --list` 现取。
//
// 为什么不能"一份生成物兼容所有 profile"：生成物里唯一会随 profile 变的那个键是 `compaction-basic`
// 的 `config.auto` —— 挂了 billion-context 的 profile 必须关掉 preset realm 的自动压缩（否则 bili 的
// nudge 与 dsh 自己抢着折叠同一段历史），没挂的 profile 里它是**唯一**的压缩手段、绝不能关。
// 这个键只能二选一，所以**多一个组 = 多一个稳定目录**，安装期按探测结果挑选。
//
// 零依赖、纯数据与纯函数：没有文件系统副作用（`probeBundle` 只读）。
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { CONTEXT_TOOL_GROUPS } from '../subplugins/delegate/lib/context-tools.mjs'

/** 从运行期目录表取组定义 —— 包名与工具名**只有那一份**，构建期不另抄。 */
const catalogGroup = (key) => {
  const found = CONTEXT_TOOL_GROUPS.find((group) => group.key === key)
  if (found === undefined) throw new Error(`tools/flavors.mjs 的构建期组 ${key} 不在 subplugins/delegate/lib/context-tools.mjs 里`)
  return found
}

/**
 * 构建期注入组。每个组的字段含义：
 *   flag             gen 脚本的旗标；也是安装脚本 `--<组>=on` 时给 gen 传的东西
 *   package          profile 的 `dsh.profile.bundles` 里要出现的包名（探测用；取自运行期目录表）
 *   notInjected      同属该插件、但**故意不给子代理**、目录表刻意不收的名字（bili 的 `acp_cache`）。
 *                    本表里唯一还留着工具名的地方，只作红线 10 的审计基准：出现在 preset 源文件里即违规
 *   autoCompactionOff 该组是否要求关掉 preset realm 里 compaction-basic 的自动压缩
 *   flavorToken      味道键里的记号（拼目录名用 `-`，拼味道键用 `+`）
 */
export const INJECTION_GROUPS = Object.freeze({
  'billion-context': Object.freeze({
    flag: '--with-billion-context',
    package: catalogGroup('billion-context').package,
    // `acp_cache` 故意不给子代理：纯缓存经济性诊断（调度者可以用 conversation_id 代读），
    // 给每次委派多挂一个名字只是白付一份 schema 的 prefix。目录表因此刻意不收它 ——
    // "它不该出现在源文件里"这条判据只剩这里记着。
    notInjected: Object.freeze(['acp_cache']),
    autoCompactionOff: true,
    flavorToken: 'bili',
  }),
  'save-token': Object.freeze({
    flag: '--with-save-token',
    package: catalogGroup('save-token').package,
    notInjected: Object.freeze([]),
    autoCompactionOff: false,
    flavorToken: 'save-token',
  }),
  'compaction-weave': Object.freeze({
    flag: '--with-compaction-weave',
    package: catalogGroup('compaction-weave').package,
    notInjected: Object.freeze([]),
    autoCompactionOff: false,
    flavorToken: 'weave',
  }),
})

/** 味道键里的固定顺序：决定说明里名字的次序，必须可复现（不要依赖 Object.keys 的顺序）。 */
export const GROUP_ORDER = Object.freeze(['billion-context', 'save-token', 'compaction-weave'])

/** 没挂任何注入组时的味道键。 */
export const PLAIN_FLAVOR = 'plain'

/** 稳定目录名（`$DSH_HOME/bundles/<这个名字>`；两份 package.json 逐字节相同、包名都叫 dsh-adg-ptc）。 */
const DIR_PREFIX = 'dsh-adg-ptc'

const assertKnownGroup = (group) => {
  if (!GROUP_ORDER.includes(group)) throw new Error(`未知的注入组：${group}`)
}

/** 组集合 → 味道键。传进来的顺序无关，输出恒按 GROUP_ORDER 顺序。 */
export function flavorKeyOf(groups) {
  for (const group of groups) assertKnownGroup(group)
  const picked = GROUP_ORDER.filter((group) => groups.includes(group))
  return picked.length === 0 ? PLAIN_FLAVOR : picked.map((group) => INJECTION_GROUPS[group].flavorToken).join('+')
}

/** 味道键 → 组数组（组顺序恒为 GROUP_ORDER）。不认识的键直接抛错，不要静默退化成 plain。 */
export function parseFlavorKey(key) {
  if (key === PLAIN_FLAVOR) return []
  const tokens = key
    .split('+')
    .map((token) => token.trim())
    .filter((token) => token !== '')
  const picked = []
  for (const token of tokens) {
    const group = GROUP_ORDER.find((candidate) => INJECTION_GROUPS[candidate].flavorToken === token)
    if (group === undefined) throw new Error(`未知的味道键：${key}（可用：${flavorKeys().join(' / ')}）`)
    if (!picked.includes(group)) picked.push(group)
  }
  return GROUP_ORDER.filter((group) => picked.includes(group))
}

/** 所有味道键，按"注入组个数、然后固定的组顺序"稳定排列 —— 供安装脚本枚举与用法提示用。 */
export function flavorKeys() {
  const keys = []
  for (let mask = 0; mask < 1 << GROUP_ORDER.length; mask += 1) {
    keys.push(flavorKeyOf(GROUP_ORDER.filter((_, bit) => mask & (1 << bit))))
  }
  return keys.sort((a, b) => {
    if (a === PLAIN_FLAVOR) return -1
    if (b === PLAIN_FLAVOR) return 1
    return a.split('+').length - b.split('+').length || a.localeCompare(b)
  })
}

/** 这个味道要不要关掉 preset realm 里的自动压缩（任一组要求就是关）。 */
export function autoCompactionOffFor(groups) {
  for (const group of groups) assertKnownGroup(group)
  return GROUP_ORDER.some((group) => groups.includes(group) && INJECTION_GROUPS[group].autoCompactionOff)
}

/** 味道键 → 稳定目录名。plain 保持历史名字 `dsh-adg-ptc`（它一直是"没挂 bili"那份）。 */
export function dirNameFor(key) {
  const groups = parseFlavorKey(key)
  if (groups.length === 0) return DIR_PREFIX
  return `${DIR_PREFIX}-${groups.map((group) => INJECTION_GROUPS[group].flavorToken).join('-')}`
}

/**
 * 一个 profile 里某个 bundle 插件算不算"挂上了"。两条判据都要成立：
 *   - 包名在 `dsh.profile.bundles` 里（只有 node_modules 里的包而没被选中 = dsh 根本不读它的 patch 层；
 *     只有列表没有包 = dsh 启动时报"未安装的 bundle"）；
 *   - 装上的那份包里真的有它的 patch 文件（挂载行由那一层提供，缺了它这个包只是普通依赖，
 *     里面也就没有任何工具被注册）。
 * patch 文件名**从被测包自己的 `package.json` 的 `dsh.bundle.patch` 读**，不要写死 —— 生态里
 * billion-context 叫 `dsh.bundle.patch.yml`、dsh-plugin-save-token 叫 `cordis.patch.yml`（按当前安装核对）。
 * 读不到清单时退回那个历史文件名，保证对老包仍然成立。
 */
export function probeBundle(profilesDir, profile, packageName) {
  let selected = false
  try {
    const json = JSON.parse(readFileSync(join(profilesDir, profile, 'package.json'), 'utf8'))
    const bundles = (json.dsh && json.dsh.profile && json.dsh.profile.bundles) || []
    selected = Array.isArray(bundles) && bundles.includes(packageName)
  } catch {
    selected = false
  }
  if (!selected) return false
  const pkgDir = join(profilesDir, profile, 'node_modules', packageName)
  let patch = 'dsh.bundle.patch.yml'
  try {
    const manifest = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))
    const declared = manifest.dsh && manifest.dsh.bundle && manifest.dsh.bundle.patch
    if (typeof declared === 'string' && declared.trim() !== '') patch = declared.trim()
  } catch {
    // 读不到清单：用历史文件名兜底（billion-context 一直是这个名字）
  }
  return existsSync(join(pkgDir, patch))
}

/** 一个 profile 的探测结果：`{ '<组>': true|false }`，键顺序恒为 GROUP_ORDER。 */
export function probeGroups(profilesDir, profile) {
  const out = {}
  for (const group of GROUP_ORDER) out[group] = probeBundle(profilesDir, profile, INJECTION_GROUPS[group].package)
  return out
}