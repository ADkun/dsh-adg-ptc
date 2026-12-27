// 浏览器半边的用例：几何（四条命中带贴外/贴边退回内侧）、答复解析、悬停文案，
// 以及真跑一次 mount —— 拿到开启态主题色光晕、点一下转关闭态微光、悬停浮出提示、子代理会话只读。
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
    const winSelf = this;
    this.MutationObserver = class {
      constructor(cb) { this.cb = cb; winSelf._observer = this; this.opts = {}; }
      observe(target, opts) { this.opts = opts || {}; }
      disconnect() {}
    };
  }
  setTimeout(fn) { const id = ++this._tid; this._timers.set(id, fn); return id; }
  clearTimeout(id) { this._timers.delete(id); }
  setInterval(fn) { const id = ++this._tid; this._intervals.set(id, fn); return id; }
  clearInterval(id) { this._intervals.delete(id); }
  requestAnimationFrame(fn) { fn(0); return ++this._tid; }
  getComputedStyle(node) {
    const isCard = node && typeof node.getAttribute === 'function' && node.getAttribute('data-composer-card') !== null;
    return { borderRadius: isCard ? (node._radius || '28px') : '0px' };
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
    card._radius = opts.radius || '28px';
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

function styleProps(node) {
  const out = {};
  for (const part of node.style.cssText.split(';')) {
    const i = part.indexOf(':');
    if (i > 0) out[part.slice(0, i)] = part.slice(i + 1);
  }
  return out;
}

function rectOf(node) {
  const p = styleProps(node);
  const left = parseFloat(p.left);
  const top = parseFloat(p.top);
  const width = parseFloat(p.width);
  const height = parseFloat(p.height);
  return { left, top, width, height, right: left + width, bottom: top + height };
}

function ruleBody(css, selector) {
  for (const rule of css.split('}')) {
    const i = rule.indexOf('{');
    if (i < 0) continue;
    const sels = rule.slice(0, i).split(',').map((s) => s.trim());
    if (sels.includes(selector)) return rule.slice(i + 1);
  }
  return '';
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

test('covered：卡片正中命中卡片（或其子孙）就算露着；命中别的东西就算被盖住；判不了一律当没盖住', () => {
  const card = new El('div', null);
  const child = new El('span', null);
  card.appendChild(child);
  const outside = new El('div', null);
  const box = { left: 0, top: 0, width: 100, height: 40 };
  // 判不了：没有 elementFromPoint / 返回空 / 点在视口外 —— 一律不判为被盖住（保持原样绘制）。
  assert.equal(c.covered({}, card, box), false);
  assert.equal(c.covered({ elementFromPoint: () => null }, card, box), false);
  assert.equal(c.covered({ elementFromPoint: () => outside }, card, { left: -200, top: 0, width: 100, height: 40 }), false);
  // 命中卡片自己、或卡片子孙 → 露着。
  assert.equal(c.covered({ elementFromPoint: () => card }, card, box), false);
  assert.equal(c.covered({ elementFromPoint: () => child }, card, box), false);
  // 命中卡片外的某个层（抽屉 / 遮罩 / 弹层）→ 被盖住。
  assert.equal(c.covered({ elementFromPoint: () => outside }, card, box), true);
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

test('CSS：开启/关闭态用主题变量三层柔光，命中带 hover 不铺底色而光晕悬停变强', () => {
  const css = c.CSS;
  const ringOn = '[data-adg-sp-ring][data-on="1"]';
  const ringOff = '[data-adg-sp-ring][data-on="0"]';
  const onBody = ruleBody(css, ringOn);
  const offBody = ruleBody(css, ringOff);
  assert.ok(onBody.includes('var(--dsw-alias-state-success-primary,#22c55e)'), '开启态用主题成功色变量');
  assert.equal(onBody.split('color-mix(').length - 1, 3, '开启态是三层 box-shadow 柔光');
  assert.ok(!onBody.includes('border:'), '开启态不画硬描边');
  assert.ok(offBody.includes('var(--dsw-alias-label-primary,#f9fafb)'), '关闭态用 label-primary 变量');
  assert.ok(offBody.includes('box-shadow:') && !offBody.includes('box-shadow:none'), '关闭态有可见外发光');
  assert.ok(!css.includes('rgba(148,163,184,.95)'), '不再有旧灰边');
  assert.ok(!/box-shadow:0 0 18px/.test(css), '不再有旧 18px 灰雾');

  // 「不发生」：命中带除透明底外不铺任何背景色（含 hover）；
  // 「发生」：cursor:pointer 仍在，且悬停时 ring 光效相对非悬停发生变化并转主题成功色。
  const bandBodies = [];
  for (const rule of css.split('}')) {
    const i = rule.indexOf('{');
    if (i < 0) continue;
    if (rule.slice(0, i).split(',').some((s) => s.trim().startsWith('[data-adg-sp-band'))) bandBodies.push(rule.slice(i + 1));
  }
  assert.ok(bandBodies.length >= 1);
  for (const body of bandBodies) {
    for (const decl of body.split(';')) {
      if (decl.trim().startsWith('background')) assert.equal(decl.trim(), 'background:transparent');
    }
  }
  assert.ok(css.includes('[data-adg-sp-band][data-readonly="0"]{cursor:pointer}'));
  const hoverOn = ruleBody(css, '[data-adg-sp-ring][data-on="1"][data-hover="1"]');
  const hoverOff = ruleBody(css, '[data-adg-sp-ring][data-on="0"][data-hover="1"]');
  assert.ok(hoverOn && hoverOff && hoverOn === hoverOff, '开与关悬停时都有 ring 光效规则');
  assert.ok(boxShadowOf(hoverOn) !== boxShadowOf(onBody), '悬停光晕与开启态非悬停光效不同');
  assert.ok(boxShadowOf(hoverOff) !== boxShadowOf(offBody), '关闭态悬停光晕与关闭态非悬停光效不同');
  assert.ok(hoverOff.includes('var(--dsw-alias-state-success-primary,#22c55e)'), '关闭态悬停转主题色');
});

function boxShadowOf(body) {
  const m = /box-shadow:([^;]*)/.exec(body);
  return m ? m[1] : '';
}

test('mount：光晕外扩离开卡片边框（28px 圆角外扩 4px，0px 直角外扩 3px 且保持 0px）', async () => {
  const round = scene({ radius: '28px' });
  const m1 = c.mount({ doc: round.doc, win: new Win(), fetchImpl: fakeFetch({ ok: true, on: true, source: 'self' }).fetchImpl });
  await tick();
  const p1 = styleProps(m1.dom().ring);
  assert.deepEqual([p1.left, p1.top, p1.width, p1.height, p1['border-radius']], ['256px', '556px', '908px', '88px', '32px']);
  m1.dispose();

  const square = scene({ radius: '0px' });
  const m0 = c.mount({ doc: square.doc, win: new Win(), fetchImpl: fakeFetch({ ok: true, on: true, source: 'self' }).fetchImpl });
  await tick();
  const p0 = styleProps(m0.dom().ring);
  assert.deepEqual([p0.left, p0.top, p0.width, p0.height, p0['border-radius']], ['257px', '557px', '906px', '86px', '0px']);
  m0.dispose();
});

test('mount：光环亮芯落在命中带覆盖内，且四条带不侵入卡片内部（开与关都可点）', async () => {
  for (const radius of ['28px', '0px']) {
    for (const initialOn of [true, false]) {
      const s = scene({ radius });
      const m = c.mount({ doc: s.doc, win: new Win(), fetchImpl: fakeFetch({ ok: true, on: initialOn, source: 'self' }).fetchImpl });
      await tick();
      assert.equal(m.dom().ring.getAttribute('data-on'), initialOn ? '1' : '0');
      const ring = rectOf(m.dom().ring);
      const bySide = {};
      for (const b of m.dom().bands) bySide[b.side] = rectOf(b.node);
      assert.ok(bySide.top.bottom <= 560, 'top 带不侵入卡片内部');
      assert.ok(bySide.bottom.top >= 640, 'bottom 带不侵入卡片内部');
      assert.ok(bySide.left.right <= 260, 'left 带不侵入卡片内部');
      assert.ok(bySide.right.left >= 1160, 'right 带不侵入卡片内部');
      assert.ok(ring.top - 1 >= bySide.top.top && ring.top + 1 <= bySide.top.bottom, '上沿亮芯被 top 带覆盖');
      assert.ok(ring.bottom - 1 >= bySide.bottom.top && ring.bottom + 1 <= bySide.bottom.bottom, '下沿亮芯被 bottom 带覆盖');
      assert.ok(ring.left - 1 >= bySide.left.left && ring.left + 1 <= bySide.left.right, '左沿亮芯被 left 带覆盖');
      assert.ok(ring.right - 1 >= bySide.right.left && ring.right + 1 <= bySide.right.right, '右沿亮芯被 right 带覆盖');
      m.dispose();
    }
  }
});

test('mount：开着画主题色光晕；点一下写关、立刻转关闭态微光；悬停浮出提示', async () => {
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
  // mount 先拉一次快捷键配置（/config）再拉会话状态（/session），这里只数会话那条。
  const sessionGets = fake.calls.filter((call) => /^\/api\/adg-super-power\/session\?id=S1$/.test(call.url));
  assert.equal(sessionGets.length, 1);

  const top = bandNode(m, 'top');
  top.dispatch('mouseenter');
  assert.equal(m.dom().hint.getAttribute('data-show'), '1');
  assert.equal(m.dom().hint.textContent, '超能已开 · 点关');

  top.dispatch('click');
  await tick();
  await tick();
  const posts = fake.calls.filter((call) => call.init && call.init.method === 'POST');
  assert.equal(posts.length, 1);
  assert.deepEqual(JSON.parse(posts[0].init.body), { id: 'S1', on: false });
  assert.equal(m.dom().ring.getAttribute('data-on'), '0');
  // 光晕框外扩在输入框卡片外 4px，圆角随卡片半径 +4。
  assert.equal(m.dom().ring.style.cssText.includes('left:256px'), true);
  assert.equal(m.dom().ring.style.cssText.includes('border-radius:32px'), true);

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
  assert.equal(fake.calls.filter((call) => call.init && call.init.method === 'POST').length, 0, '只读会话不许发写请求');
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

test('mount：输入框被侧边栏抽屉等整块盖住时撤掉光晕，撤掉后重新画出来（不糊在别人上面）', async () => {
  const s = scene();
  const win = new Win();
  const fake = fakeFetch({ ok: true, on: true, source: 'self' });
  const m = c.mount({ doc: s.doc, win: win, fetchImpl: fake.fetchImpl });
  await tick();
  // 初始没有 elementFromPoint（判不了）→ 照常画。
  assert.equal(m.dom().ring.getAttribute('data-on'), '1');
  assert.equal(m.dom().ring.style.cssText.includes('display:none'), false);

  // 抽屉展开：卡片正中命中的是遮罩（卡片外的东西）→ 判为被盖住 → 光晕与命中带全撤。
  const mask = s.doc.createElement('div');
  s.doc.elementFromPoint = () => mask;
  m.refresh();
  assert.equal(m.dom().ring.style.cssText.includes('display:none'), true, '被盖住时不再画光晕');
  for (const band of m.dom().bands) assert.equal(band.node.style.cssText.includes('display:none'), true);

  // 抽屉收起：卡片重新露在最上面 → 光晕与命中带回来。
  s.doc.elementFromPoint = () => s.card;
  m.refresh();
  assert.equal(m.dom().ring.style.cssText.includes('display:none'), false, '重新露出后光晕回来');
  assert.equal(m.dom().ring.getAttribute('data-on'), '1');
  for (const band of m.dom().bands) assert.equal(band.node.style.cssText.includes('display:none'), false);
  m.dispose();
});
test('mount：抽屉开合的两个属性进了 MutationObserver 白名单，且观察器回调即撤（展开侧栏不残留半秒）', async () => {
  const s = scene();
  const win = new Win();
  const fake = fakeFetch({ ok: true, on: true, source: 'self' });
  const m = c.mount({ doc: s.doc, win: win, fetchImpl: fake.fetchImpl });
  await tick();
  const opts = (win._observer && win._observer.opts) || {};
  const filter = opts.attributeFilter || [];
  assert.ok(filter.includes('data-conversation-session'), '会话切换要触发重取');
  assert.ok(filter.includes('data-sidebar-collapsed'), '抽屉收起/展开要能触发重画（否则要等 600ms 才撤）');
  assert.ok(filter.includes('data-sidebar-drawer'), '抽屉出现要能触发重画');
  assert.equal(opts.subtree, true);

  // 抽屉展开：只让观察器回调（不手动 refresh），rAF 内就应把光晕撤掉。
  s.doc.elementFromPoint = () => s.doc.createElement('div'); // 命中卡片外的层
  win._observer.cb();
  assert.equal(m.dom().ring.style.cssText.includes('display:none'), true, '观察器回调即撤，不等 600ms tick');
  m.dispose();
});

// ── 快捷键 ──────────────────────────────────────────────────────────────────

/** 触发挂在 window 上的某类监听（Win 只存不派发，这里补一个派发入口）。 */
function fireWindow(win, type, event) {
  const list = win._listeners.get(type) || [];
  for (const handler of list.slice()) {
    handler(Object.assign({ type: type, preventDefault() {}, stopPropagation() {} }, event || {}));
  }
}

test('matchesChord / shortcutState：形状校验与精确匹配（只认 event.code + 四个修饰键）', () => {
  const chord = { ctrl: true, alt: true, shift: true, meta: false, code: 'KeyS' };
  assert.equal(c.matchesChord(chord, { code: 'KeyS', ctrlKey: true, altKey: true, shiftKey: true, metaKey: false }), true);
  assert.equal(c.matchesChord(chord, { code: 'KeyS', ctrlKey: true, altKey: true, shiftKey: true, metaKey: true }), false, '多按 Meta 不算');
  assert.equal(c.matchesChord(chord, { code: 'KeyA', ctrlKey: true, altKey: true, shiftKey: true, metaKey: false }), false);
  assert.equal(c.matchesChord(null, {}), false);
  assert.equal(c.matchesChord(chord, null), false);

  assert.deepEqual(
    c.shortcutState({ ok: true, shortcut: { ctrl: true, alt: false, shift: false, meta: false, code: 'KeyA' } }),
    { ctrl: true, alt: false, shift: false, meta: false, code: 'KeyA' },
  );
  assert.equal(c.shortcutState({ ok: true, shortcut: { code: '' } }), null);
  assert.equal(c.shortcutState({ ok: false, shortcut: { code: 'KeyA' } }), null);
  assert.equal(c.shortcutState({ ok: true }), null);
  assert.equal(c.shortcutState(null), null);
});

test('mount：按快捷键即切换当前会话（等同点光晕）；不匹配的组合不触发', async () => {
  const s = scene();
  const win = new Win();
  let answer = { ok: true, on: true, source: 'self' };
  const fake = fakeFetch((url, init) => {
    if (String(url).indexOf('/config') >= 0) return { ok: true, shortcut: { ctrl: true, alt: true, shift: true, meta: false, code: 'KeyS' } };
    if (init && init.method === 'POST') {
      const body = JSON.parse(init.body);
      answer = { ok: true, on: body.on, source: 'self' };
      return answer;
    }
    return answer;
  });
  const m = c.mount({ doc: s.doc, win: win, fetchImpl: fake.fetchImpl });
  await tick();
  await tick();
  assert.deepEqual(m.shortcut(), { ctrl: true, alt: true, shift: true, meta: false, code: 'KeyS' });
  assert.equal(m.dom().ring.getAttribute('data-on'), '1');

  // 不匹配的组合：不触发（没有新 POST，光晕不变）。
  fireWindow(win, 'keydown', { code: 'KeyA', ctrlKey: true, altKey: true, shiftKey: true, metaKey: false });
  await tick();
  assert.equal(fake.calls.filter((call) => call.init && call.init.method === 'POST').length, 0);

  // 按住不放的自动重复（event.repeat=true）不触发，避免来回翻转。
  fireWindow(win, 'keydown', { code: 'KeyS', ctrlKey: true, altKey: true, shiftKey: true, metaKey: false, repeat: true });
  await tick();
  assert.equal(fake.calls.filter((call) => call.init && call.init.method === 'POST').length, 0, 'event.repeat 不触发');

  // 命中的组合：发一次 POST {id,on:false}，光晕转关闭态微光。
  fireWindow(win, 'keydown', { code: 'KeyS', ctrlKey: true, altKey: true, shiftKey: true, metaKey: false });
  await tick();
  await tick();
  const posts = fake.calls.filter((call) => call.init && call.init.method === 'POST');
  assert.equal(posts.length, 1);
  assert.deepEqual(JSON.parse(posts[0].init.body), { id: 'S1', on: false });
  assert.equal(m.dom().ring.getAttribute('data-on'), '0');
  m.dispose();
});

test('mount：只读（继承态）会话按快捷键不发写请求；卸载后键盘监听失效', async () => {
  const s = scene({ session: 'kid-1' });
  const win = new Win();
  const fake = fakeFetch((url) => {
    if (String(url).indexOf('/config') >= 0) return { ok: true, shortcut: { ctrl: true, alt: true, shift: true, meta: false, code: 'KeyS' } };
    return { ok: true, on: false, source: 'parent' };
  });
  const m = c.mount({ doc: s.doc, win: win, fetchImpl: fake.fetchImpl });
  await tick();
  await tick();
  fireWindow(win, 'keydown', { code: 'KeyS', ctrlKey: true, altKey: true, shiftKey: true, metaKey: false });
  await tick();
  assert.equal(fake.calls.filter((call) => call.init && call.init.method === 'POST').length, 0, '继承态只读，快捷键也不许写');
  m.dispose();
  assert.equal(win._listeners.get('keydown').length, 0, '卸载后键盘监听被撤走');
});

test('mount：设置页保存事件（adg:settings:saved）触发重取快捷键', async () => {
  const s = scene();
  const win = new Win();
  let chord = { ctrl: true, alt: true, shift: true, meta: false, code: 'KeyS' };
  const fake = fakeFetch((url) => {
    if (String(url).indexOf('/config') >= 0) return { ok: true, shortcut: chord };
    return { ok: true, on: true, source: 'self' };
  });
  const m = c.mount({ doc: s.doc, win: win, fetchImpl: fake.fetchImpl });
  await tick();
  await tick();
  assert.deepEqual(m.shortcut(), chord);
  // 设置页改了绑定 → 派发保存事件 → 本半边重取配置，拿到新的 code。
  chord = { ctrl: true, alt: false, shift: false, meta: false, code: 'KeyK' };
  fireWindow(win, 'adg:settings:saved', { detail: {} });
  await tick();
  await tick();
  assert.deepEqual(m.shortcut(), { ctrl: true, alt: false, shift: false, meta: false, code: 'KeyK' });
  m.dispose();
});

test('CSS：光晕与命中带的 z-index 高于输入框底座（composerSeat=9），否则被输入框/任务面板盖住', () => {
  const ring = /\[data-adg-sp-ring\]\{[^}]*z-index:(\d+)/.exec(c.CSS);
  const band = /\[data-adg-sp-band\]\{position:fixed;z-index:(\d+)/.exec(c.CSS);
  const hint = /\[data-adg-sp-hint\]\{position:fixed;z-index:(\d+)/.exec(c.CSS);
  assert.ok(ring, '光晕规则要有 z-index');
  assert.ok(Number(ring[1]) > 9, '光晕要比 composerSeat(9) 高，否则被底座/任务面板盖住');
  assert.ok(band, '命中带规则要有 z-index');
  assert.ok(Number(band[1]) > 9, '命中带要比 composerSeat(9) 高，否则点不到');
  assert.ok(hint && Number(hint[1]) > 9, '提示也要在底座之上');
  // 但不应高过应用弹层/菜单（100/1100），免得盖住对话框。
  assert.ok(Number(ring[1]) < 100, '光晕不要高过应用弹层');
});
