#!/usr/bin/env node
// DSH 兼容预检：换一台 dsh 安装（升级到新版、或在 _tmp 里解出一份候选包）之前先跑它。
//
// 它钉三件「升级一定会踩、又不报错或只在挂载时才报」的事：
//   1. engines.dsh —— 19 个子插件 + preset bundle 的清单都写了同一条范围（单一书写的机检），
//      而且那条范围接受**这棵安装树的版本**（`dsh-app-boot` 用 semver.satisfies(version, range,
//      { includePrerelease: true }) 判定；不满足就是 incompatible-version，插件不加载）；
//   2. 包名存在 —— preset 组合与每个子插件 cordis.patch.yml 里的 @deepseek-ai/* 包名、
//      dsh.client.inject 与 peerDependencies 里点到的 @deepseek-ai/* 包，都在这棵安装树里；
//      dsh 升级会改名 / 移除包（0.4.0-alpha.1 移除了 dsh-agent-tool-presentation），
//      名字不存在 = 整份 preset 判 broken、或插件装不进 profile；
//   3. 版本口径一致 —— 所有清单的 engines.dsh 必须逐字相同（改一处漏一处就会半死）。
//
// 它**不**判 API 行为（事件、服务、DOM 契约、config 键集）：那些由各模块单测、
// `tools/check-preset.mjs` 与被引用的 dsh 升级指南覆盖。
//
// 用法：
//   node tools/check-dsh-compat.mjs                          # 对 PATH 上的 dsh 安装做检查
//   node tools/check-dsh-compat.mjs --install <dir>          # 指定安装树：npm 前缀 / @deepseek-ai 目录 / dsh 包目录
//   DSH_ANCHOR=<...>/node_modules/@deepseek-ai/dsh/package.json node tools/check-dsh-compat.mjs
// 退出码：0 通过 / 1 有不兼容 / 2 找不到或读不了安装树。
// 零依赖：只用 node: 内置模块；不联网、不写文件。
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))

// ── SemVer 范围求值（只认本仓库会写的两种形状，其它一律报错让人来教脚本）─────────
// 语义对着 dsh 的判定：satisfies(version, range, { includePrerelease: true })。
const VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/
const COMPARATOR_RE = /^(\^|>=|<=|>|<|=)?\s*v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/

export function parseVersion(text) {
  const m = VERSION_RE.exec(String(text).trim())
  if (m === null) return undefined
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] === undefined ? [] : m[4].split('.') }
}

function comparePre(a, b) {
  if (a.length === 0 && b.length === 0) return 0
  if (a.length === 0) return 1
  if (b.length === 0) return -1
  const len = Math.max(a.length, b.length)
  for (let i = 0; i < len; i += 1) {
    if (a[i] === undefined) return -1
    if (b[i] === undefined) return 1
    const na = /^\d+$/.test(a[i])
    const nb = /^\d+$/.test(b[i])
    if (na && nb) { if (Number(a[i]) !== Number(b[i])) return Number(a[i]) - Number(b[i]); continue }
    if (na) return -1
    if (nb) return 1
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1
  }
  return 0
}

export function compareVersions(a, b) {
  if (a.major !== b.major) return a.major - b.major
  if (a.minor !== b.minor) return a.minor - b.minor
  if (a.patch !== b.patch) return a.patch - b.patch
  return comparePre(a.pre, b.pre)
}

/** 单条比较：`^x.y.z[-pre]` 展开成 >=x.y.z[-pre] 与一条上界；其余按运算符比。 */
function satisfiesComparator(version, text) {
  const m = COMPARATOR_RE.exec(text.trim())
  if (m === null) return undefined
  const base = { major: Number(m[2]), minor: Number(m[3]), patch: Number(m[4]), pre: m[5] === undefined ? [] : m[5].split('.') }
  const op = m[1] ?? '='
  if (op !== '^') {
    const cmp = compareVersions(version, base)
    if (op === '>=') return cmp >= 0
    if (op === '<=') return cmp <= 0
    if (op === '>') return cmp > 0
    if (op === '<') return cmp < 0
    return cmp === 0
  }
  if (compareVersions(version, base) < 0) return false
  const upper = base.major > 0
    ? { major: base.major + 1, minor: 0, patch: 0, pre: [] }
    : { major: 0, minor: base.minor + 1, patch: 0, pre: [] }
  return compareVersions(version, upper) < 0
}

