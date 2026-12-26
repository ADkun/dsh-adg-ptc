// tools/check-dsh-upgrade-guide.mjs 的用例：parseReadme / selectSections / extractTokens + CLI 选对目录。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { parseReadme, selectSections, extractTokens } from './check-dsh-upgrade-guide.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const script = join(here, 'check-dsh-upgrade-guide.mjs')
const NL = String.fromCharCode(10)

const README = [
  '# Upgrade guides',
  '',
  '## v0.4.0-alpha.2',
  '',
  '| Item | Summary | English |',
  '| --- | --- | --- |',
  '| A | a | [v0.4.0-alpha.2/agent-loop-create/guide.md](v0.4.0-alpha.2/agent-loop-create/guide.md) |',
  '',
  '## v0.4.0-alpha.1',
  '',
  '| Item | Summary | English |',
  '| --- | --- | --- |',
  '| B | b | [v0.4.0-alpha.1/agent-carrier/guide.md](v0.4.0-alpha.1/agent-carrier/guide.md) |',
  '',
  '## v0.3.0-rc.4',
  '',
  '| Item | Summary | English |',
  '| --- | --- | --- |',
  '| C | c | [v0.3.0-rc.4/agent-factory-start/guide.md](v0.3.0-rc.4/agent-factory-start/guide.md) |',
  '',
].join(NL)

test('parseReadme：按 ## v<T> 分段并抽出 item', () => {
  const sections = parseReadme(README)
  assert.deepEqual(sections.map((s) => s.version), ['v0.4.0-alpha.2', 'v0.4.0-alpha.1', 'v0.3.0-rc.4'])
  assert.equal(sections[1].items[0].item, 'agent-carrier')
})

test('selectSections：from=0.4.0-alpha.1 -> 选 v0.4.0-alpha.1 与领先的 v0.4.0-alpha.2（不含 v0.3.0-rc.4）', () => {
  const sections = parseReadme(README)
  const sel = selectSections(sections, '0.4.0-alpha.1', '0.4.0-alpha.2')
  assert.equal(sel.error, undefined)
  assert.deepEqual(sel.chosen.map((s) => s.version), ['v0.4.0-alpha.2', 'v0.4.0-alpha.1'])
})

test('extractTokens：留标识符样 code span，丢纯数字/普通小写词，剥尾 ()', () => {
  const toks = extractTokens('改 ' + String.fromCharCode(96) + 'ctx.agents.create()' + String.fromCharCode(96) + ' 与 ' + String.fromCharCode(96) + 'executionMode' + String.fromCharCode(96) + '、' + String.fromCharCode(96) + '0.8' + String.fromCharCode(96) + '、' + String.fromCharCode(96) + 'config' + String.fromCharCode(96) + '、' + String.fromCharCode(96) + '@deepseek-ai/dsh-ptc-runtime-node' + String.fromCharCode(96))
  assert.ok(toks.includes('ctx.agents.create'))
  assert.ok(toks.includes('executionMode'))
  assert.ok(toks.includes('@deepseek-ai/dsh-ptc-runtime-node'))
  assert.ok(!toks.includes('0.8'))
  assert.ok(!toks.includes('config'))
})

function fakeTree() {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ug-'))
  const dsh = join(dir, 'node_modules', '@deepseek-ai', 'dsh')
  mkdirSync(join(dsh, 'docs', 'upgrade-guide'), { recursive: true })
  writeFileSync(join(dsh, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version: '0.4.0-alpha.2' }))
  writeFileSync(join(dsh, 'docs', 'upgrade-guide', 'README.md'), README)
  for (const rel of ['v0.4.0-alpha.2/agent-loop-create/guide.md', 'v0.4.0-alpha.1/agent-carrier/guide.md', 'v0.3.0-rc.4/agent-factory-start/guide.md']) {
    const p = join(dsh, 'docs', 'upgrade-guide', rel)
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, 'nothing here')
  }
  return dir
}

test('CLI：选对目录（含 v0.4.0-alpha.2 与 v0.4.0-alpha.1，不含 v0.3.0-rc.4），exit 0', () => {
  const dir = fakeTree()
  try {
    const run = spawnSync(process.execPath, [script, '--install', dir, '--from', '0.4.0-alpha.1'], { encoding: 'utf8' })
    assert.equal(run.status, 0)
    assert.ok(run.stdout.indexOf('  - v0.4.0-alpha.1') >= 0)
    assert.ok(run.stdout.indexOf('  - v0.4.0-alpha.2') >= 0)
    assert.ok(run.stdout.indexOf('  - v0.3.0-rc.4') < 0)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
