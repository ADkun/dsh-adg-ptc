// turn-bookmarks 宿主半边的接线自测：同源栅栏、路径解析、四类方法、落盘位置。
//
// 纪律：零依赖、零副作用 —— 所有会话目录都在 mkdtemp 出来的临时根里，跑完即删。
// 跑法：cd subplugins/turn-bookmarks && node --test test

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { MAX_NOTE_LENGTH, STORE_FILE, serializeStore } from '../lib/bookmarks.mjs';
import { ROUTE_PATH, apply, name as pluginName } from '../index.mjs';

/**
 * 把 client.js 里标记包裹的纯函数原样抽出来跑行为用例。浏览器半边是 __ModuleLoader__ 工厂，
 * Node 无法直接 import；抽源码比复制一份实现更不容易漂移。
 */
function loadJumpHelpers() {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const begin = source.indexOf('// @adg-jump-helpers-begin');
  const end = source.indexOf('// @adg-jump-helpers-end', begin + 1);
  assert.equal(begin >= 0 && end > begin, true, 'client.js 必须带自动定位纯函数标记');
  const body = source.slice(begin, end);
  return new Function(
    '"use strict";' + body + '\nreturn { railButtons, railNav, railButtonsInNav, turnFromLabel, buttonTurn, railScroller, targetIndex, probeScrollTops, performJumpStep, jumpExpired, jumpMatchesSession, waitingForRail, nextWakeDelay };',
  )();
}
const jump = loadJumpHelpers();

/** 抽出 client.js 里 @adg-win-helpers 标记的纯函数（浮窗几何 / 偏好形状 / 搜索命中）。 */
function loadWinHelpers() {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const begin = source.indexOf('// @adg-win-helpers-begin');
  const end = source.indexOf('// @adg-win-helpers-end', begin + 1);
  assert.equal(begin >= 0 && end > begin, true, 'client.js 必须带浮窗几何纯函数标记');
  const body = source.slice(begin, end);
  return new Function('"use strict";' + body + '\nreturn { clampRect, readWinPref, matchesQuery };')();
}
const winHelpers = loadWinHelpers();

/** 抽出 client.js 里 @adg-foot-helpers 标记的纯函数（页脚席位的形态判定）。 */
function loadFootHelpers() {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const begin = source.indexOf('// @adg-foot-helpers-begin');
  const end = source.indexOf('// @adg-foot-helpers-end', begin + 1);
  assert.equal(begin >= 0 && end > begin, true, 'client.js 必须带页脚席位纯函数标记');
  const body = source.slice(begin, end);
  return new Function('"use strict";' + body + '\nreturn { footRequiredWidth, footFormFor };')();
}
const footHelpers = loadFootHelpers();

/** 抽出 client.js 里 @adg-tip-helpers 标记的纯函数（hover 预览的视口落点）。 */
function loadTipHelpers() {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const begin = source.indexOf('// @adg-tip-helpers-begin');
  const end = source.indexOf('// @adg-tip-helpers-end', begin + 1);
  assert.equal(begin >= 0 && end > begin, true, 'client.js 必须带 hover 预览定位纯函数标记');
  const body = source.slice(begin, end);
  return new Function('"use strict";' + body + '\nreturn { placeTooltip };')();
}

/** 抽出 client.js 里 @adg-note-helpers 的注释清洗纯函数（MAX_NOTE_LENGTH 由参数注入）。 */
function loadNoteHelpers() {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const begin = source.indexOf('// @adg-note-helpers-begin');
  const end = source.indexOf('// @adg-note-helpers-end', begin + 1);
  assert.equal(begin >= 0 && end > begin, true, 'client.js 必须带注释清洗纯函数标记');
  const body = source.slice(begin, end);
  return new Function('MAX_NOTE_LENGTH', '"use strict";' + body + '\nreturn { noteLength, cleanNotes };')(40);
}

/** 一个假刻度：只实现自动定位真的用到的 DOM 面，不做完整 DOM 模拟。 */
function fakeButton(index, turn, nav) {
  const attrs = { 'data-index': String(index), 'aria-label': '跳转到第 ' + turn + ' 轮' };
  return {
    attrs,
    clicks: 0,
    getAttribute(key) {
      return Object.prototype.hasOwnProperty.call(this.attrs, key) ? this.attrs[key] : null;
    },
    click() {
      this.clicks += 1;
    },
    closest() {
      return nav;
    },
  };
}

function fakeRail(turns, scroller) {
  const nav = {
    firstElementChild: scroller,
    querySelector: () => null,
    querySelectorAll: selector => {
      assert.equal(selector, 'button[data-index]');
      return buttons;
    },
    contains: button => buttons.indexOf(button) >= 0,
  };
  const buttons = turns.map((turn, index) => fakeButton(index, turn, nav));
  const doc = {
    querySelectorAll(selector) {
      assert.equal(selector, 'button[data-index]');
      return buttons;
    },
    querySelector() {
      return null;
    },
  };
  return { doc, buttons, nav, scroller };
}

function fakeScroller(totalPx) {
  return {
    nodeType: 1,
    scrollHeight: totalPx,
    clientHeight: 200,
    scrollTop: 0,
    firstElementChild: { style: { height: String(totalPx) + 'px' } },
  };
}

/** 一个临时会话根：<root>/<slug>/<sessionDirName>/（模拟 dsh 的真实两层结构）。 */
function makeRoot(sessionDirName) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adg-turn-bookmarks-'));
  const dir = path.join(root, 'D-slug', sessionDirName);
  fs.mkdirSync(dir, { recursive: true });
  return { root, dir };
}

/** 假 ctx：真跑 inject 回调，把注册出来的路由留住；sessionPersistence 给一个真 root。 */
function harness(root) {
  const routes = [];
  const ctx = {
    logger: { warn: () => {}, info: () => {}, debug: () => {} },
    get: (service) => (service === 'sessionPersistence' ? { root } : undefined),
    inject: (_names, run) =>
      run({
        logger: ctx.logger,
        get: ctx.get,
        effect: (body) => body(),
        webServer: { register: (route) => routes.push(route) },
      }),
  };
  apply(ctx);
  assert.equal(routes.length, 1, 'apply 应该注册恰好一条路由');
  assert.equal(routes[0].kind, 'prefix');
  assert.equal(routes[0].path, ROUTE_PATH);
  return routes[0];
}

/** 假 req/res：把一次请求走完路由，返回 {status, headers, json, req}。 */
function request(route, method, urlPath, body, headers) {
  return new Promise((resolve, reject) => {
    const chunks =
      body === undefined ? [] : [Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body), 'utf8')];
    const req = {
      url: ROUTE_PATH + urlPath,
      method,
      headers: { host: '127.0.0.1:3080', ...(headers === undefined ? {} : headers) },
      destroyed: false,
      destroy() {
        this.destroyed = true;
      },
      on(event, handler) {
        if (event === 'data') for (const chunk of chunks) handler(chunk);
        if (event === 'end') handler();
        return this;
      },
    };
    const res = {
      status: 0,
      headers: null,
      writeHead(status, headers_) {
        this.status = status;
        this.headers = headers_;
      },
      end(text) {
        try {
          resolve({ status: this.status, headers: this.headers, json: JSON.parse(text), req });
        } catch (error) {
          reject(error);
        }
      },
    };
    route.handler(req, res).catch(reject);
  });
}

test('插件名与路由前缀是契约（等于 cordis.patch.yml 的 id）', () => {
  assert.equal(pluginName, 'adg-turn-bookmarks');
  assert.equal(ROUTE_PATH, '/api/adg-turn-bookmarks');
});

test('GET：会话目录不存在也给空列表（新会话不该 404）', async () => {
  const { root } = makeRoot('session-abc');
  const route = harness(root);
  const { status, json } = await request(route, 'GET', '/session-abc');
  assert.equal(status, 200);
  assert.deepEqual(json, { ok: true, sessionId: 'session-abc', turns: [], notes: {} });
  fs.rmSync(root, { recursive: true, force: true });
});

