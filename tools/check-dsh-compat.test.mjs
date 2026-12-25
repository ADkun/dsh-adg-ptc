// tools/check-dsh-compat.mjs 的用例：范围求值器 + 两处 CLI 判据（版本不被接受不通过、读不到安装树退 2）。
// 零依赖，只用 node: 内置模块；不碰真实安装（全部走 mkdtemp 的假安装树）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { satisfiesRange, parseVersion, compareVersions } from './check-dsh-compat.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const script = join(here, 'check-dsh-compat.mjs')

test('parseVersion / compareVersions：预发布按 semver 次序', () => {
  assert.deepEqual(parseVersion('0.4.0-alpha.1'), { major: 0, minor: 4, patch: 0, pre: ['alpha', '1'] })
  assert.equal(parseVersion('not-a-version'), undefined)
  assert.ok(compareVersions(parseVersion('0.4.0-alpha.1'), parseVersion('0.4.0-alpha.2')) < 0)
  assert.ok(compareVersions(parseVersion('0.4.0-rc.1'), parseVersion('0.4.0')) < 0)
  assert.ok(compareVersions(parseVersion('0.4.0'), parseVersion('0.3.0-rc.4')) > 0)
})

test('satisfiesRange：本仓库那条范围同时接住 0.3.0-rc.4 与 0.4.0-alpha.1，挡住 0.5.0', () => {
  const range = '^0.3.0-rc.4 || ^0.4.0-alpha.1'
  assert.equal(satisfiesRange('0.3.0-rc.4', range), true)
  assert.equal(satisfiesRange('0.3.0-rc.5', range), true)
  assert.equal(satisfiesRange('0.4.0-alpha.1', range), true)
  assert.equal(satisfiesRange('0.4.0', range), true)
  assert.equal(satisfiesRange('0.5.0', range), false)
  assert.equal(satisfiesRange('0.2.3', range), false)
})

test('satisfiesRange：单条 caret 只认自己那条线；比较器写法也认；认不出的形状返回 undefined（fail-closed）', () => {
  assert.equal(satisfiesRange('0.4.0-alpha.1', '^0.4.0-alpha.1'), true)
  assert.equal(satisfiesRange('0.3.0-rc.4', '^0.4.0-alpha.1'), false)
  assert.equal(satisfiesRange('0.4.0-rc.1', '>=0.4.0-alpha.1 <0.5.0'), true)
  assert.equal(satisfiesRange('0.4.0', 'latest'), undefined)
  assert.equal(satisfiesRange('whatever', '^0.4.0-alpha.1'), undefined)
})

/** 造一棵只有 dsh 的假安装树（别的包都不在）—— 用来测「版本不被接受」与「包缺失」两条判据。 */
function fakeInstall(version) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-compat-'))
  mkdirSync(join(dir, 'node_modules', '@deepseek-ai', 'dsh'), { recursive: true })
  writeFileSync(join(dir, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version }))
  return dir
}

test('CLI：安装树的版本不在 engines.dsh 里就不通过（exit 1，点名范围与版本）', () => {
  const dir = fakeInstall('0.9.0')
  try {
    const run = spawnSync(process.execPath, [script, '--install', dir], { encoding: 'utf8' })
    assert.equal(run.status, 1)
    assert.match(run.stdout, /不接受这棵安装树的版本 0\.9\.0/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('CLI：跑在仓库自身上时，被引用的包缺一个就点名引用方（exit 1）', () => {
  const dir = fakeInstall('0.4.0-alpha.1')
  try {
    const run = spawnSync(process.execPath, [script, '--install', dir], { encoding: 'utf8' })
    assert.equal(run.status, 1)
    assert.match(run.stdout, /@deepseek-ai\/dsh-tool-registry-ptc 在这棵安装树里不存在/)
    assert.match(run.stdout, /引用方：preset\/agent\.cordis\.yml/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('CLI：路径不对退 2（不是「不兼容」，是没找到安装树）', () => {
  const run = spawnSync(process.execPath, [script, '--install', join(tmpdir(), 'no-such-dsh-install-dir')], { encoding: 'utf8' })
  assert.equal(run.status, 2)
})

test('仓库自己的 20 份清单声明了同一条 engines.dsh', async () => {
  const { readFileSync, readdirSync } = await import('node:fs')
  const root = resolve(here, '..')
  const files = readdirSync(join(root, 'subplugins'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(root, 'subplugins', entry.name, 'package.json'))
  files.push(join(root, 'preset', 'bundle.package.json'))
  const ranges = new Set(files.map((file) => JSON.parse(readFileSync(file, 'utf8')).engines?.dsh))
  assert.equal(files.length, 20)
  assert.equal(ranges.size, 1)
  assert.match([...ranges][0], /^\^0\.3\.0-rc\.4 \|\| \^0\.4\.0-alpha\.1$/)
})