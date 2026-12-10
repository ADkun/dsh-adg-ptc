// 执行层用例：把 client.js 放进 node:vm 里真跑一遍 apply()，配一套极简 DOM 替身。
// 之所以要有这一层：契约用例只是对源码做文本 grep，抓不到「函数定义在 mount 里、却在 apply 里调用」
// 这类跨作用域缺陷 —— 那正是 9d1e01e 之前那条写失败路径的死因（运行时 ReferenceError）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const SOURCE = await readFile(new URL('../client.js', import.meta.url), 'utf8');

// ── 选择器：只支持本插件真正用到的那几种（tag[attr="v"]、[attr]、[attr^="v"]、.class、后代） ──
function parseSimple(text) {
  const out = { tag: null, attrs: [], classes: [] };
  let rest = text.trim();
  const tag = /^[a-z][a-z0-9-]*/i.exec(rest);
  if (tag) { out.tag = tag[0].toLowerCase(); rest = rest.slice(tag[0].length); }
  for (;;) {
    let m = /^\[([a-z0-9-]+)(?:([\^=])=?"?([^\]"]*)"?)?\]/i.exec(rest);
    if (m) {
      out.attrs.push({ name: m[1], op: m[2] || null, value: m[3] === undefined ? null : m[3] });
      rest = rest.slice(m[0].length);
      continue;
    }
    m = /^\.([A-Za-z0-9_-]+)/.exec(rest);
    if (m) { out.classes.push(m[1]); rest = rest.slice(m[0].length); continue; }
    break;
  }
  return out;
}

function matchesSimple(el, simple) {
  if (simple.tag !== null && el.tagName !== simple.tag) return false;
  for (const attr of simple.attrs) {
    const value = el.getAttribute(attr.name);
    if (value === null) return false;
    if (attr.op === '^' && !String(value).startsWith(attr.value)) return false;
    if (attr.op === '=' && String(value) !== attr.value) return false;
  }
  for (const cls of simple.classes) {
    if (!String(el.className).split(/\s+/).includes(cls)) return false;
  }
  return true;
}

function matchesSelector(el, selector) {
  const parts = selector.trim().split(/\s+(?![^\[]*\])/);
  if (!matchesSimple(el, parseSimple(parts[parts.length - 1]))) return false;
  for (let i = parts.length - 2; i >= 0; i -= 1) {
    const simple = parseSimple(parts[i]);
    let node = el.parentNode;
    let found = false;
    while (node && node.nodeType === 1) {
      if (matchesSimple(node, simple)) { found = true; break; }
      node = node.parentNode;
    }
    if (!found) return false;
  }
  return true;
}

function walk(root, visit) {
  for (const child of root.childNodes) {
    if (child.nodeType === 1) { visit(child); walk(child, visit); }
  }
}

class Element {
  constructor(tagName, ownerDocument) {
    this.nodeType = 1;
    this.tagName = String(tagName).toLowerCase();
    this.ownerDocument = ownerDocument;
    this.attributes = new Map();
    this.childNodes = [];
    this.parentNode = null;
    this.className = '';
    this.style = {};
    this.listeners = new Map();
    this.textContent = '';
    this.hidden = false;
    this.focused = false;
  }
  get children() { return this.childNodes.filter(node => node.nodeType === 1); }
  get firstElementChild() { return this.children[0] || null; }
  get isConnected() { let node = this; while (node.parentNode) node = node.parentNode; return node === this.ownerDocument; }
  setAttribute(name, value) { this.attributes.set(String(name), String(value)); }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  removeAttribute(name) { this.attributes.delete(name); }
  hasAttribute(name) { return this.attributes.has(name); }
  appendChild(node) {
    if (node.nodeType === 11) { for (const child of [...node.childNodes]) this.appendChild(child); return node; }
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }
  append(...nodes) { for (const node of nodes) this.appendChild(typeof node === 'string' ? this.ownerDocument.createTextNode(node) : node); }
  insertBefore(node, ref) {
    if (ref === null || ref === undefined) return this.appendChild(node);
    if (node.parentNode) node.parentNode.removeChild(node);
    const at = this.childNodes.indexOf(ref);
    node.parentNode = this;
    this.childNodes.splice(at < 0 ? this.childNodes.length : at, 0, node);
    return node;
  }
  removeChild(node) {
    const at = this.childNodes.indexOf(node);
    if (at >= 0) this.childNodes.splice(at, 1);
    node.parentNode = null;
    return node;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  replaceChildren(...nodes) {
    for (const child of [...this.childNodes]) this.removeChild(child);
    for (const node of nodes) this.appendChild(node);
  }
  contains(node) { let cur = node; while (cur) { if (cur === this) return true; cur = cur.parentNode; } return false; }
  closest(selector) { let node = this; while (node && node.nodeType === 1) { if (matchesSelector(node, selector)) return node; node = node.parentNode; } return null; }
  matches(selector) { return matchesSelector(this, selector); }
  querySelectorAll(selector) {
    const found = [];
    walk(this, element => { if (matchesSelector(element, selector)) found.push(element); });
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 200, bottom: 32, width: 200, height: 32 }; }
  focus() { this.ownerDocument.activeElement = this; this.focused = true; }
  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(handler);
  }
  removeEventListener(type, handler) {
    const list = this.listeners.get(type) || [];
    const at = list.indexOf(handler);
    if (at >= 0) list.splice(at, 1);
  }
  dispatch(type, event) {
    const payload = { target: this, currentTarget: this, preventDefault() {}, stopPropagation() {}, ...event };
    for (const handler of this.listeners.get(type) || []) handler(payload);
    return payload;
  }
  click() { return this.dispatch('click', {}); }
}

