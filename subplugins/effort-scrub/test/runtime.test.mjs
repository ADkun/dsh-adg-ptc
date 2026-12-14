// 执行层用例：配一套极简 DOM 替身，真跑 mount()，钉住文本 grep 抓不到的运行时行为
// （未达阈值让位原生点击、达阈值吞掉那次 click、只提交一次、Esc 取消、无档位静默失效、
//   失败自动收起、dispose 全解绑）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { loaded } from './load-client.mjs';

const c = loaded.client;

// ─────────────────────────── 极简 DOM 替身 ───────────────────────────
class Emitter {
  constructor() { this.listeners = new Map(); }
  addEventListener(t, h, opt) {
    const capture = !!(opt && opt.capture);
    if (!this.listeners.has(t)) this.listeners.set(t, []);
    this.listeners.get(t).push({ h, capture });
  }
  removeEventListener(t, h) {
    const arr = this.listeners.get(t);
    if (!arr) return;
    const i = arr.findIndex(x => x.h === h);
    if (i >= 0) arr.splice(i, 1);
  }
  fire(t, ev, capture) {
    for (const l of this.listeners.get(t) || []) if (l.capture === capture) l.h(ev);
  }
}

class El extends Emitter {
  constructor(tag) {
    super();
    this.nodeType = 1; this.tagName = String(tag).toUpperCase();
    this.attrs = new Map(); this.childNodes = []; this.parentNode = null;
    // 真 DOM 的 style 既能赋值也能取：替身也得有 getPropertyValue，否则用例量不到写进去的自定义属性。
    this.style = { setProperty(k, v) { this[k] = v; }, getPropertyValue(k) { return this[k] === undefined ? '' : String(this[k]); } };
    const cls = new Set();
    this.classList = {
      add: (...n) => n.forEach(x => cls.add(x)),
      remove: (...n) => n.forEach(x => cls.delete(x)),
      contains: n => cls.has(n),
    };
    this._text = '';
    this._rect = { left: 100, top: 400, width: 240, height: 32, right: 340, bottom: 432 };
  }
  get textContent() { return this._text; }
  set textContent(v) { this._text = String(v); }
  setAttribute(k, v) { this.attrs.set(String(k), String(v)); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  hasAttribute(k) { return this.attrs.has(k); }
  removeAttribute(k) { this.attrs.delete(k); }
  appendChild(n) { if (n.parentNode) n.parentNode.removeChild(n); n.parentNode = this; this.childNodes.push(n); return n; }
  removeChild(n) { const i = this.childNodes.indexOf(n); if (i >= 0) this.childNodes.splice(i, 1); n.parentNode = null; return n; }
  getBoundingClientRect() { return this._rect; }
  contains(n) { let p = n; while (p) { if (p === this) return true; p = p.parentNode; } return false; }
  dispatchEvent(ev) {
    const path = []; let p = this;
    while (p) { path.push(p); p = p.parentNode; }
    ev.target = this; if (ev.preventDefault === undefined) ev.preventDefault = () => { ev.defaultPrevented = true; };
    if (ev.stopPropagation === undefined) ev.stopPropagation = () => { ev.propagationStopped = true; };
    for (let i = path.length - 1; i >= 1; i--) { path[i].fire(ev.type, ev, true); if (ev.propagationStopped) return ev; }
    this.fire(ev.type, ev, true); if (ev.propagationStopped) return ev;
    this.fire(ev.type, ev, false);
    for (let i = 1; i < path.length; i++) { path[i].fire(ev.type, ev, false); if (ev.propagationStopped) return ev; }
    return ev;
  }
}

function makeDoc() {
  const doc = new El('html');
  doc.body = new El('body'); doc.body.parentNode = doc;
  doc.documentElement = doc;
  doc.createElement = tag => new El(tag);
  doc.readyState = 'complete';
  return doc;
}
function makeWin(doc) {
  const timers = [];
  const win = {
    document: doc,
    setTimeout: (fn, ms) => { const id = timers.length + 1; timers.push({ id, fn, ms }); return id; },
    clearTimeout: id => { const i = timers.findIndex(t => t.id === id); if (i >= 0) timers.splice(i, 1); },
    timers,
    fireTimers: () => { const copy = timers.splice(0); copy.forEach(t => t.fn()); },
  };
  return win;
}

// 一套「会话 → 输入框 → 模型位按钮 → 模型名 span」的真实结构（只带公开 DOM 契约）
function stage() {
  const doc = makeDoc();
  const win = makeWin(doc);
  const wrap = doc.createElement('div'); wrap.setAttribute('data-conversation-session', 'sess-1');
  const card = doc.createElement('div'); card.setAttribute('data-composer-card', '');
  const btn = doc.createElement('button'); btn.setAttribute('aria-haspopup', 'menu');
  const label = doc.createElement('span');
  label.setAttribute('data-provider-id', 'pi-ai');
  label.setAttribute('data-model-id', 'i2yun/deepseek-flash');
  btn.appendChild(label); card.appendChild(btn); wrap.appendChild(card); doc.body.appendChild(wrap);
  return { doc, win, wrap, card, btn, label };
}

const LEVELS = c.levelsOf({ reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }, { id: 'max', name: 'Max' }] } });