test('PUT 落盘到该会话目录的 sidecar，读回一致且经过归一', async () => {
  const { root, dir } = makeRoot('session-abc');
  const route = harness(root);
  const put = await request(route, 'PUT', '/session-abc', { turns: [3, 1, 3, -1, '9'] });
  assert.equal(put.status, 200);
  assert.deepEqual(put.json.turns, [1, 3]);
  assert.deepEqual(put.json.notes, {});
  const file = path.join(dir, STORE_FILE);
  assert.equal(fs.existsSync(file), true, 'sidecar 必须落在会话自己的目录里');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { version: 1, turns: [1, 3] });
  const got = await request(route, 'GET', '/session-abc');
  assert.deepEqual(got.json.turns, [1, 3]);
  assert.deepEqual(got.json.notes, {});
  fs.rmSync(root, { recursive: true, force: true });
});

test('PUT 接收 notes：同一份整份体，落 sidecar 并 GET 原样回读', async () => {
  const { root, dir } = makeRoot('session-abc');
  const route = harness(root);
  const put = await request(route, 'PUT', '/session-abc', {
    turns: [3, 1],
    notes: { 1: '  第一轮注释  ', 3: '   ', 9: '没有这一轮' },
  });
  assert.equal(put.status, 200);
  assert.deepEqual(put.json, { ok: true, sessionId: 'session-abc', turns: [1, 3], notes: { 1: '第一轮注释' } });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, STORE_FILE), 'utf8')), {
    version: 1,
    turns: [1, 3],
    notes: { 1: '第一轮注释' },
  });
  assert.deepEqual((await request(route, 'GET', '/session-abc')).json.notes, { 1: '第一轮注释' });
  // 下一次 PUT 是整份替换：不带 notes 就等于清掉注释。
  await request(route, 'PUT', '/session-abc', { turns: [1, 3] });
  assert.deepEqual((await request(route, 'GET', '/session-abc')).json.notes, {});
  fs.rmSync(root, { recursive: true, force: true });
});

test('PUT notes 宽容归一：坏项/越界丢弃，不整次 400', async () => {
  const { root } = makeRoot('session-abc');
  const route = harness(root);
  const res = await request(route, 'PUT', '/session-abc', {
    turns: [1, 2, 3, 4],
    notes: { 1: '好', 2: 'x'.repeat(MAX_NOTE_LENGTH + 1), 3: 42, 4: '  留 ', 8: '无此轮' },
  });
  assert.equal(res.status, 200);
  assert.deepEqual(res.json.notes, { 1: '好', 4: '留' });
  assert.equal((await request(route, 'PUT', '/session-abc', { turns: [1], notes: '不是对象' })).status, 200);
  assert.deepEqual((await request(route, 'GET', '/session-abc')).json.notes, {});
  fs.rmSync(root, { recursive: true, force: true });
});

test('PUT：会话目录不在 -> 409（不许凭空造目录）', async () => {
  const { root } = makeRoot('session-abc');
  const route = harness(root);
  const { status, json } = await request(route, 'PUT', '/session-nope', { turns: [1] });
  assert.equal(status, 409);
  assert.equal(json.error, 'session directory not found');
  fs.rmSync(root, { recursive: true, force: true });
});

test('PUT：请求体不是 { turns: number[] } -> 400', async () => {
  const { root } = makeRoot('session-abc');
  const route = harness(root);
  assert.equal((await request(route, 'PUT', '/session-abc', { turns: 'x' })).status, 400);
  assert.equal((await request(route, 'PUT', '/session-abc', { other: [] })).status, 400);
  assert.equal((await request(route, 'PUT', '/session-abc', Buffer.from('{ not json', 'utf8'))).status, 400);
  fs.rmSync(root, { recursive: true, force: true });
});

test('PUT：超过上限是 400，不静默截断', async () => {
  const { root, dir } = makeRoot('session-abc');
  const route = harness(root);
  const tooMany = Array.from({ length: 1001 }, (_, index) => index);
  const { status } = await request(route, 'PUT', '/session-abc', { turns: tooMany });
  assert.equal(status, 400);
  assert.equal(fs.existsSync(path.join(dir, STORE_FILE)), false, '被拒的请求不许写盘');
  fs.rmSync(root, { recursive: true, force: true });
});

test('DELETE 清空 sidecar；再 GET 回空列表', async () => {
  const { root, dir } = makeRoot('session-abc');
  const route = harness(root);
  await request(route, 'PUT', '/session-abc', { turns: [2] });
  const file = path.join(dir, STORE_FILE);
  assert.equal(fs.existsSync(file), true);
  const gone = await request(route, 'DELETE', '/session-abc');
  assert.equal(gone.status, 200);
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual((await request(route, 'GET', '/session-abc')).json.turns, []);
  fs.rmSync(root, { recursive: true, force: true });
});

test('GET 聚合：列出有书签的会话，跳过空书签与无 sidecar 的会话', async () => {
  const { root } = makeRoot('session-abc'); // 有目录、无 sidecar，不该被列出
  const slug = path.join(root, 'E-project');
  const bookmarked = path.join(slug, 'session-xyz');
  fs.mkdirSync(bookmarked, { recursive: true });
  fs.writeFileSync(path.join(bookmarked, STORE_FILE), serializeStore([2, 5], { 2: '第二轮的小注' }));
  const empty = path.join(slug, 'session-empty');
  fs.mkdirSync(empty, { recursive: true });
  fs.writeFileSync(path.join(empty, STORE_FILE), serializeStore([]));

  const route = harness(root);
  const { status, json } = await request(route, 'GET', '');
  assert.equal(status, 200);
  assert.equal(json.ok, true);
  assert.equal(Array.isArray(json.sessions), true);
  assert.equal(json.sessions.length, 1, '只列有书签的会话（空书签、无 sidecar 都不算）');
  const only = json.sessions[0];
  assert.equal(only.sessionId, 'session-xyz');
  assert.equal(only.project, 'E-project');
  assert.deepEqual(only.turns, [2, 5]);
  assert.deepEqual(only.notes, { 2: '第二轮的小注' });
  assert.equal(typeof only.updatedAt, 'number');
  fs.rmSync(root, { recursive: true, force: true });
});

test('GET 聚合：按磁盘真值标注 active / archived / deleted 三种状态', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adg-turn-bookmarks-'));
  const slug = path.join(root, 'D-slug');
  const activeDir = path.join(slug, 'session-active');
  const archivedDir = path.join(slug, 'session-archived');
  const deletedDir = path.join(slug, 'session-deleted');
  for (const dir of [activeDir, archivedDir, deletedDir]) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, STORE_FILE), serializeStore([1]));
  }
  // 有会话日志 = 会话还在；没有日志 = 会话已删除（只剩 sidecar）。
  fs.writeFileSync(path.join(activeDir, 'session.v4.jsonl.zstd'), 'x');
  fs.writeFileSync(path.join(archivedDir, 'session.v4.jsonl.zstd'), 'x');

  const routes = [];
  const ctx = {
    logger: { warn: () => {}, info: () => {}, debug: () => {} },
    get: (service) => {
      if (service === 'sessionPersistence') return { root };
      if (service === 'workspaceRegistry') return { archivedSessionIds: ['session-archived'] };
      return undefined;
    },
    inject: (_names, run) =>
      run({ logger: ctx.logger, get: ctx.get, effect: (body) => body(), webServer: { register: (route) => routes.push(route) } }),
  };
  apply(ctx);
  const { json } = await request(routes[0], 'GET', '');
  const byId = Object.fromEntries(json.sessions.map(record => [record.sessionId, record]));
  assert.equal(byId['session-active'].status, 'active');
  assert.equal(byId['session-archived'].status, 'archived');
  assert.equal(byId['session-deleted'].status, 'deleted');
  assert.deepEqual(byId['session-active'].previews, [], '坏 zstd（内容为 x）解不出事件：预览退化为空数组，不抛错');
  assert.deepEqual(json.counts, { active: 1, archived: 1, deleted: 1 });
  fs.rmSync(root, { recursive: true, force: true });
});