function createDom() {
  const document = {
    nodeType: 9,
    activeElement: null,
    listeners: new Map(),
    createElement(tag) { return new Element(tag, document); },
    createElementNS(_ns, tag) { return new Element(tag, document); },
    createTextNode(text) { const node = new Element('#text', document); node.nodeType = 3; node.textContent = text; return node; },
    createDocumentFragment() { const node = new Element('#fragment', document); node.nodeType = 11; return node; },
    querySelectorAll(selector) { return document.documentElement.querySelectorAll(selector); },
    querySelector(selector) { return document.documentElement.querySelector(selector); },
    elementFromPoint() { return null; },
    addEventListener(type, handler) {
      if (!document.listeners.has(type)) document.listeners.set(type, []);
      document.listeners.get(type).push(handler);
    },
    removeEventListener(type, handler) {
      const list = document.listeners.get(type) || [];
      const at = list.indexOf(handler);
      if (at >= 0) list.splice(at, 1);
    },
  };
  document.documentElement = document.createElement('html');
  document.head = document.createElement('head');
  document.body = document.createElement('body');
  document.documentElement.appendChild(document.head);
  document.documentElement.appendChild(document.body);
  // documentElement 自己也得挂到 document 上，否则 isConnected 一路走到 html 就到头了（恒 false）。
  document.documentElement.parentNode = document;

  const timers = new Map();
  let timerId = 0;
  const window = {
    document,
    innerWidth: 1280,
    innerHeight: 800,
    listeners: new Map(),
    localStorage: {
      store: new Map(),
      getItem(key) { return this.store.has(key) ? this.store.get(key) : null; },
      setItem(key, value) { this.store.set(key, String(value)); },
      removeItem(key) { this.store.delete(key); },
    },
    setTimeout(handler) { timerId += 1; timers.set(timerId, handler); return timerId; },
    clearTimeout(id) { timers.delete(id); },
    setInterval() { timerId += 1; return timerId; },
    clearInterval(id) { timers.delete(id); },
    requestAnimationFrame(handler) { timerId += 1; timers.set(timerId, handler); return timerId; },
    addEventListener(type, handler) {
      if (!window.listeners.has(type)) window.listeners.set(type, []);
      window.listeners.get(type).push(handler);
    },
    removeEventListener(type, handler) {
      const list = window.listeners.get(type) || [];
      const at = list.indexOf(handler);
      if (at >= 0) list.splice(at, 1);
    },
  };
  document.defaultView = window;
  return { document, window, timers, flush: () => { for (const handler of [...timers.values()]) handler(0); } };
}

function loadExports(document, window) {
  const context = vm.createContext({ window, document, console, setTimeout: window.setTimeout, clearTimeout: window.clearTimeout, Date, Map, Set, JSON, Promise, String, Object, Array, Math, Number, console });
  let spec = null;
  window.__ModuleLoader__ = { load(received) { spec = received; } };
  vm.runInContext(SOURCE, context, { filename: 'client.js' });
  assert.ok(spec && typeof spec.factory === 'function', '__ModuleLoader__.load 没被调用');
  return spec.factory(() => { throw new Error('本插件不 require 任何模块'); });
}

function seedSessionTree(document) {
  const area = document.createElement('div');
  area.setAttribute('data-sidebar-list-area', '');
  document.body.appendChild(area);
  const tree = document.createElement('div');
  tree.setAttribute('role', 'tree');
  area.appendChild(tree);
  const native = document.createElement('div');
  native.setAttribute('data-row-key', 'workspace:w1');
  tree.appendChild(native);
  return { area, tree, native };
}

function observable(value) {
  const listeners = new Set();
  return {
    value,
    getSnapshot() { return value; },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    push(next) {
      value = next;
      for (const listener of [...listeners]) listener();
    },
  };
}

function makeContext({ snapshot, list, statuses, pinSession, unpinSession, openSession }) {
  const effects = [];
  const services = {
    workspaces: { list: observable(snapshot) },
    sessions: { list: observable(list) },
    uiSession: {
      sessionStatus: observable(statuses),
      whenAccess(_id, _action, callback) { return callback() || (() => {}); },
    },
    layout: { panelInfo: observable({ activePanelId: null }) },
    uiWorkspace: {
      openSession: openSession || (() => {}),
      pinSession,
      unpinSession,
    },
  };
  const ctx = {
    get(name) { return services[name]; },
    locale: {
      bind() { return key => 'T:' + key; },
      register() { return () => {}; },
    },
    effect(callback) {
      const dispose = callback();
      effects.push(typeof dispose === 'function' ? dispose : () => {});
      return () => {};
    },
  };
  return {
    ctx,
    services,
    disposeAll: () => { for (const dispose of effects.reverse()) dispose(); },
  };
}

const BASE_LIST = {
  ids: ['p', 'b'],
  byId: {
    p: { id: 'p', title: 'pinned one', updatedAt: 2000, running: false },
    b: { id: 'b', title: 'busy one', updatedAt: 1000, running: false },
  },
};
const BASE_SNAPSHOT = { items: [{ workspaceId: 'w1', path: '/srv/one', title: 'one', sessionIds: ['p', 'b'] }], pinnedSessionIds: ['p'], archivedSessionIds: [] };

test('执行层：真跑 apply() —— 组与行都建出来，且行键是 data-adg-key', () => {
  const { document, window } = createDom();
  const { area, tree } = seedSessionTree(document);
  const client = loadExports(document, window);
  const statuses = new Map([['b', { running: true, completionUnread: false, pendingInteraction: undefined }]]);
  const { ctx, disposeAll } = makeContext({ snapshot: BASE_SNAPSHOT, list: BASE_LIST, statuses, pinSession: () => Promise.resolve(), unpinSession: () => Promise.resolve() });

  client.apply(ctx);

  const group = tree.querySelector('[data-adg-follow-group]');
  assert.ok(group, '组没插进会话树');
  assert.equal(tree.firstElementChild, group, '组不在会话树最上方');
  const rows = group.querySelectorAll('[data-adg-follow-row]');
  assert.deepEqual(rows.map(row => row.getAttribute('data-adg-key')), ['session:p', 'session:b']);
  assert.equal(rows[0].getAttribute('data-row-key'), null, '行上不许写 data-row-key');
  disposeAll();
  assert.equal(area.querySelectorAll('[data-adg-follow-group]').length, 0);
});

