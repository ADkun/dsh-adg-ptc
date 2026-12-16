// lib/projection.mjs：状态机、内存投影与压缩一致性。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  FOLLOW_TEXT, FORM_FOLLOW, FORM_FULL, FORM_STOP, SOURCE_KIND, STOP_TEXT,
  SuperPowerProjection, nextReminder, reminderMessage, unwrapBody, wrapBody,
} from '../lib/projection.mjs';

const TEXT = '<SUPER-POWER INSTRUCTION BEGIN>\n## 预算\n正文\n<SUPER-POWER INSTRUCTION END>';
const HEADER = { id: 's-1', origin: 'user' };
const KID = { id: 'kid', origin: 'subagent', parentSession: 's-1' };

function fakeCtx() {
  const listeners = [];
  return {
    listeners,
    on(_type, fn) { listeners.push(fn); return () => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); }; },
    emit(session, event) { for (const fn of [...listeners]) fn(session, event); },
  };
}

function fakeSession(events = [], nodes = events.map((e) => e.seq)) {
  return { header: HEADER, surface: { nodes }, snapshotEvents: () => events };
}

function event(seq, message, extra = {}) {
  return { seq, type: 'user/message', data: message, surfaceOp: 'append', ...extra };
}

test('wrapBody / unwrapBody：整份正文往返，取代声明只在重发时出现', () => {
  assert.equal(unwrapBody(wrapBody(TEXT)), TEXT);
  assert.equal(unwrapBody(wrapBody(TEXT, true)), TEXT);
  assert.ok(wrapBody(TEXT, true).includes('replaces earlier versions'));
  assert.ok(!wrapBody(TEXT).includes('replaces earlier versions'));
  assert.equal(unwrapBody('裸文本'), '');
});

test('nextReminder：无提醒时开→全文、关→不发；空正文→不发', () => {
  const full = nextReminder({ header: HEADER, off: {}, retained: null, text: TEXT });
  assert.equal(full.source.kind, SOURCE_KIND);
  assert.equal(full.source.form, FORM_FULL);
  assert.equal(full.role, 'user');
  assert.equal(unwrapBody(full.content[0].text), TEXT);
  assert.equal(typeof full.id, 'string');

  assert.equal(nextReminder({ header: HEADER, off: { 's-1': 1 }, retained: null, text: TEXT }), null);
  assert.equal(nextReminder({ header: HEADER, off: {}, retained: null, text: '   ' }), null);
});

test('nextReminder：全文 / follow 关→停用句，开且没变→不动，开且正文变了→新全文', () => {
  for (const form of [FORM_FULL, FORM_FOLLOW]) {
    const retained = { seq: 1, form, text: TEXT };
    const stop = nextReminder({ header: HEADER, off: { 's-1': 1 }, retained, text: TEXT });
    assert.equal(stop.source.form, FORM_STOP);
    assert.equal(stop.content[0].text, wrapBody(STOP_TEXT));

    assert.equal(nextReminder({ header: HEADER, off: {}, retained, text: TEXT }), null);
    const changed = nextReminder({ header: HEADER, off: {}, retained, text: TEXT + '\n改了' });
    assert.equal(changed.source.form, FORM_FULL);
    assert.ok(changed.content[0].text.includes('replaces earlier versions'));
    assert.equal(unwrapBody(changed.content[0].text), TEXT + '\n改了');
  }
});

test('nextReminder：stop 关→不动，开且没变→只发重新激活句，开且正文变了→新全文', () => {
  const retained = { seq: 2, form: FORM_STOP, text: TEXT };
  assert.equal(nextReminder({ header: HEADER, off: { 's-1': 1 }, retained, text: TEXT }), null);
  const follow = nextReminder({ header: HEADER, off: {}, retained, text: TEXT });
  assert.equal(follow.source.form, FORM_FOLLOW);
  assert.equal(follow.content[0].text, wrapBody(FOLLOW_TEXT));
  assert.ok(!follow.content[0].text.includes(TEXT), 'follow 只发一句，不重贴全文');
  const changed = nextReminder({ header: HEADER, off: {}, retained, text: TEXT + '\n改了' });
  assert.equal(changed.source.form, FORM_FULL);
  assert.ok(changed.content[0].text.includes('replaces earlier versions'));
});

test('nextReminder：子代理跟着父会话开关走（effectiveFor 同判据）', () => {
  const retained = { seq: 1, form: FORM_FULL, text: TEXT };
  const stopped = nextReminder({ header: KID, off: { 's-1': 1 }, retained, text: TEXT });
  assert.equal(stopped.source.form, FORM_STOP);
  assert.equal(nextReminder({ header: KID, off: {}, retained, text: TEXT }), null);
});

