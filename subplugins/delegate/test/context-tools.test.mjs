// 上下文工具自动补入的单元测试（零依赖：node:test + node:assert/strict）。
//
// 与 delegate.test.mjs 分开：那边守委派本身的边界（内置 deny / 未知名剔除 / 能力面窗口），
// 这份守"上下文工具自动进这次委派的工具面"这一条缝 —— 四个缝各一组，编号 C1..C4
// （C1 目录与对照 / C2 工具计划合并 / C3 tools_note / C4 端到端接线）。
// 判据与口径见 design.md 的 I19、testing-guide.md 的「用例总表」C 系列。
//
// 跑法：cd subplugins/delegate && node --test test
//       DSH 沙箱里加 --test-isolation=none（见 testing-guide.md）。

import assert from 'node:assert/strict';
import test from 'node:test';

import { CONTEXT_TOOL_GROUPS, contextToolNames } from '../lib/context-tools.mjs';
import { BUILTIN_DENY, CONTINUATION_TOOL, createChildFaces, delegate, planToolFilter, toolsNote } from '../lib/delegate.mjs';

/** 一份典型 profile 的可用全局工具名：五个内置禁用名 + 七个上下文工具 + 两个任务能力。 */
const CTX_TOOLS = ['compress', 'fold', 'unfold', 'recall', 'budget', 'delay', 'stash'];
const KNOWN = [
  'Read',
  'Bash',
  'agent',
  'delegate',
  'workflow',
  'ralph',
  'ask_user_question',
  'ask_user',
  'send_message',
  ...CTX_TOOLS,
];

test('C1 目录表只有一份；contextToolNames 只回本进程真注册过的名字，按目录顺序、去重', () => {
  // 表本身：四组、冻结、键与 tools/flavors.mjs 的前三个同名（那份靠这些 key 找组取包名）；第四个 `dsh-adg-compact` 刻意没有构建期味道条目（见 tools/design.md）。
  assert.deepEqual(
    CONTEXT_TOOL_GROUPS.map((group) => group.key),
    ['billion-context', 'save-token', 'compaction-weave', 'dsh-adg-compact'],
  );
  assert.ok(Object.isFrozen(CONTEXT_TOOL_GROUPS));
  assert.deepEqual([...CONTEXT_TOOL_GROUPS[3].tools], ['fold', 'unfold', 'recall', 'budget', 'delay', 'stash']);
  // package 是给安装期探测（tools/flavors.mjs）用的：装了哪个 bundle 才需要补哪一组。
  assert.equal(CONTEXT_TOOL_GROUPS[3].package, 'dsh-adg-compact');

  // 只回对照表里有的：装了八百个别的工具也只补这几个。
  assert.deepEqual(contextToolNames(new Set(['Read', 'fold', 'unfold'])), ['fold', 'unfold']);
  // 次序按目录表，不按对照表的插入顺序（否则补出来的清单会随 view() 的返回次序漂）。
  assert.deepEqual(contextToolNames(new Set(['delay', 'compress', 'fold'])), ['compress', 'fold', 'delay']);
  // 一个相关插件都没装 ⇒ 空数组，不抛（这是"什么都不补"的正常情形）。
  assert.deepEqual(contextToolNames(new Set(['Read', 'Bash'])), []);
});
test('C2 工具计划：调用方点名的在前、自动补的在后，重复只算第一次', () => {
  const plan = planToolFilter(['Read', 'Bash'], new Set(KNOWN));
  assert.deepEqual(plan.tools, ['Read', 'Bash', ...CTX_TOOLS, 'ask_user', 'send_message']);
  assert.deepEqual(plan.autoAdded, CTX_TOOLS);
  assert.equal(plan.namedCount, 2);
  assert.deepEqual(plan.ignored, []);
  // 下发出去的 `filter.allow` 就是 plan.tools 本身（没有第二份清单）：否则 restrict 与回报各说各话
  assert.deepEqual(plan.filter, { allow: plan.tools, deny: [...BUILTIN_DENY] });

  // 调用方自己点名过 fold：位置留在点名处，自动补里不再重复
  const named = planToolFilter(['fold', 'Read'], new Set(KNOWN));
  assert.deepEqual(named.tools, ['fold', 'Read', 'compress', 'unfold', 'recall', 'budget', 'delay', 'stash', 'ask_user', 'send_message']);
  assert.deepEqual(named.autoAdded, ['compress', 'unfold', 'recall', 'budget', 'delay', 'stash']);
  assert.equal(named.namedCount, 2);
});