test('执行层：置顶被宿主拒绝 → 那一行出现失败态（不是静默 warn）', async () => {
  const { document, window } = createDom();
  seedSessionTree(document);
  const client = loadExports(document, window);
  const statuses = new Map([['b', { running: true, completionUnread: false, pendingInteraction: undefined }]]);
  const rejected = [];
  const { ctx, disposeAll } = makeContext({
    snapshot: BASE_SNAPSHOT,
    list: BASE_LIST,
    statuses,
    pinSession: () => Promise.reject(new Error('denied by host')),
    unpinSession: () => { rejected.push('unpin'); return Promise.resolve(); },
  });

  client.apply(ctx);
  const rowNode = document.querySelector('[data-adg-follow-row][data-adg-key="session:b"]');
  assert.ok(rowNode, '活动行没建出来');
  const pin = rowNode.querySelector('.adg-ps-pin');
  assert.ok(pin, '活动行没有图钉按钮');
  pin.click();
  await new Promise(resolve => setTimeout(resolve, 0));

  const row = document.querySelector('[data-adg-follow-row][data-adg-key="session:b"]');
  assert.equal(row.getAttribute('data-adg-pin-failed'), '', '失败态没画到行上');
  assert.deepEqual(rejected, [], '置顶方向不该去调 unpinSession');
  disposeAll();
});

test('执行层：dispose 之后组、浮窗与自己的 style 全部回收', () => {
  const { document, window } = createDom();
  const { area } = seedSessionTree(document);
  const client = loadExports(document, window);
  const statuses = new Map();
  const { ctx, disposeAll } = makeContext({ snapshot: BASE_SNAPSHOT, list: BASE_LIST, statuses, pinSession: () => Promise.resolve(), unpinSession: () => Promise.resolve() });

  client.apply(ctx);
  assert.equal(document.querySelectorAll('style[data-plugin="adg-pinned-sessions"]').length, 1);
  assert.equal(area.querySelectorAll('[data-adg-follow-group]').length, 1);

  disposeAll();
  assert.equal(area.querySelectorAll('[data-adg-follow-group]').length, 0, '组没回收');
  assert.equal(document.querySelectorAll('[data-adg-follow-tip]').length, 0, '浮窗没回收');
  assert.equal(document.querySelectorAll('style[data-plugin="adg-pinned-sessions"]').length, 0, '最后一个实例卸载后样式要回收');
});

test('执行层：两份模块副本并存时，先卸载的那份不许把幸存者的组与样式一起带走', () => {
  // 关键在「两份独立的模块副本」：HMR / 重装 / 探针与已装实例并存时，两份各自有自己的
  // 自增计数器与 styleOwners。只用一份源码 apply 两次测不到撞号（那份计数是共享的）。
  const { document, window } = createDom();
  const { area } = seedSessionTree(document);
  const copyA = loadExports(document, window);
  const copyB = loadExports(document, window);
  const first = makeContext({ snapshot: BASE_SNAPSHOT, list: BASE_LIST, statuses: new Map(), pinSession: () => Promise.resolve(), unpinSession: () => Promise.resolve() });
  const second = makeContext({ snapshot: BASE_SNAPSHOT, list: BASE_LIST, statuses: new Map(), pinSession: () => Promise.resolve(), unpinSession: () => Promise.resolve() });

  copyA.apply(first.ctx);
  copyB.apply(second.ctx);
  const owners = area.querySelectorAll('[data-adg-follow-group]').map(node => node.getAttribute('data-adg-follow-owner'));
  assert.equal(owners.length, 2, '两份副本各有一个组');
  assert.equal(new Set(owners).size, 2, '实例记号必须互不相同，否则卸载会误伤');
  assert.equal(document.querySelectorAll('style[data-plugin="adg-pinned-sessions"]').length, 1, '共用一条 style');

  first.disposeAll();
  assert.equal(area.querySelectorAll('[data-adg-follow-group]').length, 1, '幸存者的组还在');
  assert.equal(document.querySelectorAll('style[data-plugin="adg-pinned-sessions"]').length, 1, '幸存者还在用，样式不许删');

  second.disposeAll();
  assert.equal(area.querySelectorAll('[data-adg-follow-group]').length, 0, '都走了才回收');
  assert.equal(document.querySelectorAll('style[data-plugin="adg-pinned-sessions"]').length, 0);
});

test('执行层：自己那条 style 被别的副本带走后，下一轮 refresh 会补回来', () => {
  const { document, window, flush } = createDom();
  seedSessionTree(document);
  const client = loadExports(document, window);
  const { ctx, services, disposeAll } = makeContext({
    snapshot: BASE_SNAPSHOT,
    list: BASE_LIST,
    statuses: new Map([['b', { running: true, completionUnread: false, pendingInteraction: undefined }]]),
    pinSession: () => Promise.resolve(),
    unpinSession: () => Promise.resolve(),
  });
  client.apply(ctx);
  const style = document.querySelector('style[data-plugin="adg-pinned-sessions"]');
  assert.ok(style, '样式没插进来');

  // 模拟另一份副本的卸载把共享的 <style> 带走（它的 DOM 判据那一刻没看见我们的组）
  style.remove();
  assert.equal(document.querySelectorAll('style[data-plugin="adg-pinned-sessions"]').length, 0);

  services.sessions.list.push({ ...BASE_LIST, ids: ['p', 'b'] });
  flush();
  assert.equal(document.querySelectorAll('style[data-plugin="adg-pinned-sessions"]').length, 1, 'refresh 要把自己的样式补回来');
  disposeAll();
  assert.equal(document.querySelectorAll('style[data-plugin="adg-pinned-sessions"]').length, 0);
});

