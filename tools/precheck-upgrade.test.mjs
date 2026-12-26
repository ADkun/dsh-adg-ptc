// tools/precheck-upgrade.mjs 的用例：编排与退出码聚合（畸形态：假树缺 35 个被引用包、且无 client bundle）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const script = join(here, 'precheck-upgrade.mjs')

function fakeMinimal() {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pre-'))
  const scope = join(dir, 'node_modules', '@deepseek-ai')
  mkdirSync(join(scope, 'dsh'), { recursive: true })
  writeFileSync(join(scope, 'dsh', 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version: '0.4.0-alpha.1' }))
  return dir
}

test('CLI：硬关不过（假树缺包且无 client bundle）-> exit 1 且给结论', () => {
  const dir = fakeMinimal()
  try {
    const run = spawnSync(process.execPath, [script, '--install', dir], { encoding: 'utf8' })
    assert.equal(run.status, 1)
    assert.ok(run.stdout.indexOf('结论') >= 0)
    assert.ok(run.stdout.indexOf('check-dsh-compat：未通过') >= 0)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('CLI：不给 --from 时第三关标注 skipped', () => {
  const dir = fakeMinimal()
  try {
    const run = spawnSync(process.execPath, [script, '--install', dir], { encoding: 'utf8' })
    assert.ok(run.stdout.indexOf('skipped') >= 0)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