test('C3 特殊情形：省略 tools 不补、空清单照补、瘦 profile 补不出东西', () => {
  // 省略 tools = 不过滤（子代理本来就继承全部）：结构上是空操作，plan 也不该声称补过
  const inherited = planToolFilter(undefined, new Set(KNOWN));
  assert.equal(inherited.provided, false);
  assert.deepEqual(inherited.tools, []);
  assert.deepEqual(inherited.autoAdded, []);
  assert.deepEqual(Object.keys(inherited.filter), ['deny']);

  // 空清单 = 不给任何任务能力：机制件（上下文工具 + 平台续接通道）照留
  const empty = planToolFilter([], new Set(KNOWN));
  assert.equal(empty.namedCount, 0);
  assert.deepEqual(empty.tools, [...CTX_TOOLS, 'ask_user', 'send_message']);
  assert.deepEqual(empty.autoAdded, CTX_TOOLS);

  // 瘦 profile：一个相关插件都没装、连续接通道也没有 —— 补不出东西，也不报错
  const lean = planToolFilter([], new Set(['Read', 'delegate']));
  assert.deepEqual(lean.tools, []);
  assert.deepEqual(lean.autoAdded, []);

  // 点名了未知名：反馈里只有点名的那个，自动补来的名字不混进「忽略了…」
  const typo = planToolFilter(['nosuch_tool'], new Set(KNOWN));
  assert.deepEqual(typo.ignored, [{ name: 'nosuch_tool', reason: 'unknown' }]);
  assert.deepEqual(typo.tools, [...CTX_TOOLS, 'ask_user', 'send_message']);
});
test('C4 tools_note：真补入了才加一句，位置在「只保留…」之后、「忽略了…」之前', () => {
  const note = toolsNote(planToolFilter(['Read', 'Bash', 'nosuch_tool'], new Set(KNOWN)));
  // 只列调用方点名的两个：自动补入与续接通道各由下面两句点名（三句并集＝完整工具面）
  assert.match(note, /^只保留你点名的 2 个：Read、Bash；/);
  assert.match(note, /另自动补入上下文工具 7 个：compress、fold、unfold、recall、budget、delay、stash/);
  assert.match(note, /ask_user 是子代理向用户提问的通道，不是任务能力，本次一并保留/);
  assert.ok(note.indexOf('只保留') < note.indexOf('另自动补入'), '自动补入那句排在「只保留」之后');
  assert.ok(note.indexOf('另自动补入') < note.indexOf('忽略了'), '自动补入那句排在「忽略了」之前');
  assert.match(note, /忽略了 1 个点名的名字：nosuch_tool（这次没有这个工具名）/);
});

test('C5 tools_note：没补入就一字不加（N=0）；空清单先说"没有任务能力"再报补入', () => {
  // 一个相关插件都没装（或调用方自己已经点名了全部上下文工具）：不加那句，不留空话
  const lean = toolsNote(planToolFilter(['Read'], new Set(['Read', 'delegate', 'send_message'])));
  assert.doesNotMatch(lean, /自动补入/);
  // 省略 tools 是"不过滤"，本来就没有 allow 可补
  assert.doesNotMatch(toolsNote(planToolFilter(undefined, new Set(KNOWN))), /自动补入/);
  // 调用方点名了全部七个：自动补入数为 0，同样不加
  assert.doesNotMatch(toolsNote(planToolFilter(['Read', ...CTX_TOOLS], new Set(KNOWN))), /自动补入/);

  // 空清单：先说"没点名任务能力"（不谎称"什么工具都没有"），再报告补进来的那几个
  const empty = toolsNote(planToolFilter([], new Set(KNOWN)));
  assert.match(empty, /^空清单：本次不下发任何任务能力/);
  assert.match(empty, /另自动补入上下文工具 7 个：compress、fold、unfold、recall、budget、delay、stash/);
});
/**
 * 一套最小夹具：假 runtime + 假子代理（只记 `restrict`），模拟平台真实时序 —— 子代理一被
 * announce，全局层的 `agent/created` 监听就把本次能力面贴上去（抢在首轮装配之前）。
 * 不复制 delegate.test.mjs 那套完整夹具：那边还要 persona 段、影子注册与三态收口，
 * 这里只问一件事 —— "restrict 收到的 allow"是不是"回报的 tools"。
 */