test('执行层：组里一个成员都没有时整组不出现', () => {
  const { document, window } = createDom();
  const { area } = seedSessionTree(document);
  const client = loadExports(document, window);
  const { ctx, disposeAll } = makeContext({
    snapshot: { items: [], pinnedSessionIds: [], archivedSessionIds: [] },
    list: { ids: [], byId: {} },
    statuses: new Map(),
    pinSession: () => Promise.resolve(),
    unpinSession: () => Promise.resolve(),
  });
  client.apply(ctx);
  assert.equal(area.querySelectorAll('[data-adg-follow-group]').length, 0);
  disposeAll();
});

test('执行层：父会话停下、子代理还在跑 → 关注里照样有这一行且画转环', () => {
  const { document, window } = createDom();
  const { tree } = seedSessionTree(document);
  const client = loadExports(document, window);
  const list = {
    ids: ['parent'],
    byId: {
      parent: { id: 'parent', title: 'waiting on subagent', updatedAt: 3000, running: false },
      kid: { id: 'kid', title: 'sub', updatedAt: 2000, running: true, origin: 'subagent' },
    },
    projectionsBySession: { parent: { values: { subagentCatalog: [{ id: 'kid' }] } } },
  };
  const { ctx, disposeAll } = makeContext({
    snapshot: { items: [{ workspaceId: 'w1', path: '/srv/one', title: 'one', sessionIds: ['parent'] }], pinnedSessionIds: [], archivedSessionIds: [] },
    list,
    statuses: new Map(), // 子代理在跑只能靠 byId.running 回落，正好钉住 runningChildCount 那条回落链
    pinSession: () => Promise.resolve(),
    unpinSession: () => Promise.resolve(),
  });
  client.apply(ctx);
  const row = tree.querySelector('[data-adg-follow-row][data-adg-key="session:parent"]');
  assert.ok(row, '子代理还在跑的父会话没进关注（应像原生一样算「进行中」）');
  assert.match(String(row.getAttribute('aria-label')), /subagentsRunning/, '行首状态应读成「子代理运行中」，而不是空');
  disposeAll();
});

test('执行层：挂载后才起的子代理 → 关注行随之出现（sessions.list 推送这一跳）', () => {
  const { document, window } = createDom();
  const { tree } = seedSessionTree(document);
  const client = loadExports(document, window);
  const list = {
    ids: ['parent'],
    byId: { parent: { id: 'parent', title: 'later sub', updatedAt: 3000, running: false } },
  };
  const { ctx, services, disposeAll } = makeContext({
    snapshot: { items: [{ workspaceId: 'w1', path: '/srv/one', title: 'one', sessionIds: ['parent'] }], pinnedSessionIds: [], archivedSessionIds: [] },
    list,
    statuses: new Map(),
    pinSession: () => Promise.resolve(),
    unpinSession: () => Promise.resolve(),
  });
  client.apply(ctx);
  assert.equal(tree.querySelector('[data-adg-follow-row][data-adg-key="session:parent"]'), null, '还没子代理时不该有一行');
  // 子代理中途开始跑：sessions.list 推一次（byId 补 kid.running，projectionsBySession 补 catalog）
  services.sessions.list.push({
    ids: ['parent'],
    byId: {
      parent: { id: 'parent', title: 'later sub', updatedAt: 3000, running: false },
      kid: { id: 'kid', title: 'sub', updatedAt: 2000, running: true, origin: 'subagent' },
    },
    projectionsBySession: { parent: { values: { subagentCatalog: [{ id: 'kid' }] } } },
  });
  const row = tree.querySelector('[data-adg-follow-row][data-adg-key="session:parent"]');
  assert.ok(row, '子代理在跑后关注里应出现这一行');
  assert.match(String(row.getAttribute('aria-label')), /subagentsRunning/, '应画成子代理运行中转环');
  disposeAll();
});

test('执行层：dsm 未读集合里的会话 → 关注行首画蓝点（占状态槽，不画运行转环）', () => {
  const { document, window } = createDom();
  const { tree } = seedSessionTree(document);
  window.localStorage.setItem('dsm-manual-unread-v1', JSON.stringify(['b']));
  const client = loadExports(document, window);
  const statuses = new Map([['b', { running: true, completionUnread: false }]]);
  const { ctx, disposeAll } = makeContext({ snapshot: BASE_SNAPSHOT, list: BASE_LIST, statuses, pinSession: () => Promise.resolve(), unpinSession: () => Promise.resolve() });
  client.apply(ctx);
  const row = tree.querySelector('[data-adg-follow-row][data-adg-key="session:b"]');
  assert.ok(row, 'b 行没建出来');
  assert.ok(row.querySelector('[data-state="unread"]'), 'b 在未读集合里 → 应画蓝点');
  assert.equal(row.querySelector('.adg-ps-spin-svg'), null, '蓝点占状态槽，运行转环让位（与 dsm 一致）');
  const rowP = tree.querySelector('[data-adg-follow-row][data-adg-key="session:p"]');
  assert.equal(rowP.querySelector('[data-state="unread"]'), null, '不在未读集合里的 p 不画蓝点');
  disposeAll();
});

