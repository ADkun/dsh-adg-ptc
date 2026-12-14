// 纯函数层：不碰 DOM、不碰服务。这些是「拖动多少 = 哪一档」的唯一真相，先钉死再实现。
import test from 'node:test';
import assert from 'node:assert/strict';
import { loaded } from './load-client.mjs';

const c = loaded.client;

test('档位判定 bandIndex：两端夹住、中点归上一档', () => {
  assert.equal(c.bandIndex(0, 4), 0);
  assert.equal(c.bandIndex(0.166, 4), 0);
  assert.equal(c.bandIndex(0.168, 4), 1);
  assert.equal(c.bandIndex(0.5, 4), 2, '恰在中点（0.5*3=1.5）取较高档');
  assert.equal(c.bandIndex(1, 4), 3);
  assert.equal(c.bandIndex(-0.4, 4), 0, '左溢出夹到 0');
  assert.equal(c.bandIndex(1.4, 4), 3, '右溢出夹到 n-1');
  assert.equal(c.bandIndex(0.9, 1), 0, '只有一档时恒为 0');
  assert.equal(c.bandIndex(0.9, 0), 0, '零档不炸');
});

test('档位坐标 positionFor：首尾落在 0 和 1', () => {
  assert.equal(c.positionFor(0, 4), 0);
  assert.equal(c.positionFor(3, 4), 1);
  assert.ok(Math.abs(c.positionFor(1, 4) - 1 / 3) < 1e-9);
  assert.equal(c.positionFor(2, 1), 0);
});

test('标签刻度 tickLeft：与填充条右缘同一条映射（滑条停下时正对标签中心）', () => {
  // 填充条右缘 = NUB + p*(100% - NUB)。标签的 left 必须用同一个式子，否则中间档位会歪：
  // 曾经标签行用 space-between，那是按文字宽度摊的，Low / Off / Minimal 的中心根本不在刻度上。
  const NUB = 9;
  const W = 280;
  for (const n of [2, 3, 4, 8]) {
    for (let i = 0; i < n; i++) {
      const css = c.tickLeft(i, n);
      const m = /^calc\(9px \+ ([-0-9.]+) \* \(100% - 9px\)\)$/.exec(css);
      assert.ok(m, '形状必须是 calc(NUB + f*(100% - NUB))，实际 ' + css);
      const f = Number(m[1]);
      assert.equal(f, Number(c.positionFor(i, n).toFixed(6)), 'n=' + n + ' i=' + i + ' 的系数必须等于 positionFor');
      // 换成像素：轨道宽 W 时标签中心与填充条右缘之差必须 < 0.01px（6 位小数的取整误差是 1e-4 级）。
      const delta = Math.abs((NUB + f * (W - NUB)) - (NUB + c.positionFor(i, n) * (W - NUB)));
      assert.ok(delta < 0.01, 'n=' + n + ' i=' + i + ' 相差 ' + delta + 'px');
    }
  }
  assert.ok(c.tickLeft(0, 4).startsWith('calc(9px + 0.000000'), '第一个档位贴左端（含端点留白）');
  assert.ok(c.tickLeft(3, 4).startsWith('calc(9px + 1.000000'), '最后一个档位贴右端');
});

test('拖动行程 travelOf：手指走满行程，位置正好走满 0..1（1:1 跟手）', () => {
  // 旧实现用 rail.width - 24，比填充条的行程（100% - NUB）大 15px，于是边缘领先手指约 6%：
  // 拖到某档刻度上停住，边缘已经越过去，松手吸到的档可能不是手指指的那一档。
  for (const W of [200, 272, 400]) {
    const t = c.travelOf(W);
    assert.equal(t, W - c.NUB, '行程 = 轨道宽 - 端点留白');
    assert.equal(c.dragPosition(0, t, t, 0), 1, '从最左走满行程正好到最右');
    assert.equal(c.dragPosition(1, -t, t, 0), 0, '往回走满行程正好到最左');
    assert.equal(c.dragPosition(0.5, t / 4, t, 0), 0.75, '走四分之一行程 = 位置走四分之一');
  }
});

