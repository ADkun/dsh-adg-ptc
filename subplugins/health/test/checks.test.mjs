import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPackageIndex } from '../lib/scan.mjs';
import { evaluate, summarize } from '../lib/checks.mjs';
import { readProfile } from '../lib/profile.mjs';
import { makeDsh, makeProfile, tempRoot, SAMPLE_CONTRACTS } from './fixtures.mjs';

async function setup(options = {}) {
  const root = await tempRoot();
  const { packagesDir } = await makeDsh(root, SAMPLE_CONTRACTS, options);
  const profileDir = await makeProfile(root, {
    deps: options.profileDeps ?? ['adg-alpha', 'adg-beta'],
    bundles: options.profileBundles ?? ['adg-alpha', 'adg-beta'],
    copies: options.profileCopies ?? ['adg-alpha', 'adg-beta'],
  });
  const profile = await readProfile(profileDir);
  const packages = createPackageIndex([packagesDir]);
  return { root, packages, profile };
}

test('全都在：两条契约都 ok', async () => {
  const { packages, profile } = await setup();
  const results = await evaluate({ contracts: SAMPLE_CONTRACTS, packages, profile, runtime: null });
  assert.deepEqual(results.map((item) => item.state), ['ok', 'ok']);
  assert.equal(summarize(results).broken.length, 0);
});

test('平台改掉一个名字：只点名受影响的那个插件，别的不得误报（roadmap 验收三）', async () => {
  const { packages, profile } = await setup({ skip: ['data-chat-turn'] });
  const results = await evaluate({ contracts: SAMPLE_CONTRACTS, packages, profile, runtime: null });
  const broken = results.filter((item) => item.state === 'broken');
  assert.equal(broken.length, 1);
  assert.equal(broken[0].plugin, 'adg-beta');
  assert.match(broken[0].problems[0], /缺 网页锚点 data-chat-turn/);
  assert.equal(results.find((item) => item.plugin === 'adg-alpha').state, 'ok');
});

test('可选依赖缺了不算坏', async () => {
  const { packages, profile } = await setup({ skip: ['data-bt-layout'] });
  const results = await evaluate({ contracts: SAMPLE_CONTRACTS, packages, profile, runtime: null });
  assert.equal(summarize(results).broken.length, 0);
});

test('装了没进 bundles 判坏，并说明差哪一格', async () => {
  const { packages, profile } = await setup({ profileBundles: ['adg-alpha'] });
  const results = await evaluate({ contracts: SAMPLE_CONTRACTS, packages, profile, runtime: null });
  const beta = results.find((item) => item.plugin === 'adg-beta');
  assert.equal(beta.state, 'broken');
  assert.match(beta.problems.join('\n'), /dsh\.profile\.bundles/);
});

test('选中了但 node_modules 里没有副本，也判坏', async () => {
  const { packages, profile } = await setup({ profileCopies: ['adg-alpha'] });
  const results = await evaluate({ contracts: SAMPLE_CONTRACTS, packages, profile, runtime: null });
  const beta = results.find((item) => item.plugin === 'adg-beta');
  assert.equal(beta.state, 'broken');
  assert.match(beta.problems.join('\n'), /node_modules/);
});

test('三样都没有 = 没装（不算坏，也不查契约）', async () => {
  const root = await tempRoot();
  const { packagesDir } = await makeDsh(root, SAMPLE_CONTRACTS);
  const profile = await readProfile(await makeProfile(root, { deps: [], bundles: [], copies: [] }));
  const results = await evaluate({
    contracts: SAMPLE_CONTRACTS,
    packages: createPackageIndex([packagesDir]),
    profile,
    runtime: null,
  });
  assert.deepEqual(results.map((item) => item.state), ['absent', 'absent']);
  assert.equal(summarize(results).broken.length, 0);
});

test('宿主里一直卡在等服务：判坏并带上原因', async () => {
  const { packages, profile } = await setup();
  const results = await evaluate({
    contracts: SAMPLE_CONTRACTS,
    packages,
    profile,
    runtime: { 'adg-alpha': { phase: 'pending', diagnostic: 'pending (waiting for services: tools)' } },
  });
  const alpha = results.find((item) => item.plugin === 'adg-alpha');
  assert.equal(alpha.state, 'broken');
  assert.match(alpha.problems.join('\n'), /卡在等服务（pending \(waiting for services: tools\)）/);
});

test('loading 是过渡态不算坏；failed / unloading 算坏', async () => {
  const { packages, profile } = await setup();
  const loading = await evaluate({
    contracts: SAMPLE_CONTRACTS,
    packages,
    profile,
    runtime: { 'adg-alpha': { phase: 'loading', diagnostic: null } },
  });
  assert.equal(loading.find((item) => item.plugin === 'adg-alpha').state, 'ok');
  const failed = await evaluate({
    contracts: SAMPLE_CONTRACTS,
    packages,
    profile,
    runtime: { 'adg-alpha': { phase: 'failed', diagnostic: 'Error: boom' } },
  });
  const alpha = failed.find((item) => item.plugin === 'adg-alpha');
  assert.equal(alpha.state, 'broken');
  assert.match(alpha.problems.join('\n'), /启动时报错（Error: boom）/);
  const unloading = await evaluate({
    contracts: SAMPLE_CONTRACTS,
    packages,
    profile,
    runtime: { 'adg-alpha': { phase: 'unloading', diagnostic: null } },
  });
  assert.equal(unloading.find((item) => item.plugin === 'adg-alpha').state, 'broken');
});

test('运行期状态查不到（runtime 为 null）时不许据此判坏', async () => {
  const { packages, profile } = await setup();
  const results = await evaluate({ contracts: SAMPLE_CONTRACTS, packages, profile, runtime: null });
  assert.equal(summarize(results).broken.length, 0);
});