test('执行层：右键 → 标记已读 → 清掉 dsm 存储里的未读、蓝点消失、菜单收起', () => {
  const { document, window } = createDom();
  const { tree } = seedSessionTree(document);
  window.localStorage.setItem('dsm-manual-unread-v1', JSON.stringify(['b']));
  const client = loadExports(document, window);
  const statuses = new Map([['b', { running: true, completionUnread: false }]]);
  const { ctx, disposeAll } = makeContext({ snapshot: BASE_SNAPSHOT, list: BASE_LIST, statuses, pinSession: () => Promise.resolve(), unpinSession: () => Promise.resolve() });
  client.apply(ctx);
  const row = tree.querySelector('[data-adg-follow-row][data-adg-key="session:b"]');
  row.dispatch('contextmenu', { clientX: 10, clientY: 10 });
  const menu = document.querySelector('[data-adg-follow-menu]');
  assert.ok(menu, '右键应弹出菜单');
  const items = menu.querySelectorAll('[role="menuitem"]');
  assert.equal(items.length, 6, '六项：标记 / 上移 / 下移 / 定位 / 重命名 / 复制');
  assert.equal(items[0].textContent, 'T:markRead', 'b 处于未读 → 第一项是「标记已读」（文案来自自己词表）');
  items[0].click();
  assert.equal(document.querySelector('[data-adg-follow-menu]'), null, '点完菜单要收起');
  assert.equal(window.localStorage.getItem('dsm-manual-unread-v1'), '[]', 'dsm 存储里的未读标记被清掉');
  const after = tree.querySelector('[data-adg-follow-row][data-adg-key="session:b"]');
  assert.equal(after.querySelector('[data-state="unread"]'), null, '蓝点消失');
  disposeAll();
});

test('执行层：右键 → 标记未读 → 写进面板自己那份集合、蓝点出现', () => {
  const { document, window } = createDom();
  const { tree } = seedSessionTree(document);
  const client = loadExports(document, window);
  const statuses = new Map([['b', { running: true }]]);
  const { ctx, disposeAll } = makeContext({ snapshot: BASE_SNAPSHOT, list: BASE_LIST, statuses, pinSession: () => Promise.resolve(), unpinSession: () => Promise.resolve() });
  client.apply(ctx);
  const row = tree.querySelector('[data-adg-follow-row][data-adg-key="session:b"]');
  row.dispatch('contextmenu', { clientX: 10, clientY: 10 });
  const items = document.querySelector('[data-adg-follow-menu]').querySelectorAll('[role="menuitem"]');
  assert.equal(items[0].textContent, 'T:markUnread', 'b 未标记 → 第一项是「标记未读」');
  items[0].click();
  assert.deepEqual(JSON.parse(window.localStorage.getItem('adg.following.unread')), ['b'], '写进面板自己的未读集合');
  const after = tree.querySelector('[data-adg-follow-row][data-adg-key="session:b"]');
  assert.ok(after.querySelector('[data-state="unread"]'), '蓝点出现');
  disposeAll();
});

test('执行层：右键 → 上移 → 顺序写进本地、行随之换位', () => {
  const { document, window } = createDom();
  const { tree } = seedSessionTree(document);
  const client = loadExports(document, window);
  const statuses = new Map([['b', { running: true }]]);
  const { ctx, disposeAll } = makeContext({ snapshot: BASE_SNAPSHOT, list: BASE_LIST, statuses, pinSession: () => Promise.resolve(), unpinSession: () => Promise.resolve() });
  client.apply(ctx);
  let keys = tree.querySelectorAll('[data-adg-follow-row]').map(row => row.getAttribute('data-adg-key'));
  assert.deepEqual(keys, ['session:p', 'session:b'], '默认：置顶 p 在前、活跃 b 在后');
  const rowB = tree.querySelector('[data-adg-follow-row][data-adg-key="session:b"]');
  rowB.dispatch('contextmenu', { clientX: 10, clientY: 10 });
  const up = document.querySelector('[data-adg-follow-menu]').querySelectorAll('[role="menuitem"]')[1];
  assert.equal(up.textContent, 'T:moveUp', '第二项是上移');
  assert.equal(up.getAttribute('aria-disabled'), null, 'b 不是第一行，上移可用');
  up.click();
  assert.deepEqual(JSON.parse(window.localStorage.getItem('adg.following.order')), ['b', 'p'], '新顺序落本地');
  keys = tree.querySelectorAll('[data-adg-follow-row]').map(row => row.getAttribute('data-adg-key'));
  assert.deepEqual(keys, ['session:b', 'session:p'], '行按新顺序重排');
  disposeAll();
});

test('执行层：首行的上移、末行的下移都置灰（aria-disabled，点了不动）', () => {
  const { document, window } = createDom();
  const { tree } = seedSessionTree(document);
  const client = loadExports(document, window);
  const statuses = new Map([['b', { running: true }]]);
  const { ctx, disposeAll } = makeContext({ snapshot: BASE_SNAPSHOT, list: BASE_LIST, statuses, pinSession: () => Promise.resolve(), unpinSession: () => Promise.resolve() });
  client.apply(ctx);
  const rowP = tree.querySelector('[data-adg-follow-row][data-adg-key="session:p"]');
  rowP.dispatch('contextmenu', { clientX: 10, clientY: 10 });
  let items = document.querySelector('[data-adg-follow-menu]').querySelectorAll('[role="menuitem"]');
  assert.equal(items[1].getAttribute('aria-disabled'), 'true', '第一行的上移置灰');
  assert.equal(items[2].getAttribute('aria-disabled'), null, '第一行的下移可用');
  // 点灰掉的上移：不应写顺序
  items[1].click();
  assert.equal(window.localStorage.getItem('adg.following.order'), null, '置灰项点了不写本地');
  const rowB = tree.querySelector('[data-adg-follow-row][data-adg-key="session:b"]');
  rowB.dispatch('contextmenu', { clientX: 10, clientY: 10 });
  items = document.querySelector('[data-adg-follow-menu]').querySelectorAll('[role="menuitem"]');
  assert.equal(items[2].getAttribute('aria-disabled'), 'true', '末行的下移置灰');
  disposeAll();
});

