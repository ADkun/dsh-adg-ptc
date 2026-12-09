// 执行层用例：配一套极简 DOM 替身，真跑 mount()，钉住那些文本 grep 抓不到的运行时行为
// （切换会话起还原循环、滚动防抖落盘、贴底不记、用户一动收手、卸载解绑）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { loaded } from './load-client.mjs';

const c = loaded.client;

// ── 选择器：只支持本插件用到的 [attr] / [attr="v"]，以及 tag ──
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
function walk(node, visit) { for (const c2 of node.childNodes) { if (c2.nodeType === 1) { visit(c2); walk(c2, visit); } } }

class El {
  constructor(tag, doc) {
    this.nodeType = 1; this.tagName = String(tag); this.ownerDocument = doc;
    this.attrs = new Map(); this.childNodes = []; this.parentNode = null; this.listeners = new Map();
    this.scrollTop = 0; this.scrollHeight = 0; this.clientHeight = 0;
    this._rect = { top: 0, left: 0, right: 200, bottom: 200, width: 200, height: 200 };
  }
  get isConnected() { let n = this; while (n) { if (n === this.ownerDocument) return true; n = n.parentNode; } return false; }
  setAttribute(k, v) { this.attrs.set(String(k), String(v)); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  hasAttribute(k) { return this.attrs.has(k); }
  removeAttribute(k) { this.attrs.delete(k); }
  appendChild(node) { if (node.parentNode) node.parentNode.removeChild(node); node.parentNode = this; this.childNodes.push(node); return node; }
  removeChild(node) { const i = this.childNodes.indexOf(node); if (i >= 0) this.childNodes.splice(i, 1); node.parentNode = null; return node; }
  getBoundingClientRect() { return this._rect; }
  addEventListener(t, h) { if (!this.listeners.has(t)) this.listeners.set(t, []); this.listeners.get(t).push(h); }
  removeEventListener(t, h) { const a = this.listeners.get(t) || []; const i = a.indexOf(h); if (i >= 0) a.splice(i, 1); }
  dispatch(t, ev) { const e = Object.assign({ type: t, target: this, currentTarget: this, preventDefault() {}, stopPropagation() {} }, ev || {}); for (const h of (this.listeners.get(t) || []).slice()) h(e); return e; }
  querySelectorAll(sel) { const out = []; walk(this, n => { if (n !== this && match(n, sel)) out.push(n); }); return out; }
  querySelector(sel) { const a = this.querySelectorAll(sel); return a.length ? a[0] : null; }
  closest(sel) { let n = this; while (n && n.nodeType === 1) { if (match(n, sel)) return n; n = n.parentNode; } return null; }
}

class Doc {
  constructor() {
    this.nodeType = 9; this.childNodes = []; this.visibilityState = 'visible'; this.hidden = false;
    this.body = new El('body', this); this.body.parentNode = this; this.childNodes.push(this.body);
  }
  createElement(t) { return new El(t, this); }
  querySelectorAll(sel) { const out = []; walk(this, n => { if (match(n, sel)) out.push(n); }); return out; }
  querySelector(sel) { const a = this.querySelectorAll(sel); return a.length ? a[0] : null; }
}

class Win {
  constructor() {
    this._t = 1000; this._tid = 0; this._rid = 0; this._timers = []; this._intervals = []; this._rafs = []; this._listeners = new Map();
    this.performance = { now: () => this._t };
    const store = new Map();
    this.localStorage = {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k),
    };
    const self = this;
    this.MutationObserver = class { constructor(cb) { this.cb = cb; } observe() {} disconnect() {} takeRecords() { return []; } };
  }
  setTimeout(fn, ms) { const id = ++this._tid; this._timers.push({ id, fn, due: this._t + (Number(ms) || 0) }); return id; }
  clearTimeout(id) { this._timers = this._timers.filter(x => x.id !== id); }
  setInterval(fn, ms) { const id = ++this._tid; this._intervals.push({ id, fn, ms: Number(ms) || 0, next: this._t + (Number(ms) || 0) }); return id; }
  clearInterval(id) { this._intervals = this._intervals.filter(x => x.id !== id); }
  requestAnimationFrame(fn) { const id = ++this._rid; this._rafs.push({ id, fn }); return id; }
  cancelAnimationFrame(id) { this._rafs = this._rafs.filter(x => x.id !== id); }
  addEventListener(t, h) { if (!this._listeners.has(t)) this._listeners.set(t, []); this._listeners.get(t).push(h); }
  removeEventListener(t, h) { const a = this._listeners.get(t) || []; const i = a.indexOf(h); if (i >= 0) a.splice(i, 1); }
  advance(ms) {
    this._t += ms;
    const due = this._timers.filter(x => x.due <= this._t);
    this._timers = this._timers.filter(x => x.due > this._t);
    for (const x of due) x.fn();
    for (const iv of this._intervals) { while (iv.next <= this._t) { iv.fn(); iv.next += iv.ms; } }
  }
  flushRaf(rounds = 60) {
    for (let i = 0; i < rounds; i += 1) {
      if (this._rafs.length === 0) break;
      const q = this._rafs; this._rafs = []; this._t += 16;
      for (const x of q) x.fn(this._t);
    }
  }
}