/** `^a || ^b` / `>=a <b` 这类范围；认不出来返回 undefined（调用方报 ERROR）。 */
export function satisfiesRange(versionText, range) {
  const version = parseVersion(versionText)
  if (version === undefined) return undefined
  const alternatives = String(range).split('||')
  for (const alternative of alternatives) {
    const parts = alternative.trim().split(/\s+/).filter((part) => part !== '')
    if (parts.length === 0) continue
    let ok = true
    for (const part of parts) {
      const single = satisfiesComparator(version, part)
      if (single === undefined) return undefined
      if (!single) { ok = false; break }
    }
    if (ok) return true
  }
  return false
}

// ── 找安装树 ────────────────────────────────────────────────────────────────
// 一个安装树可能把兄弟包放在两个地方，都要看：
//   · npm 本地安装 / 我们的 _tmp 探针树：<prefix>/node_modules/@deepseek-ai/<包>（dsh 的兄弟）
//   · npm 全局安装：<prefix>/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/<包>（dsh 自己的依赖）
/** 把任意指向安装树的路径归一成搜包根列表（第一个命中 `dsh/package.json` 的目录当锚）。 */
export function packagesDirsOf(input) {
  let dir = resolve(input)
  if (existsSync(dir) && statSync(dir).isFile()) dir = dirname(dir)
  const candidates = [
    dir,
    join(dir, 'node_modules', '@deepseek-ai'),
    join(dir, '@deepseek-ai'),
    dirname(dir),
  ]
  for (const candidate of candidates) {
    if (!existsSync(join(candidate, 'dsh', 'package.json'))) continue
    return [
      candidate,
      join(candidate, 'dsh', 'node_modules', '@deepseek-ai'),
    ]
  }
  return undefined
}

export function findInstall(arg) {
  if (arg !== undefined) return packagesDirsOf(arg)
  if (process.env.DSH_ANCHOR) {
    const found = packagesDirsOf(process.env.DSH_ANCHOR)
    if (found !== undefined) return found
  }
  for (const entry of (process.env.PATH ?? '').split(delimiter)) {
    if (entry === '') continue
    const hasShim = ['dsh', 'dsh.cmd', 'dsh.ps1', 'dsh.exe'].some((name) => existsSync(join(entry, name)))
    if (!hasShim) continue
    for (const candidate of [
      join(entry, 'node_modules', '@deepseek-ai'),
      join(entry, '..', 'lib', 'node_modules', '@deepseek-ai'),
    ]) {
      const found = packagesDirsOf(candidate)
      if (found !== undefined) return found
    }
  }
  return undefined
}