test('书签管理页：侧栏脚按钮开浮窗、当前会话页留在下面', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  assert.equal(source.includes("const SECTION_ID = 'turn-bookmarks'"), true, '入口 id 固定为 turn-bookmarks');
  assert.equal(source.includes("name: 'sidebar.footer.action'"), true, '入口落在侧栏脚的公开动作席位');
  assert.equal(source.includes("name: 'main'"), false, '不再注册 main 面板：点入口不许把当前会话页换掉');
  assert.equal(source.includes("name: 'sidebar.panellist'"), false, '不再往侧栏图标清单里塞面板行');
  assert.equal(source.includes("name: 'sidebar.panel.icon'"), false, '不劫持 DSH 的 sidebar.panel.icon 工厂');
  assert.equal(/name: 'sidebar\.footer\.action'[\s\S]{0,420}SidebarFootAction/.test(source), true, '侧栏脚渲染的是自家按钮，点击只开浮窗');
  assert.equal(source.includes("const WIN_ID = 'atb-mgr-win'"), true, '浮窗有自己的 DOM id，按钮的 aria-controls 指它');
  assert.equal(source.includes('function footFormFor(count, rowWidth)'), true, '席位形态由「同排人数 + 行宽」判定，不写死');
  assert.equal(source.includes('atb_foot_icon'), true, '图标态是 36×36 的独立类，与标签态同高对齐');
  assert.equal(source.includes('margin:4px 2px'), true, '席位留白照抄宿主（那条横排没有 gap，也没有内边距）');
  assert.equal(source.includes('--dsh-sidebar-paint-inset'), true, '用宿主的 paint-inset 变量，悬停底色才与其自己的行同宽');
  assert.equal(source.includes('atb_foot_rail'), false, '不再自造 999px 圆按钮（宿主 icon 态是 12px 圆角）');
  assert.equal(/function SidebarFootAction[\s\S]{0,3200}portalToBody\(h\(BookmarkWindow/.test(source), true, '开的是 portal 到 body 的浮窗，不是主列面板');
  assert.equal(source.includes('createPortal(node, document.body)'), true, '浮层走 createPortal，与悬停气泡同源');
  assert.equal(source.includes("const WIN_KEY = 'adg-turn-bookmarks:window'"), true, '开合与位置存本机（localStorage，跨会话保留）');
  assert.equal(source.includes('backdrop-filter:blur(16px) saturate(1.2)'), true, '浮窗半透明且背景模糊：alpha 只能线性衰减，抹不掉背景字的对比度');
  assert.equal(source.includes('@supports not ((backdrop-filter:blur(1px)) and (color:color-mix('), true, '不支持模糊时退回不透明，不做「半透明但背景字还清楚」');
  assert.equal(/\.atb_win\{position:fixed;z-index:1199;[^}]*isolation/.test(source), false, '浮窗本体不自建 backdrop root（isolation 会让自己采样不到背后的内容）');
  assert.equal(source.includes("'aria-expanded': state.open === true"), true, '按钮把开合态暴露给无障碍树');
  assert.equal(/name: 'settings\.section', id: SECTION_ID[\s\S]{0,240}BookmarkManagerPanel/.test(source), true, '设置页入口与浮窗同 id，渲染同一个 BookmarkManagerPage');
  assert.equal(/name: 'settings\.section\.icon', id: SECTION_ID/.test(source), true, '设置页导航图标复用书签图标');
});

test('书签管理页：标题取会话标题、点标题定位到书签、全局单一编辑态、按工作区分组', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  // 标题来自客户端会话目录（displayTitle），要用 sessions 服务；工作区要用 workspaces 服务反查分组名
  assert.equal(source.includes("'sessions'"), true, 'inject 要带上 sessions 服务以取会话标题');
  assert.equal(source.includes("'workspaces'"), true, 'inject 要带上 workspaces 服务以按工作区分组');
  assert.equal(source.includes("'uiWorkspace'"), true, 'inject 要带上 uiWorkspace 以跳转');
  assert.equal(source.includes('displayTitle'), true, '标题取 SessionSummary.displayTitle');
  assert.equal(source.includes('openSession'), true, '跳转走 ctx.uiWorkspace.openSession');
  const jumpToBody = source.slice(source.indexOf('function jumpTo('), source.indexOf('function titleOf('));
  assert.equal(jumpToBody.includes('notePendingJump(sessionId, turn);'), true, '先登记 pendingJump 再关弹层');
  assert.equal(/typeof props\.close === 'function'/.test(jumpToBody) && /props\.close\(\)/.test(jumpToBody), true, 'close 只在存在时调用：浮窗入口给的是收窗，设置页入口给的是 DSH 的 close');
  assert.equal(source.includes('record.turns[0]'), true, '点标题跳到该会话最早的一条书签');
  assert.equal(source.includes('onClick: () => jumpTo(record, summary, turnNo)'), true, '点某一轮书签跳到那一轮');
  // 全局单一「编辑」按钮：不再有逐卡的 editingId，编辑态是一个布尔 editing
  assert.equal(source.includes('editingId'), false, '不要每个书签一个编辑：去掉 editingId 单卡态');
  assert.equal(/setEditing\b/.test(source), true, '编辑态改用全局布尔 editing');
  assert.equal(source.includes('atb_mgr_chipstatic'), true, '非编辑态渲染只读 chip（无 ×）');
  assert.equal(source.includes('atb_mgr_jump'), true, '标题在可跳转时渲染为按钮');
  // 活跃/已归档分页 + 维护按钮 + 工作区提升为分组头（卡片上不再显示）
  assert.equal(source.includes('atb_mgr_tabs'), true, '要有活跃/已归档分页');
  assert.equal(source.includes('maintain'), true, '要有维护按钮（清理已删除会话的书签）');
  assert.equal(source.includes('groupByWorkspace'), true, '工作区要从卡片提取为分组');
  assert.equal(source.includes("className: 'atb_mgr_ws'"), false, '卡片上不得再显示工作区');
  // 文案键 zh/en 各一份
  for (const key of ['edit:', 'done:', 'open:', 'tabActive:', 'tabArchived:', 'maintain:', 'workspace:', 'deletedNotice:', 'archivedBadge:']) {
    const count = source.split(key).length - 1;
    assert.equal(count >= 2, true, '文案键 ' + key + ' 需要 zh 与 en 各一份，实际 ' + count);
  }
});

test('书签管理页：按稳定键分组、组可折叠/展开、一键折叠不跨页', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  assert.equal(source.includes('setStateCollapsed'), true, '要有分组折叠状态');
  assert.equal(source.includes('function workspaceKey'), true, '分组键来自工作区 id/路径，不用显示名');
  assert.equal(source.includes('function groupByWorkspace(records, infoOf)'), true, '按 key 聚合、label 只作显示');
  assert.equal(source.includes("key: 'unknown', label: t('ungrouped')"), true, '找不到工作区时统一归入未分组，不造伪工作区名');
  assert.equal(source.includes("const groupKeyOf = group => tab + ':' + group.key"), true, '折叠键带 tab 前缀，切页不串');
  assert.equal(source.includes('function toggleGroup(key)'), true, '点组名切换该组折叠/展开');
  const toggleBody = source.match(/function toggleGroup\(key\) \{([\s\S]*?)\n      \}/);
  assert.equal(toggleBody !== null, true, '要能定位 toggleGroup 函数体');
  assert.equal(/fetch\(/.test(toggleBody[1]), false, '折叠只改本地状态，不得触发后端写入');
  assert.equal(source.includes("'aria-expanded'"), true, '组头要暴露展开态给无障碍树');
  assert.equal(source.includes("'aria-controls'"), true, '组头要指向被控制的组体');
  assert.equal(source.includes("'data-collapsed'"), true, '组容器要带折叠态');
  assert.equal(source.includes('hidden: isCollapsed'), true, '折叠时隐藏组体但保留 DOM 供 a11y 关联');
  assert.equal(source.includes('.atb_mgr_groupbody[hidden]{display:none}'), true, 'hidden 要压过 groupbody 的 display:flex');
  assert.equal(source.includes('allCollapsed'), true, '一键按钮按「是否全折叠」切换文案');
  assert.equal(source.includes('next.delete(key)'), true, '一键展开只删当前页的键');
  assert.equal(source.includes('next.add(key)'), true, '一键折叠只加当前页的键');
  assert.equal(source.includes('collapsedGroups'), true, '折叠偏好面板重开保留（模块级内存，不进 schema）');
  for (const key of ['collapseAll:', 'expandAll:', 'sessions:', 'ungrouped:']) {
    const count = source.split(key).length - 1;
    assert.equal(count >= 2, true, '文案键 ' + key + ' 需要 zh 与 en 各一份，实际 ' + count);
  }
});

