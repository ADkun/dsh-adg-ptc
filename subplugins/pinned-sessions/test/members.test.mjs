/**
 * 关注规则、状态档位与相对时间的单元测试：只测 client.js 里的几个纯函数，不碰 DOM。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loaded } from './load-client.mjs';

const { client } = loaded;
const DAY = 864e5;

function summary(id, extra) {
  return {
    id,
    title: 'title:' + id,
    displayTitle: 'display:' + id,
    blank: false,
    updatedAt: 1_000,
    retainedBy: { mainView: 0 },
    ...extra,
  };
}

test('关注成员：顺序就是 pinnedSessionIds 的顺序（最近置顶在最上面）', () => {
  const list = { ids: ['c', 'a', 'b'], byId: { a: summary('a'), b: summary('b'), c: summary('c') } };
  const snapshot = { pinnedSessionIds: ['c', 'a', 'b'], archivedSessionIds: [] };
  assert.deepEqual(client.followMembers(list, snapshot).map(row => row.id), ['c', 'a', 'b']);
});

test('关注成员：只收置顶的；不在 pinnedSessionIds 里的一律不收', () => {
  const list = { ids: ['a', 'b'], byId: { a: summary('a'), b: summary('b') } };
  const snapshot = { pinnedSessionIds: ['b'], archivedSessionIds: [] };
  assert.deepEqual(client.followMembers(list, snapshot).map(row => row.id), ['b']);
});

test('关注成员：已归档 / 占位 / 子代理 / 摘要缺失 / 重复 id 都剔掉', () => {
  const list = {
    ids: ['a', 'b', 'c'],
    byId: {
      a: summary('a'),
      b: summary('b', { blank: true }),
      c: summary('c', { origin: 'subagent' }),
      // d 有摘要、只是被归档：把它放进 byId，归档那条判据才会真的被执行（否则先被「摘要缺失」拦掉）
      d: summary('d'),
    },
  };
  const snapshot = { pinnedSessionIds: ['a', 'b', 'c', 'missing', 'a', 'd'], archivedSessionIds: ['d'] };
  assert.deepEqual(client.followMembers(list, snapshot).map(row => row.id), ['a']);
});

test('关注成员：标题只取持久标题，缺失时留空（由上层本地化成「未命名」）', () => {
  const list = {
    ids: ['a', 'b', 'c'],
    byId: {
      a: summary('a'),
      b: summary('b', { title: '  留白两边  ' }),
      c: summary('c', { title: undefined, displayTitle: '文件夹名不该出现' }),
    },
  };
  const snapshot = { pinnedSessionIds: ['a', 'b', 'c'], archivedSessionIds: [] };
  // displayTitle 会退到目录名、再退到 uuid，都不是原生行显示的东西；原生是 title || 未命名。
  assert.deepEqual(client.followMembers(list, snapshot).map(row => row.title), ['title:a', '留白两边', '']);
});

test('关注成员：空/缺字段的输入不抛错，只给空数组', () => {
  assert.deepEqual(client.followMembers(undefined, undefined), []);
  assert.deepEqual(client.followMembers({ byId: {} }, {}), []);
  assert.deepEqual(client.followMembers({ byId: {} }, { pinnedSessionIds: ['x'] }), []);
});

/** 把"工作区"压成一个好断言的字符串：名字|路径，未分组是 null。 */
function owners(rows) {
  return rows.map(row => (row.workspace === null ? null : row.workspace.title + '|' + row.workspace.path));
}

test('关注成员：每一行带上它所属的工作区（名字 + 路径），未分组的是 null', () => {
  const list = { ids: ['a', 'b', 'c'], byId: { a: summary('a'), b: summary('b'), c: summary('c') } };
  const snapshot = {
    pinnedSessionIds: ['a', 'b', 'c'],
    archivedSessionIds: [],
    items: [
      { workspaceId: 'w1', path: '/srv/one', title: 'one', sessionIds: ['a', 'c'] },
      { workspaceId: 'w2', path: '/srv/two', title: 'two', sessionIds: ['b'] },
    ],
  };
  assert.deepEqual(owners(client.followMembers(list, snapshot)), ['one|/srv/one', 'two|/srv/two', 'one|/srv/one']);
  // 同一份输入的顺序仍由 pinnedSessionIds 决定：工作区只往行上贴，不改排序。
  assert.deepEqual(client.followMembers(list, snapshot).map(row => row.id), ['a', 'b', 'c']);
});

