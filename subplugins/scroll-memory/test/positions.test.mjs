// 纯逻辑用例：不碰 DOM，只测导出的纯函数（存储解析、淘汰、锚点挑选、落位计算）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { loaded } from './load-client.mjs';

const c = loaded.client;

test('nearBottom：离地 <= 阈值才算贴底', () => {
  assert.equal(c.nearBottom({ top: 980, floor: 1000 }), true);
  assert.equal(c.nearBottom({ top: 900, floor: 1000 }), false);
  assert.equal(c.nearBottom({ top: 1000, floor: 1000 }), true);
  assert.equal(c.nearBottom({ top: 970, floor: 1000 }, 5), false);
  assert.equal(c.nearBottom({ top: 998, floor: 1000 }, 5), true);
});

test('parseStore：坏输入一律空表，合法条目才留', () => {
  assert.deepEqual(c.parseStore(null), {});
  assert.deepEqual(c.parseStore(''), {});
  assert.deepEqual(c.parseStore('{not json'), {});
  assert.deepEqual(c.parseStore('{"v":1,"s":{}}'), {});
  const good = JSON.stringify({ v: 1, s: {
    A: { a: 'flow:1', o: -12, t: 340, u: 111 },
    B: { a: '', o: 0, t: 0, u: 0 },        // 空锚点键 -> 丢
    C: { a: 'flow:2', o: 'x', t: 5 },       // o 非数 -> 丢
    D: { a: 'flow:3', o: 4, t: 9 }          // 缺 u -> 补 0
  } });
  const parsed = c.parseStore(good);
  assert.deepEqual(Object.keys(parsed).sort(), ['A', 'D']);
  assert.deepEqual(parsed.A, { a: 'flow:1', o: -12, t: 340, u: 111 });
  assert.deepEqual(parsed.D, { a: 'flow:3', o: 4, t: 9, u: 0 });
});

test('serializeStore：空表返回空串，非空往返一致', () => {
  assert.equal(c.serializeStore({}), '');
  const map = { A: { a: 'flow:1', o: -10, t: 50, u: 7 } };
  const round = c.parseStore(c.serializeStore(map));
  assert.deepEqual(round, map);
});

test('putEntry：写入/覆盖，超过上限按最旧淘汰', () => {
  let map = {};
  map = c.putEntry(map, 'A', { a: 'k', o: 1, t: 2 }, 100);
  assert.deepEqual(map.A, { a: 'k', o: 1, t: 2, u: 100 });
  map = c.putEntry(map, 'A', { a: 'k2', o: 3, t: 4 }, 200);
  assert.deepEqual(map.A, { a: 'k2', o: 3, t: 4, u: 200 });

  let big = {};
  for (let i = 0; i < 405; i += 1) big = c.putEntry(big, 's' + i, { a: 'k', o: 0, t: 0 }, i);
  assert.equal(Object.keys(big).length, 400);
  // 最旧的 s0..s4 被淘汰，最新的 s404 保留
  assert.equal('s0' in big, false);
  assert.equal('s404' in big, true);
});

test('removeEntry：删条目，不改入参', () => {
  const map = { A: { a: 'k', o: 0, t: 0, u: 0 } };
  const next = c.removeEntry(map, 'A');
  assert.deepEqual(next, {});
  assert.deepEqual(map, { A: { a: 'k', o: 0, t: 0, u: 0 } });
  assert.deepEqual(c.removeEntry({}, 'X'), {});
});

test('pickAnchor：挑最上面一张可见行，跳过完全在视口外的', () => {
  // 行坐标相对视口顶
  const rows = [
    { key: 'a', top: -50, bottom: -10 }, // 完全在上方 -> 跳
    { key: 'b', top: -10, bottom: 30 },  // 可见，最上
    { key: 'c', top: 30, bottom: 70 },   // 可见
    { key: 'd', top: 250, bottom: 300 }  // 完全在下方 -> 跳
  ];
  assert.deepEqual(c.pickAnchor(rows, 0, 200), { a: 'b', o: -10 });
  assert.equal(c.pickAnchor([], 0, 200), null);
  assert.equal(c.pickAnchor([{ key: '', top: 0, bottom: 10 }], 0, 200), null);
  // 全部在下方 -> null
  assert.equal(c.pickAnchor([{ key: 'z', top: 300, bottom: 340 }], 0, 200), null);
});

test('desiredTop：找到锚点行按行对齐，找不到退回原始 top，且夹在 [0,floor]', () => {
  // 当前 scrollTop=300，锚点行相对视口顶 -260，目标偏移 -10 -> 300 + (-260) - (-10) = 50
  assert.equal(c.desiredTop({ scrollTop: 300, floor: 1000, rowTop: -260, viewportTop: 0, anchorTop: -10 }), 50);
  // 找不到行 -> 用保存的原始 top
  assert.equal(c.desiredTop({ floor: 1000, rowTop: null, savedTop: 220 }), 220);
  // 夹紧
  assert.equal(c.desiredTop({ floor: 100, rowTop: 0, scrollTop: 90, viewportTop: 0, anchorTop: 999 }), 0);
  assert.equal(c.desiredTop({ floor: 100, rowTop: 0, scrollTop: 90, viewportTop: 0, anchorTop: -999 }), 100);
});