test('方法与路径栅栏：POST 405、缺 session id 404、坏 id 400', async () => {
  const { root } = makeRoot('session-abc');
  const route = harness(root);
  assert.equal((await request(route, 'POST', '/session-abc', {})).status, 405);
  // 前缀根的空路径 GET 是「聚合列表」入口，由下面两条聚合用例覆盖；这里只钉方法/路径栅栏。
  // 路径穿越被 URL 归一化直接吃掉，落成「缺 session id」，比 400 更早；编码过的斜杠才轮到 id 校验。
  assert.equal((await request(route, 'GET', '/..')).status, 404);
  assert.equal((await request(route, 'GET', '/a%2Fb')).status, 400);
  fs.rmSync(root, { recursive: true, force: true });
});

test('同源栅栏：跨站来源 403，回环同源放行', async () => {
  const { root } = makeRoot('session-abc');
  const route = harness(root);
  const crossSite = await request(route, 'GET', '/session-abc', undefined, { 'sec-fetch-site': 'cross-site' });
  assert.equal(crossSite.status, 403);
  const foreignHost = await request(route, 'GET', '/session-abc', undefined, { host: 'evil.example' });
  assert.equal(foreignHost.status, 403);
  const sameOrigin = await request(route, 'GET', '/session-abc', undefined, { origin: 'http://127.0.0.1:3080' });
  assert.equal(sameOrigin.status, 200);
  fs.rmSync(root, { recursive: true, force: true });
});

test('connection 服务在场时以它的判定为准', async () => {
  const { root } = makeRoot('session-abc');
  const routes = [];
  const ctx = {
    logger: { warn: () => {}, info: () => {}, debug: () => {} },
    get: (service) => {
      if (service === 'sessionPersistence') return { root };
      if (service === 'connection') {
        return { admit: (req) => (req.headers.host === '127.0.0.1:3080' ? undefined : { rejection: 401 }) };
      }
      return undefined;
    },
    inject: (_names, run) =>
      run({
        logger: ctx.logger,
        get: ctx.get,
        effect: (body) => body(),
        webServer: { register: (route) => routes.push(route) },
      }),
  };
  apply(ctx);
  const denied = await request(routes[0], 'GET', '/session-abc', undefined, { host: 'elsewhere.local' });
  assert.equal(denied.status, 401);
  assert.equal((await request(routes[0], 'GET', '/session-abc')).status, 200);
  fs.rmSync(root, { recursive: true, force: true });
});

test('跨半边漂移：client.js 的 id / 路由 / 文案键与宿主一致', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const q = String.fromCharCode(39);
  const idMark = 'id: ' + q + 'adg-turn-bookmarks' + q;
  assert.equal(source.includes(idMark), true, 'client.js 的 factory id 用包名');
  assert.equal(source.includes(ROUTE_PATH), true, 'client.js 必须用同一个路由前缀');
  for (const key of ['add:', 'remove:']) {
    const count = source.split(key).length - 1;
    assert.equal(count >= 2, true, '文案键 ' + key + ' 需要 zh 与 en 各一份，实际 ' + count);
  }
});

test('轨道右键是收藏入口，且绝不接管左键跳转', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const clickListen = "addEventListener('" + 'click' + "'";
  assert.equal(source.includes("addEventListener('contextmenu'"), true, '轨道右键要挂 contextmenu 监听');
  assert.equal(source.includes("removeEventListener('contextmenu'"), true, '卸载要把 contextmenu 监听摘掉');
  assert.equal(source.includes('preventDefault'), true, '右键必须先 preventDefault，别弹浏览器菜单');
  assert.equal(source.includes(clickListen), false, '左键跳转必须保持 dsh 原生行为：本插件不挂 click 监听');
});

test('点书签打开会话后自动定位：只借 dsh 原生按钮/滚动，不接管 click', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  assert.equal(source.includes('function notePendingJump(sessionId, turn)'), true, '跳转前记下目标轮次');
  assert.equal(source.includes('function consumePendingJump()'), true, '新会话就绪后消费目标轮次');
  assert.equal(source.includes('function performJumpStep(doc, turn, context)'), true, '定位走可测的纯步骤');
  assert.equal(source.includes('function probeScrollTops(scroller, turn, railTurns, probes)'), true, '虚拟化轨道缺目标时先把刻度滚进窗口');
  assert.equal(source.includes('jumpMatchesSession(view.sessionId, pendingJump)'), true, '等新会话的星标把 view 切过去再定位');
  assert.equal(source.includes('button.click()'), true, '定位靠点 dsh 自己的轨道按钮（原生 jump/scroll）');
  assert.equal(source.includes("scrollIntoView({ block: 'center' })"), true, '轨道不存在或探测耗尽时退而滚到正文提问行');
  assert.equal(source.includes('PENDING_JUMP_MS = 10000'), true, '超时清理悬挂请求，避免将来误跳');
  assert.equal(source.includes('function wakePendingJump(delay)'), true, '节流早退必须自己约下一次唤醒，静态会话也能推进');
  assert.equal(source.includes('waitingForRail(document)'), true, '轨道未渲染时不能走正文行回退，必须等轨道出现');
  assert.equal(source.includes('nextWakeDelay(now, pendingJump.nextProbeAt'), true, '唤醒延迟由纯函数计算，可被假时钟行为用例钉住');
  assert.equal(source.includes('setTimeout(() => {'), true, '用定时器推进等待中的自动定位');
  assert.equal(source.includes('cancelPendingWake()'), true, '清理 pending 时一并取消唤醒定时器');
  assert.equal(source.includes('railButtonsInNav(document)'), true, '染色只在轨道 nav 内取刻度');
  assert.equal(source.includes("/turn|轮/i.test(label)"), false, '语言白名单已移除，8 种 locale 都能染色与右键');
  assert.equal(source.includes("addEventListener('click'"), false, '自动定位不得加 click 监听，仍走 dsh 原生跳转');
  // openSession 真发起后才登记 pending，失败或不支持时不能留下悬挂跳转。
  assert.equal(source.includes("if (typeof props.openSession !== 'function') return;"), true, '没有 openSession 时不登记');
  assert.equal(source.includes('opened = props.openSession(sessionId) !== false;'), true, 'openSession 返回 false 视为失败');
  assert.equal(source.includes('if (!opened) return;'), true, '打开失败立即返回，不 notePendingJump');
  assert.equal(source.includes('return true;'), true, 'managerFace.openSession 成功时报告 true');
});

test('自动定位（行为级）：目标刻度在 DOM 时只点一次原生按钮', () => {
  const rail = fakeRail([1, 2, 3, 8], fakeScroller(1420));
  const result = jump.performJumpStep(rail.doc, 8, { railTurns: [1, 2, 3, 8], probes: [] });
  assert.deepEqual(result, { status: 'clicked' });
  assert.equal(rail.buttons[3].clicks, 1, '只点目标刻度一次');
  assert.equal(rail.buttons.slice(0, 3).reduce((sum, button) => sum + button.clicks, 0), 0, '不碰别的刻度');
  assert.equal(rail.scroller.scrollTop, 0, '目标已在 DOM 时不需要滚虚拟轨道');
});

