// tools/check-dsh-dom.mjs 的用例：camelOf / contractPresent 纯函数 + CLI（假安装树：全在=0、缺一=1）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { CONTRACTS, camelOf, contractPresent } from './check-dsh-dom.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const script = join(here, 'check-dsh-dom.mjs')

test('camelOf：data-x-y -> xY', () => {
  assert.equal(camelOf('data-chat-anchor-key'), 'chatAnchorKey')
  assert.equal(camelOf('data-composer-seat'), 'composerSeat')
})

test('contractPresent：kebab 或 camel 任一命中即存在', () => {
  assert.equal(contractPresent('data-turn-tail', ['xx turnTail yy']), true)
  assert.equal(contractPresent('data-turn-tail', ['data-turn-tail']), true)
  assert.equal(contractPresent('data-turn-tail', ['nothing here']), false)
})

function fakeTree(clientText) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-dom-'))
  const scope = join(dir, 'node_modules', '@deepseek-ai')
  mkdirSync(join(scope, 'dsh'), { recursive: true })
  writeFileSync(join(scope, 'dsh', 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version: '0.4.0-alpha.2' }))
  mkdirSync(join(scope, 'dsh-client-ui-chat', 'lib'), { recursive: true })
  writeFileSync(join(scope, 'dsh-client-ui-chat', 'lib', 'client.js'), clientText)
  return dir
}

test('CLI：全部契约都在 -> exit 0', () => {
  const text = CONTRACTS.map((c) => c.token).join(' ')
  const dir = fakeTree(text)
  try {
    const run = spawnSync(process.execPath, [script, '--install', dir], { encoding: 'utf8' })
    assert.equal(run.status, 0)
    assert.match(run.stdout, /通过/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('CLI：缺一个契约 -> exit 1 并点名', () => {
  const text = CONTRACTS.slice(1).map((c) => c.token).join(' ')
  const dir = fakeTree(text)
  try {
    const run = spawnSync(process.execPath, [script, '--install', dir], { encoding: 'utf8' })
    assert.equal(run.status, 1)
    assert.ok(run.stdout.indexOf(CONTRACTS[0].token) >= 0)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