test('端点留白 NUB 只有一个来源：CSS 里不许出现硬编码的 9px', () => {
  // 这条守的是「改了 NUB 忘改 CSS」：两端 0 偏差、中间 1.5px、越靠左越歪 —— 正是这次报的症状。
  const head = '[data-adg-es-fill]{position:absolute;left:0;top:0;height:21px;border-radius:11px;overflow:hidden;';
  const width = 'width:calc(' + c.NUB + 'px + var(--p,0) * (100% - ' + c.NUB + 'px))';
  assert.ok(c.CSS.includes(head + width), '填充条宽度必须由 NUB 现算');
  assert.ok(c.CSS.includes('[data-adg-es-label]{position:absolute;top:0;white-space:nowrap;transform:translateX(-50%)}'),
    '标签必须 translateX(-50%) 才叫居中在刻度上（删了它每个标签会整体错半个自身宽度）');
});

test('刻度与标签行必须参照同一个盒子：不给它们加 padding / border / width', () => {
  // 两个 100%（填充条右缘、标签 left）都按包含块宽度算。谁给 labels 行加个 padding 去「修溢出」，
  // 全部刻度会一次性整体错开，而其它用例照样全绿 —— 所以这条钉在源码上。
  const rules = c.CSS.split('}').filter(s => s.indexOf('[data-adg-es-') >= 0 && /(rail|labels|label)\]/.test(s));
  assert.ok(rules.length >= 3, '这三条规则都还在');
  for (const rule of rules) {
    assert.doesNotMatch(rule, /(^|[;{])(padding|margin|border|width):/, '不许加 padding/border/width：' + rule);
  }
});

test('拖动映射 dragPosition：连续跟手 + 两端橡皮筋夹紧', () => {
  assert.equal(c.dragPosition(0.5, 0, 200), 0.5);
  assert.equal(c.dragPosition(0.5, 100, 200), 1);
  assert.equal(c.dragPosition(0.5, -100, 200), 0);
  assert.equal(c.dragPosition(0, -100, 200), -0.06, '左超拖只多走一点点');
  assert.equal(c.dragPosition(1, 100, 200), 1.06, '右超拖只多走一点点');
  assert.equal(c.dragPosition(0.5, 10, 0), 0.5, '轨道宽度为 0 时不产生位移（防除零）');
});

test('档位集 levelsOf：无 reasoning 就没有档位；没声明 defaultEffort 才有 Default 行', () => {
  assert.deepEqual(c.levelsOf({ name: 'm' }), []);
  assert.deepEqual(c.levelsOf(null), []);
  const a = c.levelsOf({ reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }] } });
  assert.deepEqual(a.map(x => x.name), ['Default', 'Low', 'High']);
  assert.equal(a[0].value, undefined, 'Default 这一行不带 effort（等于不发该字段）');
  const b = c.levelsOf({ reasoning: { efforts: [{ id: 'low', name: 'Low' }], defaultEffort: 'low' } });
  assert.deepEqual(b.map(x => x.name), ['Low'], '声明了 defaultEffort 就不再有 Default 行');
});

test('当前档位下标 currentIndexOf：认 id、认 undefined、未知给 -1', () => {
  const lv = c.levelsOf({ reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }] } });
  assert.equal(c.currentIndexOf(lv, undefined), 0);
  assert.equal(c.currentIndexOf(lv, 'high'), 2);
  assert.equal(c.currentIndexOf(lv, 'nope'), -1);
  assert.equal(c.currentIndexOf([], 'high'), -1);
});

test('提交体 choiceFor：Default 档不写 reasoningEffort 这个键', () => {
  const lv = c.levelsOf({ reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }] } });
  assert.deepEqual(c.choiceFor(lv, 0), {}, '不要写出 reasoningEffort: undefined');
  assert.deepEqual(c.choiceFor(lv, 2), { reasoningEffort: 'high' });
  assert.deepEqual(c.choiceFor(lv, 9), {}, '越界退回不带档位');
});