test('关注成员：坏掉的工作区条目（null / 缺 sessionIds / 不是数组）当作没有，不抛错', () => {
  const list = { ids: ['a'], byId: { a: summary('a') } };
  for (const items of [undefined, [], [null], [{}], [{ sessionIds: 'nope' }], [{ sessionIds: null }]]) {
    const rows = client.followMembers(list, { pinnedSessionIds: ['a'], items });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].workspace, null);
  }
});

test('关注成员：同一个会话被两个工作区认领时用第一个（与 owningGroupKey 的"先找到就算"一致）', () => {
  const list = { ids: ['a'], byId: { a: summary('a') } };
  const snapshot = {
    pinnedSessionIds: ['a'],
    items: [
      { title: 'first', path: '/srv/first', sessionIds: ['a'] },
      { title: 'second', path: '/srv/second', sessionIds: ['a'] },
    ],
  };
  assert.deepEqual(owners(client.followMembers(list, snapshot)), ['first|/srv/first']);
});

/** 状态表的两种形状：真机是 Map，这里只造 Map（undefined 单独测）。 */
function statusMap(entries) {
  return new Map(Object.entries(entries).map(([id, value]) => [id, { running: false, completionUnread: false, ...value }]));
}

test('关注成员：只因状态进来的会话也在里面，排在所有置顶之后', () => {
  const list = { ids: ['p', 'r', 'd'], byId: { p: summary('p'), r: summary('r'), d: summary('d') } };
  const snapshot = { pinnedSessionIds: ['p'], archivedSessionIds: [] };
  const statuses = statusMap({ r: { running: true }, d: { completionUnread: true } });
  const rows = client.followMembers(list, snapshot, statuses);
  assert.deepEqual(rows.map(row => row.id), ['p', 'r', 'd']);
  assert.deepEqual(rows.map(row => row.pinned), [true, false, false]);
});

test('关注成员：点开暂留的那一行即使已经 idle 也留在活跃段末尾（切走前不走）', () => {
  const list = { ids: ['p', 'r', 'b'], byId: { p: summary('p'), r: summary('r'), b: summary('b') } };
  const snapshot = { pinnedSessionIds: ['p'], archivedSessionIds: [] };
  const statuses = statusMap({ r: { running: true } });
  // 不传 retainedId：idle 的 b 不进来。
  assert.deepEqual(client.followMembers(list, snapshot, statuses).map(row => row.id), ['p', 'r']);
  // 传 retainedId='b'：b 留在活跃段最末（运行中的 r 在它前面），且仍是「非置顶」行。
  const rows = client.followMembers(list, snapshot, statuses, 'b');
  assert.deepEqual(rows.map(row => row.id), ['p', 'r', 'b']);
  assert.deepEqual(rows.map(row => row.pinned), [true, false, false]);
  // 暂留行不在目录快照里（刚点开、列表还没跟上）时也留下它。
  const stale = { ids: ['p'], byId: { ...list.byId } };
  assert.deepEqual(client.followMembers(stale, snapshot, statuses, 'b').map(row => row.id), ['p', 'b']);
  // 仍要过同一道筛：归档的暂留 id 一律不出现。
  assert.deepEqual(
    client.followMembers(list, { pinnedSessionIds: ['p'], archivedSessionIds: ['b'] }, statuses, 'b').map(row => row.id),
    ['p', 'r'],
    '归档的暂留行不出现（在跑的 r 照旧）',
  );
});

test('关注成员：活跃行按 等待答复 > 运行中 > 未读完成，同档最近更新在前，再同就按 id', () => {
  const list = {
    ids: ['q', 'r1', 'r2', 'd2', 'd1', 'i'],
    byId: {
      q: summary('q', { updatedAt: 300 }),
      r1: summary('r1', { updatedAt: 500 }),
      r2: summary('r2', { updatedAt: 900 }),
      d2: summary('d2', { updatedAt: 100 }),
      d1: summary('d1', { updatedAt: 100 }),
      i: summary('i', { updatedAt: 999 }),
    },
  };
  const statuses = statusMap({
    q: { pendingInteraction: { kind: 'approval' } },
    r1: { running: true },
    r2: { running: true },
    d1: { completionUnread: true },
    d2: { completionUnread: true },
  });
  assert.deepEqual(
    client.followMembers(list, { pinnedSessionIds: [] }, statuses).map(row => row.id),
    ['q', 'r2', 'r1', 'd1', 'd2'],
    'idle 的 i 不进来；d1 / d2 同档同时间，按 id 稳定排',
  );
});

