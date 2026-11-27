import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { apply, name, inject } from '../index.mjs';
import { STORE_NAME } from '../lib/user-settings.mjs';

function withProfile(seconds) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ttm-apply-'));
  if (seconds !== undefined) {
    fs.writeFileSync(
      path.join(d, STORE_NAME),
      JSON.stringify({ runCodeTimeoutSeconds: seconds }),
    );
  }
  const saved = process.env.DSH_PROFILE_DIR;
  process.env.DSH_PROFILE_DIR = d;
  return () => {
    if (saved === undefined) delete process.env.DSH_PROFILE_DIR;
    else process.env.DSH_PROFILE_DIR = saved;
  };
}

function makeCtx(config) {
  const handlers = {};
  let effectRan = false;
  const ctx = {
    get(n) {
      return n === 'ptcRuntime' ? (config === undefined ? undefined : { config }) : undefined;
    },
    on(ev, fn) {
      handlers[ev] = fn;
      return () => {
        delete handlers[ev];
      };
    },
    effect(fn) {
      effectRan = true;
      return fn();
    },
  };
  return { ctx, handlers, effectRan: () => effectRan };
}

test('名字与注入面固定', () => {
  assert.equal(name, 'adg-tool-timeout-mgm');
  assert.deepEqual(inject, ['tools', 'ptcRuntime']);
});

test('apply 时即同步：把设置值写进 config.timeoutMs（并保证 max 足够）', () => {
  const restore = withProfile(600);
  try {
    const config = { timeoutMs: 120000, maxTimeoutMs: 600000 };
    const { ctx, effectRan } = makeCtx(config);
    apply(ctx);
    assert.equal(effectRan(), true);
    assert.equal(config.timeoutMs, 600000);
    // 600s < 原 max 600000ms=600s，max 不变
    assert.equal(config.maxTimeoutMs, 600000);
  } finally {
    restore();
  }
});

test('设置超过运行时初始 max → 一并抬高 maxTimeoutMs', () => {
  const restore = withProfile(3600);
  try {
    const config = { timeoutMs: 120000, maxTimeoutMs: 600000 };
    const { ctx } = makeCtx(config);
    apply(ctx);
    assert.equal(config.timeoutMs, 3600000);
    assert.equal(config.maxTimeoutMs, 3600000);
  } finally {
    restore();
  }
});

test('每次 run_code 出队前再同步：改文件后下一轮生效，且 next() 结果原样返回', async () => {
  const restore = withProfile(300);
  try {
    const config = { timeoutMs: 120000, maxTimeoutMs: 600000 };
    const { ctx, handlers } = makeCtx(config);
    apply(ctx);
    const handler = handlers['tools/execute'];
    assert.equal(typeof handler, 'function');

    // 中途改设置文件 → 下一轮 run_code 生效（免重启）
    fs.writeFileSync(
      path.join(process.env.DSH_PROFILE_DIR, STORE_NAME),
      JSON.stringify({ runCodeTimeoutSeconds: 1200 }),
    );
    const sentinel = { ok: true, marker: 'next-result' };
    const out = await handler({ name: 'run_code' }, async () => sentinel);
    assert.equal(config.timeoutMs, 1200000);
    assert.equal(out, sentinel);
  } finally {
    restore();
  }
});

test('非 run_code 不触碰 config', async () => {
  const restore = withProfile(900);
  try {
    const config = { timeoutMs: 120000, maxTimeoutMs: 600000 };
    const { ctx, handlers } = makeCtx(config);
    apply(ctx);
    // apply 时已同步过一次为 900s；先把基线记下来再调别的工具
    const baseline = config.timeoutMs;
    const out = await handlers['tools/execute']({ name: 'read' }, async () => 'ok');
    assert.equal(config.timeoutMs, baseline);
    assert.equal(out, 'ok');
  } finally {
    restore();
  }
});

test('没有 ptcRuntime（如原生执行器）时不抛错、仍转发 next()', async () => {
  const restore = withProfile(300);
  try {
    const { ctx, handlers } = makeCtx(undefined);
    apply(ctx); // 不应抛错
    const out = await handlers['tools/execute']({ name: 'run_code' }, async () => 'forwarded');
    assert.equal(out, 'forwarded');
  } finally {
    restore();
  }
});

test('执行器异常被吞掉，next() 仍被调用', async () => {
  const restore = withProfile(300);
  try {
    // runtime 提供一个 config，但 get 抛错模拟 host 异常
    const ctx = {
      get() {
        throw new Error('boom');
      },
      on(ev, fn) {
        this._h = fn;
        return () => {};
      },
      effect(fn) {
        return fn();
      },
    };
    apply(ctx);
    const out = await ctx._h({ name: 'run_code' }, async () => 'still-forwarded');
    assert.equal(out, 'still-forwarded');
  } finally {
    restore();
  }
});