function fixture(names = KNOWN) {
  const faces = createChildFaces();
  const restrict = [];
  const child = {
    id: 'child-session-1',
    ctx: {
      tools: { restrict: (filter) => restrict.push(filter), get: () => undefined, register: () => {} },
      systemPrompt: { getSectionOrder: (name) => `order-of-${name}`, section: () => {} },
    },
  };
  const subagents = {
    onCreate: undefined,
    async startActivation(spec) {
      subagents.onCreate?.(spec);
      return { childId: spec.childId, messageId: 'message-1', dispose: async () => {} };
    },
  };
  subagents.onCreate = (spec) => {
    child.id = spec.childId;
    faces.applyFor(child);
  };
  const deps = {
    services: () => ({ subagents, agents: { get: (id) => (id === child.id ? child : undefined) } }),
    rememberFace: (childId, face) => faces.remember(childId, face),
    takeFace: (childId) => faces.take(childId),
  };
  const parent = { id: 'scheduler-session-1', ctx: { tools: { view: () => ({ restrictableNames: new Set(names) }) } } };
  return { deps, parent, restrict, child };
}

const ARGS = { description: '数一下折叠块', prompt: '目标：数清折叠块条数。要做什么：只读一个文件。验收标准：报出条数。' };

test('C6 端到端：restrict 收到的 allow、回报的 tools、tools_note 说的是同一份清单', async () => {
  const fx = fixture();
  const out = await delegate({ ...ARGS, tools: ['Read'] }, { agent: fx.parent, signal: undefined }, fx.deps);

  assert.deepEqual(out.tools, ['Read', ...CTX_TOOLS, 'ask_user', 'send_message']);
  // 真的这么下发的（不是只在回报里说）：能力面与回报逐项相同
  assert.deepEqual(fx.restrict[0].allow, out.tools);
  assert.deepEqual(fx.restrict[0].deny, [...BUILTIN_DENY]);
  assert.match(out.tools_note, /另自动补入上下文工具 7 个：compress、fold、unfold、recall、budget、delay、stash/);

  // 空清单派一个：一个任务能力都不给，上下文工具与续接通道照留
  const empty = fixture();
  const out2 = await delegate({ ...ARGS, tools: [] }, { agent: empty.parent, signal: undefined }, empty.deps);
  assert.deepEqual(out2.tools, [...CTX_TOOLS, 'ask_user', 'send_message']);
  assert.deepEqual(empty.restrict[0].allow, out2.tools);
  assert.match(out2.tools_note, /^空清单：本次不下发任何任务能力/);

  // 省略 tools：不下发 allow（子代理继承全部），也就没有要补的东西
  const inherit = fixture();
  const out3 = await delegate({ ...ARGS }, { agent: inherit.parent, signal: undefined }, inherit.deps);
  assert.deepEqual(out3.tools, []);
  assert.equal('allow' in inherit.restrict[0], false);
  assert.doesNotMatch(out3.tools_note, /自动补入/);

  // 瘦 profile（一个相关插件都没装）：与改造前逐字一致，没人被补进来
  const lean = fixture(['Read', 'delegate', 'send_message']);
  const out4 = await delegate({ ...ARGS, tools: ['Read'] }, { agent: lean.parent, signal: undefined }, lean.deps);
  assert.deepEqual(out4.tools, ['Read', 'send_message']);
  assert.doesNotMatch(out4.tools_note, /自动补入/);
});
