// tools/check-dsh-home.mjs 的用例：正例不报、负例（历史那条 node 双引号写法）报并点名、.agents 不扫、读不到根退 2。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = join(dirname(fileURLToPath(import.meta.url)), 'check-dsh-home.mjs');
const Q = String.fromCharCode(34); // 双引号，避免本文件出现连续坏前缀
const BAD = Q + '${DSH_HOME:-~/.dsh}';
const GOOD = '${DSH_HOME:-$HOME/.dsh}';
const run = (root) => spawnSync(process.execPath, [script, '--root', root], { encoding: 'utf8' });

test('正例：散文写法与正确 $HOME 写法都不报（exit 0）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-home-ok-'));
  try {
    writeFileSync(join(dir, 'a.md'), 'prose: 落点 ' + '${DSH_HOME:-~/.dsh}' + '/skills/ 可读不执行');
    writeFileSync(join(dir, 'b.md'), 'run: node ' + Q + GOOD + '/x.mjs' + Q);
    const r = run(dir);
    assert.equal(r.status, 0, r.stderr);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('负例：历史那条 node 双引号写法被点名（exit 1，报 bad.md:1）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-home-bad-'));
  try {
    writeFileSync(join(dir, 'bad.md'), 'node ' + BAD + '/skills/agent-sediment/scripts/sediment.mjs' + Q);
    const r = run(dir);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /ERROR bad\.md:1/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('.agents 下的历史记录不扫（引号里的旧写法是证据，不是要执行的命令）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-home-ag-'));
  try {
    mkdirSync(join(dir, '.agents'));
    writeFileSync(join(dir, '.agents', 'rec.md'), '旧写法 ' + BAD + '/x 是证据');
    writeFileSync(join(dir, 'ok.md'), 'ok ' + GOOD);
    assert.equal(run(dir).status, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('读不到扫描根退 2（不是「通过」，是没找到目录）', () => {
  const r = run(join(tmpdir(), 'no-such-dsh-home-root-xyz'));
  assert.equal(r.status, 2);
});