#!/usr/bin/env node
// 把本仓库的 preset 源文件（`preset/preset.yml` + `preset/agent.cordis.yml`）打包成
// dsh 当前唯一认识的形状：一个由 bundle patch 声明的 agent preset 行。
//
// 为什么需要它：
//   dsh **不再通过目录发现 preset**：`$DSH_HOME/.agent-presets/<id>/`（`preset.yml` + `agent.cordis.yml`）
//   这套机制已经不存在了 —— `@deepseek-ai/dsh-agent-presets`（复数）不再是 preset 的入口，
//   取而代之的是 `@deepseek-ai/dsh-agent-preset`（单数，声明行插件）+
//   `@deepseek-ai/dsh-agent-preset-registry`（花名册）。目录还在、文件还在，但**没有任何东西读它**，
//   所以只把那两个文件拷进去等于什么都装不上：preset 必须按 bundle 的稳定落点生成并安装
//   （dsh 与各插件包的版本以根 `AGENTS.md` 的「外部依赖与 ref 解析」一节的解析结果为准）。
//   现在一个 preset 只能是一行 Loader 声明：`name: '@deepseek-ai/dsh-agent-preset'`，
//   `config.id` 是 preset 身份，`config.plugins` 是它的子插件条目列表（与旧的 agent.cordis.yml 同方言）。
//
// 用法：
//   node tools/gen-preset-bundle.mjs                 # 生成到 bundle/adg-ptc（.gitignore 已忽略 bundle/）
//   node tools/gen-preset-bundle.mjs <outDir>        # 生成到指定目录
//   node tools/gen-preset-bundle.mjs --with-billion-context   # 挂 bili 的 profile：关 preset realm 自动压缩
//   node tools/gen-preset-bundle.mjs --with-save-token        # 兼容旗标；安装期已无提示词差异
//   node tools/gen-preset-bundle.mjs --with-compaction-weave  # 兼容旗标；安装期已无提示词差异
//   （旗标可叠加；味道键/目录名由 tools/flavors.mjs 统一定义）
//
// **工具名列表已不再由本脚本注入。** 那段「用 delegate 派子代理时必须写进 tools 的名字」现在是运行期
// 插件 `subplugins/context-tools`（包名 `adg-context-tools`）的职责：它每次组装系统提示词时探测当前
// profile 装了哪些相关插件，再按 `lib/catalog.mjs` 的映射表拼出说明。这样安装后装/卸插件不需要重新
// 生成 bundle，也不会留下过时的工具名。
//
// `--with-billion-context` 仅保留一个与工具列表无关的构建期差异：给 `compaction` 组的
// `compaction-basic` 注入 `config: {auto: false}` —— 与 billion-context 自己的 profile 层补丁同键同值。
// 本 preset 的 compaction 三行活在 `isolate: {compaction: true}` 的 realm 里、是另一份实例，跨 lane 的
// id 命中与否从未被观测，所以直接在 preset 自己的组里写一遍；两边都生效也无行为差异（幂等）。
// `auto: false` 只关「自动压缩 + 溢出恢复」，手动 `/compact` 仍可用。源文件保持中立：没挂 bili 的
// profile 里 dsh 自带的自动压缩是唯一的压缩手段。
//
// `--with-save-token` / `--with-compaction-weave` 仍被接受（安装脚本按味道矩阵调用），但它们现在
// 只影响稳定目录名与兼容性，不再改变生成物内容。
//
//
// 输入（相对仓库根）：
//   preset/preset.yml           name / description /（可选）order —— 只按 `key: value` 取顶层标量
//   preset/agent.cordis.yml     子插件条目列表，**原样**缩进进 config.plugins（单一事实来源）
//   preset/bundle.package.json  package.json 模板，原样拷贝
// 输出：
//   <outDir>/package.json       `dsh.bundle.patch` 指向同目录的 cordis.patch.yml
//   <outDir>/cordis.patch.yml   一行 `insert:`，插入 preset-adg-ptc
//
// 零依赖、只读源文件、不做网络：刻意不引入 YAML 库 —— `preset.yml` 的形状由本仓库自己固定
// （顶层 `key: value`），`agent.cordis.yml` 只需按行加缩进，两者都不需要真解析器。
// 「缩进嵌入」之所以成立：条目列表本来就是合法 YAML，整体右移一格缩进后仍是合法 YAML。
//
// 退出码：0 成功；1 输入缺失或形状不符（错误写到 stderr）。
//
// 能力边界：它只保证**生成物形状**正确（能被 YAML 解析成一行 insert），
// 证明不了 dsh 会挂载它 —— 那要装进 profile 后看 plugin_manager 里的 fiberPhase，
// 以及在新会话里真实组合一次（见根 README.md 的「真实挂载验证」一节）。

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'
import { GROUP_ORDER, INJECTION_GROUPS, autoCompactionOffFor } from './flavors.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, '..')

