// turn-bookmarks 宿主半边的接线自测：同源栅栏、路径解析、四类方法、落盘位置。
//
// 纪律：零依赖、零副作用 —— 所有会话目录都在 mkdtemp 出来的临时根里，跑完即删。
// 跑法：cd subplugins/turn-bookmarks && node --test test

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { STORE_FILE, serializeStore } from '../lib/bookmarks.mjs';
import { ROUTE_PATH, apply, name as pluginName } from '../index.mjs';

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
  assert.deepEqual(json, { ok: true, sessionId: 'session-abc', turns: [] });
  fs.rmSync(root, { recursive: true, force: true });
});

test('PUT 落盘到该会话目录的 sidecar，读回一致且经过归一', async () => {
  const { root, dir } = makeRoot('session-abc');
  const route = harness(root);
  const put = await request(route, 'PUT', '/session-abc', { turns: [3, 1, 3, -1, '9'] });
  assert.equal(put.status, 200);
  assert.deepEqual(put.json.turns, [1, 3]);
  const file = path.join(dir, STORE_FILE);
  assert.equal(fs.existsSync(file), true, 'sidecar 必须落在会话自己的目录里');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { version: 1, turns: [1, 3] });
  const got = await request(route, 'GET', '/session-abc');
  assert.deepEqual(got.json.turns, [1, 3]);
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
  fs.writeFileSync(path.join(bookmarked, STORE_FILE), serializeStore([2, 5]));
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
  assert.deepEqual(json.counts, { active: 1, archived: 1, deleted: 1 });
  fs.rmSync(root, { recursive: true, force: true });
});

test('书签管理页：client.js 注册 settings.section 入口，id 固定且页面样式前缀齐备', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  assert.equal(source.includes("const SECTION_ID = 'turn-bookmarks'"), true, 'section id 固定为 turn-bookmarks');
  assert.equal(source.includes("name: 'settings.section'"), true, '必须注册 settings.section（入口进官方设置）');
  assert.equal(source.includes("name: 'settings.section.icon'"), true, '顺带注册书签图标');
  assert.equal(source.includes('.atb_mgr{'), true, '书签管理页样式前缀 atb_mgr');
});

test('书签管理页：标题取会话标题、点标题跳转并关设置、全局单一编辑态、按工作区分组', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  // 标题来自客户端会话目录（displayTitle），要用 sessions 服务；工作区要用 workspaces 服务反查分组名
  assert.equal(source.includes("'sessions'"), true, 'inject 要带上 sessions 服务以取会话标题');
  assert.equal(source.includes("'workspaces'"), true, 'inject 要带上 workspaces 服务以按工作区分组');
  assert.equal(source.includes("'uiWorkspace'"), true, 'inject 要带上 uiWorkspace 以跳转');
  assert.equal(source.includes('displayTitle'), true, '标题取 SessionSummary.displayTitle');
  assert.equal(source.includes('openSession'), true, '跳转走 ctx.uiWorkspace.openSession');
  assert.equal(source.includes('props.close'), true, '跳转后关闭设置弹窗');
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
  assert.equal(source.includes('collapsedGroups'), true, '折叠偏好跨设置弹窗重开保留（模块级内存，不进 schema）');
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
