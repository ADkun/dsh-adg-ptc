// 宿主半边：HTTP 同源栅栏、快捷键载荷，以及 pre-step 注入接线。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { apply, authorityOf, rejectionFor, shortcutPayload } from '../index.mjs';
import { FORM_FOLLOW, FORM_FULL, FORM_STOP, SOURCE_KIND, unwrapBody } from '../lib/projection.mjs';

test('authorityOf：scheme / hostname / port 三格，缺端口按 scheme 补默认值', () => {
  assert.deepEqual(authorityOf('http://127.0.0.1:3080'), { scheme: 'http', hostname: '127.0.0.1', port: '3080' });
  assert.deepEqual(authorityOf('https://example.com'), { scheme: 'https', hostname: 'example.com', port: '443' });
  assert.deepEqual(authorityOf('127.0.0.1:3080'), { scheme: 'http', hostname: '127.0.0.1', port: '3080' });
  assert.equal(authorityOf(''), null);
  assert.equal(authorityOf('file:///etc/passwd'), null);
  assert.equal(authorityOf(undefined), null);
});

function request(headers) {
  return { headers: headers };
}

test('rejectionFor：回环 Host 才放行；跨站、异源、非回环一律 403', () => {
  assert.equal(rejectionFor(request({ host: '127.0.0.1:3080' }), undefined), undefined);
  assert.equal(rejectionFor(request({ host: 'localhost:3080', origin: 'http://localhost:3080' }), undefined), undefined);

  assert.equal(rejectionFor(request({ host: 'example.com:3080' }), undefined), 403, '非回环 Host');
  assert.equal(rejectionFor(request({}), undefined), 403, '没有 Host');
  assert.equal(rejectionFor(request({ host: '127.0.0.1:3080', 'sec-fetch-site': 'cross-site' }), undefined), 403);
  assert.equal(rejectionFor(request({ host: '127.0.0.1:3080', origin: 'http://evil.example' }), undefined), 403);
  assert.equal(rejectionFor(request({ host: '127.0.0.1:3080', referer: 'http://evil.example/x' }), undefined), 403);
  assert.equal(rejectionFor(request({ host: '127.0.0.1:3080', origin: 'http://127.0.0.1:9999' }), undefined), 403, '端口不同也算异源');
});

test('rejectionFor：composition 挂了 connection 服务就以它的判定为准', () => {
  const admit = (req) => (req.headers.host === 'ok' ? { ok: true } : { rejection: 401 });
  assert.equal(rejectionFor(request({ host: 'ok' }), { admit: admit }), undefined);
  assert.equal(rejectionFor(request({ host: 'nope' }), { admit: admit }), 401);
  const broken = { admit() { throw new Error('boom'); } };
  assert.equal(rejectionFor(request({ host: '127.0.0.1:3080' }), broken), undefined);
  assert.equal(rejectionFor(request({ host: 'evil.example' }), broken), 403);
});

test('shortcutPayload：读设置文件里的 superPowerShortcut，缺文件 / 坏值回落出厂默认', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adg-super-power-cfg-'));
  const settings = path.join(dir, 'adg-settings.json');
  try {
    assert.deepEqual(shortcutPayload({ settingsFile: settings }), {
      display: 'Ctrl+Alt+Shift+S', ctrl: true, alt: true, shift: true, meta: false, code: 'KeyS',
    }, '缺文件 → 默认');
    fs.writeFileSync(settings, JSON.stringify({ superPowerShortcut: 'Alt+Shift+K' }));
    assert.deepEqual(shortcutPayload({ settingsFile: settings }), {
      display: 'Alt+Shift+K', ctrl: false, alt: true, shift: true, meta: false, code: 'KeyK',
    });
    fs.writeFileSync(settings, JSON.stringify({ superPowerShortcut: 'Shift+Alt+K' }));
    assert.equal(shortcutPayload({ settingsFile: settings }).display, 'Ctrl+Alt+Shift+S', '坏值回落默认');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function fakeAgentCtx() {
  const listeners = new Map();
  return {
    listeners,
    on(type, fn) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
      return () => listeners.set(type, list.filter((x) => x !== fn));
    },
    effect(fn) { return fn() ?? (() => {}); },
    emit(type, ...args) { for (const fn of [...(listeners.get(type) ?? [])]) fn(...args); },
  };
}

test('apply：pre-step 注入全文，投影接住自己的消息后再开关只发一句', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adg-super-power-apply-'));
  const prevProfile = process.env.DSH_PROFILE_DIR;
  const prevHome = process.env.DSH_HOME;
  process.env.DSH_PROFILE_DIR = dir;
  process.env.DSH_HOME = dir;
  const text = '<SUPER-POWER INSTRUCTION BEGIN>\n## 预算\n随便花。\n<SUPER-POWER INSTRUCTION END>';
  const stateFile = path.join(dir, 'adg-super-power.json');
  try {
    fs.writeFileSync(path.join(dir, 'adg-super-power.md'), text);
    const ctx = fakeAgentCtx();
    ctx.inject = () => {};
    apply(ctx);

    const session = {
      header: { id: 's-1', origin: 'user' },
      surface: { nodes: [] },
      snapshotEvents: () => [],
    };
    const agentCtx = fakeAgentCtx();
    ctx.emit('agent/created', { agent: { ctx: agentCtx, session } });

    const next = async () => ({ kind: 'enter', messages: [] });
    const preStep = agentCtx.listeners.get('agent/pre-step')[0];
    const first = await preStep({ signal: { aborted: false } }, next);
    assert.equal(first.messages.length, 1);
    assert.equal(first.messages[0].source.kind, SOURCE_KIND);
    assert.equal(first.messages[0].source.form, FORM_FULL);
    assert.equal(unwrapBody(first.messages[0].content[0].text), text);

    agentCtx.emit('session/event', session, { seq: 1, type: 'user/message', data: first.messages[0], surfaceOp: 'append' });
    assert.equal((await preStep({ signal: { aborted: false } }, next)).messages.length, 0, '没变化就不重复发');

    fs.writeFileSync(stateFile, JSON.stringify({ v: 1, off: { 's-1': 1 } }));
    const stopped = await preStep({ signal: { aborted: false } }, next);
    assert.equal(stopped.messages[0].source.form, FORM_STOP);
    agentCtx.emit('session/event', session, { seq: 2, type: 'user/message', data: stopped.messages[0], surfaceOp: 'append' });

    fs.writeFileSync(stateFile, JSON.stringify({ v: 1, off: {} }));
    const follow = await preStep({ signal: { aborted: false } }, next);
    assert.equal(follow.messages[0].source.form, FORM_FOLLOW);
  } finally {
    if (prevProfile === undefined) delete process.env.DSH_PROFILE_DIR; else process.env.DSH_PROFILE_DIR = prevProfile;
    if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