test('配色 colorAt：连续色带，两端钉在色板首尾', () => {
  const hex = /^#[0-9a-f]{6}$/;
  assert.match(c.colorAt(0), hex);
  assert.match(c.colorAt(1), hex);
  assert.equal(c.colorAt(0), c.colorAt(-3), '左溢出夹到 0');
  assert.equal(c.colorAt(1), c.colorAt(9), '右溢出夹到 1');
  assert.equal(c.colorAt(0), c.colorAt(0), '同一输入同一输出');
  assert.notEqual(c.colorAt(0), c.colorAt(1), '两端必须看得出区别');
  // 无级：相邻 1% 的取样在任一通道上都不许跳变（这是「不突兀」的可测定义）
  for (let t = 0; t < 1; t += 0.01) {
    const a = c.rgbOf(c.colorAt(t)), b = c.rgbOf(c.colorAt(t + 0.01));
    const d = Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
    assert.ok(d <= 12, 't=' + t.toFixed(2) + ' 处色带跳了 ' + d);
  }
});

test('配色按档位数分发：2 档两端、8 档各不相同', () => {
  const two = [0, 1].map(i => c.rampFor(i, 2));
  assert.equal(two[0], c.colorAt(0));
  assert.equal(two[1], c.colorAt(1));
  const eight = Array.from({ length: 8 }, (_, i) => c.rampFor(i, 8));
  assert.equal(new Set(eight).size, 8, '八档必须有八种颜色');
  const four = Array.from({ length: 4 }, (_, i) => c.rampFor(i, 4));
  assert.equal(new Set(four).size, 4);
  assert.equal(c.rampFor(5, 0), c.colorAt(0), '零档不炸');
  assert.equal(c.rampFor(0, 4), c.colorAt(0));
  assert.equal(c.rampFor(3, 4), c.colorAt(1));
});

test('背景光晕 glowOf：把档位色变成带透明度的底色', () => {
  assert.equal(c.glowOf('#8b5cf6', 0.2), 'rgba(139,92,246,0.2)');
  assert.equal(c.glowOf('#ffffff', 0), 'rgba(255,255,255,0)');
  assert.deepEqual(c.rgbOf('#8b5cf6'), [139, 92, 246]);
});

test('快照读取 snapshotOf：认官方 SnapshotStore 的 getSnapshot（没有 get/peek）', () => {
  const state = { current: { provider: 'p', model: 'm', reasoningEffort: 'low' }, groups: [] };
  assert.equal(c.snapshotOf({ getSnapshot: () => state }), state, '官方 store 只有 getSnapshot');
  assert.equal(c.snapshotOf({ get: () => state }), state, '容错：将来若叫 get');
  assert.equal(c.snapshotOf({ peek: () => state }), state, '容错：将来若叫 peek');
  assert.equal(c.snapshotOf({}), null, '读不到就是 null（上层据此静默失效）');
  assert.equal(c.snapshotOf(null), null);
  assert.equal(c.snapshotOf(undefined), null);
});

test('错误文案 errorText：只有失败才有字，且永远是字符串', () => {
  assert.equal(c.errorText(null), '', '静止态没有文字（浮层不写字，档位看标签）');
  assert.equal(c.errorText({ ok: true }), '', '成功态也没有文字');
  assert.equal(c.errorText({ ok: false, text: '会话被其他写句柄占用' }), '会话被其他写句柄占用');
  assert.equal(c.errorText({ ok: false }), '档位切换失败', '失败但没给原因也要有一句兜底');
  for (const o of [null, { ok: true }, { ok: false }, { ok: false, text: {} }]) {
    const v = c.errorText(o);
    assert.equal(typeof v, 'string');
    assert.doesNotMatch(v, /\[object/);
  }
});

test('星尘 starField：同种子同结果、条数可控、不同种子不同', () => {
  const a = c.starField(7, 12);
  assert.equal(a, c.starField(7, 12));
  assert.equal(a.split('radial-gradient').length - 1, 12);
  assert.notEqual(a, c.starField(8, 12));
  assert.match(a, /^radial-gradient\(/);
});
