// lib/state.mjs 的单元测试：坏文件容错、只记「关」、上限淘汰、继承判定。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  MAX_OFF_ENTRIES,
  STATE_VERSION,
  effectiveFor,
  isOff,
  isSessionId,
  parseState,
  readOff,
  serializeState,
  setOff,
  toggleOff,
  trimOff,
  writeState,
} from '../lib/state.mjs';

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'adg-super-power-'));
}
function tmpFile() {
  return path.join(tmpDir(), 'adg-super-power.json');
}

test('parseState：坏 JSON / 空串 / 数组 / 坏 id / 坏时刻一律丢掉，不抛', () => {
  assert.deepEqual(parseState(''), {});
  assert.deepEqual(parseState('   '), {});
  assert.deepEqual(parseState('{oops'), {});
  assert.deepEqual(parseState('null'), {});
  assert.deepEqual(parseState('[]'), {});
  assert.deepEqual(parseState('{"v":1}'), {});
  assert.deepEqual(parseState('{"v":1,"off":[]}'), {});
  assert.deepEqual(parseState('{"v":1,"off":{"../etc/passwd":1}}'), {});
  assert.deepEqual(parseState('{"v":1,"off":{"ok-1":"soon"}}'), {});
  assert.deepEqual(parseState('{"v":1,"off":{"ok-1":-5}}'), {});
  assert.deepEqual(parseState('{"v":1,"off":{"ok-1":12,"bad id":3}}'), { 'ok-1': 12 });
});

test('serializeState / parseState 往返，空表也写出可读骨架', () => {
  const text = serializeState({ 'a-1': 10 });
  const data = JSON.parse(text);
  assert.equal(data.v, STATE_VERSION);
  assert.deepEqual(parseState(text), { 'a-1': 10 });
  assert.deepEqual(parseState(serializeState({})), {});
});

test('readOff：文件不存在 / 是目录 / 权限坏 → 空表（宁可全开，也不要插件失效）', () => {
  assert.deepEqual(readOff(path.join(tmpDir(), 'nope.json')), {});
  assert.deepEqual(readOff(tmpDir()), {});
});

test('toggleOff：关记时刻、开撤记录，且不改入参', () => {
  const base = { 'a-1': 5 };
  const off = toggleOff(base, 'b-2', false, 1234);
  assert.deepEqual(off, { 'a-1': 5, 'b-2': 1234 });
  assert.deepEqual(base, { 'a-1': 5 }, '入参必须保持不变');
  assert.deepEqual(toggleOff(off, 'a-1', true), { 'b-2': 1234 });
  assert.deepEqual(toggleOff(off, '不合法 id', false, 1), off, '坏 id 不写进表');
});

test('trimOff：超过上限按时刻淘汰最旧的', () => {
  const off = {};
  for (let i = 0; i < MAX_OFF_ENTRIES + 5; i += 1) off['s-' + i] = i;
  const trimmed = trimOff(off);
  assert.equal(Object.keys(trimmed).length, MAX_OFF_ENTRIES);
  assert.equal(trimmed['s-0'], undefined);
  assert.equal(trimmed['s-4'], undefined);
  assert.equal(trimmed['s-5'], 5);
  assert.equal(Object.keys(off).length, MAX_OFF_ENTRIES + 5, '入参不变');
});

test('setOff / writeState：落盘后可读回，写盘是整份替换（不留半截文件）', () => {
  const file = tmpFile();
  setOff(file, 'a-1', false, 1000);
  assert.deepEqual(readOff(file), { 'a-1': 1000 });
  setOff(file, 'b-2', false, 2000);
  assert.deepEqual(readOff(file), { 'a-1': 1000, 'b-2': 2000 });
  setOff(file, 'a-1', true);
  assert.deepEqual(readOff(file), { 'b-2': 2000 });
  const leftovers = fs.readdirSync(path.dirname(file)).filter((name) => name.includes('.tmp-'));
  assert.deepEqual(leftovers, [], '临时文件必须被 rename 掉，不留残渣');
  writeState(file, {});
  assert.deepEqual(readOff(file), {});
});

test('isOff / isSessionId：只认表里有的键；id 形状挡掉路径与超长串', () => {
  assert.equal(isOff({ 'a-1': 1 }, 'a-1'), true);
  assert.equal(isOff({ 'a-1': 1 }, 'a-2'), false);
  assert.equal(isOff({ 'a-1': 1 }, 'toString'), false, '别被原型链骗了');
  assert.equal(isSessionId('0b1c2d3e-aaaa-bbbb-cccc-1234567890ab'), true);
  assert.equal(isSessionId('../etc/passwd'), false);
  assert.equal(isSessionId('has space'), false);
  assert.equal(isSessionId(''), false);
  assert.equal(isSessionId(undefined), false);
  assert.equal(isSessionId('x'.repeat(129)), false);
});

test('effectiveFor：自己关 → 关；子代理跟着父会话实时走；其余 → 开', () => {
  const off = { parent: 1 };

  assert.deepEqual(effectiveFor({ id: 'self-1', origin: 'user' }, off), { on: true, source: 'self' });
  assert.deepEqual(effectiveFor({ id: 'parent', origin: 'user' }, off), { on: false, source: 'self' });

  // 子代理：父关着 → 关（source parent）；父开着 → 开（仍记 parent —— 它没有自己的话语权）
  assert.deepEqual(effectiveFor({ id: 'kid', origin: 'subagent', parentSession: 'parent' }, off), { on: false, source: 'parent' });
  assert.deepEqual(effectiveFor({ id: 'kid', origin: 'subagent', parentSession: 'other' }, off), { on: true, source: 'parent' });

  // 子代理自己也被关过 → 按自己的记录判（父没关它也算关）
  assert.deepEqual(effectiveFor({ id: 'kid', origin: 'subagent', parentSession: 'other' }, { kid: 9 }), { on: false, source: 'self' });

  // 父会话自己开回来（记录被撤）→ 子代理**下一次**求值就跟着开：这就是「实时继承」
  assert.deepEqual(effectiveFor({ id: 'kid', origin: 'subagent', parentSession: 'parent' }, toggleOff(off, 'parent', true)), { on: true, source: 'parent' });

  // 拿不到身份（没有 header / 没有 id）→ 不拦
  assert.deepEqual(effectiveFor(undefined, off), { on: true, source: 'self' });
  assert.deepEqual(effectiveFor({}, off), { on: true, source: 'self' });
});