// 建一个「一个会话、一个滚动容器、若干锚点行」的场景。行坐标是内容坐标（绝对），
// getBoundingClientRect 现算 = base - scrollTop，模拟真实滚动。
function scene(opts) {
  const doc = new Doc();
  const host = doc.createElement('div'); host.setAttribute('data-conversation-session', opts.session); doc.body.appendChild(host);
  const scroller = doc.createElement('div'); scroller.setAttribute('data-conversation-scroll', ''); host.appendChild(scroller);
  scroller.scrollHeight = opts.scrollHeight; scroller.clientHeight = opts.clientHeight; scroller.scrollTop = opts.scrollTop || 0;
  scroller._rect = { top: 0, left: 0, right: 200, bottom: opts.clientHeight, width: 200, height: opts.clientHeight };
  for (const r of opts.rows) {
    const el = doc.createElement('div'); el.setAttribute('data-chat-anchor-key', r.key);
    el.getBoundingClientRect = () => ({ top: r.top - scroller.scrollTop, bottom: r.bottom - scroller.scrollTop, left: 0, right: 200, width: 200, height: r.bottom - r.top });
    scroller.appendChild(el);
  }
  const root = doc.createElement('div'); if (opts.following) root.setAttribute('data-chat-following-tail', ''); scroller.appendChild(root);
  return { doc, host, scroller, root };
}
function seed(win, map) { win.localStorage.setItem(c.STORE_KEY, JSON.stringify({ v: 1, s: map })); }
function stored(win) { return c.parseStore(win.localStorage.getItem(c.STORE_KEY)); }

const ROWS = [
  { key: 'r1', top: 0, bottom: 40 },
  { key: 'r2', top: 40, bottom: 80 },
  { key: 'r3', top: 80, bottom: 120 },
];

test('滚动后防抖落盘：记下最上面可见行 + 行内偏移 + scrollTop', () => {
  const win = new Win();
  const s = scene({ session: 'A', rows: ROWS, scrollHeight: 500, clientHeight: 200, scrollTop: 0 });
  const m = c.mount({ doc: s.doc, win: win });
  s.scroller.scrollTop = 50;
  s.scroller.dispatch('scroll');
  win.advance(200); // 越过 180ms 防抖
  const map = stored(win);
  assert.deepEqual({ a: map.A.a, o: map.A.o, t: map.A.t }, { a: 'r2', o: -10, t: 50 });
  assert.equal(typeof map.A.u, 'number');
  m.dispose();
});

test('贴近底部不记忆：先记一条，滚到底后自动抹掉', () => {
  const win = new Win();
  const s = scene({ session: 'A', rows: ROWS, scrollHeight: 500, clientHeight: 200, scrollTop: 0 });
  const m = c.mount({ doc: s.doc, win: win });
  // 先滚到中间，落盘一条
  s.scroller.scrollTop = 50; s.scroller.dispatch('scroll'); win.advance(200);
  assert.ok(stored(win).A, '应先记下 A');
  // 再滚到底部，落盘时应删掉（底部=默认行为，不留记忆）
  s.scroller.scrollTop = 300; s.scroller.dispatch('scroll'); win.advance(200);
  assert.deepEqual(stored(win), {});
  m.dispose();
});

test('会话打开后还原：把视图从底部拉回到保存的锚点', () => {
  const win = new Win();
  seed(win, { A: { a: 'r2', o: -10, t: 50, u: 1 } });
  // dsh 刚打开：先落到底（scrollTop=300）且还在贴尾
  const s = scene({ session: 'A', rows: ROWS, scrollHeight: 500, clientHeight: 200, scrollTop: 300, following: true });
  const m = c.mount({ doc: s.doc, win: win });
  // dsh 约 500ms 后采样、放弃贴尾 -> 贴尾标记消失
  s.root.removeAttribute('data-chat-following-tail');
  win.flushRaf();
  // 目标：r2 行顶对齐到视口顶偏移 -10 -> scrollTop 50
  assert.ok(Math.abs(s.scroller.scrollTop - 50) <= 1, '还原后 scrollTop=' + s.scroller.scrollTop);
  m.dispose();
});

