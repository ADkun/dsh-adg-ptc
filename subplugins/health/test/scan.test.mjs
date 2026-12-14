import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createPackageIndex, missingText } from '../lib/scan.mjs';

async function fakePackages() {
  const root = await mkdtemp(join(tmpdir(), 'adg-health-scan-'));
  const base = join(root, '@deepseek-ai');
  const pkg = join(base, 'dsh-tools');
  await mkdir(join(pkg, 'lib'), { recursive: true });
  await writeFile(join(pkg, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-tools' }));
  await writeFile(join(pkg, 'lib', 'index.js'), [
    'class Tools { constructor(ctx) { super(ctx, "tools") } }',
    'const event = "tools/execute";',
    'const slot = "settings.section";',
    'const marker = data-chat-turn;',
    'const text = "File sandbox enforcement is partial on this host.";',
    'const method = restrictableNames;',
  ].join('\n'));
  return { root, base };
}

test('四种形状各自认得出：服务名 / 带引号的注册表名 / 裸锚点 / 逐字原文', async () => {
  const { base } = await fakePackages();
  const index = createPackageIndex([base]);
  assert.equal((await index.find({ kind: 'service', name: 'tools', pkg: 'dsh-tools' })).ok, true);
  assert.equal((await index.find({ kind: 'event', name: 'tools/execute', pkg: 'dsh-tools' })).ok, true);
  assert.equal((await index.find({ kind: 'slot', name: 'settings.section', pkg: 'dsh-tools' })).ok, true);
  assert.equal((await index.find({ kind: 'dom', name: 'data-chat-turn', pkg: 'dsh-tools' })).ok, true);
  assert.equal((await index.find({ kind: 'api', name: 'restrictableNames', pkg: 'dsh-tools' })).ok, true);
  assert.equal(
    (await index.find({ kind: 'text', name: 'File sandbox enforcement is partial on this host.', pkg: 'dsh-tools' })).ok,
    true,
  );
});

test('找不到就是找不到：名字没了 / 包没了要分得开', async () => {
  const { base } = await fakePackages();
  const index = createPackageIndex([base]);
  const gone = await index.find({ kind: 'service', name: 'tools2', pkg: 'dsh-tools' });
  assert.equal(gone.ok, false);
  assert.equal(gone.pkgMissing, undefined);
  assert.match(missingText({ kind: 'service', name: 'tools2', pkg: 'dsh-tools' }, gone), /宿主服务 tools2 —— 在 dsh-tools 里没找到/);
  const noPkg = await index.find({ kind: 'dom', name: 'data-x', pkg: 'dsh-nope' });
  assert.equal(noPkg.ok, false);
  assert.equal(noPkg.pkgMissing, true);
  assert.match(missingText({ kind: 'dom', name: 'data-x', pkg: 'dsh-nope' }, noPkg), /包 dsh-nope 不在装了/);
});

test('整词匹配：admitted 不算 admit、data-x-y 不算 data-x；README 里的同名字不算契约还在', async () => {
  const root = await mkdtemp(join(tmpdir(), 'adg-health-scan3-'));
  const base = join(root, '@deepseek-ai');
  const pkg = join(base, 'dsh-conn');
  await mkdir(pkg, { recursive: true });
  await writeFile(join(pkg, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-conn' }));
  await writeFile(join(pkg, 'index.js'), 'const note = "the carrier admitted the request";\nconst el = "data-chat-turn-footer";\n');
  await writeFile(join(pkg, 'README.md'), 'admit data-chat-turn\n');
  const index = createPackageIndex([base]);
  assert.equal((await index.find({ kind: 'api', name: 'admit', pkg: 'dsh-conn' })).ok, false);
  assert.equal((await index.find({ kind: 'dom', name: 'data-chat-turn', pkg: 'dsh-conn' })).ok, false);
});

test('服务名按声明形状认：光出现同一个词不算（"agents" 满地都是）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'adg-health-scan2-'));
  const base = join(root, '@deepseek-ai');
  const pkg = join(base, 'dsh-agent');
  await mkdir(pkg, { recursive: true });
  await writeFile(join(pkg, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-agent' }));
  await writeFile(join(pkg, 'index.js'), 'const agents = new Map(); // 只是变量名，不是服务声明\n');
  const index = createPackageIndex([base]);
  assert.equal((await index.find({ kind: 'service', name: 'agents', pkg: 'dsh-agent' })).ok, false);
});
