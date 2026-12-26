#!/usr/bin/env node
// DSH 升级指南选取器 + 表面 token 扫描：把手动「读 upgrade-guide、逐条 grep 本仓」变可复跑。
// 关键价值：docs/upgrade-guide/v<T>/ 表示「从 vT 升到其下一版」，vT 是【被离开的版本、不是目标】——
// 选错目录会整段漏核（本仓 2026-12 踩过一次：把 v0.4.0-alpha.2 当 delta，真正 delta 是 v0.4.0-alpha.1）。
//
// 选目录（对着 dsh-doc 的 references/upgrading.md）：从 --from 升到安装树的 --target（缺省取安装版本），
// 应用 from <= vT < target 的每个 v<T>/；若 target 是 prerelease（带 -pre），再加 target 自己的 v<T>/。
//
// 用法：
//   node tools/check-dsh-upgrade-guide.mjs --from 0.4.0-alpha.1 [--install <dir>] [--target <ver>]
// 退出码：0 已产出报告 / 2 参数缺失或读不到 upgrade-guide。
// 说明：这是【筛查】不是【门】——命中不等于破坏（例如 forgetPin 之类词会误命中），只列要人复核的候选。
// 零依赖。

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { findInstall, parseVersion, compareVersions } from './check-dsh-compat.mjs'

const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
const SKIP_DIRS = new Set(['node_modules', '_tmp', 'bundle', '.git', 'skills', '.agents', 'dist', 'docs-work', '.dk', 'test'])
const TEXT_EXT = ['.md', '.markdown', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '.yml', '.yaml', '.css', '.txt', '.html']
const MAX_HITS = 20

// 解析 README：按 ## v<T> 分段，每段从表格行里的英文链接抽 item 目录。
export function parseReadme(text) {
  const sections = []
  let current = undefined
  for (const line of text.split(String.fromCharCode(10))) {
    const trimmed = line.trim()
    if (trimmed.indexOf('## v') === 0) {
      current = { version: trimmed.slice(3).trim(), items: [] }
      sections.push(current)
      continue
    }
    if (current === undefined) continue
    const m = trimmed.match(/[(](v[^/)]+)[/]([^/)]+)[/]guide[.]md[)]/)
    if (m !== null) current.items.push({ version: m[1], item: m[2], guideRel: m[1] + '/' + m[2] + '/guide.md' })
  }
  return sections
}

// 选要应用的目录（vT 是被离开的版本，不是目标）。
export function selectSections(sections, fromText, targetText) {
  const fromV = parseVersion(fromText)
  if (fromV === undefined) return { error: '--from 版本读不出：' + String(fromText) }
  const targetV = parseVersion(targetText)
  if (targetV === undefined) return { error: '目标版本读不出：' + String(targetText) }
  const targetPre = targetV.pre.length > 0
  const chosen = []
  for (const section of sections) {
    const v = parseVersion(section.version)
    if (v === undefined) continue
    const geFrom = compareVersions(v, fromV) >= 0
    const ltTarget = compareVersions(v, targetV) < 0
    const eqTarget = compareVersions(v, targetV) === 0
    if ((geFrom && ltTarget) || (targetPre && eqTarget)) chosen.push(section)
  }
  return { chosen, targetPre }
}

// 从 guide.md 抽候选表面 token：取 code span（反引号），去掉尾部 ()，只留标识符样且非纯普通词。
export function extractTokens(text) {
  const set = new Set()
  const parts = text.split(String.fromCharCode(96))
  for (let i = 1; i < parts.length; i += 2) {
    let t = parts[i].trim()
    if (t.endsWith('()')) t = t.slice(0, -2)
    if (t.length < 4 || t.length > 80) continue
    if (!/^[A-Za-z0-9_./:@-]+$/.test(t)) continue
    if (!/[A-Za-z]/.test(t)) continue
    const hasSymbol = /[._:/@]/.test(t)
    const hasUpperOrDigit = /[A-Z0-9]/.test(t)
    if (!hasSymbol && !hasUpperOrDigit && t.indexOf('-') < 0) continue
    set.add(t)
  }
  return [...set]
}

