/**
 * 聚合规则与相对时间的单元测试：只测 client.js 里那两个纯函数，不碰 DOM。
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

test('pinnedMembers：顺序就是 pinnedSessionIds 的顺序（最近置顶在最上面）', () => {
  const list = { ids: ['c', 'a', 'b'], byId: { a: summary('a'), b: summary('b'), c: summary('c') } };
  const snapshot = { pinnedSessionIds: ['c', 'a', 'b'], archivedSessionIds: [] };
  assert.deepEqual(client.pinnedMembers(list, snapshot).map(row => row.id), ['c', 'a', 'b']);
});

test('pinnedMembers：只收置顶的；不在 pinnedSessionIds 里的一律不收', () => {
  const list = { ids: ['a', 'b'], byId: { a: summary('a'), b: summary('b') } };
  const snapshot = { pinnedSessionIds: ['b'], archivedSessionIds: [] };
  assert.deepEqual(client.pinnedMembers(list, snapshot).map(row => row.id), ['b']);
});

test('pinnedMembers：已归档 / 占位 / 子代理 / 摘要缺失 / 重复 id 都剔掉', () => {
  const list = {
    ids: ['a', 'b', 'c'],
    byId: {
      a: summary('a'),
      b: summary('b', { blank: true }),
      c: summary('c', { origin: 'subagent' }),
    },
  };
  const snapshot = { pinnedSessionIds: ['a', 'b', 'c', 'missing', 'a', 'd'], archivedSessionIds: ['d'] };
  assert.deepEqual(client.pinnedMembers(list, snapshot).map(row => row.id), ['a']);
});

test('pinnedMembers：标题取 displayTitle，逐级退到 title、id', () => {
  const list = {
    ids: ['a', 'b', 'c'],
    byId: {
      a: summary('a'),
      b: summary('b', { displayTitle: undefined }),
      c: summary('c', { displayTitle: '', title: '' }),
    },
  };
  const snapshot = { pinnedSessionIds: ['a', 'b', 'c'], archivedSessionIds: [] };
  assert.deepEqual(client.pinnedMembers(list, snapshot).map(row => row.title), ['display:a', 'title:b', 'c']);
});

test('pinnedMembers：空/缺字段的输入不抛错，只给空数组', () => {
  assert.deepEqual(client.pinnedMembers(undefined, undefined), []);
  assert.deepEqual(client.pinnedMembers({ byId: {} }, {}), []);
  assert.deepEqual(client.pinnedMembers({ byId: {} }, { pinnedSessionIds: ['x'] }), []);
});

/** 把"工作区"压成一个好断言的字符串：名字|路径，未分组是 null。 */
function owners(rows) {
  return rows.map(row => (row.workspace === null ? null : row.workspace.title + '|' + row.workspace.path));
}

test('pinnedMembers：每一行带上它所属的工作区（名字 + 路径），未分组的是 null', () => {
  const list = { ids: ['a', 'b', 'c'], byId: { a: summary('a'), b: summary('b'), c: summary('c') } };
  const snapshot = {
    pinnedSessionIds: ['a', 'b', 'c'],
    archivedSessionIds: [],
    items: [
      { workspaceId: 'w1', path: '/srv/one', title: 'one', sessionIds: ['a', 'c'] },
      { workspaceId: 'w2', path: '/srv/two', title: 'two', sessionIds: ['b'] },
    ],
  };
  assert.deepEqual(owners(client.pinnedMembers(list, snapshot)), ['one|/srv/one', 'two|/srv/two', 'one|/srv/one']);
  // 同一份输入的顺序仍由 pinnedSessionIds 决定：工作区只往行上贴，不改排序。
  assert.deepEqual(client.pinnedMembers(list, snapshot).map(row => row.id), ['a', 'b', 'c']);
});

test('pinnedMembers：坏掉的工作区条目（null / 缺 sessionIds / 不是数组）当作没有，不抛错', () => {
  const list = { ids: ['a'], byId: { a: summary('a') } };
  for (const items of [undefined, [], [null], [{}], [{ sessionIds: 'nope' }], [{ sessionIds: null }]]) {
    const rows = client.pinnedMembers(list, { pinnedSessionIds: ['a'], items });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].workspace, null);
  }
});

test('pinnedMembers：同一个会话被两个工作区认领时用第一个（与 owningGroupKey 的"先找到就算"一致）', () => {
  const list = { ids: ['a'], byId: { a: summary('a') } };
  const snapshot = {
    pinnedSessionIds: ['a'],
    items: [
      { title: 'first', path: '/srv/first', sessionIds: ['a'] },
      { title: 'second', path: '/srv/second', sessionIds: ['a'] },
    ],
  };
  assert.deepEqual(owners(client.pinnedMembers(list, snapshot)), ['first|/srv/first']);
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

test('statusOf：待处理 > 运行中 > 已完成，idle 留空（与原生会话行同一套排序）', () => {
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
    client.statusOf({ running: true, pendingInteraction: { kind: 'approval' } }, t),
    { state: 'warning', label: 'status.waitingApproval' },
    '待处理压过运行中：等用户答复的时候，转环会让位给黄点',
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