test('SuperPowerProjection：创建时从 surface 里恢复最新提醒，并带上最近一份全文', () => {
  const ctx = fakeCtx();
  const full = reminderMessage(FORM_FULL, TEXT, { id: 'm1' });
  const follow = reminderMessage(FORM_FOLLOW, TEXT, { id: 'm2' });
  const session = fakeSession([event(1, full), event(2, follow)]);
  const projection = new SuperPowerProjection(ctx, session);
  assert.deepEqual(projection.retained, { seq: 2, form: FORM_FOLLOW, text: TEXT, fullSeq: 1 });
  assert.equal(projection.propose({ header: HEADER, off: {}, text: TEXT }), null);
  projection.dispose();
  assert.equal(ctx.listeners.length, 0);
});

test('SuperPowerProjection：被压缩遮掉的消息不算 retained（含只遮旧全文的场景）', () => {
  const ctx = fakeCtx();
  const full = reminderMessage(FORM_FULL, TEXT, { id: 'm1' });
  const session = fakeSession([event(1, full)], [1]);
  const projection = new SuperPowerProjection(ctx, session);
  assert.equal(projection.retained.seq, 1);
  ctx.emit(session, {
    seq: 9, type: 'user/message', data: { role: 'user', source: { kind: 'compaction' }, content: [{ type: 'text', text: '摘要' }] },
    surfaceOp: { op: 'replace', startSeq: 1, endSeq: 1 }, sourceEventSeqs: [1],
  });
  assert.equal(projection.retained, null);
  const again = projection.propose({ header: HEADER, off: {}, text: TEXT });
  assert.equal(again.source.form, FORM_FULL);
  assert.ok(!again.content[0].text.includes('replaces earlier versions'), '压缩后重发是首份，不装成改正文');
});

test('SuperPowerProjection：自己的消息更新 retained；别人的替换与别的 session 不动它', () => {
  const ctx = fakeCtx();
  const session = fakeSession([]);
  const other = fakeSession([]);
  const projection = new SuperPowerProjection(ctx, session);
  const full = reminderMessage(FORM_FULL, TEXT, { id: 'm1' });
  ctx.emit(other, event(1, full));
  assert.equal(projection.retained, undefined);
  ctx.emit(session, event(1, full));
  assert.deepEqual(projection.retained, { seq: 1, form: FORM_FULL, text: TEXT, fullSeq: 1 });
  ctx.emit(session, { seq: 2, type: 'user/message', data: { role: 'user', source: { kind: 'user' }, content: [] }, surfaceOp: 'append' });
  assert.equal(projection.retained.seq, 1);
  projection.dispose();
});

test('SuperPowerProjection：日志里有提醒但都已被移出 surface 时，retained 记 null（不是 undefined）', () => {
  const ctx = fakeCtx();
  const full = reminderMessage(FORM_FULL, TEXT, { id: 'm1' });
  const session = fakeSession([event(1, full)], []); // 事件在日志里，但 surface 已空
  const projection = new SuperPowerProjection(ctx, session);
  assert.equal(projection.retained, null);
  projection.dispose();
});

test('SuperPowerProjection：只遮掉旧全文、没遮住 stop 时清掉正文基线，开回来重发全文', () => {
  const ctx = fakeCtx();
  const full = reminderMessage(FORM_FULL, TEXT, { id: 'm1' });
  const stop = reminderMessage(FORM_STOP, TEXT, { id: 'm2' });
  const session = fakeSession([event(1, full), event(2, stop)]);
  const projection = new SuperPowerProjection(ctx, session);
  assert.deepEqual(projection.retained, { seq: 2, form: FORM_STOP, text: TEXT, fullSeq: 1 });
  ctx.emit(session, {
    seq: 9, type: 'user/message', data: { role: 'user', source: { kind: 'compaction' }, content: [] },
    surfaceOp: { op: 'replace', startSeq: 1, endSeq: 1 }, sourceEventSeqs: [1],
  });
  assert.equal(projection.retained.form, FORM_STOP);
  assert.equal(projection.retained.text, undefined);
  const again = projection.propose({ header: HEADER, off: {}, text: TEXT });
  assert.equal(again.source.form, FORM_FULL, '正文基线没了，不能只发 follow');
  assert.ok(!again.content[0].text.includes('replaces earlier versions'), '没有可比对的版本，按首份发');
  projection.dispose();
});