test('关注成员：活跃行同样要过那一道筛（归档 / 占位 / 子代理 / 摘要缺失）', () => {
  const list = {
    ids: ['a', 'b', 'c'],
    byId: { a: summary('a'), b: summary('b', { blank: true }), c: summary('c', { origin: 'subagent' }) },
  };
  const statuses = statusMap({
    a: { running: true },
    b: { running: true },
    c: { running: true },
    gone: { running: true },
  });
  // gone 有摘要、只是被归档 —— 归档那条判据必须自己拦住它，不能靠「摘要缺失」凑巧拦住。
  const withSummary = { ids: ['a', 'b', 'c'], byId: { ...list.byId, gone: summary('gone') } };
  assert.deepEqual(client.followMembers(withSummary, { pinnedSessionIds: [], archivedSessionIds: ['gone'] }, statuses).map(row => row.id), ['a']);
});

test('关注成员：归档一律不进关注 —— 置顶的归档会话也不进（唯一有意不照抄原生的一条）', () => {
  // 原生按 archivedFilter 三档显示归档会话，而那个状态在侧边栏的组件内 store 里、插件读不到，
  // 所以本插件一律剔除。这条语义只有专门放一个「有摘要的归档置顶会话」才测得到。
  const list = { ids: ['p', 'q'], byId: { p: summary('p'), q: summary('q') } };
  const snapshot = { pinnedSessionIds: ['p', 'q'], archivedSessionIds: ['q'] };
  assert.deepEqual(client.followMembers(list, snapshot).map(row => row.id), ['p']);
});

test('关注成员：归档且正在跑的会话也不进活跃段', () => {
  const list = { ids: ['a', 'b'], byId: { a: summary('a'), b: summary('b') } };
  const statuses = statusMap({ a: { running: true }, b: { pendingInteraction: { kind: 'question' } } });
  assert.deepEqual(
    client.followMembers(list, { pinnedSessionIds: [], archivedSessionIds: ['a'] }, statuses).map(row => row.id),
    ['b'],
  );
});

test('关注成员：只存在于 byId、不在 ids 里的行不进活跃段（原生根本不画它们）', () => {
  // SessionListState 的 byId 里还有「只作保留用」的行（注释：only `ids` expresses Host-list membership）。
  // 从 byId 捞人会让关注里冒出一条在各自工作区分组里找不到对应行的会话。
  const list = { ids: ['a'], byId: { a: summary('a'), ghost: summary('ghost') } };
  const statuses = statusMap({ a: { running: true }, ghost: { pendingInteraction: { kind: 'approval' } } });
  assert.deepEqual(client.followMembers(list, { pinnedSessionIds: [] }, statuses).map(row => row.id), ['a']);
});
test('关注成员：置顶且正在跑的会话只出现一次，算在置顶那一档', () => {
  const list = { ids: ['a', 'b'], byId: { a: summary('a'), b: summary('b') } };
  const statuses = statusMap({ a: { running: true }, b: { completionUnread: true } });
  const rows = client.followMembers(list, { pinnedSessionIds: ['a'] }, statuses);
  assert.deepEqual(rows.map(row => row.id), ['a', 'b']);
  assert.deepEqual(rows.map(row => row.pinned), [true, false]);
});

test('关注成员：拿不到状态表（没有 uiSession 服务）时只剩置顶行，一个活跃行都不进来', () => {
  const list = { ids: ['a', 'b'], byId: { a: summary('a'), b: summary('b') } };
  const snapshot = { pinnedSessionIds: ['a'], archivedSessionIds: [] };
  assert.deepEqual(client.followMembers(list, snapshot, undefined).map(row => row.id), ['a']);
  assert.deepEqual(client.followMembers(list, snapshot, new Map()).map(row => row.id), ['a']);
});