/** 已知旗标：拼错就报错退出，不要静默生成一份"其实没生效"的产物。 */
const KNOWN_FLAGS = new Set(GROUP_ORDER.map((group) => INJECTION_GROUPS[group].flag))
const argv = process.argv.slice(2)
const flags = new Set(argv.filter((arg) => arg.startsWith('--')))
const positional = argv.filter((arg) => !arg.startsWith('--'))
for (const flag of flags) {
  if (!KNOWN_FLAGS.has(flag)) fail(`不认识的旗标 ${flag}；可用：${[...KNOWN_FLAGS].join(' ')}`)
}
/** 本次要注入的组，恒按 GROUP_ORDER 顺序 —— 它决定说明里名字的次序，必须可复现。 */
const ACTIVE_GROUPS = GROUP_ORDER.filter((group) => flags.has(INJECTION_GROUPS[group].flag))
const outDir = resolve(positional[0] ?? join(repo, 'bundle', 'adg-ptc'))

/** Loader 行 id 与 preset 身份。改 id 会改掉运行期的 preset 身份：第一方子插件一律按 `DEFAULT_PRESETS`（设置页可配的白名单，出厂 `['adg-ptc']`）判定（见 subplugins/skill-inject/lib/section.mjs 与 subplugins/harness-identity/lib/section.mjs），README 的挂载判据也按它。 */
const PRESET_ID = 'adg-ptc'
const LOADER_ROW_ID = `preset-${PRESET_ID}`
/** 名册排序缺省值：排在出厂 preset（standard=1 … cordis）之后。 */
const DEFAULT_ORDER = 20
/** `config.plugins:` 在生成的 YAML 里所在的列数；条目必须更深一格。 */
const PLUGINS_INDENT = 8
const ITEM_INDENT = PLUGINS_INDENT + 2
/** 单行标量一律用双引号（JSON 转义是合法 YAML 双引号转义），避免中文/冒号/引号踩坑。 */
const scalar = (text) => JSON.stringify(text)

const indentOf = (line) => line.length - line.trimStart().length

function fail(message) {
  process.stderr.write(`gen-preset-bundle: ${message}\n`)
  process.exit(1)
}

/**
 * 注入清单不写在这里：组表、工具名、味道键、目录名都在 `tools/flavors.mjs`（单一事实来源）。
 * 从某个版本起，**工具名列表改由运行期插件 `adg-context-tools` 动态生成**：它每次组装系统提示词时
 * 探测当前 profile 装了哪些相关插件，再拼出那段说明。本脚本只保留一个与工具清单无关的构建期差异：
 * 给挂了 billion-context 的 profile 关掉 preset realm 里的自动压缩（见 disableAutoCompaction）。
 */

/**
 * 关掉 **preset realm 这份** `compaction-basic` 的自动压缩：给 `compaction` 组里那行补上
 *   `      config:` / `        auto: false`（缩进比 `- id:` 深一级）。
 * 与 billion-context 自己的 profile 层补丁**同键同值** —— 见文件头的说明。
 * 源文件刻意不写这个 config：它必须对没挂 billion-context 的人也成立（那种 profile 里 dsh 自带的
 * 自动压缩是唯一的压缩手段）。因此若源文件里已经有 `config:`，这里**直接失败**而不是叠加：
 * 两份 config 会让"到底谁生效"不可判定，而 AGENTS.md 红线 10 要求这个键只能出现在生成物里。
 */