test('执行层：拖动一行改变顺序（dragstart → dragover → dragend）', () => {
  const { document, window } = createDom();
  const { tree } = seedSessionTree(document);
  const client = loadExports(document, window);
  const statuses = new Map([['b', { running: true }]]);
  const { ctx, disposeAll } = makeContext({ snapshot: BASE_SNAPSHOT, list: BASE_LIST, statuses, pinSession: () => Promise.resolve(), unpinSession: () => Promise.resolve() });
  client.apply(ctx);
  const rowB = tree.querySelector('[data-adg-follow-row][data-adg-key="session:b"]');
  const rowsBox = tree.querySelector('.adg-ps-rows');
  const dataTransfer = { effectAllowed: '', dropEffect: '', setData() {}, getData() { return ''; } };
  rowB.dispatch('dragstart', { dataTransfer });
  // 指针落在第一行中点之上（替身里每行矩形都是 top:0 / 高 32，midpoint=16）→ 插到最前。
  rowsBox.dispatch('dragover', { clientY: 0, dataTransfer });
  rowB.dispatch('dragend', {});
  assert.deepEqual(JSON.parse(window.localStorage.getItem('adg.following.order')), ['b', 'p'], '拖拽后新顺序落本地');
  const keys = tree.querySelectorAll('[data-adg-follow-row]').map(row => row.getAttribute('data-adg-key'));
  assert.deepEqual(keys, ['session:b', 'session:p'], '行按拖拽后的顺序重排');
  disposeAll();
});

test('执行层：点一行只打开会话（拖动不误触点击打开、点图钉不打开）', () => {
  const { document, window } = createDom();
  const { tree } = seedSessionTree(document);
  const client = loadExports(document, window);
  const statuses = new Map([['b', { running: true }]]);
  const opened = [];
  const { ctx, disposeAll } = makeContext({ snapshot: BASE_SNAPSHOT, list: BASE_LIST, statuses, openSession: id => opened.push(id), pinSession: () => Promise.resolve(), unpinSession: () => Promise.resolve() });
  client.apply(ctx);
  tree.querySelector('[data-adg-follow-row][data-adg-key="session:p"]').dispatch('click', {});
  assert.deepEqual(opened, ['p'], '点行打开对应会话');
  const rowB = tree.querySelector('[data-adg-follow-row][data-adg-key="session:b"]');
  rowB.querySelector('.adg-ps-pin').click();
  assert.deepEqual(opened, ['p'], '点图钉（置顶）不打开会话');
  disposeAll();
});

test('执行层：点开只因状态进来的行后暂留，切到别的会话才离开', () => {
  const { document, window, flush } = createDom();
  const { tree } = seedSessionTree(document);
  const client = loadExports(document, window);
  const list = {
    ids: ['p', 'b'],
    byId: {
      p: { id: 'p', title: 'pinned one', updatedAt: 2000, running: false, retainedBy: { mainView: 0 } },
      b: { id: 'b', title: 'busy one', updatedAt: 1000, running: false, retainedBy: { mainView: 0 } },
    },
  };
  const statuses = new Map([['b', { completionUnread: true }]]);
  const { ctx, services: svc, disposeAll } = makeContext({
    snapshot: BASE_SNAPSHOT,
    list,
    statuses,
    // 模拟宿主：点开一个会话 = 把它切进主视图，并清掉它的「未读完成」。
    openSession: id => {
      for (const key of Object.keys(list.byId)) list.byId[key].retainedBy = { mainView: key === id ? 1 : 0 };
      svc.uiSession.sessionStatus.push(new Map([['b', { completionUnread: false }]]));
    },
    pinSession: () => Promise.resolve(),
    unpinSession: () => Promise.resolve(),
  });
  client.apply(ctx);
  assert.ok(tree.querySelector('[data-adg-follow-row][data-adg-key="session:b"]'), '未读完成时它在关注里');
  tree.querySelector('[data-adg-follow-row][data-adg-key="session:b"]').dispatch('click', {});
  flush();
  assert.ok(tree.querySelector('[data-adg-follow-row][data-adg-key="session:b"]'), '点开后状态清了，但它暂留');
  // 切到置顶的 p：主视图换成 p。
  for (const key of Object.keys(list.byId)) list.byId[key].retainedBy = { mainView: key === 'p' ? 1 : 0 };
  svc.sessions.list.push(list);
  flush();
  assert.equal(tree.querySelector('[data-adg-follow-row][data-adg-key="session:b"]'), null, '切到别的会话后它离开关注');
  assert.ok(tree.querySelector('[data-adg-follow-row][data-adg-key="session:p"]'), '置顶的 p 一直在');
  disposeAll();
});

test('执行层：点的是正在看的这一行时，切走那一刻暂留仍会收走', () => {
  const { document, window, flush } = createDom();
  const { tree } = seedSessionTree(document);
  const client = loadExports(document, window);
  const list = {
    ids: ['p', 'b'],
    byId: {
      p: { id: 'p', title: 'pinned one', updatedAt: 2000, running: false, retainedBy: { mainView: 0 } },
      b: { id: 'b', title: 'busy one', updatedAt: 1000, running: false, retainedBy: { mainView: 1 } },
    },
  };
  const statuses = new Map([['b', { running: true }]]);
  const { ctx, services: svc, disposeAll } = makeContext({
    snapshot: BASE_SNAPSHOT,
    list,
    statuses,
    // 点已经打开的这个会话：宿主状态没有变化，不会发出任何通知。
    openSession: () => {},
    pinSession: () => Promise.resolve(),
    unpinSession: () => Promise.resolve(),
  });
  client.apply(ctx);
  assert.ok(tree.querySelector('[data-adg-follow-row][data-adg-key="session:b"]'), '在跑时在关注里');
  tree.querySelector('[data-adg-follow-row][data-adg-key="session:b"]').dispatch('click', {});
  flush();
  // 切到 p 的同时 b 跑完：全程只有这一次通知。
  for (const key of Object.keys(list.byId)) list.byId[key].retainedBy = { mainView: key === 'p' ? 1 : 0 };
  svc.uiSession.sessionStatus.push(new Map([['b', { running: false, completionUnread: false }]]));
  svc.sessions.list.push(list);
  flush();
  assert.equal(tree.querySelector('[data-adg-follow-row][data-adg-key="session:b"]'), null, '切走即收，不残留');
  disposeAll();
});