test('effectiveStatus：状态表没写 running 时回落到会话摘要自己的 running', () => {
  // 原生 tree.ts 是 `running: status?.running ?? s.running`；少了这一跳，宿主还没推状态表的那一刻，
  // 一个真在跑的会话在关注里既没有转环、也可能根本不进来。
  assert.equal(client.effectiveStatus(undefined, { running: true }).running, true);
  assert.equal(client.effectiveStatus({ running: undefined }, { running: true }).running, true);
  assert.equal(client.effectiveStatus({ running: false }, { running: true }).running, false);
  assert.equal(client.effectiveStatus(undefined, { running: false }).running, false);
  assert.equal(client.effectiveStatus(undefined, undefined).running, false);
  assert.equal(client.effectiveStatus({ completionUnread: true }, undefined).completionUnread, true);
  assert.equal(client.effectiveStatus({ completionUnread: undefined }, undefined).completionUnread, false);
  // 子代理档：count 归一成非负整数，> 0 即 subagentRunning（原生 runningSubagentCount 的布尔投影）
  assert.equal(client.effectiveStatus(undefined, { running: false }, 2).subagentCount, 2);
  assert.equal(client.effectiveStatus(undefined, { running: false }, 2).subagentRunning, true);
  assert.equal(client.effectiveStatus(undefined, { running: false }, 0).subagentRunning, false);
  assert.equal(client.effectiveStatus(undefined, { running: false }, undefined).subagentRunning, false);
  assert.equal(client.effectiveStatus(undefined, { running: false }, -1).subagentRunning, false);
  assert.equal(client.effectiveStatus(undefined, { running: false }, 2.9).subagentCount, 2);
});
test('statusRank：待处理 0 / 运行中 1 / 子代理运行中 2 / 未读完成 3 / idle 与空值 null', () => {
  assert.equal(client.statusRank(undefined), null);
  assert.equal(client.statusRank({ running: false, completionUnread: false }), null);
  assert.equal(client.statusRank({ running: true }), 1);
  assert.equal(client.statusRank({ subagentRunning: true, subagentCount: 1 }), 2);
  assert.equal(client.statusRank({ completionUnread: true }), 3);
  assert.equal(client.statusRank({ running: true, completionUnread: true }), 1, '还在跑时不算"完成"');
  assert.equal(client.statusRank({ running: true, subagentRunning: true, subagentCount: 2 }), 1, '会话自己在跑压过子代理档');
  assert.equal(client.statusRank({ subagentRunning: true, completionUnread: true, subagentCount: 1 }), 2, '子代理在跑压过未读完成（原生 ongoing 优先于 done）');
  assert.equal(client.statusRank({ running: true, pendingInteraction: { kind: 'question' } }), 0);
  for (const kind of ['approval', 'plan-review', 'question']) {
    assert.equal(client.statusRank({ pendingInteraction: { kind } }), 0);
  }
})

test('statusRank：不在白名单里的 kind 不算待处理（将来的新交互类型不许凭空排到最上面）', () => {
  // 原生 tree.ts 的 sessionStatuses 只认 approval / plan-review / question 三种；kind 本身是
  // 开放字符串（declaration merging 能加新值），认领一个不认识的 kind 会造出一行「排最上面、
  // 又没点又没标签」的行。
  assert.equal(client.statusRank({ pendingInteraction: { kind: 'permission-escalation' } }), null);
  assert.equal(
    client.statusRank({ pendingInteraction: { kind: 'permission-escalation' }, running: true }),
    1,
    '不认识的 kind 不影响 running 这一档',
  );
  assert.equal(
    client.statusRank({ pendingInteraction: { kind: 'permission-escalation' }, completionUnread: true }),
    3,
  );
  assert.equal(client.statusRank({ pendingInteraction: {} }), null, 'kind 缺失也不算待处理');
  // 画面上同理：不认识的 kind 不画黄点、也不给紧凑标签。
  const t = key => key;
  assert.equal(client.statusOf({ pendingInteraction: { kind: 'permission-escalation' } }, t), null);
});

test('relativeTime：与 dsh 的刻度逐档一致（边界值）', () => {
  const now = 100 * DAY;
  const at = ms => client.relativeTime(now - ms, now);
  assert.deepEqual(at(0), { unit: 'now', n: 0 });
  assert.deepEqual(at(59_999), { unit: 'now', n: 0 });
  assert.deepEqual(at(60_000), { unit: 'minutes', n: 1 });
  assert.deepEqual(at(60 * 60_000 - 1), { unit: 'minutes', n: 59 });
  assert.deepEqual(at(3_600_000), { unit: 'hours', n: 1 });
  assert.deepEqual(at(DAY - 1), { unit: 'hours', n: 23 });
  assert.deepEqual(at(DAY), { unit: 'days', n: 1 });
  assert.deepEqual(at(29 * DAY), { unit: 'days', n: 29 });
  assert.deepEqual(at(30 * DAY), { unit: 'months', n: 1 });
  assert.deepEqual(at(364 * DAY), { unit: 'months', n: 12 });
  assert.deepEqual(at(365 * DAY), { unit: 'years', n: 1 });
});

test('relativeTime：时间戳在未来（时钟回拨）算「刚刚」，不给负数', () => {
  const now = 1_000;
  assert.deepEqual(client.relativeTime(now + 60_000, now), { unit: 'now', n: 0 });
  assert.deepEqual(client.relativeTime(0, now), { unit: 'now', n: 0 });
});

