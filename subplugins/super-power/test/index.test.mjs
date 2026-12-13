// 宿主半边的用例：两段正文按会话状态取舍（含子代理继承），以及 HTTP 面那道同源栅栏。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { authorityOf, rejectionFor, shortcutPayload, textsFor } from '../index.mjs';

function fixture(options) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adg-super-power-index-'));
  const stateFile = path.join(dir, 'adg-super-power.json');
  const textFile = path.join(dir, 'adg-super-power.md');
  const frameworkFile = path.join(dir, 'skills', 'thinking-framework', 'SKILL.md');
  if (options && options.budget) fs.writeFileSync(textFile, options.budget);
  if (options && options.framework) {
    fs.mkdirSync(path.dirname(frameworkFile), { recursive: true });
    fs.writeFileSync(frameworkFile, options.framework);
  }
  if (options && options.off) fs.writeFileSync(stateFile, JSON.stringify({ v: 1, off: options.off }));
  return { dir, stateFile: stateFile, textFile: textFile, frameworkFile: frameworkFile };
}

test('textsFor：开着的会话发两段正文', () => {
  const f = fixture({ budget: '## 预算\n\n随便花。', framework: '---\nname: x\n---\n# 思维规范框架' });
  assert.deepEqual(textsFor({ id: 'sess-1', origin: 'user' }, f), {
    on: true,
    source: 'self',
    budget: '## 预算\n\n随便花。',
    framework: '# 思维规范框架',
  });
});

test('textsFor：关着的会话两段都不发（连文件都不读）', () => {
  const f = fixture({ budget: '预算', framework: '框架', off: { 'sess-1': 1 } });
  assert.deepEqual(textsFor({ id: 'sess-1', origin: 'user' }, f), { on: false, source: 'self', budget: '', framework: '' });
});

test('textsFor：子代理跟着父会话；父会话开回来，下一次求值就跟着开', () => {
  const f = fixture({ budget: '预算', framework: '框架', off: { parent: 1 } });
  const kid = { id: 'kid', origin: 'subagent', parentSession: 'parent' };
  assert.deepEqual(textsFor(kid, f), { on: false, source: 'parent', budget: '', framework: '' });

  fs.writeFileSync(f.stateFile, JSON.stringify({ v: 1, off: {} }));
  assert.deepEqual(textsFor(kid, f), { on: true, source: 'parent', budget: '预算', framework: '框架' });
});

test('textsFor：正文文件缺失时那一段是空串，另一段照发', () => {
  const f = fixture({ framework: '只有框架' });
  assert.deepEqual(textsFor({ id: 'sess-1' }, f), { on: true, source: 'self', budget: '', framework: '只有框架' });
});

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
  // 服务抛错时退回结构复刻，不把每个请求都答成 500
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