// ── 主程序 ──────────────────────────────────────────────────────────────────
function main() {
  const errors = []
  const notes = []
  const fail = (message) => errors.push(message)
  const installArgIndex = process.argv.indexOf('--install')
  const installArg = installArgIndex >= 0 ? process.argv[installArgIndex + 1] : undefined
  if (installArgIndex >= 0 && installArg === undefined) {
    process.stderr.write('--install 后面要给安装树路径（npm 前缀 / @deepseek-ai 目录 / dsh 包目录）')
    process.exit(2)
  }
  const packagesDirs = findInstall(installArg)
  if (packagesDirs === undefined) {
    process.stderr.write('找不到 dsh 安装树：--install 没给、DSH_ANCHOR 没指、PATH 上也没有 dsh 垫片')
    process.exit(2)
  }
  const dshManifestPath = join(packagesDirs[0], 'dsh', 'package.json')
  let dshVersion
  try {
    dshVersion = JSON.parse(readFileSync(dshManifestPath, 'utf8')).version
  } catch (error) {
    process.stderr.write(`读不到 ${dshManifestPath}：${error.message}`)
    process.exit(2)
  }
  if (typeof dshVersion !== 'string' || dshVersion === '') {
    process.stderr.write(`${dshManifestPath} 里没有 version`)
    process.exit(2)
  }
  console.log(`目标 dsh 安装：${packagesDirs.filter((dir) => existsSync(dir)).join(' + ')}（version=${dshVersion}）`)

  // 1) 清单的 engines.dsh：全等 + 接受这棵安装树的版本
  const manifests = readdirSync(join(repoRoot, 'subplugins'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(repoRoot, 'subplugins', entry.name, 'package.json'))
    .filter((file) => existsSync(file))
  manifests.push(join(repoRoot, 'preset', 'bundle.package.json'))
  const ranges = new Map()
  for (const file of manifests) {
    let manifest
    try { manifest = JSON.parse(readFileSync(file, 'utf8')) } catch (error) { fail(`${file} 不是合法 JSON：${error.message}`); continue }
    const range = manifest?.engines?.dsh
    const label = manifest?.name ?? file
    if (typeof range !== 'string' || range.trim() === '') {
      fail(`${label}（${file}）没有 engines.dsh —— dsh 装它时没有版本下限，新版改了 API 也会静默装上；补 engines.dsh，值与其它清单逐字相同`)
      continue
    }
    ranges.set(label, range)
  }
  const distinct = new Set(ranges.values())
  if (distinct.size > 1) {
    const listing = [...ranges].map(([name, range]) => `${name}=${range}`).join(' / ')
    fail(`各清单的 engines.dsh 不一致：${listing} —— 改一处漏一处会让某个包在升级后单独被拒；全部写成同一条`)
  }
  for (const [name, range] of ranges) {
    const accepted = satisfiesRange(dshVersion, range)
    if (accepted === undefined) {
      fail(`${name} 的 engines.dsh「${range}」本脚本的求值器认不出来 —— 它会比 dsh 自己的判定更严；请把范围写成 ^x.y.z[-pre] 或 >=a <b 的 || 组合，或教 tools/check-dsh-compat.mjs 学会这种写法`)
      continue
    }
    if (!accepted) fail(`${name} 的 engines.dsh「${range}」不接受这棵安装树的版本 ${dshVersion} —— dsh 会以 incompatible-version 拒绝加载这个包`)
  }
  notes.push(`engines.dsh 清单 ${ranges.size} 份，去重后 ${distinct.size} 条：${[...distinct].join(' / ') || '（无）'}`)

  // 2) 被引用的 @deepseek-ai/* 包名都在这棵安装树里
  /** @type {Map<string, Set<string>>} 包名 -> 引用它的地方 */
  const referenced = new Map()
  const refer = (name, where) => {
    if (!referenced.has(name)) referenced.set(name, new Set())
    referenced.get(name).add(where)
  }
  const scanNames = (text, where) => {
    for (const match of text.matchAll(/^\s*name:\s*['"]?(@deepseek-ai\/[a-z0-9-]+)['"]?\s*$/gm)) refer(match[1], where)
  }
  const presetPath = join(repoRoot, 'preset', 'agent.cordis.yml')
  try { scanNames(readFileSync(presetPath, 'utf8'), 'preset/agent.cordis.yml') } catch (error) { fail(`读不到 ${presetPath}：${error.message}`) }
  for (const entry of readdirSync(join(repoRoot, 'subplugins'), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const patch = join(repoRoot, 'subplugins', entry.name, 'cordis.patch.yml')
    if (existsSync(patch)) {
      try { scanNames(readFileSync(patch, 'utf8'), `subplugins/${entry.name}/cordis.patch.yml`) } catch (error) { fail(`读不到 ${patch}：${error.message}`) }
    }
    const manifestPath = join(repoRoot, 'subplugins', entry.name, 'package.json')
    if (!existsSync(manifestPath)) continue
    let manifest
    try { manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) } catch { continue }
    const where = `subplugins/${entry.name}/package.json`
    for (const name of manifest?.dsh?.client?.inject ?? []) {
      if (typeof name === 'string' && name.startsWith('@deepseek-ai/')) refer(name, `${where} dsh.client.inject`)
    }
    for (const name of Object.keys(manifest?.peerDependencies ?? {})) {
      if (name.startsWith('@deepseek-ai/')) refer(name, `${where} peerDependencies`)
    }
  }
  const packagePresent = (name) => {
    const short = name.slice('@deepseek-ai/'.length)
    return packagesDirs.some((dir) => existsSync(join(dir, short, 'package.json')))
  }
  for (const [name, where] of [...referenced].sort(([a], [b]) => a.localeCompare(b))) {
    if (!packagePresent(name)) {
      fail(`${name} 在这棵安装树里不存在（${packagesDirs.join(' / ')} 下都没有）—— 引用方：${[...where].join('、')}`)
    }
  }
  notes.push('被引用的 @deepseek-ai/* 包 ' + referenced.size + ' 个，全部对着这棵安装树核了存在性')

  for (const note of notes) console.log(`· ${note}`)
  for (const message of errors) console.log(`ERROR ${message}`)
  if (errors.length > 0) {
    console.log(`不通过：${errors.length} 个错误`)
    process.exit(1)
  }
  console.log(`通过：engines.dsh 全等且接受 ${dshVersion}；${referenced.size} 个被引用的 @deepseek-ai/* 包都在安装树里`)
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main()