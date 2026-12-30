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
  setAttribute(name, value) {
    const key = String(name);
    const text = String(value);
    this.attributes.set(key, text);
    if (key === 'class') this.className = text;
  }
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
    dispatch(type, event) {
      const payload = { target: window, currentTarget: window, ...event };
      for (const handler of [...(window.listeners.get(type) || [])]) handler(payload);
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

function makeContext({ snapshot, list, statuses, pinSession, unpinSession, openSession, localeLang, workspaceLabels }) {
  const effects = [];
  let registeredDict = null;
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
      bind(namespace) {
        if (namespace === 'workspace' && workspaceLabels) {
          return key => (Object.prototype.hasOwnProperty.call(workspaceLabels, key) ? workspaceLabels[key] : 'T:' + key);
        }
        if (namespace === 'adg-pinned-sessions' && localeLang) {
          return key => {
            const words = registeredDict && registeredDict[localeLang];
            return words && Object.prototype.hasOwnProperty.call(words, key) ? words[key] : 'T:' + key;
          };
        }
        return key => 'T:' + key;
      },
      register(namespace, dict) {
        if (namespace === 'adg-pinned-sessions') registeredDict = dict;
        return () => {};
      },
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
    registered: () => registeredDict,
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

test('执行层：dsm 手动未读叠加运行中 → 转环优先，未读仍在菜单与读屏里且不重复念', () => {
  const { document, window } = createDom();
  const { tree } = seedSessionTree(document);
  window.localStorage.setItem('dsm-manual-unread-v1', JSON.stringify(['b']));
  const client = loadExports(document, window);
  const statuses = new Map([['b', { running: true, completionUnread: false }]]);
  const { ctx, disposeAll } = makeContext({ snapshot: BASE_SNAPSHOT, list: BASE_LIST, statuses, pinSession: () => Promise.resolve(), unpinSession: () => Promise.resolve() });
  client.apply(ctx);
  const row = tree.querySelector('[data-adg-follow-row][data-adg-key="session:b"]');
  assert.ok(row, 'b 行没建出来');
  assert.ok(row.querySelector('.adg-ps-spin-svg'), '运行转环压过手动未读蓝点');
  assert.equal(row.querySelector('[data-state="unread"]'), null, '未读蓝点不许占掉真实状态的槽');
  assert.equal(row.querySelector('.adg-ps-slot').children.length, 1, '行首始终只有一颗图标');
  const aria = String(row.getAttribute('aria-label'));
  assert.ok(aria.includes('T:status.running'), '读屏念出真实状态');
  assert.ok(aria.includes('T:unread'), '被藏起的手动未读仍进读屏');
  assert.equal((aria.match(/T:unread/g) || []).length, 1, '未读只念一次，不重复');
  row.dispatch('contextmenu', { clientX: 10, clientY: 10 });
  const first = document.querySelector('[data-adg-follow-menu]').querySelectorAll('[role="menuitem"]')[0];
  assert.equal(first.textContent, 'T:markRead', '未读布尔仍只控制菜单：即使蓝点被盖住，第一项仍是「标记已读」');
  const rowP = tree.querySelector('[data-adg-follow-row][data-adg-key="session:p"]');
  assert.equal(rowP.querySelector('[data-state="unread"]'), null, '不在未读集合里的 p 不画蓝点');
  assert.equal(String(rowP.getAttribute('aria-label')).includes('T:unread'), false);
  disposeAll();
});

test('执行层：手动未读单独存在时画蓝点；右键 → 标记已读 → 清掉 dsm 存储里的未读、蓝点消失、菜单收起', () => {
  const { document, window } = createDom();
  const { tree } = seedSessionTree(document);
  // p 是置顶的空闲行：它留在关注里只因为置顶，手动未读是它行首唯一可画的指示。
  window.localStorage.setItem('dsm-manual-unread-v1', JSON.stringify(['p']));
  const client = loadExports(document, window);
  const statuses = new Map([['b', { running: true, completionUnread: false }]]);
  const { ctx, disposeAll } = makeContext({ snapshot: BASE_SNAPSHOT, list: BASE_LIST, statuses, pinSession: () => Promise.resolve(), unpinSession: () => Promise.resolve() });
  client.apply(ctx);
  const row = tree.querySelector('[data-adg-follow-row][data-adg-key="session:p"]');
  assert.ok(row.querySelector('[data-state="unread"]'), '没有更高状态 / 草稿时，手动未读单独画蓝点');
  assert.equal(row.querySelector('.adg-ps-spin-svg'), null);
  const ariaBefore = String(row.getAttribute('aria-label'));
  assert.equal((ariaBefore.match(/T:unread/g) || []).length, 1, '蓝点就是显示状态，读屏只念一次 unread');
  row.dispatch('contextmenu', { clientX: 10, clientY: 10 });
  const menu = document.querySelector('[data-adg-follow-menu]');
  assert.ok(menu, '右键应弹出菜单');
  const items = menu.querySelectorAll('[role="menuitem"]');
  assert.equal(items.length, 6, '六项：标记 / 上移 / 下移 / 定位 / 重命名 / 复制');
  assert.equal(items[0].textContent, 'T:markRead', 'p 处于未读 → 第一项是「标记已读」（文案来自自己词表）');
  items[0].click();
  assert.equal(document.querySelector('[data-adg-follow-menu]'), null, '点完菜单要收起');
  assert.equal(window.localStorage.getItem('dsm-manual-unread-v1'), '[]', 'dsm 存储里的未读标记被清掉');
  const after = tree.querySelector('[data-adg-follow-row][data-adg-key="session:p"]');
  assert.ok(after, 'p 仍因置顶留在关注里');
  assert.equal(after.querySelector('[data-state="unread"]'), null, '蓝点消失');
  assert.equal(String(after.getAttribute('aria-label')).includes('T:unread'), false, '读屏也不再念未读');
  disposeAll();
});

test('执行层：右键 → 标记未读 → 写进面板自己那份集合、空格行首出现蓝点、菜单变成标记已读', () => {
  const { document, window } = createDom();
  const { tree } = seedSessionTree(document);
  const client = loadExports(document, window);
  const statuses = new Map([['b', { running: true }]]);
  const { ctx, disposeAll } = makeContext({ snapshot: BASE_SNAPSHOT, list: BASE_LIST, statuses, pinSession: () => Promise.resolve(), unpinSession: () => Promise.resolve() });
  client.apply(ctx);
  const row = tree.querySelector('[data-adg-follow-row][data-adg-key="session:p"]');
  assert.equal(row.querySelector('.adg-ps-slot').children.length, 0, '置顶空闲行原本行首为空');
  row.dispatch('contextmenu', { clientX: 10, clientY: 10 });
  const items = document.querySelector('[data-adg-follow-menu]').querySelectorAll('[role="menuitem"]');
  assert.equal(items[0].textContent, 'T:markUnread', 'p 未标记 → 第一项是「标记未读」');
  items[0].click();
  assert.deepEqual(JSON.parse(window.localStorage.getItem('adg.following.unread')), ['p'], '写进面板自己的未读集合');
  const after = tree.querySelector('[data-adg-follow-row][data-adg-key="session:p"]');
  assert.ok(after.querySelector('[data-state="unread"]'), '蓝点出现');
  assert.equal(after.querySelector('.adg-ps-slot').children.length, 1, '仍然只有一个行首图标');
  assert.equal((String(after.getAttribute('aria-label')).match(/T:unread/g) || []).length, 1);
  after.dispatch('contextmenu', { clientX: 10, clientY: 10 });
  const nextFirst = document.querySelector('[data-adg-follow-menu]').querySelectorAll('[role="menuitem"]')[0];
  assert.equal(nextFirst.textContent, 'T:markRead', '菜单按 unread 变成标记已读');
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

// ── 草稿 / 空白标题 / 行首优先级（假 DOM 执行层，用时只证明行为，不是真机读数） ──
const rowOfKey = (tree, id) => tree.querySelector('[data-adg-follow-row][data-adg-key="session:' + id + '"]');
const titleOfRow = row => row.querySelector('.adg-ps-title').textContent;
const keyIds = tree => tree.querySelectorAll('[data-adg-follow-row]').map(row => row.getAttribute('data-adg-key').slice('session:'.length));

test('执行层：草稿只读解析 JSON.draft —— 对象 text / 旧字符串 / 仅引用算，空白 / 仅附件 / 坏 JSON 不算', () => {
  const { document, window } = createDom();
  const { tree } = seedSessionTree(document);
  const store = window.localStorage;
  const cases = {
    objText: JSON.stringify({ draft: { text: '  hello\n\t world  ', quotes: [] } }),
    legacy: JSON.stringify({ draft: 'legacy\n draft' }),
    quotedOnly: JSON.stringify({ draft: { text: '  \n\t ', quotes: [{ id: 'q1', text: 'quoted' }] } }),
    quotedNoText: JSON.stringify({ draft: { quotes: ['q'] } }),
    objTextOnly: JSON.stringify({ draft: { text: 'plain' } }),
    whitespace: JSON.stringify({ draft: { text: ' \n\t  ', quotes: [] } }),
    attachmentOnly: JSON.stringify({ draft: { attachments: [{ id: 'a' }], references: [{ id: 'r' }] } }),
    attachmentEmptyText: JSON.stringify({ draft: { text: '', attachments: [{ id: 'a' }], quotes: [] } }),
    malformed: '{not json',
    nullDraft: JSON.stringify({ draft: null }),
    badQuotes: JSON.stringify({ draft: { text: '  ', quotes: 'not-an-array' } }),
    primitiveDraft: JSON.stringify({ draft: 42 }),
    nonObjectRecord: JSON.stringify('just a string'),
  };
  const ids = Object.keys(cases).concat('missing');
  for (const [id, raw] of Object.entries(cases)) store.setItem('dsh.conversation.' + id, raw);
  const list = {
    ids,
    byId: Object.fromEntries(ids.map(id => [id, { id, title: '', blank: true, updatedAt: 1000, running: false, retainedBy: { mainView: 0 } }])),
  };
  const client = loadExports(document, window);
  const { ctx, disposeAll } = makeContext({
    snapshot: { items: [], pinnedSessionIds: [], archivedSessionIds: [] },
    list,
    statuses: new Map(),
    pinSession: () => Promise.resolve(),
    unpinSession: () => Promise.resolve(),
  });
  client.apply(ctx);
  assert.deepEqual(
    keyIds(tree).sort(),
    ['legacy', 'objText', 'objTextOnly', 'quotedNoText', 'quotedOnly'],
    '只有对象非空文本、旧字符串、非空 quotes 算有草稿；空白、仅附件/引用、坏 JSON、缺键都不算',
  );
  assert.equal(titleOfRow(rowOfKey(tree, 'objText')), 'hello world', '对象 text 折叠空白并 trim');
  assert.equal(titleOfRow(rowOfKey(tree, 'legacy')), 'legacy draft', '旧字符串同样折叠空白');
  assert.equal(titleOfRow(rowOfKey(tree, 'objTextOnly')), 'plain');
  assert.ok(rowOfKey(tree, 'quotedOnly').querySelector('.adg-ps-draft-svg'), '只有 quotes 也画草稿铅笔');
  for (const id of ['whitespace', 'attachmentOnly', 'attachmentEmptyText', 'malformed', 'nullDraft', 'badQuotes', 'primitiveDraft', 'nonObjectRecord', 'missing']) {
    assert.equal(rowOfKey(tree, id), null, id + ' 不该被当成有草稿');
  }
  disposeAll();
});

test('执行层：草稿只读 —— 插件绝不写 / 清宿主 conversation 键', () => {
  const { document, window } = createDom();
  const { tree } = seedSessionTree(document);
  const store = window.localStorage;
  const key = 'dsh.conversation.b';
  const raw = JSON.stringify({ draft: { text: 'unsent note' } });
  store.setItem(key, raw);
  const writes = [];
  const originalSet = store.setItem.bind(store);
  const originalRemove = store.removeItem.bind(store);
  store.setItem = (name, value) => { writes.push('set:' + String(name)); return originalSet(name, value); };
  store.removeItem = name => { writes.push('remove:' + String(name)); return originalRemove(name); };
  const list = {
    ids: ['b'],
    byId: { b: { id: 'b', title: '', blank: true, updatedAt: 1000, running: false, retainedBy: { mainView: 0 } } },
  };
  const client = loadExports(document, window);
  const { ctx, services, disposeAll } = makeContext({
    snapshot: { items: [{ workspaceId: 'w1', path: '/srv/one', title: 'one', sessionIds: ['b'] }], pinnedSessionIds: [], archivedSessionIds: [] },
    list,
    statuses: new Map(),
    pinSession: () => Promise.resolve(),
    unpinSession: () => Promise.resolve(),
  });
  client.apply(ctx);
  const row = rowOfKey(tree, 'b');
  assert.ok(row && row.querySelector('.adg-ps-draft-svg'), '先确认草稿真的被读入并画出');
  services.sessions.list.push({ ...list });
  window.dispatch('storage', { key });
  assert.deepEqual(writes, [], '读取、刷新、存储通知全程没有任何 localStorage 写 / 删');
  assert.equal(store.getItem(key), raw, '宿主 conversation 键原值原封不动');
  disposeAll();
});

test('执行层：草稿每次刷新重读；清掉草稿空白行离场、发首条后按真实状态留下、跑完离场', () => {
  const { document, window, flush } = createDom();
  const { tree } = seedSessionTree(document);
  const store = window.localStorage;
  const key = 'dsh.conversation.b';
  store.setItem(key, JSON.stringify({ draft: { text: 'unsent note' } }));
  const snapshot = { items: [{ workspaceId: 'w1', path: '/srv/one', title: 'one', sessionIds: ['b'] }], pinnedSessionIds: [], archivedSessionIds: [] };
  const firstList = {
    ids: ['b'],
    byId: { b: { id: 'b', title: '', blank: true, updatedAt: 1000, running: false, retainedBy: { mainView: 0 } } },
  };
  const client = loadExports(document, window);
  const { ctx, services, disposeAll } = makeContext({
    snapshot,
    list: firstList,
    statuses: new Map(),
    pinSession: () => Promise.resolve(),
    unpinSession: () => Promise.resolve(),
  });
  client.apply(ctx);
  let row = rowOfKey(tree, 'b');
  assert.ok(row, '空白会话带未发送草稿 → 进关注');
  assert.equal(titleOfRow(row), 'unsent note');
  assert.ok(row.querySelector('.adg-ps-draft-svg'), '只有草稿 → 铅笔');
  assert.equal(row.getAttribute('data-adg-pinned'), null);

  // 换草稿文本：只有带 dsh.conversation. 前缀的 storage 事件才触发重读。
  store.setItem(key, JSON.stringify({ draft: { text: 'renamed\n note' } }));
  window.dispatch('storage', { key: 'unrelated.key' });
  assert.equal(titleOfRow(rowOfKey(tree, 'b')), 'unsent note', '无关键不刷新');
  window.dispatch('storage', { key });
  assert.equal(titleOfRow(rowOfKey(tree, 'b')), 'renamed note', '草稿键前缀通知触发重读与折叠');

  // 清成纯空白 = 没有草稿；blank 无草稿立即从关注离场。
  store.setItem(key, JSON.stringify({ draft: { text: '   \n\t ' } }));
  window.dispatch('storage', { key });
  assert.equal(rowOfKey(tree, 'b'), null, '清掉草稿的空白行下一拍离场');
  assert.equal(tree.querySelector('[data-adg-follow-group]'), null, '一个成员都没有时整组收起');

  // 重新写一条草稿又回来。
  store.setItem(key, JSON.stringify({ draft: 'back again' }));
  window.dispatch('storage', { key });
  row = rowOfKey(tree, 'b');
  assert.ok(row, '重新有草稿又进关注');
  assert.equal(titleOfRow(row), 'back again');

  // 发第一条消息：宿主摘要变非空、起真实运行中状态（此刻草稿键还在，验证标题/图标/去留都不再由草稿主导）。
  services.sessions.list.push({
    ids: ['b'],
    byId: { b: { id: 'b', title: 'First real message', blank: false, updatedAt: 2000, running: true, retainedBy: { mainView: 0 } } },
  });
  flush();
  row = rowOfKey(tree, 'b');
  assert.ok(row, '非空白 + 运行中留下');
  assert.equal(titleOfRow(row), 'First real message', '非空白会话保留宿主标题，哪怕输入框草稿还在');
  assert.ok(row.querySelector('.adg-ps-spin-svg'), '真实运行中转环压过草稿铅笔');
  assert.equal(row.querySelector('.adg-ps-draft-svg'), null);
  // 宿主随后清掉草稿存储：行仍由真实状态撑着。
  store.removeItem(key);
  window.dispatch('storage', { key });
  row = rowOfKey(tree, 'b');
  assert.ok(row && row.querySelector('.adg-ps-spin-svg'), '非空白会话不靠草稿留场');
  // 跑完且没草稿没状态：离场。
  services.sessions.list.push({
    ids: ['b'],
    byId: { b: { id: 'b', title: 'First real message', blank: false, updatedAt: 2000, running: false, retainedBy: { mainView: 0 } } },
  });
  flush();
  assert.equal(rowOfKey(tree, 'b'), null, '跑完且无草稿 / 无暂留的非空白行也离开');
  disposeAll();
});

test('执行层：行首只有一个图标 —— 黄点 > 运行 > 子代理 > 完成绿点 > 草稿铅笔 > 手未读蓝点 > 空（含置顶行）', () => {
  const { document, window } = createDom();
  const { tree } = seedSessionTree(document);
  const client = loadExports(document, window);
  const store = window.localStorage;
  const ids = ['pend', 'plain', 'unreadPinned', 'donePinned', 'run', 'sub', 'draftOnly', 'hiddenUnread'];
  const byId = {};
  for (const id of ids) byId[id] = { id, title: 'title ' + id, updatedAt: 1000, running: false, retainedBy: { mainView: 0 } };
  byId.kid = { id: 'kid', title: 'subagent', origin: 'subagent', updatedAt: 900, running: true };
  const list = {
    ids,
    byId,
    projectionsBySession: { sub: { values: { subagentCatalog: [{ id: 'kid' }] } } },
  };
  const snapshot = {
    items: [{ workspaceId: 'w1', path: '/srv/one', title: 'one', sessionIds: ids }],
    pinnedSessionIds: ['pend', 'plain', 'unreadPinned', 'donePinned'],
    archivedSessionIds: [],
  };
  const statuses = new Map([
    ['pend', { running: true, completionUnread: true, pendingInteraction: { kind: 'approval' } }],
    ['run', { running: true, completionUnread: true }],
    ['sub', { running: false, completionUnread: true }],
    ['donePinned', { running: false, completionUnread: true }],
    ['draftOnly', { running: false, completionUnread: false }],
    ['unreadPinned', { running: false, completionUnread: false }],
    ['plain', { running: false, completionUnread: false }],
    ['hiddenUnread', { running: false, completionUnread: false }],
  ]);
  // 手动未读覆盖除 plain 外的所有行（含几个更高状态 + 草稿行），另有不在关注里的 hiddenUnread。
  store.setItem('adg.following.unread', JSON.stringify(['pend', 'unreadPinned', 'donePinned', 'run', 'sub', 'draftOnly', 'hiddenUnread']));
  for (const id of ['pend', 'run', 'sub', 'donePinned', 'draftOnly']) {
    store.setItem('dsh.conversation.' + id, JSON.stringify({ draft: { text: 'draft ' + id } }));
  }
  const { ctx, disposeAll } = makeContext({
    snapshot,
    list,
    statuses,
    pinSession: () => Promise.resolve(),
    unpinSession: () => Promise.resolve(),
  });
  client.apply(ctx);
  assert.deepEqual(keyIds(tree), ['pend', 'plain', 'unreadPinned', 'donePinned', 'run', 'sub', 'draftOnly'], '置顶段顺序不变；活跃段运行 > 子代理 > 草稿；手动未读不带来成员');
  assert.equal(rowOfKey(tree, 'hiddenUnread'), null, '手动未读从不单独让一行进关注');

  const slotOf = id => rowOfKey(tree, id).querySelector('.adg-ps-slot');
  const ariaOf = id => String(rowOfKey(tree, id).getAttribute('aria-label'));
  for (const id of ['pend', 'plain', 'unreadPinned', 'donePinned', 'run', 'sub', 'draftOnly']) {
    const slot = slotOf(id);
    if (id === 'plain') assert.equal(slot.children.length, 0, '空的置顶行行首留空');
    else assert.equal(slot.children.length, 1, id + ' 行首必须恰好一个图标');
  }
  // 待处理黄点压过 running / completionUnread / draft / unread。
  let icon = slotOf('pend').children[0];
  assert.equal(icon.className, 'adg-ps-dot');
  assert.equal(icon.getAttribute('data-state'), 'warning');
  assert.ok(ariaOf('pend').includes('T:status.waitingApproval'));
  assert.equal((ariaOf('pend').match(/T:unread/g) || []).length, 1, '被藏起的手动未读仍读一次');
  // 运行转环压过 subagent / done / draft / unread。
  icon = slotOf('run').children[0];
  assert.equal(icon.tagName, 'svg');
  assert.equal(icon.getAttribute('class'), 'adg-ps-spin-svg');
  assert.ok(ariaOf('run').includes('T:status.running'));
  assert.equal((ariaOf('run').match(/T:unread/g) || []).length, 1);
  // 子代理转环压过完成绿点 / draft / unread。
  icon = slotOf('sub').children[0];
  assert.equal(icon.tagName, 'svg');
  assert.equal(icon.getAttribute('class'), 'adg-ps-spin-svg');
  assert.ok(ariaOf('sub').includes('subagentsRunning'));
  assert.equal((ariaOf('sub').match(/T:unread/g) || []).length, 1);
  // 完成绿点压过 draft / unread（而且这行是置顶的空闲过 / 有草稿行）。
  icon = slotOf('donePinned').children[0];
  assert.equal(icon.className, 'adg-ps-dot');
  assert.equal(icon.getAttribute('data-state'), 'done');
  assert.ok(rowOfKey(tree, 'donePinned').hasAttribute('data-adg-follow-row'));
  assert.ok(ariaOf('donePinned').includes('T:status.completed'));
  assert.equal((ariaOf('donePinned').match(/T:unread/g) || []).length, 1);
  // 草稿铅笔压过手动未读。
  icon = slotOf('draftOnly').children[0];
  assert.equal(icon.tagName, 'svg');
  assert.equal(icon.getAttribute('class'), 'adg-ps-draft-svg');
  assert.equal(icon.getAttribute('width'), '14');
  assert.equal(icon.getAttribute('height'), '14');
  assert.equal(icon.getAttribute('viewBox'), '0 0 24 24');
  assert.equal(icon.getAttribute('aria-hidden'), 'true');
  assert.equal(icon.getAttribute('fill'), 'none');
  assert.equal(icon.getAttribute('stroke'), 'currentColor');
  assert.equal(icon.getAttribute('stroke-width'), '2');
  assert.equal(icon.getAttribute('stroke-linecap'), 'round');
  assert.equal(icon.getAttribute('stroke-linejoin'), 'round');
  assert.deepEqual(icon.querySelectorAll('path').map(path => path.getAttribute('d')), [
    'M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z',
    'm15 5 4 4',
  ]);
  assert.equal(icon.querySelector('use'), null, '自绘内联 SVG，不走 sprite');
  assert.equal(icon.children.length, 2, '只有铅笔的两条 path，没有第二颗图标');
  assert.ok(ariaOf('draftOnly').includes('T:draft'));
  assert.equal((ariaOf('draftOnly').match(/T:unread/g) || []).length, 1);
  assert.ok(document.querySelector('style[data-plugin="adg-pinned-sessions"]').textContent
    .includes('.adg-ps-draft-svg{flex:0 0 auto;color:var(--dsw-alias-label-tertiary)}'), '铅笔色只走 tertiary 主题变量');
  // 草稿行的手动未读只是被藏起：右键第一项仍是标记已读。
  rowOfKey(tree, 'draftOnly').dispatch('contextmenu', { clientX: 10, clientY: 10 });
  const first = document.querySelector('[data-adg-follow-menu]').querySelectorAll('[role="menuitem"]')[0];
  assert.equal(first.textContent, 'T:markRead', '蓝点被铅笔盖住也不丢未读语义：菜单仍可标记已读');
  // 手动未读是倒数第二档：只有它（且行因置顶留下）时才是蓝点。
  icon = slotOf('unreadPinned').children[0];
  assert.equal(icon.className, 'adg-ps-dot');
  assert.equal(icon.getAttribute('data-state'), 'unread');
  assert.equal(ariaOf('unreadPinned').includes('T:draft'), false);
  assert.equal((ariaOf('unreadPinned').match(/T:unread/g) || []).length, 1, '蓝点已是显示状态，不再重复念');
  // 空槽只留空；右侧 badge/time 仍只在原来那一格。
  assert.equal(slotOf('plain').children.length, 0);
  assert.equal(ariaOf('plain').includes('T:unread'), false);
  assert.equal(rowOfKey(tree, 'pend').querySelector('.adg-ps-badge').textContent, 'T:status.compact.approval');
  disposeAll();
});

test('执行层：空白草稿标题显示完整折叠文本（单行 CSS 省略），tooltip 与读屏标题取前 80 码点 + …，不动 rawTitle', () => {
  const { document, window } = createDom();
  const { tree } = seedSessionTree(document);
  const store = window.localStorage;
  const middle = '字'.repeat(70);
  const emoji = '😀'.repeat(20);
  const fullLong = middle.slice(0, 35) + ' ' + middle.slice(35) + emoji; // 91 个 Unicode 码点
  const first80 = middle.slice(0, 35) + ' ' + middle.slice(35) + '😀'.repeat(9); // 80 个码点
  const rawLong = '  ' + middle.slice(0, 35) + '\n\n\t  ' + middle.slice(35) + emoji + '  ';
  assert.equal(Array.from(fullLong).length, 91);
  assert.equal(Array.from(first80).length, 80);
  store.setItem('dsh.conversation.blankLong', JSON.stringify({ draft: { text: rawLong } }));
  store.setItem('dsh.conversation.blankExact80', JSON.stringify({ draft: { text: 'a'.repeat(80) } }));
  store.setItem('dsh.conversation.blankShort', JSON.stringify({ draft: { text: '  first\n\nsecond\t third  ' } }));
  store.setItem('dsh.conversation.hostTitled', JSON.stringify({ draft: { text: 'unsent replacement' } }));
  store.setItem('dsh.conversation.hostEmpty', JSON.stringify({ draft: 'draft text that should not replace host title' }));
  const ids = ['blankLong', 'blankExact80', 'blankShort', 'hostTitled', 'hostEmpty'];
  const list = {
    ids,
    byId: {
      blankLong: { id: 'blankLong', title: '', blank: true, updatedAt: 5000, running: false, retainedBy: { mainView: 0 } },
      blankExact80: { id: 'blankExact80', title: '', blank: true, updatedAt: 4000, running: false, retainedBy: { mainView: 0 } },
      blankShort: { id: 'blankShort', title: '', blank: true, updatedAt: 3000, running: false, retainedBy: { mainView: 0 } },
      hostTitled: { id: 'hostTitled', title: '  Host Title  ', blank: false, updatedAt: 2000, running: false, retainedBy: { mainView: 0 } },
      hostEmpty: { id: 'hostEmpty', title: '   ', blank: false, updatedAt: 1000, running: false, retainedBy: { mainView: 0 } },
    },
  };
  const snapshot = { items: [{ workspaceId: 'w1', path: '/srv/one', title: '项目', sessionIds: ids }], pinnedSessionIds: [], archivedSessionIds: [] };
  const client = loadExports(document, window);
  const { ctx, disposeAll } = makeContext({
    snapshot,
    list,
    statuses: new Map(),
    pinSession: () => Promise.resolve(),
    unpinSession: () => Promise.resolve(),
    localeLang: 'zh',
    workspaceLabels: { 'group.ungrouped': '未分组', 'session.untitled': '未命名' },
  });
  client.apply(ctx);

  let row = rowOfKey(tree, 'blankLong');
  assert.ok(row, '带草稿的空白会话在关注里');
  assert.equal(titleOfRow(row), fullLong, '可见标题是完整折叠文本，不截断');
  assert.equal(Array.from(titleOfRow(row)).length, 91, '可见文本保持全部 91 个码点（含 emoji 代理对）');
  const titleNode = row.querySelector('.adg-ps-title');
  assert.equal(titleNode.className, 'adg-ps-title', '可见标题用既有的单行省略类');
  assert.match(document.querySelector('style[data-plugin="adg-pinned-sessions"]').textContent, /\.adg-ps-label,\.adg-ps-title\{[^}]*white-space:nowrap;text-overflow:ellipsis/);
  const expectedShort = first80 + '…';
  assert.equal(Array.from(expectedShort).length, 81, '80 个码点 + 省略号');
  assert.equal(row.getAttribute('data-adg-title'), expectedShort, '浮窗标题取前 80 个码点 + …');
  const aria = String(row.getAttribute('aria-label'));
  assert.equal(aria.split(' · ')[0], expectedShort, '读屏标题同样用 80 码点短版');
  assert.ok(aria.includes('草稿'), '草稿行读屏念本地化的「草稿」');
  assert.notEqual(titleOfRow(row), row.getAttribute('data-adg-title'), '可见标题与 tooltip 是分开的字段');

  row = rowOfKey(tree, 'blankExact80');
  assert.equal(titleOfRow(row), 'a'.repeat(80));
  assert.equal(row.getAttribute('data-adg-title'), 'a'.repeat(80), '恰好 80 码点不加省略号');
  assert.equal(String(row.getAttribute('aria-label')).split(' · ')[0], 'a'.repeat(80));

  row = rowOfKey(tree, 'blankShort');
  assert.equal(titleOfRow(row), 'first second third', '换行 / 制表 / 多空格折叠成单个空格并 trim');
  assert.equal(row.getAttribute('data-adg-title'), 'first second third');
  assert.equal(String(row.getAttribute('aria-label')).split(' · ')[0], 'first second third');

  row = rowOfKey(tree, 'hostTitled');
  assert.ok(row, '非空白会话有草稿也能只靠草稿进活跃段');
  assert.equal(titleOfRow(row), 'Host Title', '非空白会话保留宿主持久标题（trim），不被草稿替换');
  assert.equal(row.getAttribute('data-adg-title'), 'Host Title');
  assert.equal(String(row.getAttribute('aria-label')).split(' · ')[0], 'Host Title');
  assert.ok(row.querySelector('.adg-ps-draft-svg'), '草稿铅笔仍然显示');

  row = rowOfKey(tree, 'hostEmpty');
  assert.ok(row);
  assert.equal(titleOfRow(row), '未命名', '非空白但宿主标题为空时仍走本地化未命名，不用草稿标题');
  assert.equal(row.getAttribute('data-adg-title'), '未命名');
  assert.equal(String(row.getAttribute('aria-label')).split(' · ')[0], '未命名');

  // 空白行重命名预填仍是宿主原始标题（空），不是草稿文本；占位提示才是呈现的合成标题。
  row = rowOfKey(tree, 'blankLong');
  row.dispatch('contextmenu', { clientX: 10, clientY: 10 });
  document.querySelector('[data-adg-follow-menu]').querySelectorAll('[role="menuitem"]')[4].click();
  const input = document.querySelector('.adg-ps-modal-input');
  assert.ok(input, '重命名弹窗已打开');
  assert.equal(input.value, '', 'rawTitle 保持宿主原值（blank 为空），不被草稿污染');
  assert.equal(input.getAttribute('placeholder'), fullLong, '占位提示用可见的完整草稿标题');
  disposeAll();
});

test('执行层：仅引用草稿的空白会话标题是 新-<工作区名>，无工作区或工作区名为空回落 新-未分组；读屏念草稿', () => {
  const { document, window } = createDom();
  const { tree } = seedSessionTree(document);
  const store = window.localStorage;
  for (const id of ['quotedWs', 'quotedEmptyWs', 'quotedNoWs']) {
    store.setItem('dsh.conversation.' + id, JSON.stringify({ draft: { text: ' \n\t ', quotes: [{ id: id, text: 'quoted' }] } }));
  }
  const ids = ['quotedWs', 'quotedEmptyWs', 'quotedNoWs'];
  const list = {
    ids,
    byId: Object.fromEntries(ids.map((id, i) => [id, { id, title: '', blank: true, updatedAt: 1000 + i, running: false, retainedBy: { mainView: 0 } }])),
  };
  const snapshot = {
    items: [
      { workspaceId: 'w1', path: '/srv/one', title: '项目', sessionIds: ['quotedWs'] },
      { workspaceId: 'w2', path: '/srv/two', title: '', sessionIds: ['quotedEmptyWs'] },
    ],
    pinnedSessionIds: [],
    archivedSessionIds: [],
  };
  const client = loadExports(document, window);
  const { ctx, disposeAll } = makeContext({
    snapshot,
    list,
    statuses: new Map(),
    pinSession: () => Promise.resolve(),
    unpinSession: () => Promise.resolve(),
    localeLang: 'zh',
    workspaceLabels: { 'group.ungrouped': '未分组', 'session.untitled': '未命名' },
  });
  client.apply(ctx);
  assert.equal(titleOfRow(rowOfKey(tree, 'quotedWs')), '新-项目');
  assert.equal(titleOfRow(rowOfKey(tree, 'quotedEmptyWs')), '新-未分组', '工作区对象存在但标题为空也回落未分组');
  assert.equal(titleOfRow(rowOfKey(tree, 'quotedNoWs')), '新-未分组');
  for (const [id, expected] of [['quotedWs', '新-项目'], ['quotedEmptyWs', '新-未分组'], ['quotedNoWs', '新-未分组']]) {
    const row = rowOfKey(tree, id);
    assert.ok(row.querySelector('.adg-ps-draft-svg'), '仅引用也算草稿，有铅笔');
    assert.equal(row.getAttribute('data-adg-title'), expected, '短标题字段与回落的合成标题相同');
    const aria = String(row.getAttribute('aria-label'));
    assert.equal(aria.split(' · ')[0], expected, '读屏标题同样用合成标题');
    assert.ok(aria.includes('草稿'), '读屏念草稿');
  }
  disposeAll();
});

test('执行层：en 词表显示 New- 与 Draft；注册的八语言都有 draft 与 newPrefix', () => {
  const { document, window } = createDom();
  const { tree } = seedSessionTree(document);
  const store = window.localStorage;
  store.setItem('dsh.conversation.eText', JSON.stringify({ draft: { text: 'hello\n draft' } }));
  store.setItem('dsh.conversation.eNew', JSON.stringify({ draft: { quotes: ['q'] } }));
  store.setItem('dsh.conversation.eNoWs', JSON.stringify({ draft: { quotes: ['q'] } }));
  const ids = ['eText', 'eNew', 'eNoWs'];
  const list = {
    ids,
    byId: Object.fromEntries(ids.map((id, i) => [id, { id, title: '', blank: true, updatedAt: 3000 - i, running: false, retainedBy: { mainView: 0 } }])),
  };
  const snapshot = {
    items: [{ workspaceId: 'w1', path: '/srv/docs', title: 'Docs', sessionIds: ['eText', 'eNew'] }],
    pinnedSessionIds: [],
    archivedSessionIds: [],
  };
  const client = loadExports(document, window);
  const { ctx, registered, disposeAll } = makeContext({
    snapshot,
    list,
    statuses: new Map(),
    pinSession: () => Promise.resolve(),
    unpinSession: () => Promise.resolve(),
    localeLang: 'en',
    workspaceLabels: { 'group.ungrouped': 'Ungrouped', 'session.untitled': 'Untitled' },
  });
  client.apply(ctx);
  const dict = registered();
  assert.ok(dict, 'locale.register 收到了本模块词表');
  assert.deepEqual(Object.keys(dict).sort(), ['de', 'en', 'es', 'fr', 'ja', 'pt', 'ru', 'zh']);
  const expected = {
    zh: ['草稿', '新-'], en: ['Draft', 'New-'], ja: ['下書き', '新規-'], es: ['Borrador', 'Nuevo-'],
    fr: ['Brouillon', 'Nouveau-'], de: ['Entwurf', 'Neu-'], ru: ['Черновик', 'Новый-'], pt: ['Rascunho', 'Novo-'],
  };
  for (const [lang, [draft, newPrefix]] of Object.entries(expected)) {
    assert.equal(dict[lang].draft, draft, lang + ' draft');
    assert.equal(dict[lang].newPrefix, newPrefix, lang + ' newPrefix');
  }
  assert.equal(titleOfRow(rowOfKey(tree, 'eText')), 'hello draft');
  assert.equal(titleOfRow(rowOfKey(tree, 'eNew')), 'New-Docs', 'en 的仅引用空白会话用 New-<工作区名>');
  assert.equal(titleOfRow(rowOfKey(tree, 'eNoWs')), 'New-Ungrouped', 'en 的未归属回落用本地化未分组');
  for (const id of ids) {
    const row = rowOfKey(tree, id);
    assert.ok(row.querySelector('.adg-ps-draft-svg'));
    assert.ok(String(row.getAttribute('aria-label')).includes(' · Draft · '), '读屏用本地化 Draft');
  }
  disposeAll();
});

test('执行层：localStorage 不可用时草稿读取安全退化，已置顶行照常显示、不抛', () => {
  const { document, window } = createDom();
  const { tree } = seedSessionTree(document);
  Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new Error('storage unavailable'); } });
  const client = loadExports(document, window);
  const { ctx, disposeAll } = makeContext({
    snapshot: BASE_SNAPSHOT,
    list: BASE_LIST,
    statuses: new Map(),
    pinSession: () => Promise.resolve(),
    unpinSession: () => Promise.resolve(),
  });
  assert.doesNotThrow(() => client.apply(ctx));
  assert.ok(rowOfKey(tree, 'p'), '只靠置顶的普通行照常出现');
  assert.equal(rowOfKey(tree, 'b'), null);
  assert.ok(rowOfKey(tree, 'p').getAttribute('aria-label'));
  disposeAll();
});