test('自动定位（行为级）：虚拟轨道缺目标时先滚进窗口，绝不空等超时', () => {
  const scroller = fakeScroller(1420);
  const rail = fakeRail([1, 2, 3], scroller);
  const state = { railTurns: [1, 2, 3, 4, 5, 6, 7, 8, 9], probes: [] };
  const first = jump.performJumpStep(rail.doc, 8, state);
  assert.deepEqual(first, { status: 'scrolled' });
  assert.equal(state.probes.length, 1, '记下试过的位置');
  assert.ok(scroller.scrollTop >= 0, 'scrollTop 落在合法范围');
  const firstTop = scroller.scrollTop;
  const second = jump.performJumpStep(rail.doc, 8, state);
  assert.deepEqual(second, { status: 'scrolled' });
  assert.notEqual(scroller.scrollTop, firstTop, '同一帧里不重复扫同一个位置');
  assert.equal(state.probes.length, 2);
  // 模拟虚拟化窗口滚动后目标按钮出现：这一步必须能点到它并结束。
  rail.buttons.push(fakeButton(7, 8, rail.nav));
  const third = jump.performJumpStep(rail.doc, 8, state);
  assert.deepEqual(third, { status: 'clicked' });
  assert.equal(rail.buttons[3].clicks, 1);
});

test('自动定位（行为级）：只取轨道 nav 内的刻度，fr/ja 文案按数字识别', () => {
  const scroller = fakeScroller(1420);
  const rail = fakeRail([], scroller);
  rail.buttons.push(fakeButton(3, 4, rail.nav));
  rail.buttons[0].attrs['aria-label'] = 'Aller au tour 4';
  rail.nav.querySelectorAll = () => [rail.buttons[0]];
  const outside = { attrs: { 'data-index': '7', 'aria-label': '跳转到第 4 轮' }, getAttribute(k) { return this.attrs[k] ?? null; }, closest: () => null, click() { throw new Error('outside clicked'); } };
  rail.doc.querySelectorAll = selector => {
    assert.equal(selector, 'button[data-index]');
    return [outside].concat(rail.buttons);
  };
  assert.deepEqual(jump.railButtonsInNav(rail.doc), [rail.buttons[0]], 'nav 外的 data-index 按钮不能混入');
  const result = jump.performJumpStep(rail.doc, 4, { railTurns: [1, 2, 3, 4], probes: [] });
  assert.deepEqual(result, { status: 'clicked' });
  assert.equal(rail.buttons[0].clicks, 1, 'fr 文案（无 turn 字样）仍能被认出');
  rail.buttons[0].attrs['aria-label'] = 'ターン 4 へ移動';
  assert.equal(jump.buttonTurn(rail.buttons[0], [1, 2, 3, 4]), 4, 'ja 文案按第一个数字识别');
});

test('自动定位（行为级）：aria-label 无数字时按 data-index + railTurns 回退轮次', () => {
  const scroller = fakeScroller(1420);
  const rail = fakeRail([], scroller);
  rail.buttons.push(fakeButton(4, null, rail.nav));
  rail.buttons[0].attrs['aria-label'] = 'tours';
  const result = jump.performJumpStep(rail.doc, 5, { railTurns: [1, 2, 3, 4, 5], probes: [] });
  assert.deepEqual(result, { status: 'clicked' });
  assert.equal(rail.buttons[0].clicks, 1, '不靠任何语言文案也能找到目标刻度');
});

test('自动定位（行为级）：轨道存在时先探测轨道，探测耗尽才退到正文行', () => {
  const scroller = fakeScroller(1420);
  const rail = fakeRail([1, 2, 3], scroller);
  let rowScrolls = 0;
  rail.doc.querySelector = () => ({ scrollIntoView: () => { rowScrolls += 1; } });
  const state = { railTurns: [1, 2, 3, 4, 5], probes: [] };
  const first = jump.performJumpStep(rail.doc, 5, state);
  assert.deepEqual(first, { status: 'scrolled' });
  assert.equal(rowScrolls, 0, '轨道还在时不能先滚正文、跳过原生轨道高亮');

  const exhausted = { railTurns: [1, 2, 3, 4, 5], probes: [0, 305, 610, 915, 1220] };
  const fallback = jump.performJumpStep(rail.doc, 5, exhausted);
  assert.deepEqual(fallback, { status: 'row' });
  assert.equal(rowScrolls, 1, '探测耗尽后才退到正文提问行');
});

test('自动定位（行为级）：轨道未渲染时只等待，不拿正文行回退冒充定位', () => {
  let rowScrolls = 0;
  const doc = {
    querySelectorAll: () => [],
    querySelector: () => ({ scrollIntoView: () => { rowScrolls += 1; } }),
  };
  assert.equal(jump.waitingForRail(doc), true, 'openSession 后 chat 先到、轨道后到：此时必须判为未就绪');
  // 这正是真机 bug：若此刻调 performJumpStep 会走 row 分支并让 consumePendingJump 清空 pending。
  assert.deepEqual(jump.performJumpStep(doc, 8, { railTurns: [], probes: [] }), { status: 'row' });
  assert.equal(rowScrolls, 1, '证明回退确实会滚正文——所以 consume 必须先拦住它');
  const scroller = fakeScroller(1420);
  const rail = fakeRail([1, 8], scroller);
  assert.equal(jump.waitingForRail(rail.doc), false, '轨道出现后才允许消费 pending');
});

test('自动定位（行为级）：唤醒延迟由纯函数给出，假时钟可钉住', () => {
  assert.equal(jump.nextWakeDelay(1000, 1070, 'throttled', 150), 70, '节流早退按剩余时间唤醒');
  assert.equal(jump.nextWakeDelay(1000, 1150, 'waiting', 150), 150, '等轨道/探测等待按固定间隔唤醒');
  assert.equal(jump.nextWakeDelay(1000, 1150, 'scrolled', 150), 150, '滚动后也按固定间隔唤醒');
  assert.equal(jump.nextWakeDelay(1000, 0, 'waiting', 0), 0, '无间隔时不造负延迟');
});

test('自动定位（行为级）：无轨道时退到正文提问行；过期/错会话不消费', () => {
  let scrolledWith = null;
  const row = {
    scrollIntoView(options) {
      scrolledWith = options;
    },
  };
  const doc = { querySelectorAll: () => [], querySelector: () => row };
  const result = jump.performJumpStep(doc, 5, { railTurns: [], probes: [] });
  assert.deepEqual(result, { status: 'row' });
  assert.deepEqual(scrolledWith, { block: 'center' });

  const pending = { sessionId: 's1', turn: 5, expires: 1000 };
  assert.equal(jump.jumpMatchesSession('s2', pending), false, '不同会话不能误消费');
  assert.equal(jump.jumpMatchesSession('s1', pending), true);
  assert.equal(jump.jumpExpired(pending, 999), false);
  assert.equal(jump.jumpExpired(pending, 1001), true, '过期要清理');
});

test('星标进操作栏行（且仅在有操作栏时），交付卡不受挤占', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  assert.equal(
    source.includes('[data-turn-tail]{position:relative!important;flex-direction:column!important;align-items:stretch!important;gap:16px!important}'),
    true,
    'turnTail 根节点必须保持 column（只补 position:relative 当定位参照），绝不能整根改 row',
  );
  assert.equal(
    source.includes('[data-turn-tail][data-actions-reveal] .atb_star{position:absolute!important;inset-inline-start:0!important;bottom:0!important}'),
    true,
    '星标必须门控在根节点 [data-actions-reveal] 里才绝对定位；该属性只在有操作栏的支路被设（closing === null 没有），否则星标会浮到正文/卡片上',
  );
  assert.equal(
    source.includes('[data-turn-tail][data-actions-reveal]:has(.atb_star)>*:last-child{margin-inline-start:calc(36px + var(--dsh-content-font-delta,0px))!important}'),
    true,
    '让位间距必须随 delta 缩放：写死 36px 时 delta>8 星标会压进操作栏（36-(28+δ)=8-δ）',
  );
  assert.equal(
    /\bmargin-inline-start\s*:\s*36px\s*!important/.test(source),
    false,
    '别把让位间距写死 36px（含空格写法）——星标宽度是 28+δ，间隙会变成 8-δ',
  );
  assert.equal(
    (source.match(/margin-inline-start/g) || []).length,
    1,
    'margin-inline-start 只允许出现一次：后追加同特异性覆盖规则会压掉 calc 让位、间隙静默变大且测试仍绿',
  );
  assert.equal(
    source.includes('width:calc(28px + var(--dsh-content-font-delta,0px))'),
    true,
    '星标尺寸必须跟随 --dsh-content-font-delta，否则字号放大后比原生按钮小且竖直不居中',
  );
  assert.equal(
    source.includes('width:28px;height:28px'),
    false,
    '别再写死 28px：dsh 原生按钮是 calc(28px + delta)',
  );
  assert.equal(
    /\bflex-direction\s*:\s*row\b/.test(source),
    false,
    'turnTail 里出现 row（含带空格写法）就会把交付卡挤到同一行——回归根因，必须守住',
  );
  assert.equal(
    /\bflex-flow\s*:\s*[^;}]*\brow\b/.test(source),
    false,
    'flex-flow:row 是 row 的变体，同样会把卡片挤成一行',
  );
});