test('没有记忆就交给默认：不还原，保持 dsh 的落底', () => {
  const win = new Win();
  const s = scene({ session: 'A', rows: ROWS, scrollHeight: 500, clientHeight: 200, scrollTop: 300 });
  const m = c.mount({ doc: s.doc, win: win });
  win.flushRaf();
  assert.equal(s.scroller.scrollTop, 300);
  m.dispose();
});

test('用户一动就收手：还原途中滚轮 -> 放弃还原', () => {
  const win = new Win();
  seed(win, { A: { a: 'r2', o: -10, t: 50, u: 1 } });
  const s = scene({ session: 'A', rows: ROWS, scrollHeight: 500, clientHeight: 200, scrollTop: 300, following: true });
  const m = c.mount({ doc: s.doc, win: win });
  s.scroller.dispatch('wheel', {}); // 用户滚动意图
  win.flushRaf();
  assert.equal(s.scroller.scrollTop, 300, '用户一动后不应再被程序拉走');
  m.dispose();
});

test('切换会话：新会话有记忆才还原', () => {
  const win = new Win();
  const s = scene({ session: 'A', rows: ROWS, scrollHeight: 500, clientHeight: 200, scrollTop: 0 });
  const m = c.mount({ doc: s.doc, win: win }); // A 无记忆
  // 切到 B：B 在存储里有记忆，且 dsh 把 B 落到底
  seed(win, { B: { a: 'r2', o: -10, t: 50, u: 1 } });
  s.host.setAttribute('data-conversation-session', 'B');
  s.scroller.scrollTop = 300;
  s.root.setAttribute('data-chat-following-tail', '');
  m.refresh();
  s.root.removeAttribute('data-chat-following-tail');
  win.flushRaf();
  assert.ok(Math.abs(s.scroller.scrollTop - 50) <= 1, '切到 B 后应还原到 50，实际 ' + s.scroller.scrollTop);
  m.dispose();
});

test('卸载后解绑：dispose 之后滚动不再写盘', () => {
  const win = new Win();
  const s = scene({ session: 'A', rows: ROWS, scrollHeight: 500, clientHeight: 200, scrollTop: 0 });
  const m = c.mount({ doc: s.doc, win: win });
  m.dispose();
  s.scroller.scrollTop = 50;
  s.scroller.dispatch('scroll');
  win.advance(400);
  assert.deepEqual(stored(win), {});
});


test('锚点行晚到且越过原始时限：内容增长顺延窗口，行出现后仍对齐', () => {
  const win = new Win();
  const s = scene({ session: 'A', rows: [], scrollHeight: 300, clientHeight: 200, scrollTop: 0 });
  seed(win, { A: { a: 'r2', o: -10, t: 50, u: 1 } });
  const m = c.mount({ doc: s.doc, win: win });
  win.flushRaf(60);                        // ~960ms：行未渲染，回退到 t=50，且不得判落位
  assert.equal(s.scroller.scrollTop, 50);
  s.scroller.scrollHeight = 600;           // 内容变高 -> 窗口顺延（此刻仍 < 1600ms）
  win.flushRaf(70);                        // 推进到 ~2080ms：越过原始 1600ms，靠顺延仍活着
  assert.equal(s.scroller.scrollTop, 50);  // 仍回退在 t；若没顺延此处已收手，后面就不会对齐
  const row = s.doc.createElement('div');
  row.setAttribute('data-chat-anchor-key', 'r2');
  row.getBoundingClientRect = () => ({ top: 600 - s.scroller.scrollTop, bottom: 640 - s.scroller.scrollTop, left: 0, right: 200, width: 200, height: 40 });
  s.scroller.appendChild(row);
  s.scroller.scrollHeight = 1000;          // 再次变高，顺延
  win.flushRaf(20);
  assert.equal(s.scroller.scrollTop, 610); // desiredTop = row.top - o = 600 - (-10)
  m.dispose();
});

test('锚点行始终不出现：还原有界收手、退回原始 t，不无限重试', () => {
  const win = new Win();
  const s = scene({ session: 'A', rows: [], scrollHeight: 500, clientHeight: 200, scrollTop: 0 });
  seed(win, { A: { a: 'r2', o: -10, t: 50, u: 1 } });
  const m = c.mount({ doc: s.doc, win: win });
  win.flushRaf(300);                       // ~4800ms，远超 1600ms 窗口
  assert.equal(s.scroller.scrollTop, 50);
  assert.equal(win._rafs.length, 0);       // 已收手、rAF 队列排空，不无限重试
  m.dispose();
});