// 读本仓全部文本（排除生成物、依赖、上游技能等），一次读入内存在内存里逐 token 判命中。
function loadRepoTexts() {
  const files = []
  const walk = (dir) => {
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch (err) { void err; return }
    for (const entry of entries) {
      const p = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue
        walk(p)
        continue
      }
      let ok = false
      for (const ext of TEXT_EXT) { if (entry.name.endsWith(ext)) { ok = true; break } }
      if (!ok) continue
      if (entry.name.indexOf('.test.') >= 0) continue
      try {
        const st = statSync(p)
        if (st.size > 1048576) continue
        files.push({ path: p, text: readFileSync(p, 'utf8') })
      } catch (err) { void err }
    }
  }
  walk(repoRoot)
  return files
}

function searchToken(files, token) {
  const hits = []
  for (const f of files) {
    if (f.text.indexOf(token) >= 0) hits.push(f.path)
  }
  return hits
}

function readDshVersion(packagesDirs) {
  try { return JSON.parse(readFileSync(join(packagesDirs[0], 'dsh', 'package.json'), 'utf8')).version } catch (err) { void err; return undefined }
}

function main() {
  const argv = process.argv.slice(2)
  const getArg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined }
  const installArg = getArg('--install')
  const from = getArg('--from')
  let target = getArg('--target')
  if (from === undefined) { process.stderr.write('缺 --from <被离开的版本>（如 0.4.0-alpha.1）'); process.exit(2) }
  const packagesDirs = findInstall(installArg)
  if (packagesDirs === undefined) { process.stderr.write('找不到 dsh 安装树（--install / DSH_ANCHOR / PATH 上的 dsh）'); process.exit(2) }
  if (target === undefined) target = readDshVersion(packagesDirs)
  if (target === undefined) { process.stderr.write('读不到安装树的 dsh 版本，请用 --target 指定'); process.exit(2) }
  const readmePath = join(packagesDirs[0], 'dsh', 'docs', 'upgrade-guide', 'README.md')
  let readme
  try { readme = readFileSync(readmePath, 'utf8') } catch (err) { process.stderr.write('读不到 ' + readmePath + '：' + err.message); process.exit(2) }
  const sections = parseReadme(readme)
  if (sections.length === 0) { process.stderr.write(readmePath + ' 里没有 ## v<T> 段'); process.exit(2) }
  const sel = selectSections(sections, from, target)
  if (sel.error !== undefined) { process.stderr.write(sel.error); process.exit(2) }
  console.log('目标 dsh 安装：' + packagesDirs.filter((d) => existsSync(d)).join(' + ') + '（target=' + target + '）')
  console.log('升级区间：' + from + '  →  ' + target + (sel.targetPre ? '（target 是 prerelease，含它自己的领先目录）' : ''))
  if (sel.chosen.length === 0) { console.log('没有要应用的目录（from 已到达 target？）'); process.exit(0) }
  const ugDir = join(packagesDirs[0], 'dsh', 'docs', 'upgrade-guide')
  console.log('应用的指南目录（' + sel.chosen.length + ' 个）：')
  for (const s of sel.chosen) console.log('  - ' + s.version + '（' + s.items.length + ' 条）')
  const files = loadRepoTexts()
  let totalItems = 0
  let candidates = 0
  console.log('逐条筛查（命中=本仓提到该表面 token，需人复核；clear=本仓没提；命中>' + MAX_HITS + ' 次的通用词已略去）：')
  for (const s of sel.chosen) {
    for (const it of s.items) {
      totalItems += 1
      const guidePath = join(ugDir, it.guideRel)
      let guideText
      try { guideText = readFileSync(guidePath, 'utf8') } catch (err) { void err; console.log('  [skip] ' + it.version + '/' + it.item + '：读不到 guide.md'); continue }
      const tokens = extractTokens(guideText)
      const found = []
      for (const t of tokens) {
        const hits = searchToken(files, t)
        if (hits.length > 0 && hits.length <= MAX_HITS) found.push({ token: t, count: hits.length, sample: hits.slice(0, 2).map((p) => relative(repoRoot, p)) })
      }
      if (found.length > 0) {
        candidates += 1
        const detail = found.map((f) => f.token + '×' + f.count + '(' + f.sample.join(', ') + ')').join('; ')
        console.log('  [candidate] ' + it.version + '/' + it.item + '：' + detail)
      } else {
        console.log('  [clear]     ' + it.version + '/' + it.item)
      }
    }
  }
  console.log('汇总：' + totalItems + ' 条，候选 ' + candidates + ' 条需复核，其余 clear（命中≠破坏，人工判断）')
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main()