test('星标默认隐藏、悬停/聚焦/已收藏才淡入（不占位、不破坏键盘可达）', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  assert.equal(
    source.includes('cursor:pointer;opacity:0;transition:opacity 120ms ease,color 120ms ease,background-color 120ms ease'),
    true,
    '星标默认必须 opacity:0（不可见但仍在布局/可聚焦，不产生位移抖动），并带 opacity 过渡',
  );
  assert.equal(
    source.includes('[data-turn-tail]:hover .atb_star,[data-chat-turn]:hover .atb_star,.atb_star:hover,.atb_star:focus-visible,.atb_star[data-on="1"]{opacity:1}'),
    true,
    '悬停回复区/尾部、悬停或键盘聚焦星标、以及已收藏(data-on=1)时必须淡入到 opacity:1',
  );
  assert.equal(
    source.includes('@media (hover:none){.atb_star{opacity:1}}'),
    true,
    '触摸/无悬停设备必须常显，否则按钮不可见仍可点',
  );
  assert.equal(
    /\bvisibility\s*:\s*hidden/.test(source),
    false,
    '不能用 visibility:hidden 隐藏星标——那会把键盘焦点移出，破坏可访问性',
  );
});

// 注意：本用例只守护源码结构与选择器覆盖；气泡与轨道的实际重叠必须真机量（源码测不出压字）。
test('DS Bot 皮肤解禁原生轮次导航，让位命中用户气泡内容层而非 data-chat-flow', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  assert.equal(
    source.includes('@media (min-width:900px){body[data-bt-layout] div:has(> nav [class*="_marks"]){display:block!important}body[data-bt-layout] div:has(> nav [class*="_marks"])>nav{display:block!important}body[data-bt-layout] .bt-umsg [class*="_bubble"]{margin-right:60px!important}}'),
    true,
    '必须在宽屏且 body[data-bt-layout] 下解禁原生轨道，并用 .bt-umsg [class*="_bubble"] 的 margin-right:60px 给右对齐用户气泡让位',
  );
  assert.equal(
    source.includes('.bt-umsg [class*="_bubble"]{margin-right:60px!important}'),
    true,
    '让位必须覆盖用户消息内容层：用户气泡包裹层不带 data-chat-flow，只改列/助手行会漏掉用户气泡',
  );
  assert.equal(
    /\[data-chat-flow\]\s*\{[^}]*padding-right/.test(source),
    false,
    '不要再给 [data-chat-flow]（列/助手行）加 padding：会缩助手且被轨道一起带走',
  );
  assert.equal(
    /padding-right\s*:\s*40px/.test(source),
    false,
    '旧的 40px padding 拍脑袋方案必须移除',
  );
  assert.equal(
    /eGxaPq_|pI_x6G_/.test(source),
    false,
    '禁止写死 DSH 构建期哈希类名；只用 [class*="_marks"] / .bt-umsg 等结构选择器',
  );
  assert.equal(
    source.includes('function startBotRail()'),
    true,
    '必须有 startBotRail 负责解禁后的一次性布局重算',
  );
  assert.equal(
    /dispatchEvent\(new window\.Event\('resize'\)\)/.test(source),
    true,
    '解禁后要派发一次 resize，让轨道虚拟化重新测量并渲染刻度',
  );
  assert.equal(
    source.includes("ctx.effect(() => startBotRail(), 'adg-turn-bookmarks: ds-bot rail')"),
    true,
    'startBotRail 必须随插件 effect 安装/卸载，不留全局观察器',
  );
});

test('GET 聚合：附带每个书签轮的问答预览（折叠会话日志，缺轮不补，多轮各归各位）', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adg-turn-bookmarks-'));
  const dir = path.join(root, 'D-slug', 'session-prev');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, STORE_FILE), serializeStore([1, 3]));
  const line = (type, data) => JSON.stringify({ type, data });
  const lines = [
    line('turn/start', { turn: 1 }),
    line('user/message', { content: [{ type: 'text', text: '第一个问题' }], source: { kind: 'user' } }),
    line('assistant/message', { message: { content: [{ type: 'reasoning', text: '想' }, { type: 'text', text: '第一个回答' }] } }),
    line('turn/end', { turn: 1 }),
    line('turn/start', { turn: 2 }),
    line('user/message', { content: [{ type: 'text', text: '第二个问题' }], source: { kind: 'user' } }),
    line('assistant/message', { message: { content: [{ type: 'text', text: '第二个回答' }] } }),
    line('turn/end', { turn: 2 }),
    line('turn/start', { turn: 3 }),
    line('user/message', { content: [{ type: 'text', text: '第三个问题' }], source: { kind: 'user' } }),
    line('assistant/message', { message: { content: [{ type: 'text', text: '第三个回答' }] } }),
    line('turn/end', { turn: 3 }),
  ];
  fs.writeFileSync(path.join(dir, 'session.v4.jsonl'), lines.join('\n') + '\n');
  const route = harness(root);
  const { status, json } = await request(route, 'GET', '');
  assert.equal(status, 200);
  const record = json.sessions.find(item => item.sessionId === 'session-prev');
  assert.ok(record, '聚合里要有这条会话');
  assert.equal(Array.isArray(record.previews), true, '每会话带 previews 数组');
  const byTurn = Object.fromEntries(record.previews.map(entry => [entry.turn, entry]));
  assert.deepEqual(Object.keys(byTurn).map(Number).sort((a, b) => a - b), [1, 3], '只给书签轮 1、3，不补未收藏的第 2 轮');
  assert.deepEqual(byTurn[1], { turn: 1, prompt: '第一个问题', response: '第一个回答' });
  assert.deepEqual(byTurn[3], { turn: 3, prompt: '第三个问题', response: '第三个回答' });
  fs.rmSync(root, { recursive: true, force: true });
});

test('页脚席位（行为级）：三个人挤一条窄横排就一起变图标靶，不许一标两秃', () => {
  assert.equal(footHelpers.footRequiredWidth(1), 128, '一个带字占位要 128px');
  assert.equal(footHelpers.footRequiredWidth(2), 244, '两个带字占位要 244px');
  assert.equal(footHelpers.footFormFor(0, 100), 'label', '量不到人就算单占');
  assert.equal(footHelpers.footFormFor(1, 338), 'label', '一条 338px 的横排放得下一个标签行');
  assert.equal(footHelpers.footFormFor(2, 258), 'label', '258px 放得下两个标签行');
  assert.equal(footHelpers.footFormFor(2, 234), 'icon', '234px 放不下两个标签行，两个都退成图标靶');
  assert.equal(footHelpers.footFormFor(3, 338), 'icon', '三个占位者一律图标靶（与 dsh-mobile 同规则）');
  assert.equal(footHelpers.footFormFor(1, Number.NaN), 'icon', '量不到行宽时退图标靶，不赌它能放下');
});

