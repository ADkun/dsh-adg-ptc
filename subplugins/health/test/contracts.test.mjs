import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { KINDS, loadContracts, normalize } from '../lib/contracts.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_SUBPLUGINS = join(HERE, '..', '..');

test('仓里每个子插件都有一份形状正确的 health.mjs', async () => {
  const contracts = await loadContracts(REPO_SUBPLUGINS);
  assert.ok(contracts.length >= 14, '至少 14 份（13 个子插件 + adg-health 自己），实际 ' + contracts.length);
  const ids = new Set();
  for (const contract of contracts) {
    assert.match(contract.plugin, /^adg-[a-z0-9-]+$/, contract.file);
    assert.equal(ids.has(contract.plugin), false, '插件名重复：' + contract.plugin);
    ids.add(contract.plugin);
    assert.ok(contract.feature.trim() !== '', contract.plugin + ' 的 feature 不能为空');
    assert.ok(['host', 'client', 'both'].includes(contract.half), contract.plugin + ' 的 half 不合法');
    assert.ok(contract.needs.length > 0, contract.plugin + ' 必须至少声明一条 need');
    for (const need of contract.needs) {
      assert.ok(KINDS.includes(need.kind), contract.plugin + ' 的 kind 不合法：' + need.kind);
      assert.ok(need.name !== '', contract.plugin + ' 的 name 不能为空');
      assert.ok(need.pkg !== '', contract.plugin + ' 的 pkg 不能为空');
    }
  }
  assert.ok(ids.has('adg-health'), '体检器自己也要在名单里');
});

test('13 份 health.mjs 都进了各自 package.json 的 files（不然装进 profile 就丢）', async () => {
  const entries = (await readdir(REPO_SUBPLUGINS, { withFileTypes: true })).filter((entry) => entry.isDirectory());
  let checked = 0;
  for (const entry of entries) {
    const dir = join(REPO_SUBPLUGINS, entry.name);
    let pkg;
    try {
      pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
    } catch {
      continue;
    }
    const files = Array.isArray(pkg.files) ? pkg.files : [];
    const hasContract = await readFile(join(dir, 'health.mjs'), 'utf8').then(() => true, () => false);
    if (!hasContract) continue;
    checked += 1;
    assert.ok(files.includes('health.mjs'), pkg.name + ' 的 package.json files 里没有 health.mjs');
  }
  assert.ok(checked >= 14, '至少 14 个包带清单（13 个子插件 + adg-health），实际 ' + checked);
});

test('清单写错就当场报错，不许静默变成"没有这条检查"', async () => {
  const root = await mkdtemp(join(tmpdir(), 'adg-health-bad-'));
  const dir = join(root, 'adg-bad');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'health.mjs'), 'export const health = { plugin: "not-adg", feature: "x", half: "host", needs: [] };\n');
  await assert.rejects(() => loadContracts(root), /plugin 必须是 adg-/);
});

test('normalize 覆盖几种明显的形状错误', () => {
  assert.throws(() => normalize(null, 'f'), /没有 export const health/);
  assert.throws(() => normalize({ plugin: 'adg-x', feature: '', half: 'host', needs: [{ kind: 'dom', name: 'a', pkg: 'b' }] }, 'f'), /feature/);
  assert.throws(() => normalize({ plugin: 'adg-x', feature: 'x', half: 'web', needs: [{ kind: 'dom', name: 'a', pkg: 'b' }] }, 'f'), /half/);
  assert.throws(() => normalize({ plugin: 'adg-x', feature: 'x', half: 'host', needs: [{ kind: 'nope', name: 'a', pkg: 'b' }] }, 'f'), /kind/);
  assert.throws(() => normalize({ plugin: 'adg-x', feature: 'x', half: 'host', needs: [{ kind: 'dom', name: '', pkg: 'b' }] }, 'f'), /name/);
  assert.throws(() => normalize({ plugin: 'adg-x', feature: 'x', half: 'host', needs: [] }, 'f'), /needs/);
  const ok = normalize({ plugin: 'adg-x', feature: ' x ', half: 'both', needs: [{ kind: 'dom', name: 'a', pkg: 'b' }] }, 'f');
  assert.equal(ok.feature, 'x');
  assert.equal(ok.needs[0].optional, false);
});