function disableAutoCompaction(source) {
  const lines = source.replace(/\n+$/, '').split('\n')
  const at = lines.findIndex((line) => /^ {4}- id: compaction-basic\s*$/.test(line))
  if (at < 0) {
    fail('找不到 `    - id: compaction-basic` 行（compaction 组那一行）：--with-billion-context 要给它注入 config.auto=false，检查 preset/agent.cordis.yml 的 compaction 组是否被改动')
  }
  let nameAt = -1
  for (let i = at + 1; i < lines.length; i += 1) {
    if (lines[i].trim() === '') continue
    if (indentOf(lines[i]) <= 4) break // 走到了这一行块之外
    if (lines[i].trimStart().startsWith('#')) continue
    if (/^ {6}name:/.test(lines[i])) {
      nameAt = i
      break
    }
  }
  if (nameAt < 0) fail('`compaction-basic` 行里找不到 `      name:`（缩进应比 `- id:` 深一级）')
  for (let i = nameAt + 1; i < lines.length; i += 1) {
    if (lines[i].trim() === '') continue
    if (indentOf(lines[i]) <= 4) break
    if (lines[i].trimStart().startsWith('#')) continue
    if (/^ {6}config:/.test(lines[i])) {
      fail('preset/agent.cordis.yml 的 compaction-basic 行已经有 `config:` —— `auto: false` 只允许由本脚本在 --with-billion-context 时注入，不要手写进源文件（没挂 bili 的 profile 会因此失去唯一的自动压缩）')
    }
  }
  lines.splice(nameAt + 1, 0, '      config:', '        auto: false')
  return `${lines.join('\n')}\n`
}

function readSource(relative) {
  const path = join(repo, relative)
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    fail(`读不到 ${relative}：${error.message}`)
  }
}

/** 顶层 `key: value` 标量（本仓库 preset.yml 的固定形状），忽略注释与空行。 */
function parseTopLevelScalars(text) {
  const out = {}
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const at = trimmed.indexOf(': ')
    if (at < 0) continue
    const key = trimmed.slice(0, at).trim()
    const value = trimmed.slice(at + 2).trim()
    if (key && value) out[key] = value
  }
  return out
}

const presetYml = readSource(join('preset', 'preset.yml'))
const agentList = readSource(join('preset', 'agent.cordis.yml'))
const packageTemplate = readSource(join('preset', 'bundle.package.json'))

const meta = parseTopLevelScalars(presetYml)
if (!meta.name) fail('preset/preset.yml 里没有可用的 `name: <显示名>`')
if (meta.description === undefined) process.stderr.write('gen-preset-bundle: 警告：preset/preset.yml 没有 description:，花名册里不会有说明文字\n')

let order = DEFAULT_ORDER
if (meta.order !== undefined) {
  order = Number(meta.order)
  if (!Number.isFinite(order)) fail(`preset/preset.yml 的 order 不是数字：${meta.order}`)
}

// 形状自检：条目列表的第一条有效行必须是数组项，否则说明喂错了文件。
const firstEntry = agentList.split('\n').find((line) => line.trim() && !line.trim().startsWith('#'))
if (!firstEntry || !firstEntry.startsWith('- ')) {
  fail('preset/agent.cordis.yml 的第一条有效行不是 `- ` 开头的数组项（顶层必须是一个条目列表）')
}
if (agentList.includes('\t')) fail('preset/agent.cordis.yml 里出现了制表符：YAML 缩进不允许 tab，请换空格')
if (agentList.includes('\r')) fail('preset/agent.cordis.yml 含 CR 行尾：本仓库要求 LF（见 .gitattributes），否则生成的缩进块会带 \\r')