test('statusOf：待处理 > 运行中 > 子代理运行中 > 已完成，idle 留空（与原生会话行同一套排序）', () => {
  const t = (key, params) => key + (params && params.n !== undefined ? ':' + params.n : '');
  assert.equal(client.statusOf(undefined, t), null);
  assert.equal(client.statusOf(null, t), null);
  assert.equal(client.statusOf({ running: false, completionUnread: false }, t), null);
  assert.deepEqual(
    client.statusOf({ running: true, completionUnread: true }, t),
    { state: 'ongoing', label: 'status.running' },
    '还在跑的时候，"已完成"那颗绿点不该抢在上面',
  );
  assert.deepEqual(
    client.statusOf({ running: false, completionUnread: true }, t),
    { state: 'done', label: 'status.completed' },
  );
  assert.deepEqual(
    client.statusOf({ running: false, subagentRunning: true, subagentCount: 2 }, t),
    { state: 'ongoing', label: 'status.subagentsRunning.other:2' },
    '父会话停了、子代理还在跑 → 照样转环，label 带个数（原生 status.subagentsRunning.*）',
  );
  assert.deepEqual(
    client.statusOf({ running: false, subagentRunning: true, subagentCount: 1 }, t),
    { state: 'ongoing', label: 'status.subagentsRunning.one:1' },
  );
  assert.deepEqual(
    client.statusOf({ running: true, subagentRunning: true, subagentCount: 2 }, t),
    { state: 'ongoing', label: 'status.running' },
    '会话自己在跑时读作「运行中」，不是子代理文案',
  );
  assert.deepEqual(
    client.statusOf({ running: false, subagentRunning: true, subagentCount: 1, completionUnread: true }, t),
    { state: 'ongoing', label: 'status.subagentsRunning.one:1' },
    '子代理在跑压过已完成的绿点',
  );
  assert.deepEqual(
    client.statusOf({ running: true, pendingInteraction: { kind: 'approval' } }, t),
    { state: 'warning', label: 'status.waitingApproval' },
    '待处理压过运行中：等用户答复的时候，转环会让位给黄点',
  );
  assert.deepEqual(
    client.statusOf({ running: false, subagentRunning: true, subagentCount: 1, pendingInteraction: { kind: 'question' } }, t),
    { state: 'warning', label: 'status.waitingAnswer' },
    '待处理压过子代理运行中',
  );
  assert.deepEqual(
    client.statusOf({ running: false, pendingInteraction: { kind: 'plan-review' } }, t),
    { state: 'warning', label: 'status.planReview' },
  );
  assert.deepEqual(
    client.statusOf({ running: false, pendingInteraction: { kind: 'question' } }, t),
    { state: 'warning', label: 'status.waitingAnswer' },
  );
  assert.deepEqual(
    client.statusOf({ running: false, pendingInteraction: { kind: 'approval' }, completionUnread: true }, t),
    { state: 'warning', label: 'status.waitingApproval' },
    '待处理压过已完成的绿点',
  );
});

test('runningChildCount：只有父会话直接子代理里「在跑」的才计数，状态缺省回落到摘要', () => {
  const list = {
    ids: ['parent'],
    byId: {
      parent: summary('parent'),
      srun: summary('srun', { running: true }),
      sidle: summary('sidle', { running: false }),
    },
    projectionsBySession: {
      parent: { values: { subagentCatalog: [{ id: 'srun' }, { id: 'sidle' }, { id: 'ghost' }] } },
    },
  };
  // srun 没状态表项 → 回落 byId.running=true，算一个；sidle=false；ghost 两处都没有。
  assert.equal(client.runningChildCount(list, 'parent', new Map()), 1);
  // 状态表说 srun=false → 覆盖 byId 的 true。
  assert.equal(client.runningChildCount(list, 'parent', new Map([['srun', { running: false }]])), 0);
  // 状态表说 sidle=true（srun 仍靠摘要回落 true）→ 两个都在跑。
  assert.equal(client.runningChildCount(list, 'parent', new Map([['sidle', { running: true }]])), 2);
  // 缺 projectionsBySession / 坏输入 → 0，不抛。
  assert.equal(client.runningChildCount({ ids: [], byId: {} }, 'parent', new Map()), 0);
  assert.equal(client.runningChildCount(undefined, 'parent', undefined), 0);
  assert.equal(client.runningChildCount({ projectionsBySession: { parent: {} } }, 'parent', undefined), 0);
});

