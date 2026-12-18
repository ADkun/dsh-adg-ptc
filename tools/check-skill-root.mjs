#!/usr/bin/env node
// 技能根自检：钉住 `preset/agent.cordis.yml` 里 `skill-filesystem` 那行 `customSkillDirs` 的 `!!js`
// 表达式**在这台机器上真能解析出一个含着 dsh-doc 的目录**，以及拿不到 profileContext 时它会不会软降级。
//
// 为什么单独一个脚本：`tools/check-preset.mjs` 只按行扫文本 —— 它能证明表达式长得对（有
// profileContext.installAnchor、没有 baseUrl、有 catch），但它不 eval、也不碰真实安装，而这条表达式
// 真正的失败面恰好在那里：照抄 standard 的写法（拿 baseUrl 当锚点）时，preset 的 baseUrl 是 profile 根
// `~/.dsh/profiles/<名字>/`，从那里解析 `@deepseek-ai/dsh-agent-preset` 必然 MODULE_NOT_FOUND，
// 表达式一抛错整份 preset 就被判成 broken（`baseUrl` 必抛 MODULE_NOT_FOUND 是 2026-12-18 实测；
// 「抛错即整份 broken」是机制结论）。静态扫拦不住「解析得动吗」，
// 所以这里用一个假的 profileContext 喂真实安装位置，真求值一次。
//
// 用法：
//   node tools/check-skill-root.mjs                  # preset/agent.cordis.yml + PATH 上的 dsh
//   node tools/check-skill-root.mjs <preset.yml>      # 换一份 preset 源文件
//   DSH_ANCHOR=<...>/node_modules/@deepseek-ai/dsh/package.json node tools/check-skill-root.mjs
// 退出码：0 通过 / 1 不通过 / 2 读不到 preset 或找不到 dsh 安装（这两个都不是「表达式错了」）。
// 零依赖：只用 node: 内置模块；不联网、不写文件。
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const errors = []
const fail = (message) => errors.push(message)
const indentOf = (line) => line.length - line.trimStart().length

const target = process.argv[2] ?? fileURLToPath(new URL('../preset/agent.cordis.yml', import.meta.url))

let text
try {
  text = readFileSync(target, 'utf8')
} catch (error) {
  process.stderr.write(`读不到 ${target}：${error.message}`)
  process.exit(2)
}
const lines = text.replace(/\r\n/g, '\n').split('\n')

/** 读一条 `- id:` 行块的原始行（含 `- item` 列表项：行块解析要够到 customSkillDirs 那一项）。 */
function blockLines(id) {
  const start = lines.findIndex((line) => line.trim() === '- id: ' + id)
  if (start < 0) return undefined
  const rowIndent = indentOf(lines[start])
  const block = []
  for (let cursor = start + 1; cursor < lines.length; cursor += 1) {
    const line = lines[cursor]
    if (line.trim() !== '' && indentOf(line) <= rowIndent) break
    block.push({ number: cursor + 1, text: line })
  }
  return block
}

/** YAML 的引号是语法不是值：`!!js "expr"` 交给加载器的是 expr 本身，这里照同一种处理。 */
const unquote = (text) => {
  const first = text[0]
  if ((first === '"' || first === "'") && text.length > 1 && text.endsWith(first)) return text.slice(1, -1)
  return text
}

/** 取 skill-filesystem 的 customSkillDirs 里那一条 `!!js` 表达式（第一条列表项就是唯一一项）。 */
function skillRootExpression() {
  const block = blockLines('skill-filesystem')
  if (block === undefined) return { reason: 'preset 里找不到 skill-filesystem 行' }
  const at = block.findIndex((line) => line.text.trim() === 'customSkillDirs:')
  if (at < 0) return { reason: 'skill-filesystem 行没有 customSkillDirs: —— dsh 自带的 dsh-doc 不在任何默认技能根里' }
  for (let index = at + 1; index < block.length; index += 1) {
    const item = block[index].text.trimStart()
    if (!item.startsWith('- ')) break
    const value = item.slice(2).trim()
    if (!value.startsWith('!!js ')) {
      return { reason: `第 ${block[index].number} 行的 customSkillDirs 项不是 !!js 表达式：${value}` }
    }
    return { expr: unquote(value.slice(5)), line: block[index].number }
  }
  return { reason: 'customSkillDirs: 下面没有列表项' }
}

/** tool-skill 的 excludedSkills（本 preset 靠它在目录里隐去 dsh-upgrade-plugin）。 */
function excludedSkills() {
  const block = blockLines('tool-skill')
  if (block === undefined) return []
  const at = block.findIndex((line) => line.text.trim() === 'excludedSkills:')
  if (at < 0) return []
  const names = []
  for (let index = at + 1; index < block.length; index += 1) {
    const item = block[index].text.trimStart()
    if (!item.startsWith('- ')) break
    names.push(item.slice(2).trim())
  }
  return names
}

