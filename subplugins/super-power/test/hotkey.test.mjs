// 快捷键契约的纯函数用例：规范串的解析 / 格式化 / 归一 / 事件匹配，以及从设置文件读回的宽容读法。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  DEFAULT_SHORTCUT,
  MAX_SHORTCUT_LENGTH,
  NAMED_KEYS,
  codeToKeyName,
  formatShortcut,
  keyNameToCode,
  matchesShortcut,
  normalizeShortcut,
  parseShortcut,
} from '../lib/hotkey.mjs';
import { USER_DEFAULTS, SHORTCUT_KEY, STORE_NAME, readShortcut } from '../lib/user-settings.mjs';

test('parseShortcut：默认串解析成 {Ctrl,Alt,Shift,KeyS}；modifier 顺序固定、至少一个、键名合法', () => {
  assert.deepEqual(parseShortcut(DEFAULT_SHORTCUT), { ctrl: true, alt: true, shift: true, meta: false, code: 'KeyS' });
  assert.deepEqual(parseShortcut('Ctrl+S'), { ctrl: true, alt: false, shift: false, meta: false, code: 'KeyS' });
  assert.deepEqual(parseShortcut('Meta+ArrowUp'), { ctrl: false, alt: false, shift: false, meta: true, code: 'ArrowUp' });
  assert.deepEqual(parseShortcut('Ctrl+0'), { ctrl: true, alt: false, shift: false, meta: false, code: 'Digit0' });
  for (const bad of ['S', 'Ctrl+', '+S', 'Shift+Ctrl+S', 'Ctrl+Ctrl+S', 'Ctrl+Alt+shift+s', 'Ctrl+Alt+Shift+SS', 'Ctrl+Alt+Shift+Unknown', '', null, 5, 'Ctrl+Alt+Shift+' + 'X'.repeat(MAX_SHORTCUT_LENGTH)]) {
    assert.equal(parseShortcut(bad), null, JSON.stringify(bad));
  }
});

test('formatShortcut / normalizeShortcut：结构化 ↔ 规范串，归一幂等', () => {
  const chord = parseShortcut('Alt+Shift+F5');
  assert.equal(formatShortcut(chord), 'Alt+Shift+F5');
  assert.equal(normalizeShortcut('Alt+Shift+F5'), 'Alt+Shift+F5');
  assert.equal(normalizeShortcut('alt+shift+f5'), null, '大小写敏感');
  assert.equal(normalizeShortcut('Shift+Alt+F5'), null, '顺序固定');
  assert.equal(formatShortcut({ ctrl: true, alt: false, shift: false, meta: false, code: 'KeyA' }), 'Ctrl+A');
  assert.equal(formatShortcut(null), '');
  assert.equal(formatShortcut({ ctrl: false, alt: false, shift: false, meta: false, code: 'KeyA' }), '', '没有修饰键返回空');
});

test('keyNameToCode / codeToKeyName：两张表互为逆（字母 / 数字 / F 键 / 命名键）', () => {
  for (const [name, code] of [['S', 'KeyS'], ['0', 'Digit0'], ['F5', 'F5'], ['ArrowUp', 'ArrowUp'], ['Enter', 'Enter'], ['Space', 'Space']]) {
    assert.equal(keyNameToCode(name), code, `${name} → ${code}`);
    assert.equal(codeToKeyName(code), name, `${code} → ${name}`);
  }
  assert.equal(keyNameToCode('SS'), null);
  assert.equal(keyNameToCode('f5'), null);
  assert.equal(keyNameToCode('F25'), null);
  assert.equal(codeToKeyName('KeySS'), null);
  assert.ok(NAMED_KEYS.includes('PageDown'));
});

test('matchesShortcut：只比 event.code 与四个修饰键（精确相等，多按少按都不算）', () => {
  const chord = parseShortcut('Ctrl+Alt+Shift+S');
  const ok = { code: 'KeyS', ctrlKey: true, altKey: true, shiftKey: true, metaKey: false };
  assert.equal(matchesShortcut(chord, ok), true);
  assert.equal(matchesShortcut(chord, { ...ok, metaKey: true }), false, '多按 Meta 不算');
  assert.equal(matchesShortcut(chord, { ...ok, shiftKey: false }), false, '少按 Shift 不算');
  assert.equal(matchesShortcut(chord, { ...ok, code: 'KeyA' }), false, '键不同不算');
  assert.equal(matchesShortcut(null, ok), false);
  assert.equal(matchesShortcut(chord, null), false);
  // 布局无关：带不带 Shift 都看 code（Shift 只改 event.key 大小写，不改 code）。
  const noShift = parseShortcut('Ctrl+S');
  assert.equal(matchesShortcut(noShift, { code: 'KeyS', ctrlKey: true, shiftKey: false }), true);
});

test('readShortcut：合法值如实读；缺文件 / 坏值 / 非对象 / 坏 JSON 一律回落出厂默认', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adg-super-power-hotkey-'));
  const file = path.join(dir, STORE_NAME);
  try {
    assert.equal(USER_DEFAULTS[SHORTCUT_KEY], DEFAULT_SHORTCUT);
    assert.equal(readShortcut(file), DEFAULT_SHORTCUT, '缺文件回落默认');
    fs.writeFileSync(file, JSON.stringify({ [SHORTCUT_KEY]: 'Alt+Shift+K' }));
    assert.equal(readShortcut(file), 'Alt+Shift+K');
    fs.writeFileSync(file, JSON.stringify({ [SHORTCUT_KEY]: 'Shift+Alt+K' }));
    assert.equal(readShortcut(file), DEFAULT_SHORTCUT, '坏值回落默认');
    fs.writeFileSync(file, JSON.stringify({ [SHORTCUT_KEY]: 42 }));
    assert.equal(readShortcut(file), DEFAULT_SHORTCUT, '非字符串回落默认');
    fs.writeFileSync(file, '[]');
    assert.equal(readShortcut(file), DEFAULT_SHORTCUT, '非对象回落默认');
    fs.writeFileSync(file, 'not json');
    assert.equal(readShortcut(file), DEFAULT_SHORTCUT, '坏 JSON 回落默认');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