test('关注成员：父会话停下、子代理还在跑的会话照样进活跃段（原生 runningSubagentCount）', () => {
  const list = {
    ids: ['parent', 'idle', 'selfrun'],
    byId: {
      parent: summary('parent', { running: false }),
      idle: summary('idle', { running: false }),
      selfrun: summary('selfrun', { running: false }),
      kid: summary('kid', { running: true, origin: 'subagent' }),
    },
    projectionsBySession: {
      parent: { values: { subagentCatalog: [{ id: 'kid' }] } },
      selfrun: { values: { subagentCatalog: [] } },
    },
  };
  const rows = client.followMembers(list, { pinnedSessionIds: [], archivedSessionIds: [] }, new Map());
  assert.deepEqual(
    rows.map(row => row.id),
    ['parent'],
    '只有子代理在跑的 parent 进来；idle / selfrun 无状态不进；子代理会话 kid 自己不做成行',
  );
});

test('关注成员：活跃段把子代理运行中排在 运行中 之后、未读完成 之前', () => {
  const list = {
    ids: ['c', 'k', 'r'],
    byId: {
      c: summary('c', { updatedAt: 100 }),
      k: summary('k', { updatedAt: 100 }),
      r: summary('r', { updatedAt: 100 }),
      kid: summary('kid', { running: true, origin: 'subagent' }),
    },
    projectionsBySession: { k: { values: { subagentCatalog: [{ id: 'kid' }] } } },
  };
  const statuses = statusMap({ r: { running: true }, c: { completionUnread: true } });
  const rows = client.followMembers(list, { pinnedSessionIds: [] }, statuses);
  assert.deepEqual(rows.map(row => row.id), ['r', 'k', 'c'], '运行中(r) > 子代理运行中(k) > 未读完成(c)');
});

test('关注成员：只有草稿的行排在未读完成之后、点开暂留之前；同档按 updatedAt 倒序再按 id 升序', () => {
  const list = {
    ids: ['retained', 'dOld', 'dZ', 'dA', 'dNew', 'done', 'run'],
    byId: {
      retained: summary('retained', { updatedAt: 9999 }),
      dOld: summary('dOld', { updatedAt: 10 }),
      dZ: summary('dZ', { updatedAt: 100 }),
      dA: summary('dA', { updatedAt: 100 }),
      dNew: summary('dNew', { updatedAt: 200 }),
      done: summary('done', { updatedAt: 1 }),
      run: summary('run', { updatedAt: 2 }),
    },
  };
  const snapshot = { pinnedSessionIds: [], archivedSessionIds: [] };
  const statuses = statusMap({ run: { running: true }, done: { completionUnread: true } });
  const drafts = new Map([
    ['run', 'run draft'],
    ['done', 'done draft'],
    ['dOld', 'old'],
    ['dZ', ''],
    ['dA', 'a'],
    ['dNew', 'new'],
  ]);
  const rows = client.followMembers(list, snapshot, statuses, 'retained', drafts);
  assert.deepEqual(
    rows.map(row => row.id),
    ['run', 'done', 'dNew', 'dA', 'dZ', 'dOld', 'retained'],
    '真实状态压过草稿档；仅草稿按 4 排，点开暂留(5)垫底，即使它 updatedAt 最大',
  );
  const quoted = rows.find(row => row.id === 'dZ');
  assert.equal(quoted.draft, true, '仅引用空串 presence 仍算草稿');
  assert.equal(quoted.draftText, '', '仅引用草稿的展示文本是空串');
  assert.equal(rows.find(row => row.id === 'retained').draft, false);
  // 暂留行自己带草稿且没有状态时属于草稿档（4），按 updatedAt 排进草稿行之间，不是第 5 档。
  const withRetainedDraft = new Map(drafts);
  withRetainedDraft.set('retained', 'kept draft');
  assert.deepEqual(
    client.followMembers(list, snapshot, statuses, 'retained', withRetainedDraft).map(row => row.id),
    ['run', 'done', 'retained', 'dNew', 'dA', 'dZ', 'dOld'],
  );
});