test('执行层：点开暂留后紧接着点置顶行，旧暂留当场收掉（不残留）', () => {
  const { document, window, flush } = createDom();
  const { tree } = seedSessionTree(document);
  const client = loadExports(document, window);
  const list = {
    ids: ['p', 'b'],
    byId: {
      p: { id: 'p', title: 'pinned one', updatedAt: 2000, running: false, retainedBy: { mainView: 0 } },
      b: { id: 'b', title: 'busy one', updatedAt: 1000, running: false, retainedBy: { mainView: 0 } },
    },
  };
  const statuses = new Map([['b', { completionUnread: true }]]);
  const { ctx, services: svc, disposeAll } = makeContext({
    snapshot: BASE_SNAPSHOT,
    list,
    statuses,
    // 只记不回：让「主视图切过去」的通知由用例自己给，好卡在两次点击之间那一拍。
    openSession: () => {},
    pinSession: () => Promise.resolve(),
    unpinSession: () => Promise.resolve(),
  });
  client.apply(ctx);
  // 主视图当时不在 b 上 → 点开 b 后 retainedSeen 仍是 false（暂留还没被认下）。
  tree.querySelector('[data-adg-follow-row][data-adg-key="session:b"]').dispatch('click', {});
  // 这一刻用户已经点了置顶行 p：切走的事实成立，b 的暂留必须当场作废。
  tree.querySelector('[data-adg-follow-row][data-adg-key="session:p"]').dispatch('click', {});
  for (const key of Object.keys(list.byId)) list.byId[key].retainedBy = { mainView: key === 'p' ? 1 : 0 };
  svc.uiSession.sessionStatus.push(new Map([['b', { completionUnread: false }]]));
  svc.sessions.list.push(list);
  flush();
  assert.equal(tree.querySelector('[data-adg-follow-row][data-adg-key="session:b"]'), null, '旧暂留不残留');
  assert.ok(tree.querySelector('[data-adg-follow-row][data-adg-key="session:p"]'), '置顶的 p 一直在');
  disposeAll();
});

test('执行层：右键 → 定位 → 在原生行上加高亮并滚入视野，但不打开会话', async () => {
  const { document, window } = createDom();
  const { tree } = seedSessionTree(document);
  // 原生工作区分组已展开，目标会话行已在树上（模拟默认的「工作区」分组视图）。
  tree.querySelector('[data-row-key="workspace:w1"]').setAttribute('aria-expanded', 'true');
  const nativeRow = document.createElement('div');
  nativeRow.setAttribute('data-row-key', 'session:b');
  tree.appendChild(nativeRow);
  const client = loadExports(document, window);
  const statuses = new Map([['b', { running: true }]]);
  const opened = [];
  const { ctx, disposeAll } = makeContext({ snapshot: BASE_SNAPSHOT, list: BASE_LIST, statuses, openSession: id => opened.push(id), pinSession: () => Promise.resolve(), unpinSession: () => Promise.resolve() });
  client.apply(ctx);
  const rowB = tree.querySelector('[data-adg-follow-row][data-adg-key="session:b"]');
  rowB.dispatch('contextmenu', { clientX: 10, clientY: 10 });
  const items = document.querySelector('[data-adg-follow-menu]').querySelectorAll('[role="menuitem"]');
  assert.equal(items[3].textContent, 'T:locate', '第四项是定位（文案来自自己词表）');
  items[3].click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(nativeRow.getAttribute('data-adg-reveal'), '', '原生行被加上定位高亮');
  assert.deepEqual(opened, [], '定位不打开会话（点行才是打开）');
  disposeAll();
});

test('执行层：右键 → 定位 → 原工作区里找不到时报一句 toast（不静默）', async () => {
  const { document, window } = createDom();
  const { tree } = seedSessionTree(document);
  // 分组已展开，但目标行不在树上、也没有「显示更多」→ 找不到。
  tree.querySelector('[data-row-key="workspace:w1"]').setAttribute('aria-expanded', 'true');
  const client = loadExports(document, window);
  const statuses = new Map([['b', { running: true }]]);
  const { ctx, disposeAll } = makeContext({ snapshot: BASE_SNAPSHOT, list: BASE_LIST, statuses, pinSession: () => Promise.resolve(), unpinSession: () => Promise.resolve() });
  client.apply(ctx);
  const rowB = tree.querySelector('[data-adg-follow-row][data-adg-key="session:b"]');
  rowB.dispatch('contextmenu', { clientX: 10, clientY: 10 });
  document.querySelector('[data-adg-follow-menu]').querySelectorAll('[role="menuitem"]')[3].click();
  await new Promise(resolve => setTimeout(resolve, 0));
  const toast = document.querySelector('[data-adg-follow-toast]');
  assert.ok(toast, '定位失败要弹一句 toast，不许静默');
  assert.equal(toast.textContent, 'T:locateFailed');
  disposeAll();
});