function pointer(type, x, extra) {
  return Object.assign({ type, clientX: x, clientY: 410, button: 0, buttons: 1, pointerId: 1 }, extra || {});
}
// 当前选中的那一档：标签行里 data-on="1" 的那个（浮层已经不写标题了，位置就看它）
function activeLabel(doc) {
  const on = find(doc, 'data-adg-es-label').find(s => s.getAttribute('data-on') === '1');
  return on ? on.textContent : null;
}
function find(doc, attr) {
  const out = [];
  const walk = n => { for (const ch of n.childNodes) { if (ch.hasAttribute && ch.hasAttribute(attr)) out.push(ch); walk(ch); } };
  walk(doc.body);
  return out;
}

test('未达阈值：不建浮层、不提交，且不吞点击', () => {
  const s = stage();
  let commits = 0;
  const m = c.mount({ doc: s.doc, win: s.win, source: () => ({ levels: LEVELS, index: 2 }), commit: async () => { commits++; return { ok: true }; } });
  s.label.dispatchEvent(pointer('pointerdown', 200));
  s.label.dispatchEvent(pointer('pointerup', 200));
  assert.equal(commits, 0);
  assert.equal(find(s.doc, 'data-adg-es-root').length, 0, '没拖动就不该有浮层');
  const click = { type: 'click' };
  s.label.dispatchEvent(click);
  assert.notEqual(click.propagationStopped, true, '点击必须照旧传到官方按钮（开菜单）');
  m.dispose();
});

test('达阈值：浮层出现、档位连续跟手、松手只提交一次并吞掉那次 click', async () => {
  const s = stage();
  const commits = [];
  const m = c.mount({ doc: s.doc, win: s.win, source: () => ({ levels: LEVELS, index: 1 }), commit: async lv => { commits.push(lv); return { ok: true }; } });
  s.label.dispatchEvent(pointer('pointerdown', 200));
  s.label.dispatchEvent(pointer('pointermove', 203));
  assert.equal(find(s.doc, 'data-adg-es-root').length, 0, '3px 还不算拖动');
  s.label.dispatchEvent(pointer('pointermove', 215));
  const roots = find(s.doc, 'data-adg-es-root');
  assert.equal(roots.length, 1, '过阈值就浮出来，且只浮一个');
  assert.equal(activeLabel(s.doc), 'Low', '起点是当前档（Low）');
  s.label.dispatchEvent(pointer('pointermove', 260));
  assert.equal(activeLabel(s.doc), 'High', '继续往右 → High');
  s.label.dispatchEvent(pointer('pointermove', 400));
  assert.equal(activeLabel(s.doc), 'Max', '到最右 → Max');
  s.label.dispatchEvent(pointer('pointerup', 400));
  await new Promise(r => setImmediate(r));
  assert.equal(commits.length, 1, '一次拖动只提交一次');
  assert.deepEqual(commits[0], { reasoningEffort: 'max' });
  const click = { type: 'click' };
  s.label.dispatchEvent(click);
  assert.equal(click.propagationStopped, true, '拖动之后那一次 click 必须被吞掉（否则菜单会弹出来）');
  m.dispose();
});

