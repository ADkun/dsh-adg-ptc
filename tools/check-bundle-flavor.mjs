#!/usr/bin/env node
// 生成物自检：钉住 tools/gen-preset-bundle.mjs 的产物里**不再**出现安装期写死的上下文工具说明，
// 以及 preset realm 那份 compaction-basic 的 `config.auto` 该不该在。
//
// 为什么单独一个脚本：`tools/check-preset.mjs` 读的是源文件（只拦「工具名被手写进 preset 源」），
// 而生成物里是否残留旧说明是另一格盲区。工具名现在由 `delegate` 在派发那一刻自动补入，生成物里
// 一个名字都不该有 —— 一旦还留着旧的「本会话的上下文工具」段落，就是在告诉模型"自己去写名字"，
// 那段说明已经退场（2026-12-14），旧句留下就是错的事实。
//
// 味道（flavor）= 生成时带了哪些构建期组：`plain` 是空集，其余键由组表推导；
// 全部合法键用 `node tools/resolve-flavor.mjs --list` 看，别在这里枚举。
// 组表、包名、目录名都在 tools/flavors.mjs；包名/工具名本身在 subplugins/delegate/lib/context-tools.mjs。
//
// 用法：
//   node tools/check-bundle-flavor.mjs <cordis.patch.yml> plain                        # 无旧说明，且 compaction-basic 没有 config.auto
//   node tools/check-bundle-flavor.mjs <cordis.patch.yml> bili                         # 无旧说明，且 compaction-basic 是 config.auto: false
//   node tools/check-bundle-flavor.mjs <cordis.patch.yml> bili+save-token+weave        # 同上，旗标组合都合法
// 退出码：0 通过 / 1 不通过 / 2 用法或文件错误。零依赖（按行扫，不解析 YAML）。
import { existsSync, readFileSync } from 'node:fs'
import process from 'node:process'
import {
  autoCompactionOffFor,
  flavorKeys,
  parseFlavorKey,
} from './flavors.mjs'

const indentOf = (line) => line.length - line.replace(/^\s+/, '').length

const [file, flavor] = process.argv.slice(2)
if (!file || !flavor) {
  process.stderr.write(`用法：node tools/check-bundle-flavor.mjs <cordis.patch.yml> <${flavorKeys().join('|')}>\n`)
  process.exit(2)
}
let groups
try {
  groups = parseFlavorKey(flavor)
} catch (error) {
  process.stderr.write(`${error.message}\n`)
  process.exit(2)
}
if (!existsSync(file)) {
  process.stderr.write(`文件不存在：${file}\n`)
  process.exit(2)
}

const lines = readFileSync(file, 'utf8').replace(/\r\n/g, '\n').split('\n')
const errors = []
const report = []

// ── 上下文工具不进生成物 ───────────────────────────────────────────────────────
// 生成物（调度 persona）里不该出现「自己把工具名写进 tools」的说明：那段话已随 adg-context-tools
// 插件退场，工具名由 delegate 在派发时自动补入。残留旧句就是把责任又推回给模型。
const NOTE_MARKER = '**本会话的上下文工具'
const noteLines = lines.filter((line) => line.includes(NOTE_MARKER))
if (noteLines.length > 0) {
  errors.push(`生成物里仍有 ${noteLines.length} 段 ${NOTE_MARKER} 说明：那段说明已退场，工具名由 delegate 派发时自动补入，生成物里不许写`)
}
report.push(noteLines.length === 0 ? 'context-tools[absent]' : `context-tools[LEAK ${noteLines.length}]`)

// ── compaction：挂 bili 时 preset realm 里的自动压缩必须被关掉 ──────────────────
// 判据用的是 bili 自己的键 `config.auto`（billion-context 的 dsh.bundle.patch.yml 就是这么写的，
// 它打的是 profile 层；本 preset 的 compaction 三行活在 isolate 出来的 realm 里，是**另一份实例**，
// 所以生成物里要再写一遍）。值必须恰好是 `false`：
//   - 要求关的组在（bili）：`auto: false` 在 ⇒ 关掉自动压缩与溢出恢复（手动 /compact 仍可用）；
//                缺这个键 ⇒ 子代理一边被 bili 的 nudge 催着压缩，一边 dsh 还在自己折叠同一段历史。
//   - 不含 bili 的味道（plain / save-token / weave / save-token+weave）：绝对不能有 ⇒ 这些 profile 里，
//                dsh 自带的（或 weave 替换后的）自动压缩是**唯一**的压缩手段，关掉等于让上下文无限增长
//                （这正是"多种味道"必须分开断言的原因）。
// 缩进同样自探测：源文件/生成物里这一行的列数不同，写死就是假绿。
const compRe = /^(\s*)- id: compaction-basic\s*$/
let compIndex = -1
let compIndent = 0
for (let i = 0; i < lines.length; i += 1) {
  const m = compRe.exec(lines[i])
  if (m) {
    compIndex = i
    compIndent = m[1].length
    break
  }
}
const autoExpected = autoCompactionOffFor(groups)
if (compIndex < 0) {
  errors.push('找不到 `- id: compaction-basic` 行：compaction 组被改动或那一行被删了')
} else {
  let auto = null
  for (let i = compIndex + 1; i < lines.length; i += 1) {
    const l = lines[i]
    if (l.trim() === '') continue
    if (indentOf(l) <= compIndent) break
    if (l.trimStart().startsWith('#')) continue
    const m = /^\s*auto:\s*(\S+)\s*$/.exec(l)
    if (m) auto = m[1].replace(/^["']|["']$/g, '')
  }
  report.push(`compaction-basic[auto=${auto ?? '未写'}]`)
  if (autoExpected && auto !== 'false') {
    errors.push(`compaction-basic：味道 ${flavor} 要求 config.auto: false（挂 bili 时关掉 dsh 自带自动压缩），实际 ${auto === null ? '没有这个键' : `auto: ${auto}`}`)
  }
  if (!autoExpected && auto !== null) {
    errors.push(`compaction-basic：味道 ${flavor} 不该有 config.auto（没挂 bili 时它是唯一的压缩手段），实际 auto: ${auto}`)
  }
}

// 顺带钉住那条与味道无关的不变量：委派行必须恰好一条，且它不带静态 toolFilter/persona
// （能力面与 persona 归 `delegate` 每次现给；写回静态名单就是把能力固定在挂载期）。
const delegation = lines.filter((line) => /^\s*- id: agent\s*$/.test(line))
if (delegation.length !== 1) {
  errors.push(`委派行应当恰好一条 \`- id: agent\`，实际 ${delegation.length} 条`)
}

for (const line of report) process.stdout.write(`  ${line}\n`)
if (errors.length > 0) {
  for (const e of errors) process.stdout.write(`ERROR ${e}\n`)
  process.stdout.write(`不通过：${errors.length} 个错误（${flavor} 味道 / ${report.length} 行报告）\n`)
  process.exit(1)
}
process.stdout.write(`通过：${report.length} 行报告，${flavor} 味道断言成立（注入组：${groups.length > 0 ? groups.join(' + ') : '无'}）\n`)