test('关注成员：空白占位有草稿才准入（含置顶）；无草稿即使置顶也不出现，map 缺席与空表向后兼容', () => {
  const list = {
    ids: ['blankPin', 'blankActive', 'blankPlain', 'plain'],
    byId: {
      blankPin: summary('blankPin', { title: '', blank: true }),
      blankActive: summary('blankActive', { title: '', blank: true }),
      blankPlain: summary('blankPlain', { title: '', blank: true }),
      plain: summary('plain'),
    },
  };
  const snapshot = { pinnedSessionIds: ['blankPin', 'blankPlain', 'plain'], archivedSessionIds: [] };
  const statuses = statusMap({ blankPlain: { running: true } });
  const drafts = new Map([['blankPin', 'pinned unsent'], ['blankActive', '']]);
  const rows = client.followMembers(list, snapshot, statuses, null, drafts);
  assert.deepEqual(rows.map(row => row.id), ['blankPin', 'plain', 'blankActive'], '置顶空白有草稿留在置顶段；无草稿 blank 不因置顶或在跑进入；活跃空白有草稿以空草稿文本准入');
  assert.deepEqual(rows.map(row => row.pinned), [true, true, false]);
  const pinnedBlank = rows[0];
  assert.equal(pinnedBlank.draft, true);
  assert.equal(pinnedBlank.draftText, 'pinned unsent');
  assert.equal(pinnedBlank.blank, true);
  assert.equal(pinnedBlank.title, '');
  const activeBlank = rows[2];
  assert.equal(activeBlank.draft, true);
  assert.equal(activeBlank.draftText, '');
  assert.equal(activeBlank.blank, true);
  assert.equal(rows[1].draft, false);
  assert.equal(rows[1].draftText, '');
  assert.equal(rows[1].blank, false);
  // 未传草稿表（旧调用方）与显式空 Map 都维持旧行为：无草稿的 blank 全剔除。
  assert.deepEqual(client.followMembers(list, snapshot, statuses).map(row => row.id), ['plain']);
  assert.deepEqual(client.followMembers(list, snapshot, statuses, null, new Map()).map(row => row.id), ['plain']);
});

test('关注成员：归档或子代理起源的空白草稿仍一律剔除（置顶与活跃两条入口）', () => {
  const list = {
    ids: ['archPin', 'subPin', 'okPinnedBlank', 'archActive', 'subActive', 'activeBlank'],
    byId: {
      archPin: summary('archPin', { title: '', blank: true }),
      subPin: summary('subPin', { title: '', blank: true, origin: 'subagent' }),
      okPinnedBlank: summary('okPinnedBlank', { title: '', blank: true }),
      archActive: summary('archActive', { title: '', blank: true }),
      subActive: summary('subActive', { title: '', blank: true, origin: 'subagent' }),
      activeBlank: summary('activeBlank', { title: '', blank: true }),
    },
  };
  const snapshot = { pinnedSessionIds: ['archPin', 'subPin', 'okPinnedBlank'], archivedSessionIds: ['archPin', 'archActive'] };
  const drafts = new Map(list.ids.map(id => [id, 'draft:' + id]));
  const rows = client.followMembers(list, snapshot, new Map(), null, drafts);
  assert.deepEqual(rows.map(row => row.id), ['okPinnedBlank', 'activeBlank'], '归档 / 子代理即使 blank+draft 且置顶也剔除');
});

test('关注成员：缺 list.ids 时活跃段回落 Object.keys(byId)，暂留草稿也按同一档位规则', () => {
  const list = {
    byId: {
      p: summary('p', { updatedAt: 1 }),
      d: summary('d', { updatedAt: 10 }),
      r: summary('r', { updatedAt: 9999 }),
      idle: summary('idle'),
    },
  };
  const snapshot = { pinnedSessionIds: ['p'], archivedSessionIds: [] };
  const drafts = new Map([['d', 'draft']]);
  assert.deepEqual(
    client.followMembers(list, snapshot, new Map(), 'r', drafts).map(row => row.id),
    ['p', 'd', 'r'],
    'byId 键参与活跃段：草稿 d 第 4 档，未进 ids 的暂留 r 第 5 档，idle 不收',
  );
  drafts.set('r', 'kept draft');
  assert.deepEqual(
    client.followMembers(list, snapshot, new Map(), 'r', drafts).map(row => row.id),
    ['p', 'r', 'd'],
    '暂留 r 自己有草稿时也归第 4 档，按 updatedAt 排在草稿段内',
  );
});

test('关注成员：置顶段顺序始终只看 pinnedSessionIds，不被草稿或状态档位重排', () => {
  const list = {
    ids: ['plain', 'runningNew', 'draftOld', 'draftActive'],
    byId: {
      plain: summary('plain', { updatedAt: 300 }),
      runningNew: summary('runningNew', { updatedAt: 200 }),
      draftOld: summary('draftOld', { updatedAt: 100 }),
      draftActive: summary('draftActive', { updatedAt: 400 }),
    },
  };
  const snapshot = { pinnedSessionIds: ['draftOld', 'runningNew', 'plain'], archivedSessionIds: [] };
  const statuses = statusMap({ runningNew: { running: true } });
  const drafts = new Map([['draftOld', 'old'], ['runningNew', 'running draft'], ['draftActive', 'active']]);
  const rows = client.followMembers(list, snapshot, statuses, null, drafts);
  assert.deepEqual(rows.map(row => row.id), ['draftOld', 'runningNew', 'plain', 'draftActive']);
  assert.deepEqual(rows.map(row => row.pinned), [true, true, true, false]);
});