test('浮窗几何（行为级）：默认居中、越界拉回、最小 320×420、小视口不越界', () => {
  assert.deepEqual(winHelpers.clampRect(null, 1440, 900), { x: 521, y: 167, w: 398, h: 566 }, '没存过位置就居中，默认 398×566');
  assert.deepEqual(winHelpers.clampRect({ x: -400, y: 5000, w: 398, h: 566 }, 1440, 900), { x: 8, y: 326, w: 398, h: 566 }, '存下的位置越界要拉回视口（距边 8px）');
  assert.deepEqual(winHelpers.clampRect({ x: 9999, y: 0, w: 398, h: 566 }, 1440, 900), { x: 1034, y: 8, w: 398, h: 566 }, '右越界夹到视口右缘减 margin');
  assert.deepEqual(winHelpers.clampRect({ x: 100, y: 100, w: 120, h: 200 }, 1440, 900), { x: 100, y: 100, w: 320, h: 420 }, '宽高不许小于 320×420');
  assert.deepEqual(winHelpers.clampRect(null, 360, 480), { x: 8, y: 8, w: 344, h: 464 }, '小视口先缩进视口再夹边');
});

test('浮窗偏好（行为级）：坏 JSON / 非对象当没存过，数值只留有限数，开合缺省关', () => {
  assert.equal(winHelpers.readWinPref(null), null);
  assert.equal(winHelpers.readWinPref(''), null);
  assert.equal(winHelpers.readWinPref('{oops'), null);
  assert.equal(winHelpers.readWinPref('[]'), null);
  assert.deepEqual(winHelpers.readWinPref('{"open":true,"x":-12,"y":"9","w":420}'), { open: true, x: -12, w: 420 }, '字符串 y 丢掉，有限数留下');
  assert.deepEqual(winHelpers.readWinPref('{"x":1}'), { open: false, x: 1 }, '没有 open 字段就是关，位置照留');
});

test('浮窗搜索（行为级）：标题 / 注释 / 短 id / 工作区命中，数字只认轮次号', () => {
  const record = { sessionId: 'session-4ca7cbde0000', turns: [3, 12], notes: { '3': '压缩那一段' }, project: 'dsh-adg-ptc' };
  const info = { title: '上下文压缩方案', workspace: 'plugins' };
  assert.equal(winHelpers.matchesQuery(record, info, ''), true, '空词全过');
  assert.equal(winHelpers.matchesQuery(record, info, '   '), true, '全空白也算空词');
  assert.equal(winHelpers.matchesQuery(record, info, '压缩'), true, '标题命中');
  assert.equal(winHelpers.matchesQuery(record, info, '压缩那'), true, '注释命中');
  assert.equal(winHelpers.matchesQuery(record, info, '4ca7cbde'), true, '短 id 命中');
  assert.equal(winHelpers.matchesQuery(record, info, 'PLUGINS'), true, '工作区名不区分大小写');
  assert.equal(winHelpers.matchesQuery(record, info, '12'), true, '纯数字按轮次号匹配');
  assert.equal(winHelpers.matchesQuery(record, info, '5'), false, '没有第 5 轮就不算命中');
  assert.equal(winHelpers.matchesQuery(record, info, 'zzz'), false);
  assert.equal(winHelpers.matchesQuery(null, info, '压缩'), false, '坏记录不抛');
});

test('书签管理页：hover 轮次 chip 弹出仿原生问答预览（viewport-fixed tooltip）', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  assert.equal(source.includes('function cleanPreviews(raw)'), true, '聚合回包的 previews 要收成 Map');
  assert.equal(source.includes('previews: cleanPreviews(record.previews)'), true, 'cleanSessions 要带上每会话预览');
  assert.equal(source.includes('record.previews instanceof Map ? record.previews.get(turnNo)'), true, 'chip 从 Map 取该轮预览');
  assert.equal(source.includes('onMouseEnter = event => showTip(event, preview, turnNo)'), true, '悬停 chip 弹预览');
  assert.equal(source.includes('onMouseLeave = hideTip'), true, '移开收起');
  assert.equal(source.includes('onFocus = event => showTip(event, preview, turnNo)'), true, '键盘聚焦也弹');
  assert.equal(source.includes('onBlur = hideTip'), true, '失焦收起');
  assert.equal(source.includes("role: 'tooltip'"), true, '预览气泡带 role="tooltip"');
  assert.equal(source.includes("position: 'fixed'"), true, 'viewport-fixed，窄容器(侧边栏)下不被裁切');
  assert.equal(source.includes("className: 'atb_mgr_tip_prompt'"), true, 'prompt 行');
  assert.equal(source.includes("className: 'atb_mgr_tip_response'"), true, 'response 行');
  assert.equal(source.includes('.atb_mgr_tip_prompt{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:1;'), true, 'prompt 单行截断');
  assert.equal(source.includes('.atb_mgr_tip_response{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;'), true, 'response 三行截断');
  assert.equal(source.includes('.atb_mgr_tip{box-sizing:border-box;z-index:2147483000;'), true, '气泡 z-index 高于设置弹层(~1000)，避免在「更多→设置」里被盖住');
  assert.equal(source.includes("window.addEventListener('scroll', hide, true)"), true, '滚动即收起，避免气泡与 chip 脱位');
  assert.equal(source.includes("require('react-dom')"), true, 'react-dom 提供 createPortal');
  assert.equal(source.includes('createPortal(tipNode, document.body)'), true, '气泡 portal 到 body：不被 overflow 裁切、不被 transform 祖先错位');
  assert.equal(source.includes("id: 'atb-mgr-tip'"), true, '气泡带稳定 id 供 aria-describedby 引用');
  assert.equal(source.includes("tip.turnNo === turnNo ? 'atb-mgr-tip'"), true, 'chip 用 aria-describedby 关联当前气泡（读屏焦点也播报）');
});

test('hover 预览定位（行为级）：贴右缘左移、上方不够翻到下方、宽度夹在视口内、左缘不小于 margin', () => {
  const tip = loadTipHelpers();
  const right = tip.placeTooltip({ left: 1100, top: 400, right: 1160, bottom: 430 }, 1200, 92);
  assert.equal(right.left, 1200 - right.width - 8, '右侧放不下就贴右缘左移');
  assert.ok(right.left >= 8);
  assert.equal(right.top, 300, '上方放得下就放 chip 上方（top - 高度 - 间隙）');
  const flip = tip.placeTooltip({ left: 100, top: 20, right: 160, bottom: 50 }, 1200, 92);
  assert.equal(flip.top, 58, '上方越界就翻到 chip 下方（bottom + 间隙）');
  const narrow = tip.placeTooltip({ left: 10, top: 300, right: 70, bottom: 330 }, 200, 92);
  assert.ok(narrow.width >= 160 && narrow.width <= 320, '宽度夹在 160..320');
  assert.ok(narrow.left >= 8 && narrow.left + narrow.width <= 200, '极窄视口也不越右缘');
});
/**
 * 抽出 client.js 里那段样式生命周期（STYLE_TAG / styleOwners / addStyles）原样跑：
 * 它只依赖 document 与 STYLE 两个外来物，用一张假 document 就能把「两份副本互不误杀 + 每轮自愈」
 * 这两条行为钉住（同形于 pinned-sessions 的 runtime 用例，那边有整套假 DOM，这边只需要这一小段）。
 */
function loadStyleLifecycle() {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const begin = source.indexOf("const STYLE_TAG = 'adg-turn-bookmarks';");
  const end = source.indexOf('let styles = { ensure', begin);
  assert.equal(begin >= 0 && end > begin, true, 'client.js 必须带样式生命周期那一段（STYLE_TAG / styleOwners / addStyles）');
  const body = source.slice(begin, end);
  const epilogue = String.fromCharCode(10) + 'return { addStyles, owners: () => styleOwners };';
  const factory = new Function('document', 'STYLE', '"use strict";' + body + epilogue);
  return { source, factory };
}

