import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderLog, renderSection, renderTable, stamp } from '../lib/report.mjs';

function brokenResults() {
  return [
    {
      plugin: 'adg-a',
      feature: '甲功能',
      half: 'host',
      state: 'broken',
      needs: [{ need: { kind: 'service', name: 'tools', pkg: 'dsh-tools' }, ok: false, optional: false, file: null }],
      problems: ['缺 宿主服务 tools —— 在 dsh-tools 里没找到'],
    },
    {
      plugin: 'adg-b',
      feature: '乙功能',
      half: 'client',
      state: 'ok',
      needs: [{ need: { kind: 'dom', name: 'data-x', pkg: 'p' }, ok: true, optional: false, file: 'lib/client.js' }],
      problems: [],
    },
    {
      plugin: 'adg-c',
      feature: '丙功能',
      half: 'host',
      state: 'absent',
      needs: [],
      problems: [],
    },
  ];
}

test('日志：点名功能、写清版本差、末尾给修法与 issue', () => {
  const text = renderLog({ at: '2026-12-15 09:12', version: '0.3.0', verified: '0.2.2-rc.5', profileName: 'web', results: brokenResults() });
  assert.match(text, /^\[2026-12-15 09:12\] adg 体检/);
  assert.match(text, /甲功能（adg-a）：缺 宿主服务 tools/);
  assert.match(text, /DSH 0\.3\.0（adg 验过 0\.2\.2-rc\.5）/);
  assert.match(text, /修法：换到支持这个 DSH 版本的 adg-ptc/);
  assert.match(text, /github\.com\/ADkun\/dsh-adg-ptc\/issues/);
  assert.match(text, /没装：adg-c/);
});

test('会话那句：全好时一个字都不给', () => {
  const clean = renderSection({ version: '0.2.2-rc.5', verified: '0.2.2-rc.5', results: [brokenResults()[1]], logPath: '/tmp/x.log' });
  assert.equal(clean, '');
});

test('会话那句：坏了就点名 + 只指到日志', () => {
  const text = renderSection({ version: '0.2.2-rc.5', verified: '0.2.2-rc.5', results: brokenResults(), logPath: '/tmp/x.log' });
  assert.match(text, /## adg 体检：1 项功能可能失效/);
  assert.match(text, /可能不工作的功能：甲功能/);
  assert.match(text, /明细与证据（每次体检追加一段）：\/tmp\/x\.log/);
  assert.match(text, /回复开头用一句话/);
});

test('终端表：中英文混排按显示宽度对齐，没装的行不写契约列', () => {
  const text = renderTable('web', brokenResults());
  const lines = text.split('\n');
  assert.match(lines[0], /^profile web：坏 1 · 正常 1 · 没装 1$/);
  assert.match(lines[1], /^ {2}x adg-a +甲功能 +契约 0\/1$/);
  assert.match(lines[2], /缺 宿主服务 tools/);
  assert.match(text, /- adg-c +丙功能 +没装/);
});

test('时间戳是 YYYY-MM-DD HH:MM', () => {
  assert.match(stamp(new Date(2026, 11, 15, 9, 5)), /^2026-12-15 09:05$/);
});
