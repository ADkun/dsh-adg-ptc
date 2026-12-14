// 命令行那半边的壳：--help 退 0，找不到目标时退 2 并说清楚。

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, '..', '..', '..', 'tools', 'check-plugins-health.mjs');

function run(args, env = {}) {
  try {
    const out = execFileSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
    return { code: 0, out };
  } catch (error) {
    return { code: error.status, out: String(error.stdout ?? '') + String(error.stderr ?? '') };
  }
}

test('--help：退 0，打出用法', () => {
  const out = run(['--help']);
  assert.equal(out.code, 0);
  assert.match(out.out, /--dsh-package/);
});

test('认不得的参数：退 2', () => {
  const out = run(['--bogus']);
  assert.equal(out.code, 2);
  assert.match(out.out, /认不得的参数/);
});

test('0 个 profile：退 2（什么都不查就不该报绿）', async () => {
  const home = await mkdtemp(join(tmpdir(), 'adg-health-cli-'));
  const out = run(['--no-log'], { DSH_HOME: home, DSH_PROFILE_DIR: '' });
  assert.equal(out.code, 2);
  assert.match(out.out, /一个 profile 都没找到/);
});

test('--profile 指了不存在的 profile：退 2', () => {
  const out = run(['--profile', 'no-such-profile', '--no-log']);
  assert.equal(out.code, 2);
  assert.match(out.out, /不存在/);
});
