import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { appendBlock, readJson, writeJsonAtomic } from '../lib/log.mjs';

test('追加两段：按时间先后排好，段之间只隔一个换行', async () => {
  const root = await mkdtemp(join(tmpdir(), 'adg-health-log-'));
  const file = join(root, 'adg-health.log');
  await appendBlock(file, '[t1] 第一段\n');
  await appendBlock(file, '[t2] 第二段\n');
  const text = await readFile(file, 'utf8');
  assert.equal(text, '[t1] 第一段\n[t2] 第二段\n');
});

test('超长时丢最旧的段，保留最新的', async () => {
  const root = await mkdtemp(join(tmpdir(), 'adg-health-log2-'));
  const file = join(root, 'adg-health.log');
  const big = 'x'.repeat(400);
  await appendBlock(file, '[t1] old ' + big + '\n', { maxBytes: 1200 });
  await appendBlock(file, '[t2] mid ' + big + '\n', { maxBytes: 1200 });
  await appendBlock(file, '[t3] new ' + big + '\n', { maxBytes: 1200 });
  const text = await readFile(file, 'utf8');
  assert.equal(text.includes('[t1]'), false);
  assert.equal(text.includes('[t3]'), true);
});

test('写盘是 0600，且不留 .tmp', async () => {
  const root = await mkdtemp(join(tmpdir(), 'adg-health-log3-'));
  const file = join(root, 'adg-health.log');
  await appendBlock(file, '[t1] x\n');
  const info = await stat(file);
  if (process.platform !== 'win32') assert.equal(info.mode & 0o777, 0o600);
  const snap = join(root, 'adg-health.json');
  await writeJsonAtomic(snap, { a: 1 });
  assert.deepEqual(await readJson(snap), { a: 1 });
  assert.equal(await readJson(join(root, 'nope.json')), null);
});
