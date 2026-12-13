// 浏览器半边的用例：几何（四条命中带贴外/贴边退回内侧）、答复解析、悬停文案，
// 以及真跑一次 mount —— 拿到绿光晕、点一下变同形灰光晕、悬停浮出提示、子代理会话只读。
import test from 'node:test';
import assert from 'node:assert/strict';

import { loaded } from './load-client.mjs';

const c = loaded.client;

// ── 极简 DOM 替身：只支持本插件用到的选择器与动作 ──
function match(el, sel) {
  const s = String(sel).trim();
  let m = /^\[([a-z0-9-]+)(?:="([^"]*)")?\]$/i.exec(s);
  if (m) {
    const v = el.getAttribute(m[1]);
    if (v === null) return false;
    if (m[2] !== undefined && v !== m[2]) return false;
    return true;
  }
  m = /^([a-z][a-z0-9-]*)$/i.exec(s);
  if (m) return el.tagName.toLowerCase() === m[1].toLowerCase();
  return false;
}
function walk(node, visit) {
  for (const child of node.childNodes) {
    if (child.nodeType === 1) {
      visit(child);
      walk(child, visit);
    }
  }
}

class El {
  constructor(tag, doc) {
    this.nodeType = 1;
    this.tagName = String(tag);
    this.ownerDocument = doc;
    this.attrs = new Map();
    this.childNodes = [];
    this.parentNode = null;
    this.listeners = new Map();
    this.style = { cssText: '' };
    this.textContent = '';
    this._rect = { top: 0, left: 0, right: 200, bottom: 200, width: 200, height: 200 };
  }
  setAttribute(k, v) { this.attrs.set(String(k), String(v)); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  removeAttribute(k) { this.attrs.delete(k); }
  appendChild(node) {
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }
  removeChild(node) {
    const i = this.childNodes.indexOf(node);
    if (i >= 0) this.childNodes.splice(i, 1);
    node.parentNode = null;
    return node;
  }
  getBoundingClientRect() { return this._rect; }
  addEventListener(t, h) {
    if (!this.listeners.has(t)) this.listeners.set(t, []);
    this.listeners.get(t).push(h);
  }
  removeEventListener(t, h) {
    const a = this.listeners.get(t) || [];
    const i = a.indexOf(h);
    if (i >= 0) a.splice(i, 1);
  }
  dispatch(t, ev) {
    const e = Object.assign({ type: t, target: this, currentTarget: this, preventDefault() {}, stopPropagation() {} }, ev || {});
    for (const h of (this.listeners.get(t) || []).slice()) h(e);
    return e;
  }
  querySelectorAll(sel) {
    const out = [];
    walk(this, (n) => { if (n !== this && match(n, sel)) out.push(n); });
    return out;
  }
  querySelector(sel) {
    const a = this.querySelectorAll(sel);
    return a.length ? a[0] : null;
  }
  closest(sel) {
    let n = this;
    while (n && n.nodeType === 1) {
      if (match(n, sel)) return n;
      n = n.parentNode;
    }
    return null;
  }
}

class Doc {
  constructor() {
    this.nodeType = 9;
    this.childNodes = [];
    // 真文档有 head：样式表落在那里，所以 body 里只剩光晕 + 提示 + 四条命中带。
    this.head = new El('head', this);
    this.head.parentNode = this;
    this.childNodes.push(this.head);
    this.body = new El('body', this);
    this.body.parentNode = this;
    this.childNodes.push(this.body);
  }
  createElement(t) { return new El(t, this); }
  querySelectorAll(sel) {
    const out = [];
    walk(this, (n) => { if (match(n, sel)) out.push(n); });
    return out;
  }
  querySelector(sel) {
    const a = this.querySelectorAll(sel);
    return a.length ? a[0] : null;
  }
}

class Win {
  constructor() {
    this.innerWidth = 1280;
    this.innerHeight = 800;
    this._timers = new Map();
    this._intervals = new Map();
    this._tid = 0;
    this._listeners = new Map();
    this.MutationObserver = class { constructor(cb) { this.cb = cb; } observe() {} disconnect() {} };
  }
  setTimeout(fn) { const id = ++this._tid; this._timers.set(id, fn); return id; }
  clearTimeout(id) { this._timers.delete(id); }
  setInterval(fn) { const id = ++this._tid; this._intervals.set(id, fn); return id; }
  clearInterval(id) { this._intervals.delete(id); }
  requestAnimationFrame(fn) { fn(0); return ++this._tid; }
  getComputedStyle(node) {
    const radius = node && typeof node.getAttribute === 'function' && node.getAttribute('data-composer-card') !== null ? '28px' : '0px';
    return { borderRadius: radius };
  }
  addEventListener(t, h) {
    if (!this._listeners.has(t)) this._listeners.set(t, []);
    this._listeners.get(t).push(h);
  }
  removeEventListener(t, h) {
    const a = this._listeners.get(t) || [];
    const i = a.indexOf(h);
    if (i >= 0) a.splice(i, 1);
  }
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

function scene(options) {
  const opts = options || {};
  const doc = new Doc();
  const content = doc.createElement('div');
  content.setAttribute('data-conversation-content', '');
  content.setAttribute('data-conversation-session', opts.session || 'S1');
  content._rect = { left: 100, top: 100, right: 700, bottom: 500, width: 600, height: 400 };
  doc.body.appendChild(content);
  let card = null;
  if (opts.card !== false) {
    // 光晕画在输入框那张圆角卡片上，不是消息区。
    const seat = doc.createElement('div');
    seat.setAttribute('data-composer-seat', '');
    card = doc.createElement('div');
    card.setAttribute('data-composer-card', '');
    card._rect = { left: 260, top: 560, right: 1160, bottom: 640, width: 900, height: 80 };
    seat.appendChild(card);
    doc.body.appendChild(seat);
  }
  return { doc, content, card, seat: card && card.parentNode };
}

function fakeFetch(answer) {
  const calls = [];
  const fetchImpl = (url, init) => {
    calls.push({ url: url, init: init });
    const payload = typeof answer === 'function' ? answer(url, init) : answer;
    return Promise.resolve({ ok: true, json: () => Promise.resolve(payload) });
  };
  return { calls, fetchImpl };
}

function bandNode(m, side) {
  const found = m.dom().bands.filter((b) => b.side === side)[0];
  return found.node;
}

test('bandsOf：四条带贴在矩形外面 6px', () => {
  const rect = { left: 100, top: 100, right: 700, bottom: 500, width: 600, height: 400 };
  const bands = c.bandsOf(rect, { width: 1280, height: 800 }, 6);
  const bySide = {};
  for (const b of bands) bySide[b.side] = b;
  assert.deepEqual(bands.map((b) => b.side), ['top', 'bottom', 'left', 'right']);
  assert.deepEqual([bySide.top.left, bySide.top.top, bySide.top.width, bySide.top.height], [100, 94, 600, 6]);
  assert.deepEqual([bySide.bottom.left, bySide.bottom.top], [100, 500]);
  assert.deepEqual([bySide.left.left, bySide.left.width, bySide.left.height], [94, 6, 400]);
  assert.deepEqual([bySide.right.left, bySide.right.width], [700, 6]);
});

test('bandsOf：贴到视口边时退回内侧（否则根本点不到），视口未知时一律在外', () => {
  const flush = { left: 0, top: 0, right: 1280, bottom: 800, width: 1280, height: 800 };
  const bands = c.bandsOf(flush, { width: 1280, height: 800 }, 6);
  const bySide = {};
  for (const b of bands) bySide[b.side] = b;
  assert.equal(bySide.top.top, 0);
  assert.equal(bySide.left.left, 0);
  assert.equal(bySide.right.left, 1274);
  assert.equal(bySide.bottom.top, 794);

  const loose = c.bandsOf({ left: 300, top: 300, right: 900, bottom: 700, width: 600, height: 400 }, {}, 6);
  assert.equal(loose.length, 4);
  assert.equal(loose[0].top, 294);
});

test('mount：没有输入框那张卡片就不画（比如非对话视图）', async () => {
  const s = scene({ card: false });
  const win = new Win();
  const fake = fakeFetch({ ok: true, on: true, source: 'self' });
  const m = c.mount({ doc: s.doc, win: win, fetchImpl: fake.fetchImpl });
  await tick();
  assert.equal(m.dom().ring.style.cssText.includes('display:none'), true);
  for (const band of m.dom().bands) assert.equal(band.node.style.cssText.includes('display:none'), true);
  m.dispose();
});

test('stateOf / hintFor：形状不对当「不知道」；继承态说明只读', () => {
  assert.equal(c.stateOf(null), null);
  assert.equal(c.stateOf({ ok: true }), null);
  assert.equal(c.stateOf({ ok: false, on: true }), null);
  assert.deepEqual(c.stateOf({ ok: true, on: true, source: 'self' }), { on: true, inherited: false });
  assert.deepEqual(c.stateOf({ ok: true, on: false, source: 'parent' }), { on: false, inherited: true });

  assert.equal(c.hintFor(null, false), '');
  assert.equal(c.hintFor({ on: true, inherited: false }, false), '超能已开 · 点关');
  assert.equal(c.hintFor({ on: false, inherited: false }, false), '超能已关 · 点开');
  assert.equal(c.hintFor({ on: false, inherited: true }, false), '超能已关 · 随父会话（只读）');
  assert.equal(c.hintFor({ on: true, inherited: false }, true), '超能 · 切换中');
});

test('CSS：关闭态与开启态同形同宽、只换颜色（灰底 → 悬停转绿）', () => {
  const css = c.CSS;
  assert.match(css, /\[data-on="1"\]\{[^}]*border:1\.5px solid #22c55e[^}]*box-shadow:0 0 18px/);
  assert.match(css, /\[data-on="0"\]\{[^}]*border:1\.5px solid rgba\(148,163,184,[^)]*\)[^}]*box-shadow:0 0 18px/);
  assert.match(css, /\[data-on="0"\]\[data-hover="1"\]\{[^}]*border-color:#22c55e/);
});

test('mount：开着画绿光晕；点一下写关、立刻变灰色光晕；悬停浮出提示', async () => {
  const s = scene();
  const win = new Win();
  let answer = { ok: true, on: true, source: 'self' };
  const fake = fakeFetch((url, init) => {
    if (init && init.method === 'POST') {
      const body = JSON.parse(init.body);
      answer = { ok: true, on: body.on, source: 'self' };
      return answer;
    }
    return answer;
  });

  const m = c.mount({ doc: s.doc, win: win, fetchImpl: fake.fetchImpl });
  await tick();
  assert.equal(m.dom().ring.getAttribute('data-on'), '1');
  assert.deepEqual(m.state(), { on: true, inherited: false });
  assert.equal(fake.calls.length, 1);
  assert.match(fake.calls[0].url, /^\/api\/adg-super-power\/session\?id=S1$/);

  const top = bandNode(m, 'top');
  top.dispatch('mouseenter');
  assert.equal(m.dom().hint.getAttribute('data-show'), '1');
  assert.equal(m.dom().hint.textContent, '超能已开 · 点关');

  top.dispatch('click');
  await tick();
  await tick();
  assert.equal(fake.calls.length, 2);
  assert.equal(fake.calls[1].init.method, 'POST');
  assert.deepEqual(JSON.parse(fake.calls[1].init.body), { id: 'S1', on: false });
  assert.equal(m.dom().ring.getAttribute('data-on'), '0');
  // 光晕的框跟着输入框卡片走（left:260px），并沿用卡片自己的圆角（28px）。
  assert.equal(m.dom().ring.style.cssText.includes('left:260px'), true);
  assert.equal(m.dom().ring.style.cssText.includes('border-radius:28px'), true);

  top.dispatch('mouseenter');
  assert.equal(m.dom().hint.textContent, '超能已关 · 点开');
  m.dispose();
});

test('mount：子代理会话跟着父会话（继承态只读，点了不发生写）', async () => {
  const s = scene({ session: 'kid-1' });
  const win = new Win();
  const fake = fakeFetch({ ok: true, on: false, source: 'parent' });
  const m = c.mount({ doc: s.doc, win: win, fetchImpl: fake.fetchImpl });
  await tick();
  assert.deepEqual(m.state(), { on: false, inherited: true });
  assert.equal(bandNode(m, 'right').getAttribute('data-readonly'), '1');

  bandNode(m, 'right').dispatch('mouseenter');
  assert.equal(m.dom().hint.textContent, '超能已关 · 随父会话（只读）');

  bandNode(m, 'right').dispatch('click');
  await tick();
  assert.equal(fake.calls.length, 1, '只读会话不许发写请求');
  m.dispose();
});

test('mount：拿不到答复就不画（不显示可能相反的颜色）；卸载后节点全部撤走', async () => {
  const s = scene();
  const win = new Win();
  const failing = () => Promise.resolve({ ok: false, json: () => Promise.resolve(null) });
  const m = c.mount({ doc: s.doc, win: win, fetchImpl: failing });
  await tick();
  assert.equal(m.state(), null);
  assert.equal(m.dom().ring.getAttribute('data-on'), '0');

  // body 里本来就有 content 与 composer seat 两个节点，本插件再加 ring + hint + 四条带。
  assert.equal(s.doc.body.childNodes.length, 8);
  m.dispose();
  assert.equal(s.doc.body.childNodes.length, 2, '卸载后只剩页面自己的内容节点与输入框');
  assert.equal(s.doc.body.childNodes[0], s.content);
  assert.equal(s.doc.body.childNodes[1], s.seat);
});
