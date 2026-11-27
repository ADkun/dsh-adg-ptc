import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  USER_DEFAULTS,
  DEFAULT_TIMEOUT_SECONDS,
  MIN_TIMEOUT_SECONDS,
  MAX_TIMEOUT_SECONDS,
  STORE_NAME,
  settingsFile,
  readUserSettings,
} from '../lib/user-settings.mjs';

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ttm-'));
}

test('默认值：runCodeTimeoutSeconds=300，界为 1..3600', () => {
  assert.equal(DEFAULT_TIMEOUT_SECONDS, 300);
  assert.equal(MIN_TIMEOUT_SECONDS, 1);
  assert.equal(MAX_TIMEOUT_SECONDS, 3600);
  assert.deepEqual({ ...USER_DEFAULTS }, { runCodeTimeoutSeconds: 300 });
});

test('settingsFile 优先 DSH_PROFILE_DIR，其次 DSH_HOME，否则 ~/.dsh', () => {
  const saved = { p: process.env.DSH_PROFILE_DIR, h: process.env.DSH_HOME };
  try {
    process.env.DSH_PROFILE_DIR = 'P';
    process.env.DSH_HOME = 'H';
    assert.equal(settingsFile(), path.join('P', STORE_NAME));
    delete process.env.DSH_PROFILE_DIR;
    assert.equal(settingsFile(), path.join('H', STORE_NAME));
    delete process.env.DSH_HOME;
    assert.equal(
      settingsFile(),
      path.join(os.homedir(), '.dsh', STORE_NAME),
    );
  } finally {
    if (saved.p === undefined) delete process.env.DSH_PROFILE_DIR;
    else process.env.DSH_PROFILE_DIR = saved.p;
    if (saved.h === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = saved.h;
  }
});

test('文件不存在 → 全默认', () => {
  const f = path.join(tmpDir(), 'nope.json');
  assert.deepEqual(readUserSettings(f), { runCodeTimeoutSeconds: 300 });
});

test('读到合法整数 → 采用', () => {
  const d = tmpDir();
  const f = path.join(d, STORE_NAME);
  fs.writeFileSync(f, JSON.stringify({ runCodeTimeoutSeconds: 900 }));
  assert.deepEqual(readUserSettings(f), { runCodeTimeoutSeconds: 900 });
});

test('读到数字串 → 采用', () => {
  const d = tmpDir();
  const f = path.join(d, STORE_NAME);
  fs.writeFileSync(f, JSON.stringify({ runCodeTimeoutSeconds: '120' }));
  assert.deepEqual(readUserSettings(f), { runCodeTimeoutSeconds: 120 });
});

test('超范围 / 非整数 / 缺键 → 回落默认', () => {
  const d = tmpDir();
  const f = path.join(d, STORE_NAME);
  for (const bad of [0, 3601, 12.5, 'x', null, true]) {
    fs.writeFileSync(f, JSON.stringify({ runCodeTimeoutSeconds: bad }));
    assert.deepEqual(readUserSettings(f), { runCodeTimeoutSeconds: 300 }, String(bad));
  }
  fs.writeFileSync(f, JSON.stringify({ other: 1 }));
  assert.deepEqual(readUserSettings(f), { runCodeTimeoutSeconds: 300 });
});

test('坏 JSON / 非对象 / 数组 → 全默认', () => {
  const d = tmpDir();
  const f = path.join(d, STORE_NAME);
  fs.writeFileSync(f, '{ not json');
  assert.deepEqual(readUserSettings(f), { runCodeTimeoutSeconds: 300 });
  fs.writeFileSync(f, 'null');
  assert.deepEqual(readUserSettings(f), { runCodeTimeoutSeconds: 300 });
  fs.writeFileSync(f, '[]');
  assert.deepEqual(readUserSettings(f), { runCodeTimeoutSeconds: 300 });
});