/** 只够这一段用的假 document：head 能挂 <style>，querySelector 认两件事 —— 我们的 style 标签与 data-adg-tb 标记。 */
function fakeDoc() {
  const mounted = [];
  const doc = {
    markers: 0,
    mounted,
    createElement: () => ({
      dataset: {},
      textContent: '',
      parentNode: null,
      remove() {
        this.parentNode = null;
        const index = mounted.indexOf(this);
        if (index >= 0) mounted.splice(index, 1);
      },
    }),
    head: {
      appendChild(node) {
        node.parentNode = this;
        if (!mounted.includes(node)) mounted.push(node);
        return node;
      },
    },
    querySelector(selector) {
      if (selector.indexOf('data-adg-tb') >= 0) return doc.markers > 0 ? { marker: true } : null;
      return mounted.find(node => node.dataset.plugin === 'adg-turn-bookmarks') || null;
    },
  };
  return doc;
}

const settle = () => new Promise(resolve => setTimeout(resolve, 5));

test('样式生命周期：两份副本共用一条 <style>，谁先卸载都不许把它带走', async () => {
  const { factory } = loadStyleLifecycle();
  const doc = fakeDoc();
  const { addStyles, owners } = factory(doc, '.x{}');
  const first = addStyles();
  const second = addStyles();
  assert.equal(doc.mounted.length, 1, '两份句柄只插一条 <style>（tag 兼作重复求值的守卫）');
  assert.equal(owners(), 2, '引用计数记两份持有者');
  first.remove();
  await settle();
  assert.equal(doc.mounted.length, 1, '先卸载的那份不许把幸存者还在用的样式带走');
  second.remove();
  await settle();
  assert.equal(doc.mounted.length, 0, '最后一份卸载、且树上没有任何标记时才真删');
});

test('样式生命周期：树上还留着 data-adg-tb 标记时，卸载不删样式', async () => {
  const { factory } = loadStyleLifecycle();
  const doc = fakeDoc();
  const { addStyles } = factory(doc, '.x{}');
  const handle = addStyles();
  doc.markers = 1; // 另一个模块副本已经画过轨道刻度 / 提问行
  handle.remove();
  await settle();
  assert.equal(doc.mounted.length, 1, '自己这份计数归零但别人仍在用，就按 DOM 判据留下样式');
});

test('样式生命周期：自己那条被别人的卸载带走后，ensure() 下一轮补回来', () => {
  const { factory } = loadStyleLifecycle();
  const doc = fakeDoc();
  const { addStyles } = factory(doc, '.x{}');
  const handle = addStyles();
  assert.equal(doc.mounted.length, 1);
  doc.mounted[0].remove(); // 模拟另一份副本的卸载把它带走了
  assert.equal(doc.mounted.length, 0);
  handle.ensure();
  assert.equal(doc.mounted.length, 1, '每轮自愈：句柄还在就把 <style> 补回 head');
});

test('样式生命周期：句柄住在模块作用域，paint 每轮自愈、effect 卸载时才回收', () => {
  const { source } = loadStyleLifecycle();
  assert.equal(source.includes('let styles = { ensure: () => {}, remove: () => {} };'), true, '句柄要有空实现兜底（effect 可能晚于第一次 paint）');
  assert.equal(source.includes('      styles.ensure();'), true, 'paint 每轮调 ensure 自愈');
  assert.equal(source.includes('        styles = addStyles();'), true, '样式由 effect 创建');
  assert.equal(source.includes('          handle.remove();'), true, 'effect 卸载时按引用计数回收');
});

test('轮次注释（行为级）：client cleanNotes 与宿主同口径（turns 内的 string、trim、≤40）', () => {
  const notes = loadNoteHelpers();
  assert.equal(notes.noteLength('😀'.repeat(40)), 40, '按 Unicode 码点计，emoji 算 1');
  assert.deepEqual(notes.cleanNotes({ 1: '  好  ', 2: '不在 turns', 3: '   ', 4: 42, 5: 'x'.repeat(41) }, [1, 3, 4, 5]), { 1: '好' });
  assert.deepEqual(notes.cleanNotes('oops', [1]), {});
  assert.deepEqual(notes.cleanNotes(null, [1]), {});
});

test('书签管理页：轮次注释——同形 chip 显示、右键原地编辑、40 字上限、失败留草稿', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  assert.equal(source.includes('const MAX_NOTE_LENGTH = 40;'), true, '客户端与宿主同一个 40 字上限');
  assert.equal(source.includes("className: 'atb_mgr_chipnote'"), true, '有注释时 chip 主文是注释');
  assert.equal(source.includes("className: 'atb_mgr_chipturn'"), true, '后面跟淡字「第 N 轮」');
  assert.equal(source.includes('note === \'\'\n                            ? turnText(t, turnNo)'), true, '没注释仍是「第 N 轮」');
  assert.equal(source.includes('.atb_mgr_chipnote{display:inline-block;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'), true, 'chip 放不下用省略号');
  assert.equal(source.includes('const notes = cleanNotes(record.notes, turns);'), true, '聚合回包的 notes 必须清洗进 record');
  assert.equal((source.match(/onContextMenu: event => \{/g) || []).length >= 2, true, '普通态与编辑态 chip 都要有右键入口');
  assert.equal((source.match(/startNoteEdit\(record\.sessionId, turnNo, note\)/g) || []).length, 2, '两态右键都调 startNoteEdit');
  assert.equal(source.includes('event.preventDefault();'), true, '右键先拦浏览器菜单');
  assert.equal(source.includes('autoFocus: true'), true, '输入框自动聚焦');
  assert.equal(source.includes('event.currentTarget.select()'), true, '预填并全选');
  assert.equal(source.includes('value: noteDraft'), true, '受控输入框预填草稿');
  assert.equal(source.includes('event.nativeEvent && event.nativeEvent.isComposing'), true, 'IME 组字中的 Enter 不提交');
  assert.equal(source.includes('event.keyCode === 229'), true, '老浏览器的 IME 哨兵也认');
  assert.equal(source.includes("event.key === 'Enter'"), true, 'Enter 保存');
  assert.equal(source.includes("event.key === 'Escape'"), true, 'Esc 取消');
  assert.equal(source.includes('onBlur: () => commitNote(record.sessionId, turnNo)'), true, '失焦也保存');
  assert.equal(source.includes('trimmedLength > MAX_NOTE_LENGTH'), true, '超 40 字不保存');
  assert.equal(source.includes("t('noteTooLong')"), true, '超限在输入框附近给提示');
  assert.equal(source.includes("role: 'alert'"), true, '提示带 alert 角色');
  assert.equal(source.includes("t('noteFailed')"), true, '写失败有非弹框的提示');
  assert.equal(source.includes('setNoteDraft(draft);'), true, '写失败把草稿留在输入框');
  assert.equal(source.includes("JSON.stringify({ turns: record.turns, notes: nextNotes })"), true, '一条会话路由整份 PUT 带 notes');
  for (const key of ['noteHint:', 'notePlaceholder:', 'noteTooLong:', 'noteFailed:']) {
    assert.equal(source.split(key).length - 1 >= 2, true, '文案键 ' + key + ' 需要 zh 与 en 各一份');
  }
  assert.equal(source.includes('右键轮次可写注释。'), true, '页顶说明补一句');
});

test('轮次注释：星标 toggle / 删书签也带 notes，取消书签即删注释', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  assert.equal(source.includes('body: JSON.stringify({ turns: payload, notes: notePayload })'), true, '星标 toggle 的 PUT 必须带 notes，否则会整份覆盖掉注释');
  assert.equal(source.includes('delete slot.notes[String(turn)]'), true, '取消收藏时同轮注释跟着删');
  assert.equal(source.includes('slot.notes = beforeNotes'), true, '失败回滚要把注释也回滚');
  assert.equal(source.includes('slot.notes = cleanNotes(payload === null || payload === undefined ? {} : payload.notes, turns)'), true, '会话页读取 notes');
  assert.equal(source.includes('const remainingNotes = Object.assign({}, record.notes || {});'), true, '管理页删书签保留其余注释');
  assert.equal(source.includes('delete remainingNotes[String(turnNo)]'), true, '管理页删书签同轮注释一起删');
  assert.equal(source.includes('persist(sessionId, remaining, remainingNotes)'), true, '删书签的 PUT 带余下 notes');
});