test('浮层不写标题：成功之后一个字都没有，也绝不会冒出 [object', async () => {
  const s = stage();
  const m = c.mount({ doc: s.doc, win: s.win, source: () => ({ levels: LEVELS, index: 1 }), commit: async () => ({ ok: true }) });
  s.label.dispatchEvent(pointer('pointerdown', 200));
  s.label.dispatchEvent(pointer('pointermove', 260));
  s.label.dispatchEvent(pointer('pointerup', 260));
  await new Promise(r => setImmediate(r));
  const root = find(s.doc, 'data-adg-es-root')[0];
  assert.ok(root, '提交后浮层还在（要在屏上停一下）');
  assert.equal(find(s.doc, 'data-adg-es-name').length, 0, '没有标题行');
  assert.equal(find(s.doc, 'data-adg-es-meta').length, 0, '没有右侧提示');
  assert.equal(find(s.doc, 'data-adg-es-err')[0].textContent, '', '成功不写字');
  assert.doesNotMatch(root.textContent, /\[object/);
  m.dispose();
});

test('松手瞬间进入吸附状态（宽度过渡生效），下一次拖动立刻关掉它', async () => {
  const s = stage();
  const m = c.mount({ doc: s.doc, win: s.win, source: () => ({ levels: LEVELS, index: 1 }), commit: async () => ({ ok: true }) });
  const root = () => find(s.doc, 'data-adg-es-root')[0];
  s.label.dispatchEvent(pointer('pointerdown', 200));
  s.label.dispatchEvent(pointer('pointermove', 300));
  assert.equal(root().getAttribute('data-snap'), '0', '拖动中不许有过渡（否则会慢半拍）');
  s.label.dispatchEvent(pointer('pointerup', 300));
  await new Promise(r => setImmediate(r));
  assert.equal(root().getAttribute('data-snap'), '1', '松手后要平滑滑到档位坐标');
  s.label.dispatchEvent(pointer('pointerdown', 200));
  s.label.dispatchEvent(pointer('pointermove', 210));
  assert.equal(root().getAttribute('data-snap'), '0', '下一次拖动必须回到无过渡');
  m.dispose();
});

test('拖动中颜色连续跟手：同一档位内也在变，跨档位不跳', () => {
  const s = stage();
  const m = c.mount({ doc: s.doc, win: s.win, source: () => ({ levels: LEVELS, index: 1 }), commit: async () => ({ ok: true }) });
  s.label.dispatchEvent(pointer('pointerdown', 200));
  s.label.dispatchEvent(pointer('pointermove', 215));
  const fill = find(s.doc, 'data-adg-es-fill')[0];
  const root = find(s.doc, 'data-adg-es-root')[0];
  const seen = [];
  const glows = [];
  for (const x of [230, 245, 260, 275, 290, 305]) {
    s.label.dispatchEvent(pointer('pointermove', x));
    seen.push(fill.style.getPropertyValue('--c2'));
    glows.push(root.style.getPropertyValue('--glow'));
  }
  assert.ok(seen.every(v => /^#[0-9a-f]{6}$/.test(v)), '每步都写了一个合法颜色');
  assert.ok(new Set(seen).size >= 4, '同一档位内颜色也要连续变化（不是到阈值才换色）');
  assert.ok(new Set(glows).size >= 4, '背景光晕跟着走');
  for (let i = 1; i < seen.length; i++) {
    const a = c.rgbOf(seen[i - 1]), b = c.rgbOf(seen[i]);
    const d = Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
    assert.ok(d <= 40, '相邻两步的颜色跳了 ' + d + '（应当平滑）');
  }
  m.dispose();
});

test('无档位模型：手势静默失效，一个浮层都不建', () => {
  const s = stage();
  let commits = 0;
  const m = c.mount({ doc: s.doc, win: s.win, source: () => ({ levels: [], index: 0 }), commit: async () => { commits++; return { ok: true }; } });
  s.label.dispatchEvent(pointer('pointerdown', 200));
  s.label.dispatchEvent(pointer('pointermove', 400));
  s.label.dispatchEvent(pointer('pointerup', 400));
  assert.equal(find(s.doc, 'data-adg-es-root').length, 0);
  assert.equal(commits, 0);
  m.dispose();
});

test('Esc 取消：浮层收起、不提交，松手也不再提交', async () => {
  const s = stage();
  let commits = 0;
  const m = c.mount({ doc: s.doc, win: s.win, source: () => ({ levels: LEVELS, index: 1 }), commit: async () => { commits++; return { ok: true }; } });
  s.label.dispatchEvent(pointer('pointerdown', 200));
  s.label.dispatchEvent(pointer('pointermove', 260));
  s.doc.dispatchEvent({ type: 'keydown', key: 'Escape' });
  s.label.dispatchEvent(pointer('pointerup', 260));
  await new Promise(r => setImmediate(r));
  assert.equal(commits, 0, 'Esc 之后不得提交');
  m.dispose();
});

test('提交失败：进入错误态，并在时限后自动收起（不会卡住）', async () => {
  const s = stage();
  const m = c.mount({ doc: s.doc, win: s.win, source: () => ({ levels: LEVELS, index: 1 }), commit: async () => ({ ok: false, message: '会话被其他写句柄占用' }) });
  s.label.dispatchEvent(pointer('pointerdown', 200));
  s.label.dispatchEvent(pointer('pointermove', 300));
  s.label.dispatchEvent(pointer('pointerup', 300));
  await new Promise(r => setImmediate(r));
  const root = find(s.doc, 'data-adg-es-root')[0];
  assert.equal(root.getAttribute('data-err'), '1', '错误态要看得出来（样式全走 data 属性，不用类名）');
  assert.ok(s.win.timers.length > 0, '必须排一个自动收起的定时器');
  s.win.fireTimers();
  assert.equal(root.getAttribute('data-on'), '0', '定时器一到就收起');
  m.dispose();
});

test('Esc 取消之后那次 click 也要吞：不然松手会把官方菜单弹出来', async () => {
  const s = stage();
  const m = c.mount({ doc: s.doc, win: s.win, source: () => ({ levels: LEVELS, index: 1 }), commit: async () => ({ ok: true }) });
  s.label.dispatchEvent(pointer('pointerdown', 200));
  s.label.dispatchEvent(pointer('pointermove', 260));
  s.doc.dispatchEvent({ type: 'keydown', key: 'Escape' });
  s.label.dispatchEvent(pointer('pointerup', 260));
  const click = { type: 'click' };
  s.label.dispatchEvent(click);
  assert.equal(click.propagationStopped, true, '这次手势以手势收场，不能变成一次开菜单的点击');
  m.dispose();
});

test('松手之后悬停移动不算拖动：没按键的 pointermove 必须不重开浮层', () => {
  const s = stage();
  const m = c.mount({ doc: s.doc, win: s.win, source: () => ({ levels: LEVELS, index: 1 }), commit: async () => ({ ok: true }) });
  s.label.dispatchEvent(pointer('pointerdown', 200));
  s.label.dispatchEvent(pointer('pointerup', 200));
  s.label.dispatchEvent({ type: 'pointermove', clientX: 320, clientY: 410, pointerId: 1, buttons: 0 });
  assert.equal(find(s.doc, 'data-adg-es-root').length, 0, '指针没按下时移动不该起手势');
  m.dispose();
});

test('松手后马上再拖：上一次的自动收起作废，浮层无缝接上（拖动中不许消失）', async () => {
  const s = stage();
  const m = c.mount({ doc: s.doc, win: s.win, source: () => ({ levels: LEVELS, index: 1 }), commit: async () => ({ ok: true }) });
  // 第一次：拖一下、松手 —— 浮层留着，并排了一次 620ms 后自动收起。
  s.label.dispatchEvent(pointer('pointerdown', 200, { pointerId: 1 }));
  s.label.dispatchEvent(pointer('pointermove', 260, { pointerId: 1 }));
  s.label.dispatchEvent(pointer('pointerup', 260, { pointerId: 1 }));
  await new Promise(r => setImmediate(r));
  const root = find(s.doc, 'data-adg-es-root')[0];
  assert.equal(root.getAttribute('data-on'), '1', '松手后浮层还留着（留 620ms）');
  // 第二次：在它收起来之前又按住并拖动。真实里是一次新的手势（新的 pointerId）。
  s.label.dispatchEvent(pointer('pointerdown', 200, { pointerId: 2 }));
  s.label.dispatchEvent(pointer('pointermove', 240, { pointerId: 2 }));
  s.win.fireTimers();
  assert.equal(root.getAttribute('data-on'), '1', '拖动中浮层不许自己消失（上一次那次收起已作废）');
  const fill = find(s.doc, 'data-adg-es-fill')[0];
  const p1 = Number(fill.style.getPropertyValue('--p'));
  s.label.dispatchEvent(pointer('pointermove', 205, { pointerId: 2 }));
  const p2 = Number(fill.style.getPropertyValue('--p'));
  assert.ok(Number.isFinite(p1) && Number.isFinite(p2) && p2 < p1, '接上之后继续拖照样跟手，位置还在变');
  s.label.dispatchEvent(pointer('pointerup', 205, { pointerId: 2 }));
  await new Promise(r => setImmediate(r));
  s.win.fireTimers();
  assert.equal(root.getAttribute('data-on'), '0', '这一次松手之后才轮到自动收起');
  m.dispose();
});
test('dispose：解绑监听、摘掉浮层，之后手势彻底失效', () => {
  const s = stage();
  const m = c.mount({ doc: s.doc, win: s.win, source: () => ({ levels: LEVELS, index: 1 }), commit: async () => ({ ok: true }) });
  s.label.dispatchEvent(pointer('pointerdown', 200));
  s.label.dispatchEvent(pointer('pointermove', 260));
  assert.equal(find(s.doc, 'data-adg-es-root').length, 1);
  m.dispose();
  assert.equal(find(s.doc, 'data-adg-es-root').length, 0, '浮层要摘干净');
  assert.equal(s.doc.listeners.get('pointerdown')?.length ?? 0, 0, 'document 上的监听要解绑');
  const before = find(s.doc, 'data-adg-es-root').length;
  s.label.dispatchEvent(pointer('pointerdown', 200));
  s.label.dispatchEvent(pointer('pointermove', 400));
  assert.equal(find(s.doc, 'data-adg-es-root').length, before);
});