test('执行层：右键 → 定位 → 所属分组折着时先点开它，再定位到行并高亮', async () => {
  const { document, window, flush } = createDom();
  const { tree } = seedSessionTree(document);
  const header = tree.querySelector('[data-row-key="workspace:w1"]');
  header.setAttribute('aria-expanded', 'false');
  const nativeRow = document.createElement('div');
  nativeRow.setAttribute('data-row-key', 'session:b');
  // 模拟原生 onToggle：点一下组头就把行挂出来并把 aria-expanded 置 true。
  header.addEventListener('click', () => {
    header.setAttribute('aria-expanded', 'true');
    if (nativeRow.parentNode === null) tree.appendChild(nativeRow);
  });
  const client = loadExports(document, window);
  const statuses = new Map([['b', { running: true }]]);
  const opened = [];
  const { ctx, disposeAll } = makeContext({ snapshot: BASE_SNAPSHOT, list: BASE_LIST, statuses, openSession: id => opened.push(id), pinSession: () => Promise.resolve(), unpinSession: () => Promise.resolve() });
  client.apply(ctx);
  const rowB = tree.querySelector('[data-adg-follow-row][data-adg-key="session:b"]');
  rowB.dispatch('contextmenu', { clientX: 10, clientY: 10 });
  document.querySelector('[data-adg-follow-menu]').querySelectorAll('[role="menuitem"]')[3].click();
  for (let i = 0; i < 6 && nativeRow.getAttribute('data-adg-reveal') === null; i += 1) {
    flush();
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  assert.equal(header.getAttribute('aria-expanded'), 'true', '定位点开了折叠的所属分组');
  assert.equal(nativeRow.getAttribute('data-adg-reveal'), '', '展开后定位到那一行并高亮');
  assert.deepEqual(opened, [], '定位不打开会话');
  disposeAll();
});

test('执行层：右键 → 定位 → 行被行数水位线挡住时点「显示更多」越过它', async () => {
  const { document, window, flush } = createDom();
  const { tree } = seedSessionTree(document);
  const header = tree.querySelector('[data-row-key="workspace:w1"]');
  header.setAttribute('aria-expanded', 'true');
  const nativeRow = document.createElement('div');
  nativeRow.setAttribute('data-row-key', 'session:b');
  const overflow = document.createElement('button');
  overflow.setAttribute('data-row-key', 'overflow:w1');
  overflow.setAttribute('aria-expanded', 'false');
  overflow.addEventListener('click', () => {
    overflow.setAttribute('aria-expanded', 'true');
    if (nativeRow.parentNode === null) tree.appendChild(nativeRow);
  });
  tree.appendChild(overflow);
  const client = loadExports(document, window);
  const statuses = new Map([['b', { running: true }]]);
  const { ctx, disposeAll } = makeContext({ snapshot: BASE_SNAPSHOT, list: BASE_LIST, statuses, pinSession: () => Promise.resolve(), unpinSession: () => Promise.resolve() });
  client.apply(ctx);
  const rowB = tree.querySelector('[data-adg-follow-row][data-adg-key="session:b"]');
  rowB.dispatch('contextmenu', { clientX: 10, clientY: 10 });
  document.querySelector('[data-adg-follow-menu]').querySelectorAll('[role="menuitem"]')[3].click();
  for (let i = 0; i < 6 && nativeRow.getAttribute('data-adg-reveal') === null; i += 1) {
    flush();
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  assert.equal(overflow.getAttribute('aria-expanded'), 'true', '定位点开了「显示更多」');
  assert.equal(nativeRow.getAttribute('data-adg-reveal'), '', '越过水位线后定位到那一行并高亮');
  disposeAll();
});

test('执行层：右键 → 定位 → 工作区树里逐层展开折叠的祖先直到露出会话', async () => {
  const { document, window, flush } = createDom();
  const area = document.createElement('div');
  area.setAttribute('data-sidebar-list-area', '');
  document.body.appendChild(area);
  const tree = document.createElement('div');
  tree.setAttribute('role', 'tree');
  area.appendChild(tree);
  const headerA = document.createElement('div');
  headerA.setAttribute('data-row-key', 'workspace:A');
  headerA.setAttribute('aria-expanded', 'false');
  tree.appendChild(headerA);
  const headerC = document.createElement('div');
  headerC.setAttribute('data-row-key', 'workspace:C');
  const nativeRow = document.createElement('div');
  nativeRow.setAttribute('data-row-key', 'session:b');
  headerA.addEventListener('click', () => {
    headerA.setAttribute('aria-expanded', 'true');
    if (headerC.parentNode === null) { headerC.setAttribute('aria-expanded', 'false'); tree.appendChild(headerC); }
  });
  headerC.addEventListener('click', () => {
    headerC.setAttribute('aria-expanded', 'true');
    if (nativeRow.parentNode === null) tree.appendChild(nativeRow);
  });
  const client = loadExports(document, window);
  const snapshot = { items: [
    { workspaceId: 'A', path: '/x', title: 'A', sessionIds: [] },
    { workspaceId: 'C', path: '/x/c', title: 'C', sessionIds: ['b'] },
  ], pinnedSessionIds: ['b'], archivedSessionIds: [] };
  const { ctx, disposeAll } = makeContext({ snapshot, list: BASE_LIST, statuses: new Map(), pinSession: () => Promise.resolve(), unpinSession: () => Promise.resolve() });
  client.apply(ctx);
  const rowB = tree.querySelector('[data-adg-follow-row][data-adg-key="session:b"]');
  rowB.dispatch('contextmenu', { clientX: 10, clientY: 10 });
  document.querySelector('[data-adg-follow-menu]').querySelectorAll('[role="menuitem"]')[3].click();
  for (let i = 0; i < 8 && nativeRow.getAttribute('data-adg-reveal') === null; i += 1) {
    flush();
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  assert.equal(headerA.getAttribute('aria-expanded'), 'true', '展开了外层祖先 A');
  assert.equal(nativeRow.getAttribute('data-adg-reveal'), '', '逐层展开后露出会话并高亮');
  disposeAll();
});
