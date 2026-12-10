// lib/outline.mjs 的纯规则用例：预览预算、文本拼接与截断、turnOutline 折叠口径。
// 纪律：零依赖、零副作用；只喂合成事件，不碰文件系统。
// 跑法：cd subplugins/turn-bookmarks && node --test test

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  PROMPT_PREVIEW_LIMIT,
  RESPONSE_PREVIEW_LIMIT,
  previewText,
  foldTurnPreviews,
  parseEventLines,
} from '../lib/outline.mjs';

/** 造一条事件（只填折叠真正读到的字段）。 */
function ev(type, data) {
  return { type, data };
}
function user(text) {
  return ev('user/message', { content: [{ type: 'text', text }], source: { kind: 'user' } });
}
function assistant(blocks) {
  return ev('assistant/message', { message: { content: blocks } });
}
function start(turn) {
  return ev('turn/start', { turn });
}
function end(turn) {
  return ev('turn/end', { turn });
}

test('预算常量与 dsh 的 turnOutline 一致（prompt 50 / response 120）', () => {
  assert.equal(PROMPT_PREVIEW_LIMIT, 50);
  assert.equal(RESPONSE_PREVIEW_LIMIT, 120);
});

test('previewText：空格拼接文本块、忽略非文本块、压缩空白、非数组一律空串', () => {
  assert.equal(
    previewText([{ type: 'text', text: 'a  b' }, { type: 'reasoning', text: '忽略' }, { type: 'text', text: 'c' }], 10),
    'a b c',
  );
  assert.equal(previewText([{ type: 'reasoning', text: '只有推理' }], 10), '', '只有非文本块 => 空');
  assert.equal(previewText([], 50), '');
  assert.equal(previewText(undefined, 50), '');
  assert.equal(previewText('not-array', 50), '');
  assert.equal(previewText([{ type: 'text', text: 123 }], 50), '', '非串文本块跳过');
});

test('previewText：超预算截到 limit-1 再补省略号，长度恰为 limit', () => {
  const long = 'x'.repeat(500);
  const clipped = previewText([{ type: 'text', text: long }], 50);
  assert.equal(clipped.length, 50, '截断后恰为预算长度');
  assert.equal(clipped.endsWith('…'), true, '结尾是省略号');
  assert.equal(clipped.slice(0, 49), 'x'.repeat(49));
});

test('foldTurnPreviews：turn/start 起轮、首条 user 提问作 prompt、turn/end 提交最新 assistant 文本作 response', () => {
  const events = [
    start(1), user('第一问'), assistant([{ type: 'reasoning', text: '思考' }, { type: 'text', text: '第一答' }]), end(1),
    start(2), user('第二问'), assistant([{ type: 'text', text: '第二答' }]), end(2),
  ];
  const out = foldTurnPreviews(events);
  assert.deepEqual(out['1'], { prompt: '第一问', response: '第一答' });
  assert.deepEqual(out['2'], { prompt: '第二问', response: '第二答' });
});

test('foldTurnPreviews：只认 source.kind=user 的首条提问，后续 steering 不覆盖 prompt', () => {
  const events = [
    start(1),
    user('原始提问'),
    user('追问（steering）'),
    assistant([{ type: 'text', text: '回答' }]),
    end(1),
  ];
  const out = foldTurnPreviews(events);
  assert.equal(out['1'].prompt, '原始提问', '同轮后续 user 消息不覆盖首条 prompt');
  assert.equal(out['1'].response, '回答');
});

test('foldTurnPreviews：assistant 只有 reasoning 时 response 留空；tool/未知事件一律忽略', () => {
  const events = [
    start(1),
    user('问'),
    assistant([{ type: 'reasoning', text: '只有推理没有正文' }]),
    ev('tool/call', { name: 'x' }),
    ev('step/start', {}),
    end(1),
  ];
  const out = foldTurnPreviews(events);
  assert.equal(out['1'].prompt, '问');
  assert.equal(out['1'].response, '');
});

test('foldTurnPreviews：turn 必须递增（顺序护栏），乱序 start 不产生倒序轮', () => {
  const events = [start(2), user('二'), end(2), start(1), user('一'), end(1)];
  const out = foldTurnPreviews(events);
  assert.equal(Object.prototype.hasOwnProperty.call(out, '1'), false, '倒序的 turn=1 start 被顺序护栏丢弃');
  assert.equal(out['2'].prompt, '二');
});

test('foldTurnPreviews：进行中的最后一轮也给 prompt、response 留空（与 turnOutline 未提交草稿一致）', () => {
  const events = [start(1), user('进行中'), assistant([{ type: 'text', text: '还没 turn/end' }])];
  const out = foldTurnPreviews(events);
  assert.equal(out['1'].prompt, '进行中');
  assert.equal(out['1'].response, '', 'turn/end 之前草稿不提交');
});

test('foldTurnPreviews：被下一个 turn/start 顶替、却无自身 turn/end 的中间轮保留条目（对齐 turnOutline）', () => {
  const events = [start(1), user('第一问'), assistant([{ type: 'text', text: '草稿' }]), start(2), user('第二问'), end(2)];
  const out = foldTurnPreviews(events);
  assert.equal(Object.prototype.hasOwnProperty.call(out, '1'), true, '被顶替的 turn=1 条目要保留，不被整轮丢弃');
  assert.equal(out['1'].prompt, '第一问');
  assert.equal(out['1'].response, '', '没有 turn/end 就不提交草稿到 response');
  assert.equal(out['2'].prompt, '第二问');
});

test('parseEventLines：空行/坏行/非对象行跳过，好行按序解析', () => {
  const text = '\n{"type":"turn/start","data":{"turn":1}}\n not json\n42\n{"type":"turn/end","data":{"turn":1}}\n';
  const events = parseEventLines(text);
  assert.equal(events.length, 2);
  assert.equal(events[0].type, 'turn/start');
  assert.equal(events[1].type, 'turn/end');
  assert.deepEqual(parseEventLines(''), []);
  assert.deepEqual(parseEventLines(undefined), []);
});