/** PATH 上的 dsh 垫片 → npm 全局布局里的 dsh 包；`DSH_ANCHOR` 优先（给没有 PATH 的场合）。 */
function findDshPackageJson() {
  const candidates = []
  if (process.env.DSH_ANCHOR) candidates.push(process.env.DSH_ANCHOR)
  for (const entry of (process.env.PATH ?? '').split(delimiter)) {
    if (entry === '') continue
    const hasShim = ['dsh', 'dsh.cmd', 'dsh.ps1', 'dsh.exe'].some((name) => existsSync(join(entry, name)))
    if (!hasShim) continue
    candidates.push(join(entry, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'))
    candidates.push(join(entry, '..', 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'))
  }
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return undefined
}

const root = skillRootExpression()
if (root.expr === undefined) {
  fail(root.reason)
} else {
  const anchor = findDshPackageJson()
  if (anchor === undefined) {
    process.stderr.write('找不到 dsh 安装：PATH 上没有 dsh 垫片，也没给 DSH_ANCHOR（指向 @deepseek-ai/dsh/package.json）')
    process.exit(2)
  }
  // 直呼 eval 是为了让表达式看得见 with 的作用域（表达式里写的就是 ctx.get(...)），
  // 与 dsh 加载器求值 `!!js` 时的形状一致。
  const evaluate = new Function('ctx', 'code', 'with (ctx) { return eval(code) }')
  const withProfile = { get: (name) => (name === 'profileContext' ? { installAnchor: anchor } : undefined) }
  const withoutProfile = { get: () => undefined }

  let resolved
  try {
    resolved = evaluate(withProfile, root.expr)
  } catch (error) {
    fail(`第 ${root.line} 行：用真实安装位置（${anchor}）解析时表达式抛了 ${error.message} —— 整份 preset 会因此判成 broken`)
  }

  if (resolved !== undefined) {
    if (typeof resolved !== 'string') {
      fail(`第 ${root.line} 行：表达式没有返回字符串（返回了 ${typeof resolved}）—— customSkillDirs 要是目录路径`)
    } else if (!isAbsolute(resolved)) {
      fail(`第 ${root.line} 行：解析出的是相对路径 ${resolved} —— 它会跟着进程的工作目录漂，等于不确定`)
    } else {
      console.log(`技能根（真实解析）：${resolved}`)
      if (!existsSync(resolved)) {
        fail(`${resolved} 不存在：锚点解析到了装配区，但那一层没有 skills/ —— dsh 升级换了目录布局，这条表达式要跟着改`)
      } else {
        const skills = readdirSync(resolved, { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .map((entry) => entry.name)
        console.log(`技能根里的目录：${skills.length === 0 ? '（空）' : skills.join(' / ')}`)
        if (!skills.includes('dsh-doc')) {
          fail(`技能根里没有 dsh-doc：本 preset 只挂它（以及靠 excludedSkills 隐去别的），它不在等于技能目录里一条都没有`)
        } else {
          const manifest = join(resolved, 'dsh-doc', 'SKILL.md')
          if (!existsSync(manifest)) {
            fail(`${manifest} 不存在：技能目录在、SKILL.md 不在，skill 工具按名加载会落空`)
          } else {
            const declared = readFileSync(manifest, 'utf8')
              .split('\n')
              .slice(0, 20)
              .map((line) => line.trim())
              .find((line) => line.startsWith('name:'))
            const name = declared === undefined ? undefined : declared.slice('name:'.length).trim()
            if (name !== 'dsh-doc') {
              fail(`${manifest} 的 frontmatter name 是 ${name ?? '（缺失）'}：技能名与目录名不一致时，skill 工具按名加载会落空`)
            }
          }
        }
        const excluded = excludedSkills()
        for (const name of skills) {
          if (name === 'dsh-doc') continue
          if (excluded.includes(name)) continue
          fail(`技能根里的 ${name} 没有被 tool-skill 的 excludedSkills 排除：dsh 升级新增的技能会悄悄进目录 —— 要么排除它，要么把它写进 preset/design.md 的技能面口径`)
        }
      }
    }
  }

  // 软降级：拿不到 profileContext（被别处单独挂载、或将来加载顺序变了）时不许抛错，
  // 也不许指回一个真实存在的目录 —— 那会让技能目录混进不该有的东西。
  let fallback
  try {
    fallback = evaluate(withoutProfile, root.expr)
  } catch (error) {
    fail(`第 ${root.line} 行：拿不到 profileContext 时表达式抛了 ${error.message} —— 一处解析失败会把整份 preset 判成 broken，这里必须软降级`)
  }
  if (fallback !== undefined) {
    if (typeof fallback !== 'string') {
      fail(`第 ${root.line} 行：兜底分支没有返回字符串（返回了 ${typeof fallback}）`)
    } else if (existsSync(fallback)) {
      fail(`第 ${root.line} 行：兜底落点 ${fallback} 真的存在 —— 软降级的落点必须是绝不会被创建的路径，否则会把别处的技能扫进目录`)
    } else {
      console.log(`软降级落点（不存在，符合预期）：${fallback}`)
    }
  }
}

for (const message of errors) console.log(`ERROR ${message}`)
if (errors.length > 0) {
  console.log(`不通过：${errors.length} 个错误`)
  process.exit(1)
}
console.log('通过：技能根能解析出 dsh-doc、兜底分支不抛错、目录里没有漏排的技能')