test('applyOrder：空 / 坏注入原样返回默认顺序，不抛', () => {
  const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const ids = list => list.map(row => row.id);
  assert.deepEqual(ids(client.applyOrder(rows, [])), ['a', 'b', 'c']);
  assert.deepEqual(ids(client.applyOrder(rows, undefined)), ['a', 'b', 'c']);
  assert.deepEqual(ids(client.applyOrder(rows, 'nope')), ['a', 'b', 'c']);
  assert.deepEqual(client.applyOrder([], ['b', 'a']), []);
});

test('applyOrder：显式顺序把已列出的行整体重排；不存在的 id 忽略、重复只认第一次', () => {
  const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const ids = list => list.map(row => row.id);
  assert.deepEqual(ids(client.applyOrder(rows, ['c', 'a', 'b'])), ['c', 'a', 'b'], '全部列出 → 完全照它');
  assert.deepEqual(ids(client.applyOrder(rows, ['c', 'x', 'a', 'b'])), ['c', 'a', 'b'], 'x 不在成员里，忽略');
  assert.deepEqual(ids(client.applyOrder(rows, ['c', 'c', 'b', 'a'])), ['c', 'b', 'a'], '重复 c 只认第一次');
});

test('applyOrder：未列出的行锚定在「默认顺序里前面最近的已列出项」之后（新行不被甩到末尾）', () => {
  const ids = list => list.map(row => row.id);
  // 只手动排了 c a b，d 未列出；d 默认前驱是 c（已列出）→ 落在 c 之后。
  assert.deepEqual(ids(client.applyOrder([{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }], ['c', 'a', 'b'])), ['c', 'd', 'a', 'b']);
  // 只排了 c b；a 未列出且默认在最前（前面没有已列出项）→ 锚在「最前」。
  assert.deepEqual(ids(client.applyOrder([{ id: 'a' }, { id: 'b' }, { id: 'c' }], ['c', 'b'])), ['a', 'c', 'b']);
  // 新增行 x（默认最前）在 order 里没有、也没有前驱 → 排最前。
  assert.deepEqual(ids(client.applyOrder([{ id: 'x' }, { id: 'a' }, { id: 'b' }], ['a', 'b'])), ['x', 'a', 'b']);
});

test('revealGroupPath：会话所属工作区（含工作区树祖先）按从根到叶给出，未分组落到空串', () => {
  const posix = [
    { workspaceId: 'root', path: '/proj', sessionIds: ['x'] },
    { workspaceId: 'child', path: '/proj/app', sessionIds: ['s'] },
    { workspaceId: 'other', path: '/other', sessionIds: [] },
  ];
  assert.deepEqual(client.revealGroupPath(posix, 's'), ['root', 'child'], '按注册路径取最近祖先，从根到叶');
  assert.deepEqual(client.revealGroupPath(posix, 'x'), ['root'], '只属于根工作区就只有它一层');
  assert.deepEqual(client.revealGroupPath(posix, 'missing'), [''], '不属于任何工作区 = Ungrouped 组（行键空串）');
  assert.deepEqual(client.revealGroupPath(null, 's'), [], '坏输入返回空数组，不抛');
  const windows = [
    { workspaceId: 'a', path: 'D:\\work', sessionIds: [] },
    { workspaceId: 'b', path: 'D:\\work\\app', sessionIds: ['w'] },
  ];
  assert.deepEqual(client.revealGroupPath(windows, 'w'), ['a', 'b'], 'Windows 反斜杠路径也能认出父子');
  // POSIX 路径里的字面反斜杠是文件名字符、不是分隔符：不许把 '/root/sub' 误判成 '/root\sub\deep' 的祖先。
  const posixBackslash = [
    { workspaceId: 'a', path: '/root/sub', sessionIds: [] },
    { workspaceId: 'b', path: '/root\\sub\\deep', sessionIds: ['q'] },
  ];
  assert.deepEqual(client.revealGroupPath(posixBackslash, 'q'), ['b'], 'POSIX 反斜杠不当分隔符，不误判父子');
});