// 构建期条件化：每个 `--with-<组>` 旗标做两件事
//   （1）在生成物里的调度 persona 上加一段说明，要求它每次委派都带上该组注册在全局层的工具名；
//   （2）若该组要求，则给 compaction 组的 compaction-basic 注入 config.auto=false。
// 源文件（preset/agent.cordis.yml）这些事一件都不写、保持中立 —— 它必须对没装那些插件的 profile 也成立：
// 那些工具名在未挂载时**不存在**，而 dsh 自带的自动压缩是没挂 bili 的 profile 里唯一的压缩手段。
let entrySource = agentList
/** 构建期只保留这一项与工具清单无关的差异：挂 billion-context 时关掉 preset realm 的自动压缩。 */
const autoCompactionOff = autoCompactionOffFor(ACTIVE_GROUPS)
if (autoCompactionOff) entrySource = disableAutoCompaction(entrySource)

const patch = [
  '# 由 tools/gen-preset-bundle.mjs 从 preset/preset.yml + preset/agent.cordis.yml 生成。',
  '# 不要手改这个文件：改 preset/ 下的源文件后重新生成（install.ps1 / install.sh 每次安装都会重生成）。',
  '#',
  '# 它为什么长这样：dsh 不再发现 $DSH_HOME/.agent-presets/<id>/，一个 agent preset 只能由某个',
  '# patch 层里的这一行声明 —— 所以要按 bundle 的稳定落点生成并安装，只把那两个源文件拷进去',
  '# 等于什么都装不上。config.plugins 就是 preset/agent.cordis.yml 原样缩进。',
  ...(autoCompactionOff
    ? [
        '#',
        '# 本次生成给 compaction 组那行 compaction-basic 注入了 config.auto=false —— 与',
        '# billion-context 自己的 dsh.bundle.patch.yml 同键同值：挂 bili 时关掉 dsh 自带的自动压缩',
        '# （免得两套压缩各自折叠同一段历史）；手动 /compact 仍然可用。',
      ]
    : []),
  '',
  '- insert:',
  `    - id: ${LOADER_ROW_ID}`,
  "      name: '@deepseek-ai/dsh-agent-preset'",
  '      config:',
  `        id: ${PRESET_ID}`,
  `        name: ${scalar(meta.name)}`,
  ...(meta.description === undefined ? [] : [`        description: ${scalar(meta.description)}`]),
  `        order: ${order}`,
  '        plugins:',
  ...entrySource
    .replace(/\n+$/, '')
    .split('\n')
    .map((line) => (line.length === 0 ? '' : ' '.repeat(ITEM_INDENT) + line)),
  '',
].join('\n')

mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, 'cordis.patch.yml'), patch, 'utf8')
writeFileSync(join(outDir, 'package.json'), packageTemplate.endsWith('\n') ? packageTemplate : packageTemplate + '\n', 'utf8')

const rows = patch.split('\n').filter((line) => /^\s{10}- id: /.test(line)).length
process.stdout.write(`gen-preset-bundle: ${outDir}\n`)
process.stdout.write(`  cordis.patch.yml  ${Buffer.byteLength(patch, 'utf8')} 字节 / ${rows} 个顶层子插件条目（preset id=${PRESET_ID}, order=${order}）\n`)
for (const group of ACTIVE_GROUPS) {
  const spec = INJECTION_GROUPS[group]
  if (spec.autoCompactionOff) {
    process.stdout.write(`  ${group.padEnd(19)}已注入：compaction-basic 的 auto 设为 false\n`)
  } else {
    process.stdout.write(`  ${group.padEnd(19)}无构建期差异（工具名列表由运行期插件 adg-context-tools 动态生成）\n`)
  }
}
process.stdout.write('  package.json      来自 preset/bundle.package.json\n')
process.stdout.write('下一步：把该目录装进 profile（plugin_manager install_bundle，或 dsh plugin --profile <p> add file:<tgz> + 选入 dsh.profile.bundles）。\n')